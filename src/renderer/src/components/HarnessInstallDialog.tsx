import { useEffect, useState } from 'react';
import { Download, FolderOpen, LoaderCircle, LogIn, X } from 'lucide-react';
import type { HarnessInstallProgress, InstallableHarnessId } from '@shared/harness-install';
import type { HarnessStatus } from '@shared/types';
import { HarnessLogo } from './HarnessLogo';

const LOGIN_INSTRUCTIONS: Record<InstallableHarnessId, string> = {
  antigravity: '在 Antigravity 的终端窗口选择登录方式，然后在浏览器里完成授权。',
  codex: '在打开的浏览器中登录 ChatGPT，然后返回这里刷新。',
  claude: '在 Claude Code 打开的网页中登录并授权，然后返回这里刷新。',
  deepseek: '在打开的 DeepSeek Harness 界面完成登录。独立 CLI 会通过浏览器打开该界面。',
  workbuddy: '在 WorkBuddy 终端选择登录方式，或输入 /login，再在浏览器里完成授权。',
};

const secondaryButton = 'btn-secondary inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const primaryButton = 'btn-primary inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer disabled:cursor-not-allowed';

interface Props {
  engine: { id: InstallableHarnessId; name: string };
  defaultDirectory: string;
  initialMode: 'install' | 'login';
  onInstalled: (statuses: HarnessStatus[], directory: string) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

export function HarnessInstallDialog({ engine, defaultDirectory, initialMode, onInstalled, onRefresh, onClose }: Props) {
  const [mode, setMode] = useState(initialMode);
  const [directory, setDirectory] = useState(defaultDirectory);
  const [progress, setProgress] = useState<HarnessInstallProgress>();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [loginOpened, setLoginOpened] = useState(false);

  useEffect(() => window.parliaments.onHarnessInstallProgress(event => {
    if (event.id === engine.id) setProgress(event);
  }), [engine.id]);

  async function chooseDirectory() {
    try {
      const folder = await window.parliaments.selectDirectory(directory);
      if (folder) setDirectory(folder);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function install() {
    if (busy || !directory.trim()) return;
    setError('');
    setProgress(undefined);
    setBusy(true);
    try {
      const installedDirectory = directory.trim();
      const statuses = await window.parliaments.installHarness(engine.id, installedDirectory);
      onInstalled(statuses, installedDirectory);
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setCancelling(false);
    }
  }

  async function cancelInstall() {
    setCancelling(true);
    try {
      await window.parliaments.cancelHarnessInstall(engine.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setCancelling(false);
    }
  }

  async function login() {
    setError('');
    setBusy(true);
    try {
      await window.parliaments.openHarnessLogin(engine.id);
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

  const pct = progress?.totalBytes && progress.downloadedBytes !== undefined
    ? Math.min(100, Math.round(progress.downloadedBytes / progress.totalBytes * 100))
    : undefined;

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
        onKeyDown={event => { if (event.key === 'Escape' && !busy) onClose(); }}
      >
        <header className="mb-4 flex items-center gap-2.5">
          <HarnessLogo harnessId={engine.id} />
          <h2 id="harness-install-title" className="flex-1 text-sm font-semibold tracking-[-0.015em] text-zinc-950">
            {mode === 'install' ? '安装' : '登录'} {engine.name}
          </h2>
          <button
            type="button" aria-label="关闭" disabled={busy} onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {mode === 'install' ? (
          <>
            <label htmlFor="harness-install-directory" className="block text-xs font-medium text-zinc-700">
              下载和安装目录
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="harness-install-directory"
                autoFocus
                value={directory}
                disabled={busy}
                onChange={event => setDirectory(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-mono text-zinc-900 outline-none focus:border-zinc-400"
              />
              <button type="button" className={secondaryButton} disabled={busy} onClick={() => void chooseDirectory()}>
                <FolderOpen className="h-3.5 w-3.5 text-zinc-500" /> 浏览
              </button>
            </div>
            {(engine.id === 'deepseek' || engine.id === 'workbuddy') && (
              <p className="mt-2 text-xs text-zinc-500">首次安装会同时准备应用专用的 Node.js。</p>
            )}
          </>
        ) : (
          <p className="text-xs leading-relaxed text-zinc-600">{LOGIN_INSTRUCTIONS[engine.id]}</p>
        )}

        {busy && mode === 'install' && (
          <div className="mt-4 space-y-2" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-600">
              <span className="inline-flex items-center gap-1.5">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin text-zinc-500" />
                {cancelling ? '正在取消安装…' : progress?.detail ?? '正在准备安装…'}
              </span>
              {pct !== undefined
                ? <span className="kbd-meta text-zinc-700 font-medium">{pct}%</span>
                : progress?.downloadedBytes !== undefined && <span className="kbd-meta text-zinc-700 font-medium">{Math.round(progress.downloadedBytes / 1_000_000)} MB</span>}
            </div>
            {pct !== undefined && (
              <div
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1.5 w-full rounded-full bg-zinc-100 overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-zinc-900 transition-all duration-200"
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-3 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-rose-200/80 bg-rose-50/85 p-2.5 text-xs text-rose-800">{error}</p>}

        <footer className="mt-5 flex flex-wrap justify-end gap-2">
          {mode === 'install' ? (
            <>
              <button
                type="button" className={secondaryButton} disabled={cancelling}
                onClick={busy ? () => void cancelInstall() : onClose}
              >
                {busy ? '取消安装' : '取消'}
              </button>
              <button type="button" className={primaryButton} disabled={busy || !directory.trim()} onClick={() => void install()}>
                <Download className="h-3.5 w-3.5" /> 开始安装
              </button>
            </>
          ) : (
            <>
              <button type="button" className={secondaryButton} disabled={busy} onClick={onClose}>稍后登录</button>
              {loginOpened && (
                <button type="button" className={secondaryButton} disabled={busy} onClick={() => void completeLogin()}>
                  完成后刷新
                </button>
              )}
              <button type="button" autoFocus className={primaryButton} disabled={busy} onClick={() => void login()}>
                <LogIn className="h-3.5 w-3.5" /> {loginOpened ? '再次打开登录窗口' : '打开登录窗口'}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}
