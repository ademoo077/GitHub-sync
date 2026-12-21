import { useEffect, useState } from 'react';
import { Check, Copy, FileCode2, FilePlus2, FolderOpen, GitCompare, Save, Wrench } from 'lucide-react';
import { api } from '../api';
import type { RepoFileEntry, RepoStatusDetail } from '../types';
import { ScaffoldRepairModal } from './ScaffoldRepairModal';

interface FilesAndDiffViewProps {
  detail: RepoStatusDetail;
  onRefreshStatus: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function FilesAndDiffView({ detail, onRefreshStatus, onNotify }: FilesAndDiffViewProps) {
  const [files, setFiles] = useState<RepoFileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [diffText, setDiffText] = useState<string>('');
  const [newFileName, setNewFileName] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [repairOpen, setRepairOpen] = useState(false);

  const effectiveWsPath = detail.repo.workspacePath || `.git-sync-workspaces/${detail.repo.id}`;
  const fullWsPath = detail.repo.absoluteWorkspacePath || effectiveWsPath;

  const handleCopyWorkspace = () => {
    void navigator.clipboard?.writeText(fullWsPath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1800);
  };

  const loadFilesAndDiff = async () => {
    try {
      const [{ files: fileList }, { diff }] = await Promise.all([
        api.listFiles(detail.repo.id),
        api.getDiff(detail.repo.id),
      ]);
      setFiles(fileList);
      setDiffText(diff);
      if (fileList.length > 0 && !selectedFile) {
        const first = fileList[0].path;
        setSelectedFile(first);
        const contentRes = await api.readFile(detail.repo.id, first);
        setFileContent(contentRes.content);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur chargement fichiers', true);
    }
  };

  useEffect(() => {
    setSelectedFile('');
    setFileContent('');
    void loadFilesAndDiff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.repo.id, detail.changes.length, detail.commits[0]?.hash]);

  const handleSelectFile = async (filePath: string) => {
    setSelectedFile(filePath);
    try {
      const res = await api.readFile(detail.repo.id, filePath);
      setFileContent(res.content);
      const d = await api.getDiff(detail.repo.id, filePath);
      setDiffText(d.diff);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de lire le fichier', true);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedFile) return;
    setSaving(true);
    try {
      await api.writeFile(detail.repo.id, selectedFile, fileContent);
      await onRefreshStatus();
      const d = await api.getDiff(detail.repo.id);
      setDiffText(d.diff);
      onNotify(`Fichier ${selectedFile} enregistré sur le serveur (prêt pour Push / Sync).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur sauvegarde', true);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await api.writeFile(detail.repo.id, trimmed, `# ${trimmed}\n\nCréé sur le serveur.\n`);
      setNewFileName('');
      setSelectedFile(trimmed);
      setFileContent(`# ${trimmed}\n\nCréé sur le serveur.\n`);
      await onRefreshStatus();
      await loadFilesAndDiff();
      onNotify(`Fichier ${trimmed} créé sur le serveur.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur création fichier', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Workspace Location Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <FolderOpen className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Emplacement serveur du projet
            </div>
            <div
              className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate"
              title={fullWsPath}
            >
              {effectiveWsPath}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {detail.currentBranch} · {files.length} fichier{files.length > 1 ? 's' : ''}
          </span>
          <button
            type="button"
            onClick={() => setRepairOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-semibold rounded-lg border border-cyan-300 dark:border-cyan-800/80 bg-cyan-50/70 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-900/40 text-cyan-800 dark:text-cyan-200 cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" />
            Réparer le scaffolding
          </button>
          <button
            type="button"
            onClick={handleCopyWorkspace}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {copiedPath ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedPath ? 'Copié' : 'Copier le chemin'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Server File List & New File */}
        <section className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden flex flex-col">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                Fichiers du serveur ({files.length})
              </h3>
            </div>
          </div>

          <form
            onSubmit={handleCreateFile}
            className="p-3 border-b border-slate-200 dark:border-slate-800/90 flex items-center gap-2"
          >
            <input
              type="text"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              placeholder="Nouveau fichier (ex: notes.md)"
              className="flex-1 min-w-0 px-2.5 min-h-[38px] text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={saving || !newFileName.trim()}
              className="inline-flex items-center gap-1 px-3 min-h-[38px] text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Créer
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[320px] lg:max-h-[420px] overflow-y-auto">
            {files.map((f) => {
              const change = detail.changes.find((c) => c.path === f.path);
              const active = selectedFile === f.path;
              return (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => handleSelectFile(f.path)}
                  className={`w-full text-left px-4 min-h-[40px] py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 font-semibold'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="font-mono truncate">{f.path}</span>
                  <span className="font-mono text-[11px] shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                    {change ? `${change.code} · ` : ''}
                    {f.size} B
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Server File Editor */}
        <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
            <div className="font-mono text-xs text-slate-700 dark:text-slate-300 truncate min-w-0">
              {selectedFile || 'Sélectionnez un fichier pour modifier sur le serveur'}
            </div>
            <button
              type="button"
              disabled={!selectedFile || saving}
              onClick={handleSaveFile}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Enregistrement...' : 'Enregistrer sur le serveur'}
            </button>
          </div>
          <textarea
            value={fileContent}
            onChange={(e) => setFileContent(e.target.value)}
            disabled={!selectedFile}
            rows={14}
            className="w-full flex-1 p-4 font-mono text-xs leading-relaxed bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus:outline-none resize-y"
          />
        </section>
      </div>

      {/* Unified Git Diff Viewer */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GitCompare className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Différence Git (Serveur vs HEAD / origin)
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {detail.changes.length} fichier{detail.changes.length > 1 ? 's' : ''} modifié{detail.changes.length > 1 ? 's' : ''}
          </span>
        </div>

        <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200 max-h-[360px]">
          {diffText.split('\n').map((line, i) => {
            let lineCls = '';
            if (line.startsWith('+') && !line.startsWith('+++')) {
              lineCls = 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 block';
            } else if (line.startsWith('-') && !line.startsWith('---')) {
              lineCls = 'text-red-700 dark:text-red-400 bg-red-500/10 block';
            } else if (line.startsWith('@@')) {
              lineCls = 'text-cyan-600 dark:text-cyan-400 block';
            } else {
              lineCls = 'block';
            }
            return (
              <span key={i} className={lineCls}>
                {line || ' '}
              </span>
            );
          })}
        </pre>
      </section>

      <ScaffoldRepairModal
        open={repairOpen}
        repoId={detail.repo.id}
        repoName={detail.repo.name}
        initialTemplateId={detail.repo.templateId}
        onClose={() => setRepairOpen(false)}
        onNotify={(msg, isError) => {
          onNotify(msg, isError);
          if (!isError) void onRefreshStatus();
        }}
      />
    </div>
  );
}
