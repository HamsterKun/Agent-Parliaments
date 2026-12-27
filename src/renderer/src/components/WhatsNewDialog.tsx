import { useEffect, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import notes from '../release-notes.json';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { AppLogo } from './AppLogo';
import { tourAfterUpdate } from '../store/useTourStore';
import { useFeedbackStore } from './FeedbackDialog';

/** Set once the feedback dialog has followed a release's notes: it is offered after an update only once */
const FEEDBACK_AFTER_UPDATE_KEY = 'ap.feedback.afterUpdate';

export function WhatsNewDialog() {
  const t = useT();
  const setError = useParliamentStore(state => state.setError);
  const locale = useParliamentStore(state => state.locale);
  const [version, setVersion] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let active = true;
    void window.parliaments.getWhatsNew().then(value => {
      if (active) setVersion(value);
    }, () => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!version || !dialog.current) return;
    // React's autoFocus runs before the dialog is visible. Let showModal focus the heading.
    dialog.current.querySelector('#whats-new-title')?.setAttribute('autofocus', '');
    dialog.current.showModal();
    void window.parliaments.markWhatsNewShown().catch(() => undefined);
  }, [version]);

  if (!version) return null;
  const language = locale.split('-')[0];
  const items = language === 'zh' ? notes['zh-CN'] : language === 'ja' ? notes.ja : notes.en;
  const close = () => dialog.current?.close();
  return (
    <dialog ref={dialog} aria-labelledby="whats-new-title" onClose={() => {
      setVersion(null);
      // Only people who used the app before this update get here: a new install has no notes to show
      // One thing at a time: with the tour, feedback is asked for after the next update instead
      if (tourAfterUpdate() || localStorage.getItem(FEEDBACK_AFTER_UPDATE_KEY)) return;
      localStorage.setItem(FEEDBACK_AFTER_UPDATE_KEY, version);
      useFeedbackStore.getState().show();
    }}
      className="app-no-drag surface-float anim-pop-in m-auto w-[460px] rounded-2xl text-zinc-900 backdrop:bg-zinc-950/15 backdrop:backdrop-blur-[3px]">
      <header className="flex items-center gap-3 px-5 pt-5 pb-4">
        <AppLogo className="size-10 shrink-0" />
        <div className="flex-1">
          <span className="brand-wordmark text-zinc-500">Agent Parliaments</span>
          <div className="flex items-center gap-2">
            <h2 id="whats-new-title" tabIndex={-1} className="outline-none text-base font-semibold">{t('whatsNew.title')}</h2>
            <span className="kbd-meta rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600">v{version}</span>
          </div>
        </div>
        <button type="button" aria-label={t('common.close')} onClick={close}
          className="cursor-pointer self-start rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800">
          <X size={15} />
        </button>
      </header>
      <ul className="mx-5 max-h-[50vh] space-y-2 overflow-y-auto rounded-xl border border-zinc-200/70 bg-zinc-50 px-4 py-3 text-[13px] leading-relaxed wrap-anywhere text-zinc-700">
        {items.map(item => (
          <li key={item} className="flex gap-2">
            <span aria-hidden="true" className="mt-[9px] size-1 shrink-0 rounded-full bg-zinc-400" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <footer className="flex items-center justify-between p-5">
        <button type="button" onClick={() => void window.parliaments.openReleasesPage().catch(error => setError(String(error)))}
          className="inline-flex cursor-pointer items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900">
          <ExternalLink size={13} />{t('whatsNew.releases')}
        </button>
        <button type="button" onClick={close}
          className="btn-primary cursor-pointer rounded-xl px-4 py-2 text-xs font-medium">
          {t('whatsNew.done')}
        </button>
      </footer>
    </dialog>
  );
}
