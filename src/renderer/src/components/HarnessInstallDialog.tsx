import { useState } from 'react';
import { LogIn, X } from 'lucide-react';
import { LOGIN_SITES, type InstallableHarnessId } from '@shared/harness-install';
import { HarnessLogo } from './HarnessLogo';
import { useParliamentStore, useT } from '../store/useParliamentStore';

const secondaryButton = 'btn-secondary inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const primaryButton = 'btn-primary inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer disabled:cursor-not-allowed';

interface Props {
  engine: { id: InstallableHarnessId; name: string };
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

export function HarnessLoginDialog({ engine, onRefresh, onClose }: Props) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loginOpened, setLoginOpened] = useState(false);
  const dsh = engine.id === 'deepseek';
  const sites = LOGIN_SITES[engine.id];
  const chinese = useParliamentStore(state => state.locale).startsWith('zh');
  // Chinese UI defaults to the mainland site (listed first), other languages to the international one
  const [site, setSite] = useState(sites ? (chinese ? sites[0] : sites[sites.length - 1]) : undefined);

  async function login() {
    setError('');
    setBusy(true);
    try {
      await window.parliaments.openHarnessLogin(engine.id, site);
      setLoginOpened(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function completeLogin() {
    setBusy(true);
    try {
      await onRefresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="anim-fade-in fixed inset-0 z-60 flex items-center justify-center bg-zinc-950/25 backdrop-blur-[2px] p-5"
      onClick={event => { event.stopPropagation(); if (!busy) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="harness-install-title"
        className="anim-pop-in surface-float w-full max-w-md rounded-2xl p-5"
        onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); if (!busy) onClose(); } }}
      >
        <header className="mb-4 flex items-center gap-2.5">
          <HarnessLogo harnessId={engine.id} />
          <h2 id="harness-install-title" className="flex-1 text-sm font-semibold tracking-[-0.015em] text-zinc-950">
            {t('install.dialogTitleLogin', { name: engine.name })}
          </h2>
          <button
            type="button" aria-label={t('common.close')} disabled={busy} onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {sites && (
          <fieldset className="mb-3" disabled={busy}>
            <legend className="mb-1.5 text-xs font-medium text-zinc-700">{t('install.loginSite')}</legend>
            <div className="grid gap-1.5">
              {sites.map(option => (
                <label key={option} className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-2.5 py-2 text-xs text-zinc-800 has-[:checked]:border-zinc-500 has-[:checked]:bg-zinc-50">
                  <input type="radio" name="login-site" value={option} checked={site === option} onChange={() => setSite(option)} />
                  {t(`install.loginSite.${engine.id}.${option}` as never)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <p className="text-xs leading-relaxed text-zinc-600">{t(`install.loginInstructions.${engine.id}` as const)}</p>
        {dsh && loginOpened && (
          <p role="status" className="mt-3 rounded-lg bg-zinc-50 p-2.5 text-xs leading-relaxed text-zinc-600">
            {t('install.dshPending')}
          </p>
        )}

        {error && <p role="alert" className="mt-3 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-rose-200/80 bg-rose-50/85 p-2.5 text-xs text-rose-800">{error}</p>}

        <footer className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryButton} disabled={busy} onClick={onClose}>{t('install.loginLater')}</button>
          {loginOpened && !dsh && (
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => void completeLogin()}>
              {t('install.refreshWhenDone')}
            </button>
          )}
          <button type="button" autoFocus className={dsh && loginOpened ? secondaryButton : primaryButton} disabled={busy} onClick={() => void login()}>
            <LogIn className="h-3.5 w-3.5" /> {dsh ? t('install.openDsh') : loginOpened ? t('install.reopenLogin') : t('install.openLogin')}
          </button>
          {dsh && loginOpened && (
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void completeLogin()}>
              {t('install.refreshDsh')}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
