const PBKDF2_ITERATIONS = 100000;
const SESSION_SECONDS = 14 * 24 * 60 * 60;
const INVITE_MS = 48 * 60 * 60 * 1000;
const FAIL_LIMIT = 8;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;
const DUMMY_SALT = new Uint8Array(16);

const enc = new TextEncoder();

/* ---------- crypto ---------- */

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toB64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken() {
  return toB64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return { pass_hash: toHex(hash), salt: toHex(salt), iterations: PBKDF2_ITERATIONS };
}

async function checkPassword(password, row) {
  const salt = row ? fromHex(row.salt) : DUMMY_SALT;
  const iterations = row ? row.iterations : PBKDF2_ITERATIONS;
  const hash = await derive(password, salt, iterations);
  const ok = timingSafeEqual(hash, row ? fromHex(row.pass_hash) : new Uint8Array(32));
  return !!row && ok;
}

/* ---------- helpers ---------- */

export function normEmail(v) {
  return String(v || '').trim().toLowerCase();
}

function validEmail(e) {
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

function passwordError(p) {
  if (p.length < MIN_PASSWORD) return 'Password must be at least ' + MIN_PASSWORD + ' characters.';
  if (p.length > MAX_PASSWORD) return 'Password must be at most ' + MAX_PASSWORD + ' characters.';
  return '';
}

function isLocal(url) {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

function cookieName(url) {
  return isLocal(url) ? 'sid' : '__Host-sid';
}

function sessionCookie(url, value, maxAge) {
  const secure = isLocal(url) ? '' : '; Secure';
  return cookieName(url) + '=' + value + '; Path=/; HttpOnly' + secure + '; SameSite=Strict; Max-Age=' + maxAge;
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function safeNext(v) {
  const s = String(v || '');
  return s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') ? s : '/';
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function originOk(request, url) {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

function redirect(location, setCookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return new Response(null, { status: 303, headers });
}

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}

/* ---------- sessions ---------- */

export async function getSession(request, env, url) {
  if (env.DEV_BYPASS_EMAIL && isLocal(url)) return { email: env.DEV_BYPASS_EMAIL, idHash: '' };
  const token = readCookie(request, cookieName(url));
  if (!token) return null;
  const idHash = await sha256Hex(token);
  const row = await env.DB.prepare('SELECT email FROM sessions WHERE id_hash = ? AND expires_at > ?')
    .bind(idHash, new Date().toISOString())
    .first();
  return row ? { email: row.email, idHash } : null;
}

async function newSession(env, email) {
  const token = randomToken();
  const now = Date.now();
  const stmt = env.DB.prepare('INSERT INTO sessions (id_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(
    await sha256Hex(token),
    email,
    new Date(now).toISOString(),
    new Date(now + SESSION_SECONDS * 1000).toISOString()
  );
  return { token, stmt };
}

async function purgeExpired(env) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM invites WHERE expires_at <= ? OR used_at IS NOT NULL').bind(now),
    env.DB.prepare('DELETE FROM login_failures WHERE at <= ?').bind(new Date(Date.now() - FAIL_WINDOW_MS).toISOString()),
  ]);
}

/* ---------- pages ---------- */

const CSS = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:#F6F6F7;color:#212121;font:400 17px/1.5 'Open Sans',system-ui,sans-serif}
.bar{background:#002452;color:#fff;border-bottom:4px solid #FABD0F;padding:16px 20px;font-weight:700;font-size:18px}
main{max-width:420px;margin:40px auto;padding:0 16px}
.card{background:#fff;border:1px solid #D9DADC;border-radius:8px;padding:28px;box-shadow:0 2px 10px rgba(0,36,82,.08)}
h1{margin:0 0 6px;color:#002452;font-size:24px}
p{margin:0 0 16px;color:#4A4F57}
label{display:block;margin:16px 0 6px;font-weight:600;color:#002452;font-size:15px}
input{width:100%;min-height:44px;padding:8px 12px;border:1px solid #A7A9AC;border-radius:8px;font:inherit}
input:focus-visible{outline:3px solid #1A4771;outline-offset:2px}
button{width:100%;min-height:46px;margin-top:22px;padding:10px 16px;border:0;border-radius:8px;background:#FABD0F;color:#002452;font:700 16px 'Open Sans',system-ui,sans-serif;cursor:pointer}
button:hover{background:#ffd04a}
button:focus-visible{outline:3px solid #002452;outline-offset:2px}
.err{margin:16px 0 0;padding:10px 12px;border-left:4px solid #B90D30;background:#fbeaee;color:#7d0920;border-radius:4px;font-size:15px}
.email{font-weight:600;color:#212121;word-break:break-all}
`;

function shell(title, inner, status = 200) {
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + esc(title) + ' · SCI \'65 Maker Space</title>' +
    '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap">' +
    '<style>' + CSS + '</style></head><body>' +
    '<div class="bar">SCI \'65 Maker Space · Admin</div><main><div class="card">' + inner + '</div></main></body></html>';
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}

function errBlock(msg) {
  return msg ? '<div class="err" role="alert">' + esc(msg) + '</div>' : '';
}

function loginPage(error, next, email, status = 200) {
  return shell(
    'Sign in',
    '<h1>Sign in</h1><p>Use your admin email and password.</p>' +
      '<form method="post" action="/login">' +
      '<input type="hidden" name="next" value="' + esc(next) + '">' +
      '<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required value="' + esc(email) + '"' + (email ? '' : ' autofocus') + '>' +
      '<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required' + (email ? ' autofocus' : '') + '>' +
      errBlock(error) +
      '<button type="submit">Sign in</button></form>',
    status
  );
}

function invitePage(token, email, error, status = 200) {
  return shell(
    'Set your password',
    '<h1>Set your password</h1><p>For <span class="email">' + esc(email) + '</span></p>' +
      '<form method="post" action="/invite">' +
      '<input type="hidden" name="token" value="' + esc(token) + '">' +
      '<label for="password">New password</label><input id="password" name="password" type="password" autocomplete="new-password" minlength="' + MIN_PASSWORD + '" maxlength="' + MAX_PASSWORD + '" required autofocus>' +
      '<label for="confirm">Confirm password</label><input id="confirm" name="confirm" type="password" autocomplete="new-password" minlength="' + MIN_PASSWORD + '" maxlength="' + MAX_PASSWORD + '" required>' +
      errBlock(error) +
      '<button type="submit">Save password and sign in</button></form>',
    status
  );
}

function inviteInvalidPage() {
  return shell(
    'Invite',
    '<h1>Invite link</h1><div class="err" role="alert">This invite link is invalid or has expired. Ask an admin for a new one.</div>',
    400
  );
}

async function findInvite(env, token) {
  if (!token) return null;
  return env.DB.prepare('SELECT token_hash, email, created_by FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(await sha256Hex(token), new Date().toISOString())
    .first();
}

/* ---------- public auth routes ---------- */

export async function handleAuthRoute(request, env, url) {
  const route = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  if (route === '/login' && method === 'GET') {
    return loginPage('', safeNext(url.searchParams.get('next')), '');
  }
  if (route === '/invite' && method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const invite = await findInvite(env, token);
    return invite ? invitePage(token, invite.email, '') : inviteInvalidPage();
  }
  if (route !== '/login' && route !== '/invite' && route !== '/logout') return null;
  if (method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  if (!originOk(request, url)) return new Response('Cross-origin request refused', { status: 403 });

  const form = await request.formData().catch(() => null);
  const field = (k) => {
    const v = form && form.get(k);
    return typeof v === 'string' ? v : '';
  };

  if (route === '/login') return login(request, env, url, field);
  if (route === '/invite') return acceptInvite(env, url, field);

  const token = readCookie(request, cookieName(url));
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256Hex(token)).run();
  return redirect('/login', sessionCookie(url, '', 0));
}

async function login(request, env, url, field) {
  const email = normEmail(field('email'));
  const password = field('password');
  const next = safeNext(field('next'));
  const ipKey = 'ip:' + (request.headers.get('CF-Connecting-IP') || 'unknown');
  const emailKey = 'email:' + email;

  await purgeExpired(env);
  const since = new Date(Date.now() - FAIL_WINDOW_MS).toISOString();
  const { results } = await env.DB.prepare('SELECT key, COUNT(*) AS n FROM login_failures WHERE key IN (?, ?) AND at > ? GROUP BY key')
    .bind(ipKey, emailKey, since)
    .all();
  if (results.some((r) => r.n >= FAIL_LIMIT)) {
    return loginPage('Too many attempts. Try again in 15 minutes.', next, email, 429);
  }

  const row = email ? await env.DB.prepare('SELECT * FROM admins WHERE email = ?').bind(email).first() : null;
  const ok = await checkPassword(password, row);
  if (!ok) {
    const at = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').bind(ipKey, at),
      env.DB.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').bind(emailKey, at),
    ]);
    return loginPage('Email or password is incorrect.', next, email, 401);
  }

  const session = await newSession(env, email);
  await session.stmt.run();
  return redirect(next, sessionCookie(url, session.token, SESSION_SECONDS));
}

async function acceptInvite(env, url, field) {
  const token = field('token');
  const invite = await findInvite(env, token);
  if (!invite) return inviteInvalidPage();

  const password = field('password');
  if (password !== field('confirm')) return invitePage(token, invite.email, 'Passwords do not match.', 400);
  const perr = passwordError(password);
  if (perr) return invitePage(token, invite.email, perr, 400);

  const now = new Date().toISOString();
  const creds = await hashPassword(password);
  const claimed = await env.DB.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(now, invite.token_hash, now)
    .run();
  if (claimed.meta.changes !== 1) return inviteInvalidPage();
  const session = await newSession(env, invite.email);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO admins (email, pass_hash, salt, iterations, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(email) DO UPDATE SET pass_hash = excluded.pass_hash, salt = excluded.salt, iterations = excluded.iterations'
    ).bind(invite.email, creds.pass_hash, creds.salt, creds.iterations, now, invite.created_by),
    env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(invite.email),
    session.stmt,
  ]);
  return redirect('/', sessionCookie(url, session.token, SESSION_SECONDS));
}

/* ---------- admin APIs ---------- */

export async function handleAdminApi(request, env, url, route, method, session) {
  const email = session.email;

  if (route === '/api/admins' && method === 'GET') {
    const now = new Date().toISOString();
    const [admins, invites] = await Promise.all([
      env.DB.prepare('SELECT email, created_at, created_by FROM admins ORDER BY created_at').all(),
      env.DB.prepare('SELECT email, expires_at, created_by FROM invites WHERE used_at IS NULL AND expires_at > ? ORDER BY expires_at')
        .bind(now)
        .all(),
    ]);
    return jsonRes({ admins: admins.results, invites: invites.results });
  }

  if (route === '/api/admins/invite' && method === 'POST') {
    const body = await readJson(request);
    const target = normEmail(body && body.email);
    if (!validEmail(target)) return jsonRes({ error: 'Enter a valid email address' }, 400);
    const token = randomToken();
    const now = Date.now();
    const expires = new Date(now + INVITE_MS).toISOString();
    await env.DB.prepare('INSERT INTO invites (token_hash, email, expires_at, created_at, created_by) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), target, expires, new Date(now).toISOString(), email)
      .run();
    return jsonRes({ url: url.origin + '/invite?token=' + token, expires_at: expires });
  }

  if (route === '/api/admins' && method === 'DELETE') {
    const target = normEmail(url.searchParams.get('email'));
    if (target === email) return jsonRes({ error: "You can't remove yourself" }, 400);
    const exists = await env.DB.prepare('SELECT email FROM admins WHERE email = ?').bind(target).first();
    if (!exists) return jsonRes({ error: 'Admin not found' }, 404);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM admins').first();
    if (count.n <= 1) return jsonRes({ error: "You can't remove the last admin" }, 400);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM admins WHERE email = ?').bind(target),
      env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(target),
      env.DB.prepare('DELETE FROM invites WHERE email = ?').bind(target),
    ]);
    return jsonRes({ ok: true });
  }

  if (route === '/api/password' && method === 'POST') {
    const body = await readJson(request);
    const current = body && typeof body.current === 'string' ? body.current : '';
    const next = body && typeof body.next === 'string' ? body.next : '';
    const perr = passwordError(next);
    if (perr) return jsonRes({ error: perr }, 400);
    const row = await env.DB.prepare('SELECT * FROM admins WHERE email = ?').bind(email).first();
    if (!(await checkPassword(current, row))) return jsonRes({ error: 'Current password is incorrect' }, 400);
    const creds = await hashPassword(next);
    await env.DB.batch([
      env.DB.prepare('UPDATE admins SET pass_hash = ?, salt = ?, iterations = ? WHERE email = ?').bind(
        creds.pass_hash,
        creds.salt,
        creds.iterations,
        email
      ),
      env.DB.prepare('DELETE FROM sessions WHERE email = ? AND id_hash != ?').bind(email, session.idHash),
    ]);
    return jsonRes({ ok: true });
  }

  return null;
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
