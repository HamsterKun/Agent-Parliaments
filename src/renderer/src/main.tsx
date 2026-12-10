import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
