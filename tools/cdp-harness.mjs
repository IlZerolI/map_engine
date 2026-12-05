// Minimal CDP driver: real Chrome window, real GPU frames, full-size screenshots.
// Node 24 has global fetch + WebSocket, so this needs no dependencies.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const OUT = path.resolve('screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPort(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint never came up');
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events?.push?.(msg);
      }
    });
    this.events = [];
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timeout: ${method}`));
        }
      }, 180000);
    });
  }
}

export async function launch() {
  const profile = `${process.env.TEMP}\\mapengine-cdp${process.env.FRESH_PROFILE ? '-' + Date.now() : ''}`;
  if (process.env.FRESH_PROFILE) fs.rmSync(profile, { recursive: true, force: true });

  try {
    const existing = await fetch(`http://127.0.0.1:${PORT}/json/version`);
    if (existing.ok && !process.env.FRESH_PROFILE) return { browser: null, reused: true };
  } catch {}

  const child = spawn(
    CHROME,
    [
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,MediaRouter',
      '--window-size=1460,1000',
      '--window-position=20,20',
      'about:blank',
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  await waitForPort(`http://127.0.0.1:${PORT}/json/version`);
  return { browser: child, reused: false };
}

export async function connect(url = 'about:blank') {
  const info = await waitForPort(`http://127.0.0.1:${PORT}/json/version`);
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const cdp = new CDP(ws);
  const { targetId } = await cdp.send('Target.createTarget', { url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  return { cdp, sessionId, targetId };
}

export async function setup(cdp, sessionId) {
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send('Performance.enable', {}, sessionId);
  // Always test the files on disk, not a 60-second HTTP cache entry.
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
}

export async function evaluate(cdp, sessionId, expression, awaitPromise = true) {
  const result = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise, returnByValue: true, allowUnsafeEvalBlockedByCSP: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

export async function waitFor(cdp, sessionId, expression, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const ok = await evaluate(cdp, sessionId, expression, false);
      if (ok) return true;
    } catch {}
    await sleep(300);
  }
  return false;
}

export async function shot(cdp, sessionId, name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  const file = path.join(OUT, name);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

export { sleep, evaluate as ev };
