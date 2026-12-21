import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';
import { sanitizeSecretText } from './githubClient.ts';

export type SecopsActorRole = 'secops-lead' | 'backend-dev' | 'frontend-dev' | 'cellule-lead';

export type SecopsWorkflowState =
  | 'requested'
  | 'secops-approved'
  | 'rejected'
  | 'provisioned'
  | 'pr-open'
  | 'scanned'
  | 'deploy-approved'
  | 'deployed'
  | 'monitored';

export type SecopsWaiverRule =
  | 'critical-vuln'
  | 'high-vuln'
  | 'secret-leak'
  | 'codeql-required'
  | 'sbom-required';

export interface SecopsSecurityPolicy {
  maxCritical: number;
  maxHigh: number;
  blockSecretLeak: boolean;
  requireCodeql: boolean;
  requireSbom: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface SecopsWaiverRecord {
  id: string;
  repoId: string;
  rule: SecopsWaiverRule;
  reason: string;
  approvedBy: string;
  expiresAt: string;
  createdAt: string;
  revokedAt?: string | null;
}

export interface SecopsScanSummary {
  source: string;
  criticalCount: number;
  highCount: number;
  secretLeaks: number;
  codeqlPassed: boolean;
  sbomGenerated: boolean;
  gatePassed: boolean;
  blockingReasons: string[];
  appliedWaivers: string[];
  recordedAt: string;
}

export interface SecopsProjectRequest {
  id: string;
  repoId: string | null;
  projectName: string;
  domain: string;
  templateId: string;
  requestedBy: string;
  state: SecopsWorkflowState;
  justification: string;
  rejectionReason?: string | null;
  prNumber?: number | null;
  pipelineId?: string | null;
  scanSummary: SecopsScanSummary | null;
  history: Array<{
    from: SecopsWorkflowState | null;
    to: SecopsWorkflowState;
    actor: string;
    actorRole: SecopsActorRole;
    note: string;
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface SecopsAuditEntry {
  id: string;
  category: 'secops' | 'pipeline' | 'github' | 'security' | 'deploy';
  action: string;
  actor: string;
  actorRole: string;
  target: string;
  status: 'ok' | 'warning' | 'error' | 'denied';
  detail: string;
  timestamp: string;
}

interface SecopsGovernanceStore {
  policy: SecopsSecurityPolicy;
  requests: SecopsProjectRequest[];
  waivers: SecopsWaiverRecord[];
}

export class SecopsForbiddenError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'SecopsForbiddenError';
  }
}

export class SecopsValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SecopsValidationError';
  }
}

const VALID_TRANSITIONS: Record<SecopsWorkflowState, SecopsWorkflowState[]> = {
  requested: ['secops-approved', 'rejected'],
  rejected: ['requested'],
  'secops-approved': ['provisioned', 'rejected'],
  provisioned: ['pr-open', 'scanned', 'deploy-approved'],
  'pr-open': ['scanned', 'deploy-approved', 'rejected'],
  scanned: ['deploy-approved', 'pr-open', 'rejected'],
  'deploy-approved': ['deployed', 'rejected'],
  deployed: ['monitored', 'pr-open'],
  monitored: ['pr-open', 'deployed'],
};

const SECOPS_LEAD_ONLY_TARGETS = new Set<SecopsWorkflowState>([
  'secops-approved',
  'rejected',
  'deploy-approved',
]);

function getInfraDir(): string {
  const root = process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
  return path.join(root, '_infra');
}

function getGovernanceFile(): string {
  return path.join(getInfraDir(), 'secops-governance.json');
}

function getAuditLogFile(): string {
  return path.join(getInfraDir(), 'audit-log.json');
}

function defaultPolicy(): SecopsSecurityPolicy {
  return {
    maxCritical: 0,
    maxHigh: 2,
    blockSecretLeak: true,
    requireCodeql: true,
    requireSbom: true,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system-baseline',
  };
}

async function readStore(): Promise<SecopsGovernanceStore> {
  const parsed = await safeReadJson<Partial<SecopsGovernanceStore>>(getGovernanceFile(), {});
  return {
    policy: parsed.policy || defaultPolicy(),
    requests: Array.isArray(parsed.requests) ? parsed.requests : [],
    waivers: Array.isArray(parsed.waivers) ? parsed.waivers : [],
  };
}

async function writeStore(store: SecopsGovernanceStore): Promise<void> {
  await withFileLock(getGovernanceFile(), async () => {
    await atomicWriteJson(getGovernanceFile(), store, { keepBackup: true });
  });
}

export async function appendAuditLog(
  entry: Omit<SecopsAuditEntry, 'id' | 'timestamp'>
): Promise<SecopsAuditEntry> {
  return withFileLock(getAuditLogFile(), async () => {
    const parsed = await safeReadJson<unknown>(getAuditLogFile(), []);
    const list: SecopsAuditEntry[] = Array.isArray(parsed) ? parsed : [];

    const record: SecopsAuditEntry = {
      id: `aud-${crypto.randomBytes(5).toString('hex')}`,
      category: entry.category,
      action: sanitizeSecretText(entry.action),
      actor: entry.actor || 'system',
      actorRole: entry.actorRole || 'system',
      target: sanitizeSecretText(entry.target),
      status: entry.status,
      detail: sanitizeSecretText(entry.detail),
      timestamp: new Date().toISOString(),
    };

    const next = [record, ...list].slice(0, 500);
    await atomicWriteJson(getAuditLogFile(), next, { keepBackup: true });
    return record;
  });
}

export async function listAuditLogs(limit = 100): Promise<SecopsAuditEntry[]> {
  try {
    const raw = await fs.readFile(getAuditLogFile(), 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, Math.min(500, Math.max(1, limit)));
  } catch {
    return [];
  }
}

function assertSecopsLead(role: SecopsActorRole, actionLabel: string): void {
  if (role !== 'secops-lead') {
    throw new SecopsForbiddenError(
      `Action refusée (HTTP 403) : le rôle "${role}" n'est pas autorisé à ${actionLabel}. Rôle "secops-lead" requis.`
    );
  }
}

export function normalizeActorRole(rawRole?: string): SecopsActorRole {
  if (rawRole === 'secops-lead') return 'secops-lead';
  if (rawRole === 'frontend-dev') return 'frontend-dev';
  if (rawRole === 'cellule-lead') return 'cellule-lead';
  return 'backend-dev';
}

export function evaluateSecurityGate(
  policy: SecopsSecurityPolicy,
  waivers: SecopsWaiverRecord[],
  repoId: string,
  scan: {
    criticalCount: number;
    highCount: number;
    secretLeaks: number;
    codeqlPassed: boolean;
    sbomGenerated: boolean;
  }
): {
  gatePassed: boolean;
  blockingReasons: string[];
  appliedWaivers: SecopsWaiverRecord[];
} {
  const nowMs = Date.now();
  const activeWaivers = waivers.filter((w) => {
    if (w.revokedAt) return false;
    if (w.repoId !== '*' && w.repoId !== repoId) return false;
    const exp = new Date(w.expiresAt).getTime();
    return Number.isFinite(exp) && exp > nowMs;
  });

  const findWaiver = (rule: SecopsWaiverRule) => activeWaivers.find((w) => w.rule === rule);
  const blockingReasons: string[] = [];
  const appliedWaivers: SecopsWaiverRecord[] = [];

  if (scan.criticalCount > policy.maxCritical) {
    const waiver = findWaiver('critical-vuln');
    if (waiver) appliedWaivers.push(waiver);
    else {
      blockingReasons.push(
        `Vulnérabilités critiques (${scan.criticalCount}) > seuil autorisé (${policy.maxCritical}).`
      );
    }
  }

  if (scan.highCount > policy.maxHigh) {
    const waiver = findWaiver('high-vuln');
    if (waiver) appliedWaivers.push(waiver);
    else {
      blockingReasons.push(
        `Vulnérabilités élevées (${scan.highCount}) > seuil autorisé (${policy.maxHigh}).`
      );
    }
  }

  if (policy.blockSecretLeak && scan.secretLeaks > 0) {
    const waiver = findWaiver('secret-leak');
    if (waiver) appliedWaivers.push(waiver);
    else {
      blockingReasons.push(
        `${scan.secretLeaks} fuite(s) potentielle(s) de secret détectée(s) par Gitleaks / audit coffre.`
      );
    }
  }

  if (policy.requireCodeql && !scan.codeqlPassed) {
    const waiver = findWaiver('codeql-required');
    if (waiver) appliedWaivers.push(waiver);
    else {
      blockingReasons.push('Analyse SAST CodeQL non validée ou en échec.');
    }
  }

  if (policy.requireSbom && !scan.sbomGenerated) {
    const waiver = findWaiver('sbom-required');
    if (waiver) appliedWaivers.push(waiver);
    else {
      blockingReasons.push('SBOM CycloneDX non généré.');
    }
  }

  return {
    gatePassed: blockingReasons.length === 0,
    blockingReasons,
    appliedWaivers,
  };
}

export async function getSecopsOverview(): Promise<{
  policy: SecopsSecurityPolicy;
  requests: SecopsProjectRequest[];
  waivers: SecopsWaiverRecord[];
  auditLogs: SecopsAuditEntry[];
}> {
  const [store, auditLogs] = await Promise.all([readStore(), listAuditLogs(100)]);
  return {
    policy: store.policy,
    requests: [...store.requests].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    waivers: [...store.waivers].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    auditLogs,
  };
}

export async function createSecopsRequest(input: {
  projectName: string;
  domain: string;
  templateId: string;
  justification?: string;
  repoId?: string | null;
  pipelineId?: string | null;
  actor: string;
  actorRole: SecopsActorRole;
}): Promise<SecopsProjectRequest> {
  const projectName = (input.projectName || '').trim();
  const domain = (input.domain || '').trim().toLowerCase();
  if (!projectName) throw new SecopsValidationError('Nom de projet requis.');
  if (!domain) throw new SecopsValidationError('Domaine requis.');

  const store = await readStore();
  const now = new Date().toISOString();

  const request: SecopsProjectRequest = {
    id: `sec-${crypto.randomBytes(4).toString('hex')}`,
    repoId: input.repoId || null,
    projectName,
    domain,
    templateId: input.templateId || 'nestjs-node',
    requestedBy: input.actor || 'backend-dev',
    state: 'requested',
    justification: (input.justification || 'Provisionnement applicatif standard').trim(),
    rejectionReason: null,
    prNumber: null,
    pipelineId: input.pipelineId || null,
    scanSummary: null,
    history: [
      {
        from: null,
        to: 'requested',
        actor: input.actor || 'backend-dev',
        actorRole: input.actorRole,
        note: 'Demande de provisionnement ouverte.',
        timestamp: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  store.requests.unshift(request);
  await writeStore(store);
  await appendAuditLog({
    category: 'secops',
    action: 'create_request',
    actor: input.actor,
    actorRole: input.actorRole,
    target: `${projectName} (${domain})`,
    status: 'ok',
    detail: `Demande ${request.id} créée (état: requested).`,
  });
  return request;
}

export async function transitionSecopsRequest(input: {
  requestId: string;
  targetState: SecopsWorkflowState;
  note?: string;
  rejectionReason?: string;
  repoId?: string;
  prNumber?: number;
  pipelineId?: string;
  actor: string;
  actorRole: SecopsActorRole;
}): Promise<SecopsProjectRequest> {
  const store = await readStore();
  const idx = store.requests.findIndex((r) => r.id === input.requestId);
  if (idx === -1) {
    throw new SecopsValidationError('Demande SecOps introuvable.');
  }

  const reqItem = store.requests[idx];
  const allowedNext = VALID_TRANSITIONS[reqItem.state] || [];
  if (!allowedNext.includes(input.targetState)) {
    throw new SecopsValidationError(
      `Transition invalide : "${reqItem.state}" → "${input.targetState}" (autorisés : ${allowedNext.join(', ') || 'aucun'}).`
    );
  }

  if (SECOPS_LEAD_ONLY_TARGETS.has(input.targetState)) {
    try {
      assertSecopsLead(input.actorRole, `passer la demande à l'état "${input.targetState}"`);
    } catch (err) {
      await appendAuditLog({
        category: 'secops',
        action: `transition_${input.targetState}_denied`,
        actor: input.actor,
        actorRole: input.actorRole,
        target: reqItem.id,
        status: 'denied',
        detail: err instanceof Error ? err.message : 'Accès refusé',
      });
      throw err;
    }
  }

  if (input.targetState === 'rejected' && !(input.rejectionReason || input.note || '').trim()) {
    throw new SecopsValidationError('Un motif de rejet explicite est requis.');
  }

  if (input.targetState === 'deploy-approved' && reqItem.scanSummary) {
    const evalRes = evaluateSecurityGate(
      store.policy,
      store.waivers,
      reqItem.repoId || reqItem.id,
      reqItem.scanSummary
    );
    if (!evalRes.gatePassed) {
      throw new SecopsValidationError(
        `Approbation déploiement bloquée par la politique SecOps : ${evalRes.blockingReasons.join(' ')}`
      );
    }
  }

  const now = new Date().toISOString();
  const prevState = reqItem.state;
  reqItem.state = input.targetState;
  if (input.repoId) reqItem.repoId = input.repoId;
  if (input.prNumber) reqItem.prNumber = input.prNumber;
  if (input.pipelineId) reqItem.pipelineId = input.pipelineId;
  if (input.targetState === 'rejected') {
    reqItem.rejectionReason = (input.rejectionReason || input.note || '').trim();
  }
  reqItem.updatedAt = now;
  reqItem.history.push({
    from: prevState,
    to: input.targetState,
    actor: input.actor,
    actorRole: input.actorRole,
    note: (input.note || input.rejectionReason || `Passage à ${input.targetState}`).trim(),
    timestamp: now,
  });

  store.requests[idx] = reqItem;
  await writeStore(store);

  await appendAuditLog({
    category: 'secops',
    action: `transition_${input.targetState}`,
    actor: input.actor,
    actorRole: input.actorRole,
    target: `${reqItem.projectName} (${reqItem.id})`,
    status: input.targetState === 'rejected' ? 'warning' : 'ok',
    detail: `État ${prevState} → ${input.targetState} (${reqItem.history[reqItem.history.length - 1]?.note})`,
  });

  return reqItem;
}

export async function recordSecurityScanForRepo(input: {
  requestId?: string;
  repoId: string;
  source: string;
  criticalCount: number;
  highCount: number;
  secretLeaks: number;
  codeqlPassed: boolean;
  sbomGenerated: boolean;
  actor: string;
  actorRole: SecopsActorRole;
}): Promise<{ request: SecopsProjectRequest | null; scanSummary: SecopsScanSummary }> {
  const store = await readStore();
  const evalRes = evaluateSecurityGate(store.policy, store.waivers, input.repoId, input);
  const now = new Date().toISOString();

  const scanSummary: SecopsScanSummary = {
    source: input.source,
    criticalCount: Math.max(0, Number(input.criticalCount) || 0),
    highCount: Math.max(0, Number(input.highCount) || 0),
    secretLeaks: Math.max(0, Number(input.secretLeaks) || 0),
    codeqlPassed: Boolean(input.codeqlPassed),
    sbomGenerated: Boolean(input.sbomGenerated),
    gatePassed: evalRes.gatePassed,
    blockingReasons: evalRes.blockingReasons,
    appliedWaivers: evalRes.appliedWaivers.map((w) => `${w.rule} (${w.id})`),
    recordedAt: now,
  };

  let target =
    (input.requestId ? store.requests.find((r) => r.id === input.requestId) : undefined) ||
    store.requests.find((r) => r.repoId === input.repoId);

  if (target) {
    target.scanSummary = scanSummary;
    target.updatedAt = now;
    if (['provisioned', 'pr-open'].includes(target.state)) {
      const prev = target.state;
      target.state = 'scanned';
      target.history.push({
        from: prev,
        to: 'scanned',
        actor: input.actor,
        actorRole: input.actorRole,
        note: scanSummary.gatePassed
          ? `Scan CI validé (${input.source}) : conforme à la politique SecOps.`
          : `Scan CI (${input.source}) bloquant : ${scanSummary.blockingReasons.join(' ')}`,
        timestamp: now,
      });
    }
    await writeStore(store);
  }

  await appendAuditLog({
    category: 'security',
    action: 'record_ci_scan',
    actor: input.actor,
    actorRole: input.actorRole,
    target: input.repoId,
    status: scanSummary.gatePassed ? 'ok' : 'warning',
    detail: `Scan ${input.source} : Critiques=${scanSummary.criticalCount}, Élevées=${scanSummary.highCount}, Secrets=${scanSummary.secretLeaks}, CodeQL=${scanSummary.codeqlPassed}, SBOM=${scanSummary.sbomGenerated}. Gate=${scanSummary.gatePassed ? 'PASS' : 'BLOCKED'}`,
  });

  return { request: target || null, scanSummary };
}

export async function updateSecopsPolicy(input: {
  maxCritical?: number;
  maxHigh?: number;
  blockSecretLeak?: boolean;
  requireCodeql?: boolean;
  requireSbom?: boolean;
  actor: string;
  actorRole: SecopsActorRole;
}): Promise<SecopsSecurityPolicy> {
  try {
    assertSecopsLead(input.actorRole, 'modifier la politique et les seuils SecOps');
  } catch (err) {
    await appendAuditLog({
      category: 'security',
      action: 'update_policy_denied',
      actor: input.actor,
      actorRole: input.actorRole,
      target: 'secops-policy',
      status: 'denied',
      detail: err instanceof Error ? err.message : 'Accès refusé',
    });
    throw err;
  }

  const store = await readStore();
  store.policy = {
    maxCritical:
      input.maxCritical !== undefined ? Math.max(0, Math.trunc(Number(input.maxCritical))) : store.policy.maxCritical,
    maxHigh:
      input.maxHigh !== undefined ? Math.max(0, Math.trunc(Number(input.maxHigh))) : store.policy.maxHigh,
    blockSecretLeak: input.blockSecretLeak ?? store.policy.blockSecretLeak,
    requireCodeql: input.requireCodeql ?? store.policy.requireCodeql,
    requireSbom: input.requireSbom ?? store.policy.requireSbom,
    updatedAt: new Date().toISOString(),
    updatedBy: input.actor,
  };
  await writeStore(store);
  await appendAuditLog({
    category: 'security',
    action: 'update_policy',
    actor: input.actor,
    actorRole: input.actorRole,
    target: 'secops-policy',
    status: 'ok',
    detail: `Seuils mis à jour : Critique<=${store.policy.maxCritical}, Élevée<=${store.policy.maxHigh}, CodeQL=${store.policy.requireCodeql}, SBOM=${store.policy.requireSbom}.`,
  });
  return store.policy;
}

export async function createSecopsWaiver(input: {
  repoId: string;
  rule: SecopsWaiverRule;
  reason: string;
  expiresAt: string;
  actor: string;
  actorRole: SecopsActorRole;
}): Promise<SecopsWaiverRecord> {
  try {
    assertSecopsLead(input.actorRole, 'accorder une dérogation de sécurité');
  } catch (err) {
    await appendAuditLog({
      category: 'security',
      action: 'create_waiver_denied',
      actor: input.actor,
      actorRole: input.actorRole,
      target: input.repoId || '*',
      status: 'denied',
      detail: err instanceof Error ? err.message : 'Accès refusé',
    });
    throw err;
  }

  const reason = (input.reason || '').trim();
  if (reason.length < 8) {
    throw new SecopsValidationError('Justification de dérogation requise (8 caractères minimum).');
  }
  const expDate = new Date(input.expiresAt);
  if (!Number.isFinite(expDate.getTime()) || expDate.getTime() <= Date.now()) {
    throw new SecopsValidationError("Date d'expiration future valide requise (format ISO).");
  }

  const store = await readStore();
  const waiver: SecopsWaiverRecord = {
    id: `waiv-${crypto.randomBytes(4).toString('hex')}`,
    repoId: (input.repoId || '*').trim(),
    rule: input.rule,
    reason,
    approvedBy: input.actor,
    expiresAt: expDate.toISOString(),
    createdAt: new Date().toISOString(),
    revokedAt: null,
  };
  store.waivers.unshift(waiver);
  await writeStore(store);

  await appendAuditLog({
    category: 'security',
    action: 'create_waiver',
    actor: input.actor,
    actorRole: input.actorRole,
    target: waiver.repoId,
    status: 'warning',
    detail: `Dérogation ${waiver.id} (${waiver.rule}) accordée jusqu'au ${waiver.expiresAt} : ${reason}`,
  });

  return waiver;
}

export async function revokeSecopsWaiver(input: {
  waiverId: string;
  actor: string;
  actorRole: SecopsActorRole;
}): Promise<SecopsWaiverRecord> {
  assertSecopsLead(input.actorRole, 'révoquer une dérogation de sécurité');
  const store = await readStore();
  const item = store.waivers.find((w) => w.id === input.waiverId);
  if (!item) throw new SecopsValidationError('Dérogation introuvable.');
  item.revokedAt = new Date().toISOString();
  await writeStore(store);
  await appendAuditLog({
    category: 'security',
    action: 'revoke_waiver',
    actor: input.actor,
    actorRole: input.actorRole,
    target: item.id,
    status: 'ok',
    detail: `Dérogation ${item.id} (${item.rule}) révoquée.`,
  });
  return item;
}
