import React, { useMemo } from 'react';
import { useT } from '../store/useParliamentStore';

type LineTone = 'error' | 'success' | 'muted' | 'plain';

// A light read of common test-runner output (npm, vitest, jest, cargo, go test, pytest): enough to make
// failures and passes stand out, without parsing any one tool's format
const ERROR_LINE = /\b(FAIL(ED)?|ERR!?|Error|error(\[E\d+\])?|panicked|Traceback|AssertionError)\b|[✗×✖]|\b[1-9]\d* (failed|failing|errors?)\b/;
const SUCCESS_LINE = /\b(PASS(ED)?|ok)\b|[✓✔√]|\b\d+ passed\b(?!.*\bfailed\b)/;
const MUTED_LINE = /^\s*(>|\$|#|npm (warn|notice)|\[\d{2}:\d{2})/;

function toneOf(line: string): LineTone {
  if (ERROR_LINE.test(line)) return 'error';
  if (SUCCESS_LINE.test(line)) return 'success';
  if (MUTED_LINE.test(line)) return 'muted';
  return 'plain';
}

interface TerminalOutputProps {
  command?: string;
  output: string;
  exitCode?: number | null;
  /** Shown in place of the output when there is none */
  emptyLabel: string;
}

/** Command output in a terminal window: title bar with the command and exit code, then the output with a prompt line */
export const TerminalOutput: React.FC<TerminalOutputProps> = ({ command, output, exitCode, emptyLabel }) => {
  const t = useT();
  const lines = useMemo(() => {
    // Strip ANSI colour codes some tools print even when not attached to a terminal
    const text = output.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+$/, '');
    return text ? text.split(/\r?\n/).map(line => ({ line, tone: toneOf(line) })) : [];
  }, [output]);

  return (
    <div className="terminal-card">
      <div className="terminal-bar">
        <span className="terminal-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="terminal-title" title={command}>{command || 'terminal'}</span>
        {exitCode !== undefined && exitCode !== null && (
          <span className={`terminal-exit ${exitCode === 0 ? 'terminal-exit-ok' : 'terminal-exit-fail'}`}>
            {t('chat.check.exitCode', { code: String(exitCode) })}
          </span>
        )}
      </div>
      <pre className="terminal-body">
        {command && <span className="terminal-line"><span className="terminal-prompt">$ </span><span className="terminal-command">{command}</span>{'\n'}</span>}
        {lines.length
          ? lines.map(({ line, tone }, index) => (
            <span key={index} className={`terminal-line terminal-${tone}`}>{line}{'\n'}</span>
          ))
          : <span className="terminal-line terminal-muted">{emptyLabel}</span>}
      </pre>
    </div>
  );
};
