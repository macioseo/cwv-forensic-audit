import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

export const TZ_OFFSET = '-03:00';

/** ISO 8601 com fuso de Brasília (-03:00), independente do fuso do host. */
export function isoLocal(d = new Date()): string {
  const shifted = new Date(d.getTime() - 3 * 3600 * 1000);
  return shifted.toISOString().replace('Z', TZ_OFFSET).replace(/\.\d{3}/, '');
}
export function dateStamp(d = new Date()): string {
  return isoLocal(d).slice(0, 10);
}
export function yearMonthShort(d = new Date()): string {
  return isoLocal(d).slice(2, 7); // YY-MM (ex.: 26-12)
}
export function safeFolderName(s: string): string {
  return String(s || 'Cliente').replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Cliente';
}

export function ensureDir(p: string) { fs.mkdirSync(p, { recursive: true }); return p; }

export function slug(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'item';
}

export function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

export async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`Timeout (${ms} ms): ${label}`)), ms); });
  try { return await Promise.race([p, timeout]); } finally { clearTimeout(t!); }
}

export function round(n: number | undefined | null, d = 0): number | undefined {
  if (n === undefined || n === null || Number.isNaN(n)) return undefined;
  const f = 10 ** d; return Math.round(n * f) / f;
}

export function fmtMs(n?: number | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return n >= 1000 ? `${(n / 1000).toFixed(2).replace('.', ',')} s` : `${Math.round(n)} ms`;
}
export function fmtCls(n?: number | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return n.toFixed(3).replace('.', ',');
}
export function fmtMetric(metric: string, v?: number | null): string {
  return metric === 'CLS' ? fmtCls(v) : fmtMs(v);
}

/** Uso de CPU do host em uma janela curta (Windows não tem loadavg). */
export async function hostCpuUsage(sampleMs = 1000): Promise<number> {
  const a = os.cpus();
  await sleep(sampleMs);
  const b = os.cpus();
  let idle = 0, total = 0;
  b.forEach((c, i) => {
    const pa = a[i].times, pb = c.times;
    const ti = (pb.user - pa.user) + (pb.nice - pa.nice) + (pb.sys - pa.sys) + (pb.irq - pa.irq) + (pb.idle - pa.idle);
    idle += pb.idle - pa.idle; total += ti;
  });
  return total ? Math.round((1 - idle / total) * 100) : 0;
}

/** Remove dados sensíveis de URLs e textos (tokens, e-mails, CPFs, sessões). */
export function sanitize(s: string): string {
  if (!s) return s;
  return s
    .replace(/([?&](?:token|access_token|auth|key|apikey|api_key|session|sessionid|sid|password|pwd|email|e-mail|cpf|jwt|code|signature|sig)=)[^&#\s"']*/gi, '$1[REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[JWT]');
}

export function readJson<T = any>(p: string): T { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); }

export function loadDotEnv(dir: string) {
  const p = path.join(dir, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export const log = {
  t0: Date.now(),
  stamp() { const s = Math.round((Date.now() - this.t0) / 1000); return `[${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}]`; },
  info(...a: any[]) { console.log(this.stamp(), ...a); },
  warn(...a: any[]) { console.warn(this.stamp(), '⚠', ...a); },
  error(...a: any[]) { console.error(this.stamp(), '✖', ...a); },
};

export function normalizeUrl(u: string): string {
  try { const x = new URL(u); x.hash = ''; return x.toString(); } catch { return u; }
}
export function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a), y = new URL(b);
    const p = (s: string) => s.replace(/\/+$/, '') || '/';
    return x.host.replace(/^www\./, '') === y.host.replace(/^www\./, '') && p(x.pathname) === p(y.pathname);
  } catch { return a === b; }
}
