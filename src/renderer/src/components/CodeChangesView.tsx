import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileCode2, FlaskConical, GitCompareArrows, LoaderCircle, RefreshCw, RotateCcw } from 'lucide-react';
import type { CodeChangedFile, CodeChangesResult, CodeCheckResult, ParliamentSession } from '@shared/types';
import { demoFor } from '../demo/group-demo';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { Quotable, useReferences } from './References';
import { WorkflowConfirmDialog } from './workflow/WorkflowConfirmDialog';

const STATUS_STYLE: Record<CodeChangedFile['status'], { mark: string; className: string }> = {
  added: { mark: 'A', className: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  modified: { mark: 'M', className: 'bg-amber-50 text-amber-700 border-amber-200/80' },
  deleted: { mark: 'D', className: 'bg-rose-50 text-rose-700 border-rose-200/80' },
};

/** Splits a unified diff into one section per file, keyed by the path after "b/" (or "a/" for deletions). */
function splitPatch(patch: string): Map<string, string> {
  const sections = new Map<string, string>();
  for (const chunk of patch.split(/^(?=diff --git )/m)) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    if (header) sections.set(header[2], chunk);
  }
  return sections;
}

function sectionFor(sections: Map<string, string>, file: string): string | undefined {
  // Patch paths are relative to the repository, the list's to the workspace
  for (const [key, value] of sections) if (key === file || key.endsWith(`/${file}`)) return value;
  return undefined;
}

const DiffLines: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n').filter(line => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode)/.test(line));
  return (
    <pre className="overflow-x-auto bg-white text-[11px] leading-[1.6] font-mono">
      {lines.map((line, index) => {
        const tone = line.startsWith('@@') ? 'bg-sky-50/80 text-sky-700'
          : line.startsWith('+') ? 'bg-emerald-50/80 text-emerald-900'
          : line.startsWith('-') ? 'bg-rose-50/80 text-rose-900'
          : 'text-zinc-600';
        return <div key={index} className={`px-3 whitespace-pre ${tone}`}>{line || ' '}</div>;
      })}
    </pre>
  );
};

export const CheckBadge: React.FC<{ check: CodeCheckResult }> = ({ check }) => {
  const t = useT();
  const label = check.error === 'no_command' ? t('chat.check.skippedShort')
    : check.passed ? t('chat.check.passed')
    : check.timedOut ? t('chat.check.timedOut')
    : check.error ? t('chat.check.error', { error: check.error })
    : t('chat.check.failed', { code: String(check.exitCode ?? '?') });
  const tone = check.passed && check.error !== 'no_command' ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
    : check.error === 'no_command' ? 'bg-zinc-100 text-zinc-600 border-zinc-200/80'
    : 'bg-rose-50 text-rose-700 border-rose-200/80';
  return <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium leading-none ${tone}`}>{label}</span>;
};

/** The inspector's view of a code session: every file changed since the first run began, with its diff. */
export const CodeChangesView: React.FC<{ session: ParliamentSession; running: boolean }> = ({ session, running }) => {
  const t = useT();
  const setError = useParliamentStore(state => state.setError);
  const [result, setResult] = useState<CodeChangesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { jump, finishJump } = useReferences();
  useLayoutEffect(() => {
    if (!jump?.ref.source.startsWith('Diff: ')) return;
    const path = jump.ref.source.slice('Diff: '.length);
    setExpanded(current => current.has(path) ? current : new Set(current).add(path));
  }, [jump]);

  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const next = demoFor(session.id)?.changes() ?? await window.parliaments.codeChanges(session.id);
      if (id === request.current) setResult(next);
    } catch (error) {
      if (id === request.current) setResult({ state: 'unavailable', reason: error instanceof Error ? error.message : String(error) });
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [session.id]);

  // Re-read after each finished turn or step, a moment later so a burst of updates costs one read
  const finished = session.messages.filter(message => !message.streaming).length;
  useEffect(() => {
    const timer = setTimeout(() => void load(), result ? 600 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, finished, session.phase, session.workspaceDir, session.code?.baseline]);

  const changes = result?.state === 'ready' ? result.changes : undefined;
  const sections = useMemo(() => splitPatch(changes?.patch ?? ''), [changes?.patch]);
  useLayoutEffect(() => {
    if (!jump?.ref.source.startsWith('Diff: ') || loading || !result) return;
    const path = jump.ref.source.slice('Diff: '.length);
    if (!changes?.files.some(file => file.path === path) || !sectionFor(sections, path)) finishJump();
  }, [jump, loading, result, changes, sections, finishJump]);

  const toggle = (file: string) => setExpanded(current => {
    const next = new Set(current);
    if (next.has(file)) next.delete(file); else next.add(file);
    return next;
  });

  const revert = async () => {
    setConfirming(false);
    try {
      const { files } = demoFor(session.id)?.revert() ?? await window.parliaments.revertCodeChanges(session.id);
      setNotice(t('code.changes.reverted', { count: files }));
      setExpanded(new Set());
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
    await load();
  };

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const lastCheck = session.code?.lastCheck;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="px-4 py-2.5 border-b border-zinc-100/90 bg-[var(--bg-inspector)] flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11.5px] font-medium text-zinc-600 tabular-nums">
          {changes?.files.length
            ? t('code.changes.summary', { count: changes.files.length, added: changes.added, removed: changes.removed })
            : t(session.kind === 'group' ? 'artifact.group.changes' : 'code.tab')}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button type="button" onClick={() => void load()} disabled={loading} title={t('code.changes.refresh')} aria-label={t('code.changes.refresh')}
            className="btn-secondary inline-flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer">
            {loading ? <LoaderCircle className="w-3.5 h-3.5 animate-spin text-zinc-400" /> : <RefreshCw className="w-3.5 h-3.5 text-zinc-500" />}
          </button>
          <button type="button" onClick={() => setConfirming(true)} disabled={!changes?.files.length || running}
            title={running ? t('error.code.revertWhileRunning') : t('code.changes.revert')}
            className="btn-secondary inline-flex h-7 items-center gap-1 px-2.5 rounded-lg text-[11.5px] font-medium text-rose-600 cursor-pointer">
            <RotateCcw className="w-3.5 h-3.5" />
            {t('code.changes.revert')}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {notice && (
          <div role="status" className="mx-3.5 mt-3 rounded-lg border border-emerald-200/80 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-700">{notice}</div>
        )}

        {lastCheck && (
          <div className="mx-3.5 mt-3 rounded-xl surface-card px-3 py-2.5 flex items-center gap-2.5 min-w-0">
            <FlaskConical className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
            <span className="text-[11px] text-zinc-500 shrink-0">{t('code.changes.lastCheck')}</span>
            <code className="min-w-0 truncate text-[11px] font-mono text-zinc-700" title={lastCheck.command}>{lastCheck.command || '—'}</code>
            <span className="ml-auto shrink-0"><CheckBadge check={lastCheck} /></span>
          </div>
        )}

        {result?.state === 'unavailable' ? (
          <Empty icon={GitCompareArrows} title={t('code.changes.unavailable', { reason: result.reason })} />
        ) : result?.state === 'no_baseline' ? (
          <Empty icon={GitCompareArrows} title={t('code.changes.noBaseline.title')} body={t('code.changes.noBaseline.body')} />
        ) : changes && !changes.files.length ? (
          <Empty icon={FileCode2} title={t('code.changes.empty.title')} body={t('code.changes.empty.body')} />
        ) : changes ? (
          <div className="p-3.5 space-y-1.5">
            {changes.files.map(file => {
              const open = expanded.has(file.path);
              const section = open ? sectionFor(sections, file.path) : undefined;
              const style = STATUS_STYLE[file.status];
              return (
                <div key={file.path} className="rounded-xl border border-zinc-200/70 overflow-hidden bg-white">
                  <button type="button" onClick={() => toggle(file.path)} aria-expanded={open}
                    title={`${t(`code.changes.status.${file.status}`)} · ${file.path}`}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-left hover:bg-zinc-50 cursor-pointer">
                    <ChevronRight className={`w-3.5 h-3.5 shrink-0 text-zinc-400 transition-transform ${open ? 'rotate-90' : ''}`} />
                    <span className={`inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border text-[9.5px] font-semibold ${style.className}`}>{style.mark}</span>
                    {/* Long paths keep their file name: the folder part gives way first */}
                    <span className="min-w-0 flex-1 truncate text-[11.5px] font-mono text-zinc-800" dir="rtl">
                      <bdi>{file.path}</bdi>
                    </span>
                    <span className="shrink-0 text-[10.5px] font-mono tabular-nums">
                      {file.binary ? <span className="text-zinc-400">{t('code.changes.binary')}</span> : <>
                        <span className="text-emerald-600">+{file.added}</span>{' '}<span className="text-rose-600">−{file.removed}</span>
                      </>}
                    </span>
                  </button>
                  {open && (
                    <div className="border-t border-zinc-100 max-h-[420px] overflow-y-auto">
                      {section ? (
                        <Quotable source={`Diff: ${file.path}`} content={section}>
                          <DiffLines text={section} />
                        </Quotable>
                      ) : <p className="px-3 py-2 text-[11px] text-zinc-400">{t('code.changes.truncated')}</p>}
                    </div>
                  )}
                </div>
              );
            })}
            {changes.truncated && <p className="px-1 pt-1 text-[10.5px] text-zinc-400">{t('code.changes.truncated')}</p>}
            <p className="px-1 pt-2 text-[10.5px] leading-relaxed text-zinc-400">{t('code.changes.baselineNote')}</p>
          </div>
        ) : (
          <div className="flex justify-center py-10"><LoaderCircle className="w-4 h-4 animate-spin text-zinc-300" /></div>
        )}
      </div>

      {confirming && changes && (
        <WorkflowConfirmDialog
          dialog={{
            title: t('code.changes.revertTitle'),
            description: t('code.changes.revertBody', { count: changes.files.length }),
            confirmLabel: t('code.changes.revertConfirm'),
            destructive: true,
            onConfirm: () => void revert(),
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
};

const Empty: React.FC<{ icon: React.ComponentType<{ className?: string }>; title: string; body?: string }> = ({ icon: Icon, title, body }) => (
  <div className="flex flex-col items-center justify-center text-center px-6 py-14 text-zinc-400">
    <div className="w-11 h-11 rounded-2xl bg-zinc-100/80 border border-zinc-200/60 flex items-center justify-center mb-3.5">
      <Icon className="w-5 h-5 text-zinc-400" />
    </div>
    <p className="text-xs font-medium text-zinc-700 max-w-[260px] break-words">{title}</p>
    {body && <p className="text-[11px] text-zinc-400 mt-1.5 leading-relaxed max-w-[240px]">{body}</p>}
  </div>
);
