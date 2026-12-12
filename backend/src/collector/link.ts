// TCP client for the probe (real QNX or simulated): line splitting, hello timeout (2 s), typed messages.
import { EventEmitter } from 'node:events';
import { Socket, connect } from 'node:net';
import { HelloMsg, LineSplitter, TargetMsg, WireParseError, parseTargetLine } from './wire.js';

export class TargetUnreachableError extends Error {
  constructor(public host: string, public port: number, public reason: string) { super(`cannot reach the QNX probe at ${host}:${port} (${reason})`); }
}

export interface LinkEvents { message: (m: TargetMsg) => void; close: (reason: string) => void }

export class ProbeLink extends EventEmitter {
  private sock: Socket | null = null;
  private splitter = new LineSplitter();
  private closed = false;
  hello: HelloMsg | null = null;
  lastSeen = 0;

  constructor(public host: string, public port: number) { super(); }

  /** Connect and wait for `hello` (timeout covers connect + hello). */
  connect(timeoutMs = 2000): Promise<HelloMsg> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (reason: string) => {
        if (settled) return; settled = true; clearTimeout(timer); this.destroy();
        reject(new TargetUnreachableError(this.host, this.port, reason));
      };
      const timer = setTimeout(() => fail(this.sock?.connecting ? 'connect ETIMEDOUT' : 'no hello within 2 s'), timeoutMs);
      const sock = connect({ host: this.host, port: this.port });
      this.sock = sock;
      sock.setNoDelay(true);
      sock.setEncoding('utf8');
      sock.on('error', (e: NodeJS.ErrnoException) => {
        if (!settled) fail(e.code ? `connect ${e.code}` : e.message);
        else this.handleClose(`socket error: ${e.code ?? e.message}`);
      });
      sock.on('close', () => { if (!settled) fail('connection closed before hello'); else this.handleClose('connection closed by target'); });
      sock.on('data', (chunk: string) => {
        let lines: string[];
        try { lines = this.splitter.push(chunk); } catch (e) { this.handleClose((e as Error).message); return; }
        for (const line of lines) {
          let msg: TargetMsg;
          try { msg = parseTargetLine(line); } catch (e) {
            if (e instanceof WireParseError) { this.emit('protocol_error', e.message); continue; }
            throw e;
          }
          this.lastSeen = Date.now();
          if (!settled) {
            if (msg.type === 'hello') { settled = true; clearTimeout(timer); this.hello = msg; resolve(msg); continue; }
            if (msg.type === 'error') { fail(`${msg.code}: ${msg.message}`); return; }
            continue;
          }
          this.emit('message', msg);
        }
      });
    });
  }

  send(line: string): void {
    if (!this.sock || this.closed) return;
    this.sock.write(line.endsWith('\n') ? line : line + '\n');
  }

  /** Politely QUIT and close. */
  quit(): void { this.send('QUIT'); setTimeout(() => this.destroy(), 200).unref(); }

  destroy(): void {
    this.closed = true;
    if (this.sock) { this.sock.removeAllListeners('data'); this.sock.destroy(); }
  }

  private handleClose(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.sock?.destroy();
    this.emit('close', reason);
  }
}

/** One-shot handshake: connect, read hello, QUIT. */
export async function probeHandshake(host: string, port: number, timeoutMs = 2000): Promise<HelloMsg> {
  const link = new ProbeLink(host, port);
  const hello = await link.connect(timeoutMs);
  link.quit();
  return hello;
}
