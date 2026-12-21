import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Braces,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Download,
  FileJson,
  GitCompareArrows,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { ConfirmDialog } from './ConfirmDialog';
import { StackLogoSvg } from './StackLogoSvg';
import { TechTerm, TechText, useLanguage } from '../i18n/language';
import type {
  ApiTestResponse,
  BackendEndpointStatus,
  FrontendHubEndpoint,
  FrontendHubOverview,
  FrontendIntegrationStatus,
  HttpMethod,
  OperatorRole,
  RepoStatusDetail,
  SyncNoteStatus,
  SyncNoteType,
} from '../types';

interface FrontendSyncHubViewProps {
  repos: RepoStatusDetail[];
  activeRepoId: string;
  userRole: OperatorRole;
  currentUsername?: string;
  realtimeTick?: number;
  onSelectRepo: (repoId: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type HubSubTab = 'endpoints' | 'models' | 'tester' | 'requests';
type SnippetLang = 'fetch' | 'axios' | 'react' | 'curl' | 'mock';

const METHOD_BADGE: Record<HttpMethod, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  POST: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  PUT: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  PATCH: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30',
};

const BACKEND_STATUS_META: Record<
  BackendEndpointStatus,
  { fr: string; ar: string; cls: string }
> = {
  ready: {
    fr: 'Prêt',
    ar: 'جاهز',
    cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  draft: {
    fr: 'Brouillon',
    ar: 'مسودة',
    cls: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30',
  },
  breaking: {
    fr: 'Breaking',
    ar: 'تغيير جذري',
    cls: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/40',
  },
  deprecated: {
    fr: 'Obsolète',
    ar: 'ملغى',
    cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
};

const FRONTEND_STATUS_META: Record<
  FrontendIntegrationStatus,
  { fr: string; ar: string; cls: string }
> = {
  todo: {
    fr: 'À intégrer',
    ar: 'قيد الانتظار',
    cls: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/25',
  },
  'in-progress': {
    fr: 'En cours',
    ar: 'جاري الدمج',
    cls: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  },
  integrated: {
    fr: 'Intégré UI',
    ar: 'مدمج',
    cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  blocked: {
    fr: 'Bloqué',
    ar: 'متوقف',
    cls: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30',
  },
};

const NOTE_TYPE_LABELS: Record<SyncNoteType, { fr: string; ar: string }> = {
  'missing-endpoint': { fr: 'Endpoint manquant', ar: 'نقطة نهاية مفقودة' },
  'field-change': { fr: 'Champ à modifier', ar: 'تعديل حقل' },
  'bug-response': { fr: 'Réponse / Bug', ar: 'خطأ في الاستجابة' },
  'cors-auth': { fr: 'CORS / Auth', ar: 'CORS / مصادقة' },
  question: { fr: 'Question', ar: 'سؤال' },
};

function buildMockPayload(ep: FrontendHubEndpoint): string {
  if (ep.responseExample) return ep.responseExample;
  const tag = ep.tag.toLowerCase();
  if (ep.method === 'DELETE') {
    return JSON.stringify({ ok: true, deletedId: 'demo-001' }, null, 2);
  }
  if (ep.method === 'GET' && !ep.pathParams?.length) {
    return JSON.stringify(
      {
        items: [
          { id: '1', label: `Exemple ${tag} 1`, status: 'active', updatedAt: new Date().toISOString() },
          { id: '2', label: `Exemple ${tag} 2`, status: 'pending', updatedAt: new Date().toISOString() },
        ],
        total: 2,
      },
      null,
      2
    );
  }
  return JSON.stringify(
    {
      id: 'demo-001',
      resource: tag,
      status: 'ok',
      updatedAt: new Date().toISOString(),
    },
    null,
    2
  );
}

function buildSnippet(
  lang: SnippetLang,
  ep: FrontendHubEndpoint,
  baseUrl: string
): string {
  const safePath = ep.path
    .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, '${$1}')
    .replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, '${$1}');
  const hasBody = ep.method === 'POST' || ep.method === 'PUT' || ep.method === 'PATCH';
  const bodyStr = ep.requestExample || '{\n  "name": "exemple"\n}';

  if (lang === 'mock') {
    return buildMockPayload(ep);
  }

  if (lang === 'curl') {
    const auth = ep.authRequired ? ` \\\n  -H "Authorization: Bearer <TOKEN>"` : '';
    const data = hasBody ? ` \\\n  -H "Content-Type: application/json" \\\n  -d '${bodyStr.replace(/\n\s*/g, ' ')}'` : '';
    return `curl -X ${ep.method} "${baseUrl}${ep.path}"${auth}${data}`;
  }

  if (lang === 'axios') {
    const authHeader = ep.authRequired ? `Authorization: \`Bearer \${token}\`, ` : '';
    if (hasBody) {
      return `import axios from 'axios';\n\nconst { data } = await axios.${ep.method.toLowerCase()}(\n  \`${baseUrl}${safePath}\`,\n  ${bodyStr.replace(/\n/g, '\n  ')},\n  { headers: { ${authHeader}'Content-Type': 'application/json' } }\n);\nconsole.log(data);`;
    }
    return `import axios from 'axios';\n\nconst { data } = await axios.${ep.method.toLowerCase()}(\n  \`${baseUrl}${safePath}\`,\n  { headers: { ${authHeader}} }\n);\nconsole.log(data);`;
  }

  if (lang === 'react') {
    const hookName = ep.tag.replace(/[^a-zA-Z0-9]/g, '') || 'Resource';
    if (ep.method === 'GET') {
      return `import { useEffect, useState } from 'react';\n\nexport function use${hookName}(${(ep.pathParams || []).map((p) => `${p}: string`).join(', ')}) {\n  const [data, setData] = useState<unknown>(null);\n  const [loading, setLoading] = useState(true);\n  const [error, setError] = useState<string | null>(null);\n\n  useEffect(() => {\n    fetch(\`${baseUrl}${safePath}\`${ep.authRequired ? `, { headers: { Authorization: \`Bearer \${token}\` } }` : ''})\n      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(\`HTTP \${r.status}\`))))\n      .then(setData)\n      .catch((e) => setError(String(e.message || e)))\n      .finally(() => setLoading(false));\n  }, [${(ep.pathParams || []).join(', ')}]);\n\n  return { data, loading, error };\n}`;
    }
    return `async function submit${hookName}(payload: unknown) {\n  const res = await fetch(\`${baseUrl}${safePath}\`, {\n    method: '${ep.method}',\n    headers: {\n      'Content-Type': 'application/json',${ep.authRequired ? "\n      Authorization: `Bearer ${token}`," : ''}\n    },${hasBody ? '\n    body: JSON.stringify(payload),' : ''}\n  });\n  if (!res.ok) throw new Error(\`HTTP \${res.status}\`);\n  return res.json();\n}`;
  }

  // fetch (default)
  const headersLines = [
    ...(hasBody ? [`    'Content-Type': 'application/json',`] : []),
    ...(ep.authRequired ? [`    Authorization: \`Bearer \${token}\`,`] : []),
  ];
  return `const res = await fetch(\`${baseUrl}${safePath}\`, {\n  method: '${ep.method}',${
    headersLines.length > 0 ? `\n  headers: {\n${headersLines.join('\n')}\n  },` : ''
  }${hasBody ? `\n  body: JSON.stringify(${bodyStr.replace(/\n/g, '\n  ')}),` : ''}\n});\nif (!res.ok) throw new Error(\`HTTP \${res.status}\`);\nconst data = await res.json();`;
}

export function FrontendSyncHubView({
  repos,
  activeRepoId,
  userRole,
  currentUsername,
  realtimeTick = 0,
  onSelectRepo,
  onNotify,
}: FrontendSyncHubViewProps) {
  const { lang } = useLanguage();
  const isAr = lang === 'ar';
  const canEditBackend = userRole === 'secops-lead' || userRole === 'backend-dev';

  const selectedRepoId = activeRepoId || repos[0]?.repo.id || '';
  const selectedRepo = useMemo(
    () => repos.find((r) => r.repo.id === selectedRepoId) || null,
    [repos, selectedRepoId]
  );

  const [hub, setHub] = useState<FrontendHubOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<
    | { kind: 'endpoint'; ep: FrontendHubEndpoint }
    | { kind: 'note'; noteId: string; title: string }
    | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [subTab, setSubTab] = useState<HubSubTab>('endpoints');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<'ALL' | HttpMethod>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | FrontendIntegrationStatus>('all');
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>('');
  const [snippetLang, setSnippetLang] = useState<SnippetLang>('fetch');

  // Frontend integration editor state
  const [feStatusDraft, setFeStatusDraft] = useState<FrontendIntegrationStatus>('todo');
  const [feScreenDraft, setFeScreenDraft] = useState('');
  const [feNoteDraft, setFeNoteDraft] = useState('');
  const [savingIntegration, setSavingIntegration] = useState(false);

  // Backend add-endpoint modal/drawer inline
  const [showAddEndpoint, setShowAddEndpoint] = useState(false);
  const [newMethod, setNewMethod] = useState<HttpMethod>('GET');
  const [newPath, setNewPath] = useState('/api/v1/');
  const [newSummary, setNewSummary] = useState('');
  const [newTag, setNewTag] = useState('');
  const [newAuth, setNewAuth] = useState(true);
  const [newStatus, setNewStatus] = useState<BackendEndpointStatus>('draft');
  const [newReqEx, setNewReqEx] = useState('');
  const [newRespEx, setNewRespEx] = useState('');
  const [savingEndpoint, setSavingEndpoint] = useState(false);

  // Snapshot publish state
  const [showSnapshotForm, setShowSnapshotForm] = useState(false);
  const [snapshotVersion, setSnapshotVersion] = useState('v1.0.0');
  const [snapshotNote, setSnapshotNote] = useState('');
  const [publishingSnapshot, setPublishingSnapshot] = useState(false);

  // Live API Tester state
  const [testMethod, setTestMethod] = useState<HttpMethod>('GET');
  const [testUrl, setTestUrl] = useState('');
  const [testToken, setTestToken] = useState('');
  const [testBody, setTestBody] = useState('');
  const [testResult, setTestResult] = useState<ApiTestResponse | null>(null);
  const [testing, setTesting] = useState(false);

  // Sync notes state
  const [noteType, setNoteType] = useState<SyncNoteType>('missing-endpoint');
  const [notePriority, setNotePriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteMessage, setNoteMessage] = useState('');
  const [noteEndpointRef, setNoteEndpointRef] = useState('');
  const [submittingNote, setSubmittingNote] = useState(false);
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});

  const loadHub = useCallback(async () => {
    if (!selectedRepoId) {
      setHub(null);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.getFrontendHubOverview(selectedRepoId);
      setHub(data);
      setSelectedEndpointId((prev) =>
        prev && data.endpoints.some((e) => e.id === prev) ? prev : data.endpoints[0]?.id || ''
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : isAr ? 'تعذّر تحميل مركز API' : 'Erreur chargement du Frontend Hub';
      setLoadError(msg);
      onNotify(msg, true);
    } finally {
      setLoading(false);
    }
  }, [isAr, onNotify, selectedRepoId]);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  useEffect(() => {
    if (realtimeTick > 0) {
      void loadHub();
    }
  }, [loadHub, realtimeTick]);

  const baseUrl =
    hub?.liveBaseUrl || `http://localhost:${hub?.detectedPort || 3000}`;

  const selectedEndpoint = useMemo(
    () => hub?.endpoints.find((e) => e.id === selectedEndpointId) || null,
    [hub, selectedEndpointId]
  );

  useEffect(() => {
    if (!selectedEndpoint) return;
    setFeStatusDraft(selectedEndpoint.frontendStatus);
    setFeScreenDraft(selectedEndpoint.frontendScreen || '');
    setFeNoteDraft(selectedEndpoint.frontendNote || '');
    setTestMethod(selectedEndpoint.method);
    setTestUrl(`${baseUrl}${selectedEndpoint.path}`);
    setTestBody(selectedEndpoint.requestExample || '');
  }, [baseUrl, selectedEndpoint]);

  const filteredEndpoints = useMemo(() => {
    if (!hub) return [];
    const q = search.trim().toLowerCase();
    return hub.endpoints.filter((ep) => {
      if (methodFilter !== 'ALL' && ep.method !== methodFilter) return false;
      if (statusFilter !== 'all' && ep.frontendStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        ep.path.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.tag.toLowerCase().includes(q) ||
        (ep.frontendScreen || '').toLowerCase().includes(q)
      );
    });
  }, [hub, search, methodFilter, statusFilter]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      onNotify(isAr ? 'تم النسخ بنجاح.' : 'Copié dans le presse-papiers.');
    } catch {
      onNotify(isAr ? 'تعذر النسخ.' : 'Impossible de copier.', true);
    }
  };

  const handleSaveIntegration = async () => {
    if (!hub || !selectedEndpoint) return;
    setSavingIntegration(true);
    try {
      const next = await api.updateFrontendHubIntegration(hub.repoId, selectedEndpoint.id, {
        frontendStatus: feStatusDraft,
        frontendScreen: feScreenDraft,
        frontendNote: feNoteDraft,
      });
      setHub(next);
      onNotify(
        isAr ? 'تم تحديث حالة الدمج للواجهة.' : 'Avancement d’intégration UI synchronisé avec le backend.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur mise à jour', true);
    } finally {
      setSavingIntegration(false);
    }
  };

  const handleBackendStatusChange = async (
    ep: FrontendHubEndpoint,
    status: BackendEndpointStatus
  ) => {
    if (!hub) return;
    try {
      const next = await api.updateFrontendHubEndpointMeta(hub.repoId, ep.id, {
        backendStatus: status,
      });
      setHub(next);
      onNotify(`Statut backend de ${ep.method} ${ep.path} → ${status}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour refusée', true);
    }
  };

  const handleCreateEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hub) return;
    setSavingEndpoint(true);
    try {
      const next = await api.upsertFrontendHubEndpoint(hub.repoId, {
        method: newMethod,
        path: newPath,
        summary: newSummary || undefined,
        tag: newTag || undefined,
        authRequired: newAuth,
        backendStatus: newStatus,
        requestExample: newReqEx || undefined,
        responseExample: newRespEx || undefined,
      });
      setHub(next);
      setShowAddEndpoint(false);
      setNewPath('/api/v1/');
      setNewSummary('');
      setNewReqEx('');
      setNewRespEx('');
      onNotify('Endpoint ajouté et partagé avec l’équipe Frontend.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création impossible', true);
    } finally {
      setSavingEndpoint(false);
    }
  };

  const handleDeleteManualEndpoint = async (ep: FrontendHubEndpoint) => {
    if (!hub) return;
    try {
      const next = await api.deleteFrontendHubEndpoint(hub.repoId, ep.id);
      setHub(next);
      onNotify(`Endpoint ${ep.method} ${ep.path} supprimé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  const handlePublishSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hub) return;
    setPublishingSnapshot(true);
    try {
      const next = await api.publishFrontendHubSnapshot(hub.repoId, {
        version: snapshotVersion.trim(),
        note: snapshotNote.trim() || undefined,
      });
      setHub(next);
      setShowSnapshotForm(false);
      setSnapshotNote('');
      onNotify(`Version de contrat ${snapshotVersion.trim()} publiée pour le Frontend.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Publication impossible', true);
    } finally {
      setPublishingSnapshot(false);
    }
  };

  const handleExport = async (format: 'openapi' | 'typescript' | 'postman' | 'env') => {
    if (!hub) return;
    try {
      await api.downloadFrontendHubExport(hub.repoId, format);
      onNotify(`Export ${format.toUpperCase()} téléchargé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export impossible', true);
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setTestResult(null);
    try {
      const headers: Record<string, string> = {};
      if (testMethod !== 'GET' && testMethod !== 'DELETE') {
        headers['Content-Type'] = 'application/json';
      }
      if (testToken.trim()) {
        headers.Authorization = testToken.startsWith('Bearer ')
          ? testToken.trim()
          : `Bearer ${testToken.trim()}`;
      }
      const res = await api.runApiTest({
        url: testUrl.trim(),
        method: testMethod,
        headers,
        body: testBody || undefined,
      });
      setTestResult(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test API impossible', true);
    } finally {
      setTesting(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hub) return;
    setSubmittingNote(true);
    try {
      const res = await api.createFrontendHubNote(hub.repoId, {
        type: noteType,
        priority: notePriority,
        title: noteTitle,
        message: noteMessage,
        endpointRef: noteEndpointRef || null,
      });
      setHub((prev) =>
        prev
          ? {
              ...prev,
              notes: [res.note, ...prev.notes],
              stats: { ...prev.stats, openNotesCount: prev.stats.openNotesCount + 1 },
            }
          : prev
      );
      setNoteTitle('');
      setNoteMessage('');
      setNoteEndpointRef('');
      onNotify(
        isAr ? 'تم إرسال الطلب إلى فريق Backend.' : 'Demande envoyée et synchronisée avec l’équipe Backend.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Envoi impossible', true);
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleUpdateNoteStatus = async (noteId: string, status: SyncNoteStatus) => {
    if (!hub) return;
    try {
      const res = await api.updateFrontendHubNote(hub.repoId, noteId, {
        status,
        resolutionNote: resolutionDrafts[noteId] || undefined,
      });
      setHub((prev) => {
        if (!prev) return prev;
        const nextNotes = prev.notes.map((n) => (n.id === noteId ? res.note : n));
        return {
          ...prev,
          notes: nextNotes,
          stats: {
            ...prev.stats,
            openNotesCount: nextNotes.filter((n) => n.status !== 'resolved').length,
          },
        };
      });
      onNotify('Statut de la demande mis à jour.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour impossible', true);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!hub) return;
    try {
      await api.deleteFrontendHubNote(hub.repoId, noteId);
      setHub((prev) => {
        if (!prev) return prev;
        const nextNotes = prev.notes.filter((n) => n.id !== noteId);
        return {
          ...prev,
          notes: nextNotes,
          stats: {
            ...prev.stats,
            openNotesCount: nextNotes.filter((n) => n.status !== 'resolved').length,
          },
        };
      });
      onNotify('Demande supprimée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression refusée', true);
    }
  };

  if (repos.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-10 text-center space-y-3">
        <ArrowLeftRight className="w-8 h-8 text-violet-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          {isAr ? 'لا توجد مشاريع بعد' : 'Aucun projet disponible'}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          {isAr
            ? 'بمجرد نشر المطور Backend لمشروع، ستظهر نقاط النهاية والنماذج هنا تلقائياً.'
            : 'Dès qu’un développeur Backend crée ou synchronise un projet, tous ses endpoints, modèles et contrats API apparaîtront ici automatiquement.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Project Sync Banner */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-violet-200/80 dark:border-violet-900/60 bg-violet-50/70 dark:bg-violet-950/35 flex items-center justify-center shrink-0">
              {selectedRepo ? (
                <StackLogoSvg
                  id={
                    selectedRepo.repo.templateId ||
                    (selectedRepo.repo.kind === 'frontend' ? 'react-vite' : 'nestjs-node')
                  }
                  className="w-6 h-6"
                />
              ) : (
                <ArrowLeftRight className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              )}
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="inline-flex items-center gap-1 font-medium text-violet-700 dark:text-violet-300">
                  <ArrowLeftRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                  {isAr ? 'مزامنة Backend ↔ Frontend' : 'Sync Backend ↔ Frontend'}
                </span>
                {hub && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300">
                      {hub.detectedFramework}
                    </span>
                  </>
                )}
                {hub?.drift.latestVersion && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-cyan-700 dark:text-cyan-300 tabular-nums">
                      <GitCompareArrows className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {hub.drift.latestVersion}
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                {isAr ? 'مركز واجهات API والتزامن' : 'Frontend Hub & Contrats API'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'استخرج كل نقاط النهاية والنماذج تلقائياً، اختبرها، وشارك حالة الدمج مباشرة مع فريق Backend.'
                  : 'Récupérez automatiquement tous les endpoints, modèles TypeScript, exemples JSON et variables publiques — et synchronisez votre avancement UI avec le Backend.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedRepoId}
              onChange={(e) => onSelectRepo(e.target.value)}
              aria-label="Projet actif"
              className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            >
              {repos.map((r) => (
                <option key={r.repo.id} value={r.repo.id}>
                  {r.repo.name} ({r.currentBranch})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadHub()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {isAr ? 'فحص' : 'Rescanner'}
            </button>
            {canEditBackend && (
              <button
                type="button"
                onClick={() => setShowSnapshotForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {isAr ? 'نشر نسخة العقد' : 'Publier une version API'}
              </button>
            )}
          </div>
        </div>

        {loadError && (
          <div className="rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 fade-in">
            <div className="flex items-start gap-2.5 text-xs text-red-800 dark:text-red-200 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <div className="min-w-0">
                <div className="font-semibold">
                  {isAr ? 'تعذّر تحليل عقد API لهذا المشروع' : "Impossible d'analyser le contrat API"}
                </div>
                <p className="text-[11px] opacity-90 break-words">{loadError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadHub()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#0C121D] text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {isAr ? 'إعادة المحاولة' : 'Réessayer'}
            </button>
          </div>
        )}

        {/* Publish Contract Snapshot Drawer (Backend/SecOps) */}
        {showSnapshotForm && canEditBackend && (
          <form
            onSubmit={handlePublishSnapshot}
            className="p-4 rounded-lg border border-cyan-500/30 bg-cyan-50/40 dark:bg-cyan-950/20 flex flex-wrap items-end gap-3"
          >
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Version contrat
              </label>
              <input
                type="text"
                required
                value={snapshotVersion}
                onChange={(e) => setSnapshotVersion(e.target.value)}
                placeholder="v1.2.0"
                className="w-32 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
              />
            </div>
            <div className="flex-1 min-w-[200px] space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Note pour le Frontend (optionnel)
              </label>
              <input
                type="text"
                value={snapshotNote}
                onChange={(e) => setSnapshotNote(e.target.value)}
                placeholder="ex: Ajout pagination sur /api/dossiers et champ avatarUrl"
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
              />
            </div>
            <button
              type="submit"
              disabled={publishingSnapshot}
              className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer disabled:opacity-50"
            >
              {publishingSnapshot ? 'Publication...' : 'Figer & notifier'}
            </button>
          </form>
        )}

        {/* Base URL + Export Actions */}
        {hub && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/70 dark:border-slate-800/80">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Base URL :</span>
              <button
                type="button"
                onClick={() => void copyText('baseUrl', baseUrl)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-cyan-700 dark:text-cyan-300 hover:border-cyan-500/40 cursor-pointer"
              >
                <TechTerm mono>{baseUrl}</TechTerm>
                {copiedKey === 'baseUrl' ? (
                  <Check className="w-3 h-3 text-emerald-500" />
                ) : (
                  <ClipboardCopy className="w-3 h-3 opacity-70" />
                )}
              </button>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                  hub.corsDetected
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                }`}
              >
                {hub.corsDetected ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <AlertTriangle className="w-3 h-3" />
                )}
                {hub.corsDetected ? 'CORS détecté' : 'CORS non détecté'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'typescript', label: 'Client TS' },
                  { id: 'openapi', label: 'OpenAPI' },
                  { id: 'postman', label: 'Postman' },
                  { id: 'env', label: '.env.local' },
                ] as const
              ).map((exp) => (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => void handleExport(exp.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Download className="w-3 h-3 text-violet-500" />
                  {exp.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* KPI Bar */}
        {hub && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Endpoints</div>
              <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {hub.stats.totalEndpoints}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Prêts (Backend)</div>
              <div className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {hub.stats.readyCount}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Intégrés UI</div>
              <div className="text-lg font-bold tabular-nums text-violet-600 dark:text-violet-400">
                {hub.stats.integratedCount}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Demandes API</div>
              <div className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {hub.stats.openNotesCount}
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Synchro UI</span>
                <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-400">
                  {hub.stats.progressPercent}%
                </span>
              </div>
              <div className="mt-2 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-violet-500 transition-all duration-300"
                  style={{ width: `${hub.stats.progressPercent}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Contract Drift Banner */}
        {hub && hub.drift.hasPublishedSnapshot && !hub.drift.inSync && (
          <div className="p-3.5 rounded-lg border border-amber-500/35 bg-amber-50/70 dark:bg-amber-950/25 flex flex-wrap items-start justify-between gap-2 text-xs">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  Changements détectés depuis la version {hub.drift.latestVersion} :
                </span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-mono text-amber-900 dark:text-amber-200">
                {hub.drift.added.length > 0 && (
                  <span className="text-emerald-700 dark:text-emerald-300">
                    +{hub.drift.added.length} nouveau(x)
                  </span>
                )}
                {hub.drift.removed.length > 0 && (
                  <span className="text-red-700 dark:text-red-300">
                    -{hub.drift.removed.length} supprimé(s) (breaking!)
                  </span>
                )}
                {hub.drift.statusChanged.length > 0 && (
                  <span>{hub.drift.statusChanged.length} statut(s) modifié(s)</span>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
        {(
          [
            {
              key: 'endpoints',
              label: isAr ? 'نقاط النهاية' : `Endpoints & Sync (${hub?.stats.totalEndpoints ?? 0})`,
              icon: Layers,
            },
            {
              key: 'models',
              label: isAr ? 'النماذج والمتغيرات' : `Modèles TS & Env (${hub?.models.length ?? 0})`,
              icon: Braces,
            },
            {
              key: 'tester',
              label: isAr ? 'مختبر API' : 'Testeur Live & Mock',
              icon: Play,
            },
            {
              key: 'requests',
              label: isAr ? 'طلبات الفريق' : `Demandes d’API (${hub?.stats.openNotesCount ?? 0})`,
              icon: MessageSquare,
            },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab 1: Endpoints & Snippets */}
      {subTab === 'endpoints' && hub && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: Filter + List */}
          <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher route, tag, écran..."
                  className="w-full ps-8 pe-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                />
              </div>
              {canEditBackend && (
                <button
                  type="button"
                  onClick={() => setShowAddEndpoint((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Endpoint
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethodFilter(m)}
                  className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded border cursor-pointer ${
                    methodFilter === m
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {m}
                </button>
              ))}
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | FrontendIntegrationStatus)
                }
                aria-label="Filtrer par intégration UI"
                className="ms-auto px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              >
                <option value="all">UI : Tous</option>
                <option value="todo">À intégrer</option>
                <option value="in-progress">En cours</option>
                <option value="integrated">Intégré UI</option>
                <option value="blocked">Bloqué</option>
              </select>
            </div>

            {/* Add manual endpoint form (Backend / SecOps) */}
            {showAddEndpoint && canEditBackend && (
              <form
                onSubmit={handleCreateEndpoint}
                className="p-3.5 rounded-lg border border-violet-500/30 bg-violet-50/40 dark:bg-violet-950/20 space-y-2.5"
              >
                <div className="text-xs font-semibold text-violet-700 dark:text-violet-300">
                  Documenter un endpoint (Contract-First)
                </div>
                <div className="flex gap-2">
                  <select
                    value={newMethod}
                    onChange={(e) => setNewMethod(e.target.value as HttpMethod)}
                    className="px-2 py-1.5 text-xs font-mono font-bold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                  >
                    {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={newPath}
                    onChange={(e) => setNewPath(e.target.value)}
                    placeholder="/api/v1/dossiers"
                    className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newSummary}
                    onChange={(e) => setNewSummary(e.target.value)}
                    placeholder="Description courte..."
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      placeholder="Module (ex: Auth)"
                      className="flex-1 px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                    />
                    <select
                      value={newStatus}
                      onChange={(e) => setNewStatus(e.target.value as BackendEndpointStatus)}
                      className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                    >
                      <option value="draft">Brouillon</option>
                      <option value="ready">Prêt</option>
                      <option value="breaking">Breaking</option>
                      <option value="deprecated">Obsolète</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <textarea
                    rows={2}
                    value={newReqEx}
                    onChange={(e) => setNewReqEx(e.target.value)}
                    placeholder='Exemple Request JSON...'
                    className="px-2.5 py-1.5 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                  />
                  <textarea
                    rows={2}
                    value={newRespEx}
                    onChange={(e) => setNewRespEx(e.target.value)}
                    placeholder='Exemple Response JSON...'
                    className="px-2.5 py-1.5 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F]"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAuth}
                      onChange={(e) => setNewAuth(e.target.checked)}
                    />
                    Authentification requise (Bearer)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddEndpoint(false)}
                      className="px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      disabled={savingEndpoint}
                      className="px-3 py-1 text-xs font-semibold rounded bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                    >
                      {savingEndpoint ? 'Enregistrement...' : 'Enregistrer'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            <div className="space-y-1.5 max-h-[540px] overflow-y-auto pe-1">
              {filteredEndpoints.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  Aucun endpoint détecté pour ce filtre.
                </div>
              ) : (
                filteredEndpoints.map((ep) => {
                  const selected = ep.id === selectedEndpointId;
                  const bMeta = BACKEND_STATUS_META[ep.backendStatus];
                  const fMeta = FRONTEND_STATUS_META[ep.frontendStatus];
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => setSelectedEndpointId(ep.id)}
                      className={`w-full text-start p-3 rounded-lg border transition-colors cursor-pointer space-y-1.5 ${
                        selected
                          ? 'border-cyan-500/50 bg-cyan-50/70 dark:bg-cyan-950/30'
                          : 'border-slate-200/80 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded border shrink-0 ${METHOD_BADGE[ep.method]}`}
                        >
                          {ep.method}
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ep.path}
                        </span>
                        {ep.authRequired && (
                          <Lock className="w-3 h-3 text-amber-500 shrink-0 ms-auto" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400 truncate max-w-[210px]">
                          {ep.summary}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${bMeta.cls}`}>
                            BE: {isAr ? bMeta.ar : bMeta.fr}
                          </span>
                          <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${fMeta.cls}`}>
                            FE: {isAr ? fMeta.ar : fMeta.fr}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Right: Endpoint Inspector + Snippets + Sync Controls */}
          <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
            {!selectedEndpoint ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Sélectionnez un endpoint à gauche pour voir le code prêt à copier, les mocks JSON et le suivi d’intégration.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded border ${METHOD_BADGE[selectedEndpoint.method]}`}
                      >
                        {selectedEndpoint.method}
                      </span>
                      <code className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 break-all">
                        {selectedEndpoint.path}
                      </code>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedEndpoint.summary}
                      {selectedEndpoint.sourceFile && (
                        <span className="ms-2 font-mono text-[10px] opacity-80">
                          · {selectedEndpoint.sourceFile}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSubTab('tester')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Tester
                    </button>
                    {canEditBackend && selectedEndpoint.source === 'manual' && (
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ kind: 'endpoint', ep: selectedEndpoint })}
                        aria-label={isAr ? 'حذف نقطة النهاية' : 'Supprimer endpoint'}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Backend status toggle (Backend/SecOps) */}
                {canEditBackend && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Statut Backend :
                    </span>
                    {(['draft', 'ready', 'breaking', 'deprecated'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => void handleBackendStatusChange(selectedEndpoint, st)}
                        className={`px-2 py-0.5 text-[10px] font-semibold rounded border cursor-pointer ${
                          selectedEndpoint.backendStatus === st
                            ? BACKEND_STATUS_META[st].cls + ' ring-1 ring-current'
                            : 'border-slate-200 dark:border-slate-800 text-slate-500'
                        }`}
                      >
                        {BACKEND_STATUS_META[st].fr}
                      </button>
                    ))}
                  </div>
                )}

                {/* Code Snippet Generator */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800">
                      {(
                        [
                          { id: 'fetch', label: 'fetch' },
                          { id: 'axios', label: 'axios' },
                          { id: 'react', label: 'React' },
                          { id: 'curl', label: 'cURL' },
                          { id: 'mock', label: 'Mock JSON' },
                        ] as const
                      ).map((sl) => (
                        <button
                          key={sl.id}
                          type="button"
                          onClick={() => setSnippetLang(sl.id)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                            snippetLang === sl.id
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {sl.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          `snip-${selectedEndpoint.id}-${snippetLang}`,
                          buildSnippet(snippetLang, selectedEndpoint, baseUrl)
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedKey === `snip-${selectedEndpoint.id}-${snippetLang}` ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <ClipboardCopy className="w-3 h-3" />
                      )}
                      Copier
                    </button>
                  </div>
                  <pre className="p-3.5 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 text-[11px] font-mono overflow-x-auto max-h-60 leading-relaxed">
                    {buildSnippet(snippetLang, selectedEndpoint, baseUrl)}
                  </pre>
                </div>

                {/* Frontend Integration Progress Tracker */}
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <Code2 className="w-3.5 h-3.5 text-violet-500" />
                    {isAr ? 'تتبع الدمج في الواجهة الأمامية' : 'Suivi d’intégration Frontend (synchronisé)'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={feStatusDraft}
                      onChange={(e) =>
                        setFeStatusDraft(e.target.value as FrontendIntegrationStatus)
                      }
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    >
                      <option value="todo">À intégrer</option>
                      <option value="in-progress">En cours d’intégration</option>
                      <option value="integrated">Intégré UI ✓</option>
                      <option value="blocked">Bloqué (attente backend)</option>
                    </select>
                    <input
                      type="text"
                      value={feScreenDraft}
                      onChange={(e) => setFeScreenDraft(e.target.value)}
                      placeholder="Écran / composant (ex: LoginPage.tsx)"
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={feNoteDraft}
                      onChange={(e) => setFeNoteDraft(e.target.value)}
                      placeholder="Note courte pour l’équipe backend..."
                      className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    />
                    <button
                      type="button"
                      disabled={savingIntegration}
                      onClick={() => void handleSaveIntegration()}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {savingIntegration ? '...' : 'Mettre à jour'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* Sub-Tab 2: Models / DTOs & Public Env */}
      {subTab === 'models' && hub && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Braces className="w-4 h-4 text-cyan-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Interfaces TypeScript, DTOs &amp; Modèles détectés
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void handleExport('typescript')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Télécharger apiClient.ts
              </button>
            </div>
            {hub.models.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun modèle DTO / Interface exporté détecté automatiquement dans ce dépôt.
              </div>
            ) : (
              <div className="space-y-3 max-h-[540px] overflow-y-auto pe-1">
                {hub.models.map((m) => (
                  <div
                    key={`${m.sourceFile}-${m.name}`}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] overflow-hidden"
                  >
                    <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                          {m.name}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 truncate">
                          {m.sourceFile}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(`model-${m.name}`, m.snippet)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 hover:text-cyan-500 cursor-pointer shrink-0"
                      >
                        <ClipboardCopy className="w-3 h-3" />
                        Copier
                      </button>
                    </div>
                    <pre className="p-3 text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
                      {m.snippet}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Variables publiques (.env.example)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void handleExport('env')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FileJson className="w-3 h-3 text-emerald-500" />
                .env.local
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Seul <code className="font-mono">.env.example</code> est lu : les secrets backend réels ne sont jamais exposés au Frontend.
            </p>
            {hub.envHints.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun fichier <code className="font-mono">.env.example</code> trouvé dans ce dépôt.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {hub.envHints.map((h) => (
                  <div key={h.key} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {h.key}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {h.valuePreview}
                      </div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border shrink-0 ${
                        h.isSensitiveMasked
                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                          : h.scope === 'public-frontend'
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25'
                      }`}
                    >
                      {h.isSensitiveMasked
                        ? 'Masqué'
                        : h.scope === 'public-frontend'
                        ? 'Public UI'
                        : h.scope}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Sub-Tab 3: Live API Tester & Mock */}
      {subTab === 'tester' && hub && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Testeur HTTP Sécurisé &amp; Prévisualisation Mock
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Testez les URLs publiques ou déployées du projet sans quitter la console.
              </p>
            </div>
            {selectedEndpoint && (
              <button
                type="button"
                onClick={() => void copyText('mock-preview', buildMockPayload(selectedEndpoint))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg border border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300 cursor-pointer"
              >
                <ClipboardCopy className="w-3 h-3" />
                Copier Mock JSON
              </button>
            )}
          </div>

          <form onSubmit={handleRunTest} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <select
                value={testMethod}
                onChange={(e) => setTestMethod(e.target.value as HttpMethod)}
                className="px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              >
                {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="url"
                required
                value={testUrl}
                onChange={(e) => setTestUrl(e.target.value)}
                placeholder="https://api.votre-projet.dz/api/health"
                className="flex-1 min-w-[220px] px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              />
              <button
                type="submit"
                disabled={testing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {testing ? 'Envoi...' : 'Envoyer'}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Bearer Token (optionnel)
                </label>
                <input
                  type="password"
                  value={testToken}
                  onChange={(e) => setTestToken(e.target.value)}
                  placeholder="eyJhbGciOi..."
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Body JSON (POST / PUT / PATCH)
                </label>
                <textarea
                  rows={2}
                  value={testBody}
                  onChange={(e) => setTestBody(e.target.value)}
                  placeholder='{ "name": "test" }'
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                />
              </div>
            </div>
          </form>

          {testResult && (
            <div className="space-y-2">
              <div className="flex items-center gap-3 text-xs font-mono">
                <span
                  className={`px-2 py-0.5 rounded font-bold ${
                    testResult.ok
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-red-500/15 text-red-600 dark:text-red-400'
                  }`}
                >
                  HTTP {testResult.status} {testResult.statusText}
                </span>
                <span className="text-slate-500">{testResult.latencyMs} ms</span>
                <span className="text-slate-500">{testResult.sizeBytes} o</span>
              </div>
              <pre className="p-3.5 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 text-[11px] font-mono overflow-x-auto max-h-72">
                {testResult.body || '(réponse vide)'}
              </pre>
            </div>
          )}
        </section>
      )}

      {/* Sub-Tab 4: Collaboration Notes / API Requests */}
      {subTab === 'requests' && hub && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Signaler un besoin Backend ↔ Frontend
            </h3>
            <form onSubmit={handleCreateNote} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={noteType}
                  onChange={(e) => setNoteType(e.target.value as SyncNoteType)}
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                >
                  {(Object.keys(NOTE_TYPE_LABELS) as SyncNoteType[]).map((k) => (
                    <option key={k} value={k}>
                      {isAr ? NOTE_TYPE_LABELS[k].ar : NOTE_TYPE_LABELS[k].fr}
                    </option>
                  ))}
                </select>
                <select
                  value={notePriority}
                  onChange={(e) =>
                    setNotePriority(e.target.value as 'low' | 'medium' | 'high')
                  }
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                >
                  <option value="low">Priorité basse</option>
                  <option value="medium">Priorité moyenne</option>
                  <option value="high">Priorité haute</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="ex: Ajouter le champ avatarUrl sur GET /api/me"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              />
              <input
                type="text"
                value={noteEndpointRef}
                onChange={(e) => setNoteEndpointRef(e.target.value)}
                placeholder="Endpoint concerné (optionnel, ex: GET /api/v1/users)"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              />
              <textarea
                rows={3}
                required
                value={noteMessage}
                onChange={(e) => setNoteMessage(e.target.value)}
                placeholder="Décrivez précisément le format JSON attendu ou le blocage..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              />
              <button
                type="submit"
                disabled={submittingNote}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {submittingNote ? 'Envoi...' : 'Publier la demande'}
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Fil de synchronisation ({hub.notes.length})
            </h3>
            {hub.notes.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucune demande ouverte — Backend et Frontend sont alignés.
              </div>
            ) : (
              <div className="space-y-3">
                {hub.notes.map((n) => {
                  const canDelete =
                    userRole === 'secops-lead' ||
                    n.authorUsername.toLowerCase() === (currentUsername || '').toLowerCase();
                  return (
                    <div
                      key={n.id}
                      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#06090F] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                            <span className="px-2 py-0.5 rounded bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/25">
                              {isAr ? NOTE_TYPE_LABELS[n.type].ar : NOTE_TYPE_LABELS[n.type].fr}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                n.status === 'resolved'
                                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                  : n.status === 'in-progress'
                                  ? 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/30'
                                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                              }`}
                            >
                              {n.status === 'resolved'
                                ? 'Résolu'
                                : n.status === 'in-progress'
                                ? 'En cours'
                                : 'Ouvert'}
                            </span>
                            {n.endpointRef && (
                              <span className="font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                {n.endpointRef}
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {n.title}
                          </div>
                        </div>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setConfirmTarget({ kind: 'note', noteId: n.id, title: n.title })}
                            aria-label={isAr ? 'حذف الطلب' : 'Supprimer demande'}
                            className="p-1.5 rounded text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                        {n.message}
                      </p>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <TechText text={n.authorDisplayName} /> ({n.authorRole}) ·{' '}
                        {new Date(n.createdAt).toLocaleString('fr-FR')}
                      </div>
                      {n.resolutionNote && (
                        <div className="p-2.5 rounded border border-emerald-500/25 bg-emerald-500/5 text-xs text-emerald-800 dark:text-emerald-200">
                          <strong>Réponse :</strong> {n.resolutionNote}
                        </div>
                      )}
                      {n.status !== 'resolved' && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                          <input
                            type="text"
                            value={resolutionDrafts[n.id] || ''}
                            onChange={(e) =>
                              setResolutionDrafts((prev) => ({ ...prev, [n.id]: e.target.value }))
                            }
                            placeholder="Note de réponse / commit / nouvelle route..."
                            className="flex-1 min-w-[180px] px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleUpdateNoteStatus(n.id, 'in-progress')}
                            className="px-2.5 py-1 text-[11px] font-semibold rounded border border-cyan-500/30 text-cyan-700 dark:text-cyan-300 cursor-pointer"
                          >
                            En cours
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleUpdateNoteStatus(n.id, 'resolved')}
                            className="px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                          >
                            Marquer résolu
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={confirmTarget !== null}
        tone="danger"
        busy={confirmBusy}
        title={
          confirmTarget?.kind === 'endpoint'
            ? isAr
              ? 'حذف نقطة النهاية اليدوية؟'
              : "Supprimer l'endpoint manuel ?"
            : isAr
            ? 'حذف هذا الطلب؟'
            : 'Supprimer cette demande ?'
        }
        description={
          confirmTarget?.kind === 'endpoint'
            ? isAr
              ? `سيتم حذف ${confirmTarget.ep.method} ${confirmTarget.ep.path} من العقد المشترك.`
              : `L'endpoint ${confirmTarget.ep.method} ${confirmTarget.ep.path} sera retiré du contrat partagé avec l'équipe Frontend.`
            : confirmTarget?.kind === 'note'
            ? isAr
              ? `سيتم حذف الطلب « ${confirmTarget.title} » نهائياً.`
              : `La demande « ${confirmTarget.title} » sera supprimée définitivement.`
            : ''
        }
        confirmLabel={isAr ? 'حذف' : 'Supprimer'}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={async () => {
          if (!confirmTarget) return;
          setConfirmBusy(true);
          try {
            if (confirmTarget.kind === 'endpoint') {
              await handleDeleteManualEndpoint(confirmTarget.ep);
            } else {
              await handleDeleteNote(confirmTarget.noteId);
            }
          } finally {
            setConfirmBusy(false);
            setConfirmTarget(null);
          }
        }}
      />
    </div>
  );
}
