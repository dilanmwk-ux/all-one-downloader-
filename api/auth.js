import nodemailer from 'nodemailer';
import { checkLimit } from './_limit.js';
import { redis } from './_redis.js';
import {
  COOKIE, SESSION_SEC, authEnabled, checkPassword, cookieValue, emailId, hashPassword,
  otpHash, randomOtp, readSession, safeEqual, signSession
} from './_auth.js';

const OTP_TTL = 600;    // kode OTP berlaku 10 menit
const COOLDOWN = 60;    // jeda kirim ulang kode (detik)
const MAX_TRIES = 5;    // salah memasukkan kode maksimal 5 kali

// Email sekali pakai yang ditolak. Tambah atau hapus domain sesuai kebutuhan.
const BLOCKED_DOMAINS = [
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', 'yopmail.com',
  '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'trashmail.com', 'getnada.com',
  'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mohmal.com', 'emailondeck.com'
];

const send = (res, status, body) => res.status(status).json(body);

// Email developer: akun dengan email ini (sudah terverifikasi OTP) otomatis berperan "dev"
const DEV_EMAIL = () => process.env.DEV_EMAIL || 'muhammadfajarr1p@gmail.com';
async function publicUser(id, user) {
  return {
    name: user.name,
    email: user.email,
    uid: id.slice(0, 16),
    role: id === await emailId(DEV_EMAIL()) ? 'dev' : 'user',
    bio: user.bio || '',
    avatar: user.avatarV || 0,
    created: user.created || 0
  };
}
const clientIp = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();

const cleanName = v => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
const normEmail = v => String(v ?? '').trim().toLowerCase();
const EMAIL_RE = /^[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,24}$/i;

function emailError(email) {
  if (email.length > 254 || !EMAIL_RE.test(email) || email.includes('..')) return 'Masukkan alamat email yang valid.';
  const domain = email.split('@')[1];
  if (BLOCKED_DOMAINS.some(d => domain === d || domain.endsWith('.' + d))) return 'Email sekali pakai tidak diterima. Gunakan email aktif milikmu.';
  return '';
}

function duration(sec) {
  return sec >= 90 ? `${Math.ceil(sec / 60)} menit` : `${Math.max(1, Math.ceil(sec))} detik`;
}

// true = sudah membalas (ditolak), false = lanjut
async function limited(res, scope, key, max, windowSec, message) {
  const r = await checkLimit(scope, key, max, windowSec, true);
  if (r.ok) return false;
  if (r.unavailable) { send(res, 503, { error: 'Layanan akun sedang bermasalah. Coba lagi sebentar lagi.' }); return true; }
  res.setHeader('Retry-After', String(r.retryAfter));
  send(res, 429, { error: message || `Terlalu banyak percobaan. Coba lagi dalam ${duration(r.retryAfter)}.`, retryAfter: r.retryAfter });
  return true;
}

function cookieHeader(req, value, maxAge) {
  const insecure = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() === 'http'; // vercel dev
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${insecure ? '' : '; Secure'}`;
}

async function startSession(req, res, id, user) {
  const token = await signSession({ id, name: user.name, email: user.email, exp: Math.floor(Date.now() / 1000) + SESSION_SEC });
  res.setHeader('Set-Cookie', cookieHeader(req, token, SESSION_SEC));
  return publicUser(id, user);
}

/* ---------- pengiriman email OTP lewat Gmail SMTP ---------- */
let transport;
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendOtp(to, name, code) {
  const user = process.env.GMAIL_USER;
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (!user || !pass) throw Object.assign(new Error('Gmail belum dikonfigurasi'), { code: 'NOMAIL' });
  transport ||= nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
  await transport.sendMail({
    from: `"All-In-One Downloader" <${user}>`,
    to,
    subject: `${code} adalah kode verifikasimu`,
    text: `Halo ${name},\n\nKode verifikasi All-In-One Downloader: ${code}\nKode berlaku 10 menit. Jangan bagikan kode ini ke siapa pun.\n\nJika kamu tidak mendaftar, abaikan email ini.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px;border:2px solid #000;border-radius:16px">
      <p style="margin:0 0 6px;font-size:18px;font-weight:800">All-In-One Downloader</p>
      <p style="margin:0 0 18px;color:#444">Halo ${escapeHtml(name)}, ini kode verifikasi emailmu:</p>
      <p style="margin:0 0 18px;padding:14px;background:#b8ff01;border:2px solid #000;border-radius:12px;text-align:center;font:800 32px monospace;letter-spacing:8px">${code}</p>
      <p style="margin:0;color:#666;font-size:13px">Kode berlaku 10 menit. Jangan bagikan kode ini ke siapa pun. Jika kamu tidak mendaftar, abaikan email ini.</p>
    </div>`
  });
}

/* ---------- aksi ---------- */
async function register(req, res, body) {
  const name = cleanName(body.name);
  const email = normEmail(body.email);
  const password = String(body.password ?? '');

  if (name.length < 2 || name.length > 40) return send(res, 400, { error: 'Nama harus 2 sampai 40 karakter.' });
  const emailProblem = emailError(email);
  if (emailProblem) return send(res, 400, { error: emailProblem });
  if (password.length < 8) return send(res, 400, { error: 'Kata sandi minimal 8 karakter.' });
  if (password.length > 128) return send(res, 400, { error: 'Kata sandi maksimal 128 karakter.' });

  // Kolom jebakan: manusia tidak melihatnya, bot biasanya mengisinya
  if (body.hp_check) return send(res, 200, { ok: true, email, cooldown: COOLDOWN });

  const ip = clientIp(req);
  if (await limited(res, 'reg-ip', ip, 6, 3600)) return;
  if (await limited(res, 'reg-ip-day', ip, 15, 86400)) return;

  const id = await emailId(email);
  const [exists] = await redis(['EXISTS', 'u:' + id]);
  if (exists) return send(res, 409, { error: 'Email ini sudah terdaftar. Silakan masuk.' });

  // Jeda antar-kirim per email
  const [lock] = await redis(['SET', 'pc:' + id, '1', 'NX', 'EX', COOLDOWN]);
  if (lock !== 'OK') {
    const [ttl] = await redis(['TTL', 'pc:' + id]);
    return send(res, 429, { error: `Kode sudah dikirim. Tunggu ${duration(Math.max(ttl, 1))} untuk mengirim ulang.`, retryAfter: Math.max(ttl, 1), cooldown: Math.max(ttl, 1), sent: true });
  }
  if (await limited(res, 'otp-email', id, 3, 3600, 'Terlalu banyak kode dikirim ke email ini. Coba lagi dalam 1 jam.')) return;
  if (await limited(res, 'otp-day', 'all', 400, 86400, 'Kuota pengiriman kode hari ini sudah penuh. Coba lagi besok.')) return;

  const code = randomOtp();
  const pending = { name, email, pw: await hashPassword(password), otp: await otpHash(id, code) };
  await redis(['SET', 'p:' + id, JSON.stringify(pending), 'EX', OTP_TTL], ['DEL', 'pt:' + id]);

  try {
    await sendOtp(email, name, code);
  } catch (e) {
    await redis(['DEL', 'p:' + id], ['DEL', 'pc:' + id]);
    console.error('Gagal kirim OTP:', e.message);
    return send(res, e.code === 'NOMAIL' ? 503 : 502, { error: e.code === 'NOMAIL' ? 'Pengiriman email belum dikonfigurasi di server.' : 'Gagal mengirim kode ke email itu. Pastikan alamatnya benar lalu coba lagi.' });
  }
  return send(res, 200, { ok: true, email, cooldown: COOLDOWN });
}

async function resend(req, res, body) {
  const email = normEmail(body.email);
  if (emailError(email)) return send(res, 400, { error: 'Masukkan alamat email yang valid.' });
  const id = await emailId(email);

  const [raw] = await redis(['GET', 'p:' + id]);
  if (!raw) return send(res, 400, { error: 'Pendaftaran sudah kedaluwarsa. Isi formulir daftar lagi.', expired: true });

  const [lock] = await redis(['SET', 'pc:' + id, '1', 'NX', 'EX', COOLDOWN]);
  if (lock !== 'OK') {
    const [ttl] = await redis(['TTL', 'pc:' + id]);
    return send(res, 429, { error: `Tunggu ${duration(Math.max(ttl, 1))} sebelum mengirim ulang kode.`, retryAfter: Math.max(ttl, 1), cooldown: Math.max(ttl, 1) });
  }
  if (await limited(res, 'resend-ip', clientIp(req), 10, 3600)) return;
  if (await limited(res, 'otp-email', id, 3, 3600, 'Terlalu banyak kode dikirim ke email ini. Coba lagi dalam 1 jam.')) return;
  if (await limited(res, 'otp-day', 'all', 400, 86400, 'Kuota pengiriman kode hari ini sudah penuh. Coba lagi besok.')) return;

  const pending = JSON.parse(raw);
  const code = randomOtp();
  pending.otp = await otpHash(id, code);
  await redis(['SET', 'p:' + id, JSON.stringify(pending), 'EX', OTP_TTL], ['DEL', 'pt:' + id]);
  try {
    await sendOtp(pending.email, pending.name, code);
  } catch (e) {
    await redis(['DEL', 'pc:' + id]);
    console.error('Gagal kirim ulang OTP:', e.message);
    return send(res, 502, { error: 'Gagal mengirim kode. Coba lagi sebentar lagi.' });
  }
  return send(res, 200, { ok: true, cooldown: COOLDOWN });
}

async function verify(req, res, body) {
  const email = normEmail(body.email);
  const code = String(body.code ?? '').trim();
  if (emailError(email)) return send(res, 400, { error: 'Masukkan alamat email yang valid.' });
  if (!/^\d{6}$/.test(code)) return send(res, 400, { error: 'Kode terdiri dari 6 angka.' });
  if (await limited(res, 'verify-ip', clientIp(req), 20, 600)) return;

  const id = await emailId(email);
  const [raw] = await redis(['GET', 'p:' + id]);
  if (!raw) return send(res, 400, { error: 'Kode sudah kedaluwarsa. Daftar lagi untuk mendapat kode baru.', expired: true });

  // Hitung percobaan secara atomik supaya tebakan paralel tetap dibatasi
  const [tries] = await redis(['INCR', 'pt:' + id], ['EXPIRE', 'pt:' + id, OTP_TTL]);
  const pending = JSON.parse(raw);
  if (tries > MAX_TRIES || !safeEqual(await otpHash(id, code), pending.otp)) {
    if (tries >= MAX_TRIES) {
      await redis(['DEL', 'p:' + id], ['DEL', 'pt:' + id]);
      return send(res, 429, { error: 'Terlalu banyak salah memasukkan kode. Daftar lagi untuk mendapat kode baru.', expired: true });
    }
    return send(res, 400, { error: `Kode salah. Sisa percobaan: ${MAX_TRIES - tries}.` });
  }

  const user = { name: pending.name, email: pending.email, pw: pending.pw, created: Date.now() };
  const [created] = await redis(['SET', 'u:' + id, JSON.stringify(user), 'NX']);
  await redis(['DEL', 'p:' + id], ['DEL', 'pt:' + id], ['DEL', 'pc:' + id]);
  if (created !== 'OK') return send(res, 409, { error: 'Email ini sudah terdaftar. Silakan masuk.' });
  return send(res, 200, { ok: true, user: await startSession(req, res, id, user) });
}

async function login(req, res, body) {
  const email = normEmail(body.email);
  const password = String(body.password ?? '');
  if (!EMAIL_RE.test(email) || !password || password.length > 128) return send(res, 401, { error: 'Email atau kata sandi salah.' });

  const id = await emailId(email);
  if (await limited(res, 'login-ip', clientIp(req), 15, 600)) return;
  if (await limited(res, 'login-email', id, 8, 600, 'Terlalu banyak percobaan masuk untuk email ini. Coba lagi beberapa menit lagi.')) return;

  const [raw] = await redis(['GET', 'u:' + id]);
  const user = raw ? JSON.parse(raw) : null;
  const ok = await checkPassword(password, user?.pw);
  if (!ok) return send(res, 401, { error: 'Email atau kata sandi salah.' });
  return send(res, 200, { ok: true, user: await startSession(req, res, id, user) });
}

// Ambil akun yang sedang login (atau balas 401)
async function currentUser(req, res) {
  const session = await readSession(cookieValue(req));
  const [raw] = session ? await redis(['GET', 'u:' + session.id]) : [null];
  if (!raw) { send(res, 401, { error: 'Sesimu berakhir. Silakan masuk lagi.', code: 'AUTH_REQUIRED' }); return null; }
  return { id: session.id, user: JSON.parse(raw) };
}

async function profile(req, res, body) {
  const cur = await currentUser(req, res);
  if (!cur) return;
  const name = cleanName(body.name);
  const bio = cleanName(body.bio ?? '');
  if (name.length < 2 || name.length > 40) return send(res, 400, { error: 'Nama harus 2 sampai 40 karakter.' });
  if (bio.length > 80) return send(res, 400, { error: 'Bio maksimal 80 karakter.' });
  if (await limited(res, 'profile-user', cur.id, 30, 3600)) return;
  cur.user.name = name;
  cur.user.bio = bio;
  await redis(['SET', 'u:' + cur.id, JSON.stringify(cur.user)]);
  return send(res, 200, { ok: true, user: await publicUser(cur.id, cur.user) });
}

const MAX_AVATAR = 150 * 1024; // 150 KB setelah dikecilkan di browser
async function avatar(req, res, body) {
  const cur = await currentUser(req, res);
  if (!cur) return;
  if (await limited(res, 'avatar-user', cur.id, 10, 3600)) return;
  if (body.remove) {
    await redis(['DEL', 'av:' + cur.id]);
    cur.user.avatarV = 0;
  } else {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(body.image ?? ''));
    if (!m) return send(res, 400, { error: 'Format foto tidak didukung. Pilih foto JPG, PNG, atau WebP.' });
    const bytes = Buffer.from(m[1], 'base64');
    if (bytes.length > MAX_AVATAR) return send(res, 413, { error: 'Foto terlalu besar. Pilih foto lain.' });
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return send(res, 400, { error: 'File foto tidak valid.' });
    await redis(['SET', 'av:' + cur.id, m[1]]);
    cur.user.avatarV = Date.now();
  }
  await redis(['SET', 'u:' + cur.id, JSON.stringify(cur.user)]);
  return send(res, 200, { ok: true, user: await publicUser(cur.id, cur.user) });
}

async function avatarImage(req, res) {
  const session = await readSession(cookieValue(req));
  const [b64] = session ? await redis(['GET', 'av:' + session.id]) : [null];
  if (!b64) return send(res, 404, { error: 'Tidak ada foto.' });
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400'); // alamat memakai ?v= supaya foto baru langsung terpakai
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.statusCode = 200;
  return res.end(Buffer.from(b64, 'base64'));
}

async function me(req, res) {
  if (!authEnabled()) return send(res, 200, { enabled: false });
  const session = await readSession(cookieValue(req));
  if (!session) return send(res, 200, { enabled: true, user: null });
  let user = { name: session.name, email: session.email };
  try {
    const [raw] = await redis(['GET', 'u:' + session.id]);
    if (!raw) { // akun sudah dihapus
      res.setHeader('Set-Cookie', cookieHeader(req, '', 0));
      return send(res, 200, { enabled: true, user: null });
    }
    user = JSON.parse(raw);
  } catch (e) { console.error('me:', e.message); }
  return send(res, 200, { enabled: true, user: await publicUser(session.id, user) });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const action = String(req.query?.action || '');

  if (action === 'me') {
    if (req.method !== 'GET') return send(res, 405, { error: 'Metode tidak diizinkan.' });
    try { return await me(req, res); } catch (e) { console.error('auth me:', e.message); return send(res, 500, { error: 'Terjadi kesalahan di server.' }); }
  }

  if (action === 'avatar' && req.method === 'GET') {
    if (!authEnabled()) return send(res, 404, { error: 'Tidak ada foto.' });
    try { return await avatarImage(req, res); } catch (e) { console.error('avatar get:', e.message); return send(res, 500, { error: 'Terjadi kesalahan di server.' }); }
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'Metode tidak diizinkan.' });
  // Hanya terima dari halaman sendiri
  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.headers.host; } catch {}
    if (!ok) return send(res, 403, { error: 'Permintaan ditolak.' });
  }
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'Format permintaan tidak didukung.' });

  if (action === 'logout') {
    res.setHeader('Set-Cookie', cookieHeader(req, '', 0));
    return send(res, 200, { ok: true });
  }
  if (!authEnabled()) return send(res, 503, { error: 'Fitur akun belum diaktifkan di server.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== 'object') return send(res, 400, { error: 'Data tidak valid.' });

  const actions = { register, resend, verify, login, profile, avatar };
  if (!actions[action]) return send(res, 404, { error: 'Aksi tidak dikenal.' });
  try {
    return await actions[action](req, res, body);
  } catch (e) {
    console.error('auth', action, e.message);
    return send(res, 500, { error: 'Terjadi kesalahan di server. Coba lagi sebentar lagi.' });
  }
}
