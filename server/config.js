import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (KEY=VALUE lines). Real env vars win.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const e = process.env;
fs.mkdirSync(path.join(ROOT, 'storage'), { recursive: true });
// Signing key for video URLs; persisted so tokens survive restarts.
const keyFile = path.join(ROOT, 'storage', '.app_key');
if (!e.APP_KEY && !fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'));

export const config = {
  port: Number(e.PORT || 3000),
  host: e.HOST || undefined, // HOST=127.0.0.1 behind a reverse proxy
  // Behind Caddy/nginx every request comes from 127.0.0.1; the proxy appends the real client IP to X-Forwarded-For.
  trustProxy: e.TRUST_PROXY === '1',
  publicUrl: (e.PUBLIC_URL || `http://localhost:${e.PORT || 3000}`).replace(/\/$/, ''),
  appKey: e.APP_KEY || fs.readFileSync(keyFile, 'utf8').trim(),
  secureCookies: (e.PUBLIC_URL || '').startsWith('https://'),
  ai: { model: e.AI_MODEL || 'claude-opus-5-6', enabled: Boolean(e.ANTHROPIC_API_KEY || e.ANTHROPIC_AUTH_TOKEN) },
  qpay: {
    baseUrl: (e.QPAY_BASE_URL || 'https://merchant.qpay.mn').replace(/\/$/, ''),
    clientId: e.QPAY_CLIENT_ID, clientSecret: e.QPAY_CLIENT_SECRET, invoiceCode: e.QPAY_INVOICE_CODE,
    get configured() { return Boolean(this.clientId && this.clientSecret && this.invoiceCode); },
  },
  stripe: {
    secretKey: e.STRIPE_SECRET_KEY, webhookSecret: e.STRIPE_WEBHOOK_SECRET,
    get configured() { return Boolean(this.secretKey); },
  },
  mail: { resendKey: e.RESEND_API_KEY, from: e.MAIL_FROM },
  ffmpeg: e.FFMPEG_PATH || 'ffmpeg',
};
