import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import type { EngineExtension, HarnessId } from '@shared/types';
import { HarnessLogo } from './HarnessLogo';
import { useT } from '../store/useParliamentStore';

const keyOf = (extension: EngineExtension) => `${extension.kind}:${extension.name}`;

interface Props {
  engine: { id: HarnessId; name: string };
  onClose: () => void;
}

/** Picks which of the plugins and skills the user has in an engine's own app council turns load too */
export function EngineExtensionsDialog({ engine, onClose }: Props) {
  const t = useT();
  const section = useRef<HTMLElement>(null);
  const [extensions, setExtensions] = useState<EngineExtension[]>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const show = (failure: unknown) =>
    setError((failure instanceof Error ? failure.message : String(failure)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));

  useEffect(() => {
    let current = true;
    section.current?.focus();
    window.parliaments.harnessExtensions(engine.id).then(list => {
      if (!current) return;
      setExtensions(list);
      setSelected(new Set(list.filter(extension => extension.enabled).map(keyOf)));
    }, failure => { if (current) { setExtensions([]); show(failure); } });
    return () => { current = false; };
  }, [engine.id]);

  const toggle = (key: string) => setSelected(current => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const changed = extensions?.some(extension => extension.enabled !== selected.has(keyOf(extension))) ?? false;

  const apply = async () => {
    if (!extensions || busy) return;
    const chosen = (kind: EngineExtension['kind']) =>
      extensions.filter(extension => extension.kind === kind && selected.has(keyOf(extension))).map(extension => extension.name);
    setBusy(true);
    setError('');
    try {
      await window.parliaments.applyHarnessExtensions(engine.id, { plugins: chosen('plugin'), skills: chosen('skill') });
      onClose();
    } catch (failure) {
      show(failure);
      // Part of it may have gone through: show what is loaded now and keep the choice for another try
      await window.parliaments.harnessExtensions(engine.id).then(setExtensions, () => undefined);
      setBusy(false);
    }
  };

  const list = (kind: EngineExtension['kind'], title: string, empty: string) => {
    const items = extensions?.filter(extension => extension.kind === kind) ?? [];
    return (
      <section>
        <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-700">
          {title}
          {items.length > 0 && <span className="kbd-meta text-[10.5px] text-zinc-400">{items.length}</span>}
        </h3>
        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-200 px-3 py-3 text-center text-[11.5px] text-zinc-400">{empty}</p>
        ) : (
          <div className="divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200/80 bg-white">
            {items.map(extension => {
              const key = keyOf(extension);
              const shared = extension.source === 'shared';
              return (
                <label key={key} className={`flex items-start gap-2.5 px-3 py-2.5 transition-colors ${shared ? '' : 'cursor-pointer hover:bg-zinc-50/80'}`}>
                  <input type="checkbox" checked={selected.has(key)} disabled={shared || busy} onChange={() => toggle(key)}
                    className="mt-0.5 size-3.5 shrink-0 cursor-pointer accent-zinc-900 disabled:cursor-default" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span className="min-w-0 truncate text-[12.5px] font-medium text-zinc-800">{extension.name}</span>
                      {extension.version && <span className="kbd-meta shrink-0 text-[10.5px] text-zinc-400">{extension.version}</span>}
                    </span>
                    {extension.description && (
                      <span className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-500">{extension.description}</span>
                    )}
                  </span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                    shared ? 'border-emerald-200/70 bg-emerald-50/80 text-emerald-700' : 'border-zinc-200/70 bg-zinc-50/90 text-zinc-500'
                  }`}>
                    {t(`engines.extensions.source.${extension.source}` as const)}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div
      className="anim-fade-in fixed inset-0 z-60 flex items-center justify-center bg-zinc-950/25 backdrop-blur-[2px] p-5"
      onClick={event => { event.stopPropagation(); if (!busy) onClose(); }}
    >
      <section
        ref={section}
        role="dialog"
        aria-modal="true"
        aria-labelledby="engine-extensions-title"
        tabIndex={-1}
        className="anim-pop-in surface-float flex max-h-[min(620px,86vh)] w-full max-w-lg flex-col rounded-2xl outline-none"
        onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); if (!busy) onClose(); } }}
      >
        <header className="flex items-start gap-2.5 px-5 pt-5 pb-4">
          <HarnessLogo harnessId={engine.id} />
          <div className="min-w-0 flex-1">
            <h2 id="engine-extensions-title" className="text-sm font-semibold tracking-[-0.015em] text-zinc-950">{t('engines.extensions.title')}</h2>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-500">{t('engines.extensions.subtitle', { name: engine.name })}</p>
          </div>
          <button
            type="button" aria-label={t('common.close')} disabled={busy} onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-1">
          {extensions ? (
            <>
              {list('plugin', t('engines.extensions.plugins'), t('engines.extensions.noPlugins'))}
              {list('skill', t('engines.extensions.skills'), t('engines.extensions.noSkills'))}
            </>
          ) : (
            <div className="grid place-items-center py-10"><LoaderCircle className="h-4 w-4 animate-spin text-zinc-400" /></div>
          )}
          {error && <p role="alert" className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-rose-200/80 bg-rose-50/85 p-2.5 text-xs text-rose-800">{error}</p>}
        </div>

        <footer className="flex items-center justify-between gap-4 px-5 pt-4 pb-5">
          <p className="min-w-0 text-[11px] leading-relaxed text-zinc-500">
            {extensions?.some(extension => extension.kind === 'plugin') && t('engines.extensions.note')}
          </p>
          <div className="flex shrink-0 gap-2">
            <button type="button" disabled={busy} onClick={onClose}
              className="btn-secondary inline-flex cursor-pointer items-center rounded-lg px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40">
              {t('common.cancel')}
            </button>
            <button type="button" disabled={busy || !changed} onClick={() => void apply()}
              className="btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium disabled:cursor-not-allowed">
              {busy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
              {busy ? t('engines.extensions.applying') : t('engines.extensions.apply')}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
