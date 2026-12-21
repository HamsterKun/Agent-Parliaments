import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { useParliamentStore } from './store/useParliamentStore';
// Bundled typefaces, all SIL Open Font License 1.1 (free for commercial use and redistribution).
// Code and counters: JetBrains Mono. Body: Source Serif 4 (optical sizes) for English, BIZ UDMincho for Japanese; the Chinese UI pairs Inter
// for Latin with the system's Microsoft YaHei UI. Wordmark and English brand titles: Kaushan Script; subsets of
// Ma Shan Zheng and Yuji Boku declared in index.css. CJK families are split by unicode-range: only used slices load.
import '@fontsource-variable/source-serif-4/opsz.css';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/biz-udmincho/400.css';
import '@fontsource/biz-udmincho/700.css';
import '@fontsource/kaushan-script';
import './index.css';
import './dark.css';

// Appearance: the main process applies the chosen theme (or the system's) to Chromium, so the media query
// already reflects it. Set before the first render, so a dark window never flashes light.
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
const applyScheme = () => document.documentElement.classList.toggle('dark', darkScheme.matches);
applyScheme();
darkScheme.addEventListener('change', applyScheme);

// Script errors in the window go to the system log too, where they can be found after the fact
window.addEventListener('error', event => {
  window.parliaments?.logRendererError(event.message || 'Script error', event.error instanceof Error ? event.error.stack : `${event.filename}:${event.lineno}`);
});
window.addEventListener('unhandledrejection', event => {
  const reason: unknown = event.reason;
  window.parliaments?.logRendererError(
    `Unhandled promise rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
    reason instanceof Error ? reason.stack : undefined,
  );
});

void useParliamentStore.getState().initI18n().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
