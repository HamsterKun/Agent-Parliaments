import { createInterface } from 'node:readline';
import { asRecord, firstString, killHarnessTree, spawnHarness, type HarnessCommand } from './codex-adapter';

type RecordValue = Record<string, unknown>;

export class AcpError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
  }
}

export class AcpConnection {
  private readonly child;
  private readonly pending = new Map<number, {
    resolve: (value: RecordValue) => void;
    reject: (error: Error) => void;
  }>();
  private nextId = 0;
  private stderr = '';
  private failure?: Error;

  constructor(command: HarnessCommand, args: string[], cwd: string, private readonly receive: (message: RecordValue) => void) {
    this.child = spawnHarness(command, args, cwd);
    this.child.stderr.setEncoding('utf8').on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-2000); });
    this.child.on('error', error => this.fail(error));
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('close', (code, signal) => {
      this.fail(new Error(this.stderr.trim() || `ACP process exited (${signal ?? code})`));
    });
    createInterface({ input: this.child.stdout }).on('line', line => this.onLine(line));
  }

  private onLine(line: string): void {
    let message: RecordValue;
    try {
      message = asRecord(JSON.parse(line));
    } catch {
      return;
    }
    if (typeof message.method === 'string') {
      this.receive(message);
      return;
    }
    if (typeof message.id !== 'number') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    const error = asRecord(message.error);
    if (message.error) {
      pending.reject(new AcpError(firstString(error.message) ?? 'ACP request failed',
        typeof error.code === 'number' ? error.code : undefined));
    } else {
      pending.resolve(asRecord(message.result));
    }
  }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const pending of this.pending.values()) pending.reject(this.failure);
    this.pending.clear();
  }

  private write(message: RecordValue): void {
    if (!this.failure) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }

  respond(id: unknown, result: RecordValue): void {
    this.write({ id, result });
  }

  unsupported(id: unknown): void {
    this.write({ id, error: { code: -32601, message: 'Method not supported by this client' } });
  }

  request(method: string, params: RecordValue, signal: AbortSignal): Promise<RecordValue> {
    if (this.failure) return Promise.reject(this.failure);
    signal.throwIfAborted();
    const id = ++this.nextId;
    const abort = () => {
      this.write({ method: '$/cancel_request', params: { requestId: id } });
      this.pending.get(id)?.reject(signal.reason);
      this.pending.delete(id);
    };
    const result = new Promise<RecordValue>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      signal.addEventListener('abort', abort, { once: true });
      this.write({ id, method, params });
    });
    return result.finally(() => signal.removeEventListener('abort', abort));
  }

  async close(sessionId?: string): Promise<void> {
    if (sessionId) this.write({ method: 'session/cancel', params: { sessionId } });
    this.fail(new Error('ACP session closed'));
    await killHarnessTree(this.child);
  }
}
