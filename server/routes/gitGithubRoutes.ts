import express from 'express';
import { runPreDeployBackupsForRepo } from '../backupService.ts';
import { listDeployments, removeProjectCompletely } from '../deployPlatformService.ts';
import { attachEnvironmentsToRepos, ensureRepoEnvironmentInstances } from '../repoEnvInstancesService.ts';
import { createRepository } from '../repositoryFactory.ts';
import {
  addRepo,
  bidirectionalSync,
  completeBranchSetup,
  fetchRepo,
  getGithubConfigStatus,
  getRepoDiff,
  getRepoInternalContext,
  getRepoStatus,
  getSafeRepoCreationDefaults,
  getSyncLogs,
  linkRepoToGithub,
  listAccessibleGithubOrgRepos,
  listRepoFiles,
  listReposWithStatus,
  parseGithubOwnerRepo,
  pullFromGithub,
  pushToGithub,
  readRepoFile,
  removeDefaultGithubOrg,
  removeGithubAppConfiguration,
  removeGlobalGithubPat,
  resolveConflict,
  rollbackToSnapshot,
  saveDefaultGithubOrg,
  saveGithubAppConfiguration,
  saveGlobalGithubPat,
  simulateGithubRemoteCommit,
  updateRepoPolicy,
  verifyGithubConnection,
  writeRepoFile,
} from '../gitService.ts';
import { sanitizeSecretText } from '../githubClient.ts';
import {
  canCreateRepoOfKind,
  canDeleteRepoOfKind,
  DEFAULT_PROJECT_ID,
  getEffectiveRepoKind,
  getProjectDetail,
  listProjects,
  resolveRepoKind,
} from '../projectService.ts';
import {
  buildRepoQuickstart,
  listCreationTemplatesForRole,
  type RepoCreationProgressEvent,
} from '../repoQuickstartService.ts';
import {
  getScaffoldDiff,
  repairScaffoldViaPr,
  ScaffoldRepairForbiddenError,
} from '../scaffoldRepairService.ts';
import { type AuthRequest, requireSecOpsLead, sendSafeError } from './middleware.ts';

export function createGitGithubRouter(): express.Router {
  const router = express.Router();

  router.get('/api/repos', async (_req, res) => {
    try {
      const [repos, deployments] = await Promise.all([
        listReposWithStatus(),
        listDeployments().catch(() => []),
      ]);
      const enriched = await attachEnvironmentsToRepos(repos, deployments);
      res.json({ repos: enriched });
    } catch (err) {
      sendSafeError(res, err, 'Erreur serveur', 500);
    }
  });

  async function prepareRepoCreationPayload(
    authReq: AuthRequest,
    rawBody: unknown
  ): Promise<{
    payload: Parameters<typeof createRepository>[0];
    kind: 'backend' | 'frontend';
  }> {
    const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
    const isLead = authReq.authRole === 'secops-lead';
    const rawMode =
      body.mode === 'github' || body.mode === 'github-create' || body.mode === 'sandbox'
        ? body.mode
        : body.createSandbox
          ? 'sandbox'
          : 'sandbox';

    const kind = resolveRepoKind({
      kind: typeof body.kind === 'string' ? body.kind : undefined,
      templateId: typeof body.templateId === 'string' ? body.templateId : undefined,
    });
    if (!canCreateRepoOfKind(authReq.authRole, kind)) {
      const err = new Error(
        `Permission refusée : votre rôle (${authReq.authRole || 'inconnu'}) ne peut pas créer un dépôt ${kind}.`
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim()
        ? body.projectId.trim()
        : DEFAULT_PROJECT_ID;
    if (projectId !== DEFAULT_PROJECT_ID) {
      await getProjectDetail(projectId);
    }

    // For non-lead developers, allow creating private repos in the default org AND importing
    // existing repos belonging to the default org, while never accepting caller-supplied tokens,
    // org overrides, or public visibility flags.
    const defaults = await getSafeRepoCreationDefaults();
    if (!isLead && (rawMode === 'github-create' || rawMode === 'github') && !defaults.githubReady) {
      throw new Error(
        'La connexion GitHub n’est pas encore activée par le Responsable SecOps.'
      );
    }

    const effectiveMode = rawMode;
    const rawRemoteUrl = typeof body.remoteUrl === 'string' ? body.remoteUrl.trim() : '';
    let safeRemoteUrl: string | undefined = undefined;

    if (effectiveMode === 'github') {
      const ownerRepo = parseGithubOwnerRepo(rawRemoteUrl);
      if (!ownerRepo) {
        throw new Error(
          'URL ou identifiant GitHub invalide (attendu : organisation/depot ou https://github.com/organisation/depot).'
        );
      }
      if (!isLead && defaults.defaultOrg) {
        const owner = ownerRepo.split('/')[0] || '';
        if (owner.toLowerCase() !== defaults.defaultOrg.toLowerCase()) {
          const err = new Error(
            `Permission refusée : vous pouvez uniquement importer des dépôts de l’organisation @${defaults.defaultOrg}.`
          ) as Error & { statusCode?: number };
          err.statusCode = 403;
          throw err;
        }
      }
      safeRemoteUrl = ownerRepo;
    }

    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const rawGithubName = typeof body.githubRepoName === 'string' ? body.githubRepoName.trim() : '';

    return {
      kind,
      payload: {
        mode: effectiveMode,
        name: rawName || rawGithubName || undefined,
        remoteUrl: effectiveMode === 'github' ? safeRemoteUrl : undefined,
        githubRepoName:
          effectiveMode === 'github-create' ? rawGithubName || rawName || undefined : undefined,
        description:
          typeof body.description === 'string' ? body.description.trim() || undefined : undefined,
        privateRepo: isLead ? body.privateRepo !== false : true,
        org: isLead
          ? typeof body.org === 'string'
            ? body.org.trim() || undefined
            : undefined
          : defaults.defaultOrg || undefined,
        branch: typeof body.branch === 'string' ? body.branch.trim() || undefined : undefined,
        token: isLead && typeof body.token === 'string' ? body.token.trim() || undefined : undefined,
        templateId:
          effectiveMode !== 'github' && typeof body.templateId === 'string' && body.templateId.trim()
            ? body.templateId.trim()
            : undefined,
        projectId,
        kind,
        domain: typeof body.domain === 'string' ? body.domain.trim() || undefined : undefined,
        skipInitialPush: isLead ? Boolean(body.skipInitialPush) : false,
      },
    };
  }

  // Read-only catalog of GitHub organization repositories accessible via server credentials.
  // Available to ALL authenticated roles (secops-lead, backend-dev, frontend-dev).
  router.get('/api/repos/org-catalog', async (req, res) => {
    const authReq = req as AuthRequest;
    const isLead = authReq.authRole === 'secops-lead';
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const orgOverride =
        isLead && typeof req.query.org === 'string' && req.query.org.trim()
          ? req.query.org.trim()
          : undefined;
      const [catalog, projects] = await Promise.all([
        listAccessibleGithubOrgRepos({ query: q, orgOverride }),
        listProjects().catch(() => []),
      ]);
      const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
      const repos = catalog.repos.map((r) => ({
        ...r,
        existingProjectName: r.existingProjectId ? projectNameById.get(r.existingProjectId) : undefined,
      }));
      res.json({
        githubReady: catalog.githubReady,
        org: catalog.org,
        source: catalog.source,
        repos,
      });
    } catch (err) {
      sendSafeError(res, err, 'Impossible de charger les dépôts de l’organisation GitHub', 400);
    }
  });

  router.get('/api/repos/creation-defaults', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const defaults = await getSafeRepoCreationDefaults();
      const allowedKind =
        authReq.authRole === 'backend-dev'
          ? 'backend'
          : authReq.authRole === 'frontend-dev'
            ? 'frontend'
            : 'all';
      res.json({
        githubReady: defaults.githubReady,
        defaultOrg: defaults.defaultOrg,
        allowedKind,
        defaultProjectId: DEFAULT_PROJECT_ID,
        templates: listCreationTemplatesForRole(authReq.authRole),
      });
    } catch (err) {
      sendSafeError(res, err, 'Impossible de charger les options de création', 500);
    }
  });

  router.post('/api/repos/create-stream', async (req, res) => {
    const authReq = req as AuthRequest;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: RepoCreationProgressEvent) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      sendEvent({
        step: 'validate',
        status: 'running',
        label: 'Vérification des droits et des paramètres',
      });
      const { payload } = await prepareRepoCreationPayload(authReq, req.body);
      sendEvent({
        step: 'validate',
        status: 'completed',
        label: 'Paramètres validés',
        detail:
          payload.mode === 'github-create'
            ? `Dépôt privé · ${payload.org ? `Org ${payload.org}` : 'Compte par défaut'}`
            : payload.mode === 'github'
              ? `Import depuis GitHub · ${payload.remoteUrl}`
              : `Mode ${payload.mode}`,
      });

      const repo = await createRepository({
        ...payload,
        onProgress: sendEvent,
      });
      const environments = await ensureRepoEnvironmentInstances(repo.repo).catch(() => undefined);
      const enrichedRepo = environments ? { ...repo, environments } : repo;
      const quickstart = buildRepoQuickstart(repo);
      sendEvent({
        step: 'done',
        status: 'completed',
        label: 'Dépôt prêt à cloner',
        repo: enrichedRepo,
        quickstart,
      });
    } catch (err) {
      const msg = sanitizeSecretText(
        err instanceof Error ? err.message : 'Impossible de créer le dépôt'
      );
      sendEvent({
        step: 'done',
        status: 'failed',
        label: 'Échec de la création',
        error: msg,
      });
    } finally {
      res.end();
    }
  });

  router.post('/api/repos', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const { payload } = await prepareRepoCreationPayload(authReq, req.body);
      const repo = await createRepository(payload);
      const environments = await ensureRepoEnvironmentInstances(repo.repo).catch(() => undefined);
      const enrichedRepo = environments ? { ...repo, environments } : repo;
      const quickstart = buildRepoQuickstart(repo);
      res.status(201).json({ repo: enrichedRepo, quickstart });
    } catch (err) {
      const statusCode =
        err && typeof err === 'object' && 'statusCode' in err && Number((err as { statusCode?: number }).statusCode) === 403
          ? 403
          : 400;
      sendSafeError(res, err, 'Impossible d’ajouter le dépôt', statusCode);
    }
  });

  router.get('/api/repos/github-status', async (_req, res) => {
    try {
      const status = await getGithubConfigStatus();
      res.json(status);
    } catch (err) {
      sendSafeError(res, err, 'Erreur statut GitHub', 500);
    }
  });

  router.post('/api/repos/github-verify', async (req, res) => {
    try {
      const result = await verifyGithubConnection(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({
        valid: false,
        message: sanitizeSecretText(err instanceof Error ? err.message : 'Erreur vérification GitHub'),
      });
    }
  });

  router.put('/api/repos/github-app', requireSecOpsLead, async (req, res) => {
    try {
      const { appId, installationId, privateKeyPem, webhookSecret } = req.body || {};
      const report = await saveGithubAppConfiguration({
        appId: String(appId || ''),
        installationId: String(installationId || ''),
        privateKeyPem: String(privateKeyPem || ''),
        webhookSecret: typeof webhookSecret === 'string' ? webhookSecret : undefined,
      });
      res.json(report);
    } catch (err) {
      sendSafeError(res, err, 'Configuration GitHub App impossible', 400);
    }
  });

  router.delete('/api/repos/github-app', requireSecOpsLead, async (_req, res) => {
    try {
      await removeGithubAppConfiguration();
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression GitHub App impossible', 400);
    }
  });

  router.put('/api/repos/github-pat', requireSecOpsLead, async (req, res) => {
    try {
      const token = String(req.body?.token || '');
      const report = await saveGlobalGithubPat(token);
      res.json(report);
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement PAT chiffré impossible', 400);
    }
  });

  router.delete('/api/repos/github-pat', requireSecOpsLead, async (_req, res) => {
    try {
      await removeGlobalGithubPat();
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression PAT impossible', 400);
    }
  });

  router.put('/api/repos/github-org', requireSecOpsLead, async (req, res) => {
    try {
      const org = String(req.body?.org || '');
      const result = await saveDefaultGithubOrg(org);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement organisation impossible', 400);
    }
  });

  router.delete('/api/repos/github-org', requireSecOpsLead, async (_req, res) => {
    try {
      await removeDefaultGithubOrg();
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression organisation impossible', 400);
    }
  });

  router.post('/api/repos/:id/link-github', async (req, res) => {
    try {
      const result = await linkRepoToGithub(req.params.id, req.body || {});
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Publication GitHub impossible', 400);
    }
  });

  router.delete('/api/repos/:id', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      let repoKind: 'backend' | 'frontend' | null = null;
      try {
        const ctx = await getRepoInternalContext(req.params.id);
        repoKind = getEffectiveRepoKind(ctx.repo);
      } catch {
        repoKind = null;
      }
      if (repoKind && !canDeleteRepoOfKind(authReq.authRole, repoKind)) {
        res.status(403).json({
          error: `Permission refusée : votre rôle (${authReq.authRole || 'inconnu'}) ne peut pas supprimer un dépôt ${repoKind}.`,
        });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await removeProjectCompletely(req.params.id, {
        purgeDeployments: body.purgeDeployments !== false,
        stopContainers: body.stopContainers !== false,
        purgeBackupsAndVault: body.purgeBackupsAndVault !== false && body.purgeVault !== false,
        deleteGithubRemote: Boolean(body.deleteGithubRemote),
        githubToken: typeof body.githubToken === 'string' ? body.githubToken : undefined,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      sendSafeError(res, err, 'Erreur de suppression', 400);
    }
  });

  router.get('/api/repos/:id/status', async (req, res) => {
    try {
      const detail = await getRepoStatus(req.params.id);
      res.json(detail);
    } catch (err) {
      sendSafeError(res, err, 'Dépôt introuvable', 404);
    }
  });

  router.get('/api/repos/:id/diff', async (req, res) => {
    try {
      const file = typeof req.query.file === 'string' ? req.query.file : undefined;
      const diff = await getRepoDiff(req.params.id, file);
      res.json({ diff });
    } catch (err) {
      sendSafeError(res, err, 'Erreur diff', 400);
    }
  });

  router.get('/api/repos/:id/files', async (req, res) => {
    try {
      const files = await listRepoFiles(req.params.id);
      res.json({ files });
    } catch (err) {
      sendSafeError(res, err, 'Erreur lecture fichiers', 400);
    }
  });

  router.get('/api/repos/:id/file', async (req, res) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      const content = await readRepoFile(req.params.id, filePath);
      res.json({ path: filePath, content });
    } catch (err) {
      sendSafeError(res, err, 'Fichier introuvable', 400);
    }
  });

  router.post('/api/repos/:id/files', async (req, res) => {
    try {
      const { path: filePath, content } = req.body || {};
      if (typeof filePath !== 'string' || typeof content !== 'string') {
        res.status(400).json({ error: 'Chemin et contenu requis.' });
        return;
      }
      const status = await writeRepoFile(req.params.id, filePath, content);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur écriture fichier', 400);
    }
  });

  router.get('/api/repos/:id/scaffold-diff', async (req, res) => {
    try {
      const templateId = typeof req.query.templateId === 'string' ? req.query.templateId : undefined;
      const report = await getScaffoldDiff(req.params.id, templateId);
      res.json(report);
    } catch (err) {
      sendSafeError(res, err, 'Analyse du scaffolding impossible', 400);
    }
  });

  router.post('/api/repos/:id/scaffold-repair', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await repairScaffoldViaPr(req.params.id, {
        actor: authReq.authUser || 'operator',
        actorRole: authReq.authRole,
        explicitTemplateId: typeof body.templateId === 'string' ? body.templateId : undefined,
        requestedBaseBranch: typeof body.baseBranch === 'string' ? body.baseBranch : undefined,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof ScaffoldRepairForbiddenError) {
        res.status(403).json({ error: sanitizeSecretText(err.message) });
        return;
      }
      sendSafeError(res, err, 'Réparation du scaffolding impossible', 400);
    }
  });

  router.post('/api/repos/:id/complete-branches', async (req, res) => {
    try {
      const status = await completeBranchSetup(req.params.id);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Finalisation des branches impossible', 400);
    }
  });

  router.post('/api/repos/:id/fetch', async (req, res) => {
    try {
      const status = await fetchRepo(req.params.id);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur git fetch', 400);
    }
  });

  router.post('/api/repos/:id/pull', async (req, res) => {
    try {
      await runPreDeployBackupsForRepo(req.params.id);
      const result = await pullFromGithub(req.params.id);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur git pull', 400);
    }
  });

  router.post('/api/repos/:id/push', async (req, res) => {
    try {
      const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
      const result = await pushToGithub(req.params.id, commitMessage);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur git push', 400);
    }
  });

  router.post('/api/repos/:id/sync', async (req, res) => {
    try {
      await runPreDeployBackupsForRepo(req.params.id);
      const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
      const result = await bidirectionalSync(req.params.id, commitMessage);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur synchronisation', 400);
    }
  });

  router.post('/api/repos/:id/conflicts/resolve', async (req, res) => {
    try {
      const { filePath, resolution } = req.body || {};
      if (typeof filePath !== 'string' || (resolution !== 'ours' && resolution !== 'theirs')) {
        res.status(400).json({ error: 'Paramètres de résolution invalides.' });
        return;
      }
      const status = await resolveConflict(req.params.id, filePath, resolution);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur résolution conflit', 400);
    }
  });

  router.post('/api/repos/:id/rollback', async (req, res) => {
    try {
      const { tagName } = req.body || {};
      if (typeof tagName !== 'string') {
        res.status(400).json({ error: 'Tag de snapshot requis.' });
        return;
      }
      const status = await rollbackToSnapshot(req.params.id, tagName);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur rollback', 400);
    }
  });

  router.patch('/api/repos/:id/policy', async (req, res) => {
    try {
      const status = await updateRepoPolicy(req.params.id, req.body || {});
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur mise à jour stratégie', 400);
    }
  });

  router.post('/api/repos/:id/simulate-github-commit', async (req, res) => {
    try {
      const { fileName, content, commitMessage } = req.body || {};
      const status = await simulateGithubRemoteCommit(
        req.params.id,
        typeof fileName === 'string' ? fileName : 'README.md',
        typeof content === 'string' ? content : '',
        typeof commitMessage === 'string' ? commitMessage : 'feat(github): mise à jour distante'
      );
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur simulation distante', 400);
    }
  });

  router.get('/api/logs', (_req, res) => {
    res.json({ logs: getSyncLogs() });
  });

  return router;
}
