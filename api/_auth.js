// Pembantu akun. Hanya memakai Web Crypto, jadi jalan di runtime Node maupun Edge.
import { redisConfig } from './_redis.js';

export const COOKIE = 'aio_session';
export const SESSION_SEC = 60 * 60 * 24 * 30; // sesi login 30 hari
const ITER = 210000; // iterasi PBKDF2-SHA256 untuk kata sandi
const enc = new TextEncoder();

// Akun aktif kalau AUTH_SECRET (min. 32 karakter) dan Upstash Redis sudah diisi.
export function authEnabled() {
  return (process.env.AUTH_SECRET || '').length >= 32 && !!redisConfig();
}

/* ---------- utilitas encoding ---------- */
const toB64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const toUrl = b64 => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromUrl = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return s; };
const toHex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

// Perbandingan waktu-konstan supaya tidak bocor lewat selisih waktu
export function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmac(data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(process.env.AUTH_SECRET || ''),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

/* ---------- identitas email ---------- */
// Alias email dianggap akun yang sama: buang "+tag" dan, khusus Gmail, titik di nama.
export function canonicalEmail(email) {
  const [local = '', domain = ''] = String(email).toLowerCase().split('@');
  const base = local.split('+')[0];
  if (domain === 'gmail.com' || domain === 'googlemail.com') return base.replace(/\./g, '') + '@gmail.com';
  return base + '@' + domain;
}

export async function emailId(email) {
  const bytes = await crypto.subtle.digest('SHA-256', enc.encode(canonicalEmail(email)));
  return toHex(new Uint8Array(bytes)).slice(0, 32);
}

/* ---------- OTP ---------- */
export function randomOtp() {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 1000000) * 1000000; // buang nilai berlebih agar merata
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return String(buf[0] % 1000000).padStart(6, '0');
}

export async function otpHash(id, code) {
  return toHex(await hmac(`o.${id}.${code}`));
}

/* ---------- kata sandi ---------- */
async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
  return toB64(new Uint8Array(bits));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: toB64(salt), hash: await derive(password, salt, ITER), iter: ITER };
}

const DUMMY = { salt: 'AAAAAAAAAAAAAAAAAAAAAA==', hash: '', iter: ITER };

// Kalau akun tidak ada, tetap hitung hash agar waktu respons tidak membocorkan keberadaan email
export async function checkPassword(password, record) {
  const rec = record || DUMMY;
  const hash = await derive(password, fromB64(rec.salt), rec.iter);
  return !!record && safeEqual(hash, rec.hash);
}

/* ---------- sesi (cookie bertanda tangan) ---------- */
export async function signSession(payload) {
  const body = toUrl(toB64(enc.encode(JSON.stringify(payload))));
  const sig = toUrl(toB64(await hmac('s.' + body)));
  return `${body}.${sig}`;
}

export async function readSession(token) {
  if (!token || token.length > 2000) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = toUrl(toB64(await hmac('s.' + parts[0])));
  if (!safeEqual(parts[1], expected)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64(fromUrl(parts[0]))));
    if (!payload?.id || !(payload.exp > Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

// Bisa dipakai untuk req Node (headers biasa) maupun Request Edge (headers.get)
export function cookieValue(req, name = COOKIE) {
  const raw = (typeof req.headers.get === 'function' ? req.headers.get('cookie') : req.headers.cookie) || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// Mengembalikan data sesi kalau login valid, selain itu null
export async function getSession(req) {
  if (!authEnabled()) return null;
  return readSession(cookieValue(req));
}
