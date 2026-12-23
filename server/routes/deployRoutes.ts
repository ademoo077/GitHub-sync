import express from 'express';
import {
  deployPreviewEnvironment,
  destroyPreviewEnvironment,
  dispatchGithubWorkflow,
  generateWorkflowForRepo,
  getRepoWorkflowState,
  listGithubWorkflowRuns,
  listPreviewEnvironments,
  probePreviewEnvironment,
} from '../cicdPreviewService.ts';
import {
  applyRuntimeHardening,
  deployPlatform,
  inspectRuntimeHardening,
  listDeployments,
  listDeployTemplates,
  reallocateDeploymentPort,
  removeDeployment,
  rollbackBlueGreenDeploy,
  suggestNextAppPort,
  triggerBlueGreenDeploy,
} from '../deployPlatformService.ts';
import {
  deleteVaultEntry,
  listVaultEntries,
  materializeRuntimeEnvFile,
  revealVaultEntry,
  scanRepoForLeakedSecrets,
  setVaultEntry,
  type VaultEnvironment,
} from '../envVaultService.ts';
import {
  cleanupProvisioningPipeline,
  getProvisioningPipeline,
  listProvisioningPipelines,
  resumeProvisioningPipeline,
  startProvisioningPipeline,
} from '../provisioningPipelineService.ts';
import {
  createSecopsRequest,
  createSecopsWaiver,
  getSecopsOverview,
  normalizeActorRole,
  recordSecurityScanForRepo,
  revokeSecopsWaiver,
  type SecopsWaiverRule,
  type SecopsWorkflowState,
  transitionSecopsRequest,
  updateSecopsPolicy,
} from '../secopsWorkflowService.ts';
import { type AuthRequest, requireSecOpsLead, sendSafeError } from './middleware.ts';

const parseVaultEnv = (raw: string): VaultEnvironment =>
  raw === 'staging' ? 'staging' : 'production';

const VALID_SECOPS_STATES = new Set<SecopsWorkflowState>([
  'requested',
  'secops-approved',
  'rejected',
  'provisioned',
  'pr-open',
  'scanned',
  'deploy-approved',
  'deployed',
  'monitored',
]);

const VALID_WAIVER_RULES = new Set<SecopsWaiverRule>([
  'critical-vuln',
  'high-vuln',
  'secret-leak',
  'codeql-required',
  'sbom-required',
]);

export function createDeployRouter(): express.Router {
  const router = express.Router();

  // Templates & ports
  router.get('/api/deploy/templates', (_req, res) => {
    res.json({ templates: listDeployTemplates() });
  });

  router.get('/api/deploy/next-port', async (req, res) => {
    try {
      const nodeId = typeof req.query.nodeId === 'string' ? req.query.nodeId : undefined;
      const preferredPort = Number(req.query.preferredPort || 3000) || 3000;
      const info = await suggestNextAppPort(nodeId, preferredPort);
      res.json(info);
    } catch (err) {
      sendSafeError(res, err, 'Erreur calcul port libre', 400);
    }
  });

  // Direct 1-click deployments
  router.get('/api/deploy/deployments', async (_req, res) => {
    try {
      const deployments = await listDeployments();
      res.json({ deployments });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement déploiements', 500);
    }
  });

  router.post('/api/deploy/provision', async (req, res) => {
    try {
      const deployment = await deployPlatform(req.body || {});
      res.status(201).json({ deployment });
    } catch (err) {
      sendSafeError(res, err, 'Déploiement impossible', 400);
    }
  });

  router.post('/api/deploy/deployments/:id/blue-green', async (req, res) => {
    try {
      const result = await triggerBlueGreenDeploy(req.params.id, {
        simulateHealthFailure: Boolean(req.body?.simulateHealthFailure),
      });
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Bascule Blue/Green échouée', 400);
    }
  });

  router.post('/api/deploy/deployments/:id/rollback', async (req, res) => {
    try {
      const deployment = await rollbackBlueGreenDeploy(req.params.id);
      res.json({ deployment });
    } catch (err) {
      sendSafeError(res, err, 'Rollback impossible', 400);
    }
  });

  router.post('/api/deploy/deployments/:id/reallocate-port', async (req, res) => {
    try {
      const rawPort = req.body?.port ?? req.body?.preferredPort;
      const requestedPort =
        rawPort !== undefined && rawPort !== null && String(rawPort).trim() !== ''
          ? Number(rawPort)
          : undefined;
      const result = await reallocateDeploymentPort(req.params.id, requestedPort);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Migration de port impossible', 400);
    }
  });

  router.delete('/api/deploy/deployments/:id', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await removeDeployment(req.params.id, {
        stopContainers: body.stopContainers !== false,
        purgeBackupsAndVault: body.purgeBackupsAndVault !== false && body.purgeVault !== false,
        deleteRepoWorkspace: Boolean(body.deleteRepoWorkspace),
        deleteGithubRemote: Boolean(body.deleteGithubRemote),
        githubToken: typeof body.githubToken === 'string' ? body.githubToken : undefined,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      sendSafeError(res, err, 'Suppression impossible', 400);
    }
  });

  router.get('/api/deploy/hardening', async (_req, res) => {
    try {
      const items = await inspectRuntimeHardening();
      res.json({ items });
    } catch (err) {
      sendSafeError(res, err, 'Erreur audit conteneurs', 500);
    }
  });

  router.post('/api/deploy/hardening/:repoId/apply', async (req, res) => {
    try {
      const result = await applyRuntimeHardening(req.params.repoId);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Durcissement impossible', 400);
    }
  });

  // Phase 3: Resumable Idempotent 7-Step Provisioning Pipelines
  router.get('/api/deploy/pipelines', async (_req, res) => {
    try {
      const pipelines = await listProvisioningPipelines();
      res.json({ pipelines });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement pipelines', 500);
    }
  });

  router.get('/api/deploy/pipelines/:id', async (req, res) => {
    try {
      const pipeline = await getProvisioningPipeline(req.params.id);
      res.json({ pipeline });
    } catch (err) {
      sendSafeError(res, err, 'Pipeline introuvable', 404);
    }
  });

  router.post('/api/deploy/pipelines', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'operator';
      const actorRole = normalizeActorRole(authReq.authRole);
      const pipeline = await startProvisioningPipeline(req.body || {}, actor, actorRole);
      res.status(201).json({ pipeline });
    } catch (err) {
      sendSafeError(res, err, 'Lancement pipeline impossible', 400);
    }
  });

  router.post('/api/deploy/pipelines/:id/resume', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'operator';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const pipeline = await resumeProvisioningPipeline(
        req.params.id,
        {
          githubToken: typeof body.githubToken === 'string' ? body.githubToken : undefined,
          webhookBaseUrl: typeof body.webhookBaseUrl === 'string' ? body.webhookBaseUrl : undefined,
          githubRepoName: typeof body.githubRepoName === 'string' ? body.githubRepoName : undefined,
          githubOrg: typeof body.githubOrg === 'string' ? body.githubOrg : undefined,
        },
        actor,
        actorRole
      );
      res.json({ pipeline });
    } catch (err) {
      sendSafeError(res, err, 'Reprise du pipeline impossible', 400);
    }
  });

  router.post('/api/deploy/pipelines/:id/cleanup', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'operator';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await cleanupProvisioningPipeline(
        req.params.id,
        {
          confirm: body.confirm === true,
          deleteLocalWorkspace: body.deleteLocalWorkspace !== false,
          deleteGithubRemote: Boolean(body.deleteGithubRemote),
          githubToken: typeof body.githubToken === 'string' ? body.githubToken : undefined,
        },
        actor,
        actorRole
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      sendSafeError(res, err, 'Nettoyage pipeline impossible', 400);
    }
  });

  // Encrypted .env Vault & Leak Scanner
  router.get('/api/vault/:repoId/:env', async (req, res) => {
    try {
      const entries = await listVaultEntries(req.params.repoId, parseVaultEnv(req.params.env));
      res.json({ entries });
    } catch (err) {
      sendSafeError(res, err, 'Erreur lecture coffre', 400);
    }
  });

  router.put('/api/vault/:repoId/:env', async (req, res) => {
    try {
      const { key, value } = req.body || {};
      if (typeof key !== 'string' || typeof value !== 'string') {
        res.status(400).json({ error: 'Clé et valeur requises.' });
        return;
      }
      const entries = await setVaultEntry(
        req.params.repoId,
        parseVaultEnv(req.params.env),
        key,
        value
      );
      res.json({ entries });
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement refusé', 400);
    }
  });

  router.delete('/api/vault/:repoId/:env/:key', async (req, res) => {
    try {
      const entries = await deleteVaultEntry(
        req.params.repoId,
        parseVaultEnv(req.params.env),
        req.params.key
      );
      res.json({ entries });
    } catch (err) {
      sendSafeError(res, err, 'Suppression impossible', 400);
    }
  });

  router.post('/api/vault/:repoId/:env/:key/reveal', async (req, res) => {
    try {
      const revealed = await revealVaultEntry(
        req.params.repoId,
        parseVaultEnv(req.params.env),
        req.params.key
      );
      res.json(revealed);
    } catch (err) {
      sendSafeError(res, err, 'Variable introuvable', 404);
    }
  });

  router.post('/api/vault/:repoId/:env/materialize', async (req, res) => {
    try {
      const result = await materializeRuntimeEnvFile(
        req.params.repoId,
        parseVaultEnv(req.params.env)
      );
      res.json({
        ok: true,
        count: result.count,
        message: `${result.count} variable(s) injectée(s) pour le démarrage conteneur.`,
      });
    } catch (err) {
      sendSafeError(res, err, 'Génération .env échouée', 400);
    }
  });

  router.post('/api/vault/:repoId/scan-leaks', async (req, res) => {
    try {
      const scan = await scanRepoForLeakedSecrets(req.params.repoId);
      res.json(scan);
    } catch (err) {
      sendSafeError(res, err, 'Scan impossible', 400);
    }
  });

  // CI/CD & PR Previews
  router.get('/api/cicd/previews', async (req, res) => {
    try {
      const repoId = typeof req.query.repoId === 'string' ? req.query.repoId : undefined;
      const previews = await listPreviewEnvironments(repoId);
      res.json({ previews });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement previews', 500);
    }
  });

  router.post('/api/cicd/previews', async (req, res) => {
    try {
      const preview = await deployPreviewEnvironment({
        repoId: String(req.body?.repoId || ''),
        prNumber: Number(req.body?.prNumber || 0),
        branch: typeof req.body?.branch === 'string' ? req.body.branch : undefined,
        commitSha: typeof req.body?.commitSha === 'string' ? req.body.commitSha : undefined,
        nodeId: typeof req.body?.nodeId === 'string' ? req.body.nodeId : undefined,
        domainBase: typeof req.body?.domainBase === 'string' ? req.body.domainBase : undefined,
        proxyEngine:
          req.body?.proxyEngine === 'traefik' || req.body?.proxyEngine === 'nginx'
            ? req.body.proxyEngine
            : undefined,
      });
      res.status(201).json({ preview });
    } catch (err) {
      sendSafeError(res, err, 'Déploiement preview échoué', 400);
    }
  });

  router.post('/api/cicd/previews/:id/probe', async (req, res) => {
    try {
      const preview = await probePreviewEnvironment(req.params.id);
      res.json({ preview });
    } catch (err) {
      sendSafeError(res, err, 'Sonde preview impossible', 400);
    }
  });

  router.delete('/api/cicd/previews/:id', async (req, res) => {
    try {
      const result = await destroyPreviewEnvironment(req.params.id);
      res.json({ ok: true, ...result });
    } catch (err) {
      sendSafeError(res, err, 'Suppression preview impossible', 400);
    }
  });

  router.get('/api/cicd/:repoId/workflow', async (req, res) => {
    try {
      const state = await getRepoWorkflowState(req.params.repoId);
      res.json(state);
    } catch (err) {
      sendSafeError(res, err, 'Lecture workflow impossible', 400);
    }
  });

  router.post('/api/cicd/:repoId/workflow/generate', async (req, res) => {
    try {
      const result = await generateWorkflowForRepo({
        repoId: req.params.repoId,
        templateId: typeof req.body?.templateId === 'string' ? req.body.templateId : undefined,
        domain: typeof req.body?.domain === 'string' ? req.body.domain : undefined,
        port: req.body?.port ? Number(req.body.port) : undefined,
        healthPath: typeof req.body?.healthPath === 'string' ? req.body.healthPath : undefined,
        branch: typeof req.body?.branch === 'string' ? req.body.branch : undefined,
        commitAndPush: Boolean(req.body?.commitAndPush),
      });
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Génération workflow échouée', 400);
    }
  });

  router.get('/api/cicd/:repoId/actions/runs', async (req, res) => {
    try {
      const data = await listGithubWorkflowRuns(req.params.repoId);
      res.json(data);
    } catch (err) {
      sendSafeError(res, err, 'Lecture GitHub Actions impossible', 400);
    }
  });

  router.post('/api/cicd/:repoId/actions/dispatch', async (req, res) => {
    try {
      const workflowFile =
        typeof req.body?.workflowFile === 'string' ? req.body.workflowFile : 'ci-cd.yml';
      const ref = typeof req.body?.ref === 'string' ? req.body.ref : undefined;
      const result = await dispatchGithubWorkflow(req.params.repoId, workflowFile, ref);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Déclenchement workflow échoué', 400);
    }
  });

  // Phase 4: Backend <-> SecOps Collaboration Workflow, Security Gates, Waivers & Audit
  router.get('/api/secops/overview', async (_req, res) => {
    try {
      const overview = await getSecopsOverview();
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement gouvernance SecOps', 500);
    }
  });

  router.post('/api/secops/requests', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'operator';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const request = await createSecopsRequest({
        projectName: String(body.projectName || ''),
        domain: String(body.domain || ''),
        templateId: String(body.templateId || 'nestjs-node'),
        justification: typeof body.justification === 'string' ? body.justification : undefined,
        repoId: typeof body.repoId === 'string' ? body.repoId : undefined,
        pipelineId: typeof body.pipelineId === 'string' ? body.pipelineId : undefined,
        actor,
        actorRole,
      });
      res.status(201).json({ request });
    } catch (err) {
      sendSafeError(res, err, 'Création demande SecOps impossible', 400);
    }
  });

  router.post('/api/secops/requests/:id/transition', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'operator';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const targetState = String(body.targetState || '') as SecopsWorkflowState;
      if (!VALID_SECOPS_STATES.has(targetState)) {
        res.status(400).json({ error: 'État cible SecOps invalide.' });
        return;
      }
      const request = await transitionSecopsRequest({
        requestId: req.params.id,
        targetState,
        note: typeof body.note === 'string' ? body.note : undefined,
        rejectionReason: typeof body.rejectionReason === 'string' ? body.rejectionReason : undefined,
        repoId: typeof body.repoId === 'string' ? body.repoId : undefined,
        prNumber: body.prNumber ? Number(body.prNumber) : undefined,
        pipelineId: typeof body.pipelineId === 'string' ? body.pipelineId : undefined,
        actor,
        actorRole,
      });
      res.json({ request });
    } catch (err) {
      sendSafeError(res, err, 'Transition SecOps refusée', 400);
    }
  });

  router.post('/api/secops/scans', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'operator';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await recordSecurityScanForRepo({
        requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
        repoId: String(body.repoId || ''),
        source: String(body.source || 'github-actions'),
        criticalCount: Number(body.criticalCount || 0),
        highCount: Number(body.highCount || 0),
        secretLeaks: Number(body.secretLeaks || 0),
        codeqlPassed: body.codeqlPassed !== false,
        sbomGenerated: body.sbomGenerated !== false,
        actor,
        actorRole,
      });
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement scan impossible', 400);
    }
  });

  router.put('/api/secops/policy', requireSecOpsLead, async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'secops';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const policy = await updateSecopsPolicy({
        maxCritical: body.maxCritical !== undefined ? Number(body.maxCritical) : undefined,
        maxHigh: body.maxHigh !== undefined ? Number(body.maxHigh) : undefined,
        blockSecretLeak: typeof body.blockSecretLeak === 'boolean' ? body.blockSecretLeak : undefined,
        requireCodeql: typeof body.requireCodeql === 'boolean' ? body.requireCodeql : undefined,
        requireSbom: typeof body.requireSbom === 'boolean' ? body.requireSbom : undefined,
        actor,
        actorRole,
      });
      res.json({ policy });
    } catch (err) {
      sendSafeError(res, err, 'Mise à jour politique impossible', 400);
    }
  });

  router.post('/api/secops/waivers', requireSecOpsLead, async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'secops';
      const actorRole = normalizeActorRole(authReq.authRole);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rule = String(body.rule || '') as SecopsWaiverRule;
      if (!VALID_WAIVER_RULES.has(rule)) {
        res.status(400).json({ error: 'Règle de dérogation invalide.' });
        return;
      }
      const waiver = await createSecopsWaiver({
        repoId: String(body.repoId || '*'),
        rule,
        reason: String(body.reason || ''),
        expiresAt: String(body.expiresAt || ''),
        actor,
        actorRole,
      });
      res.status(201).json({ waiver });
    } catch (err) {
      sendSafeError(res, err, 'Création dérogation impossible', 400);
    }
  });

  router.delete('/api/secops/waivers/:id', requireSecOpsLead, async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const actor = authReq.authUser || 'secops';
      const actorRole = normalizeActorRole(authReq.authRole);
      const waiverId = typeof req.params.id === 'string' ? req.params.id : '';
      const waiver = await revokeSecopsWaiver({
        waiverId,
        actor,
        actorRole,
      });
      res.json({ waiver });
    } catch (err) {
      sendSafeError(res, err, 'Révocation dérogation impossible', 400);
    }
  });

  return router;
}
