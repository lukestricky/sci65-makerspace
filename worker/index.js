import { getSession, handleAuthRoute, handleAdminApi } from './auth.js';

const MAX_HTML = 1000000;
const MAX_MEDIA = 1.9 * 1024 * 1024;
const MAX_VERSIONS = 50;
const MEDIA_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (err) {
      console.error(err);
      return new Response('Server error', { status: 500 });
    }
  },
};

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const isAdmin = env.ADMIN === '1';
  let session = null;

  if (isAdmin) {
    const authRes = await handleAuthRoute(request, env, url);
    if (authRes) return authRes;
    session = await getSession(request, env, url);
    if (!session) return signedOut(url);
  } else if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin/')) {
    return new Response('Not found', { status: 404 });
  }

  if (url.pathname.startsWith('/media/')) return serveMedia(request, env, ctx, url, isAdmin);

  if (isAdmin && url.pathname.startsWith('/api/')) {
    return handleApi(request, env, url, session);
  }

  const asset = await env.ASSETS.fetch(request);
  const type = asset.headers.get('content-type') || '';
  if (asset.status !== 200 || !type.includes('text/html')) {
    return isAdmin ? withAdminHeaders(asset) : asset;
  }
  return renderHtml(asset, env, url, isAdmin);
}

function signedOut(url) {
  if (url.pathname.startsWith('/api/')) return json({ error: 'signed_out' }, 401);
  return new Response(null, {
    status: 303,
    headers: { Location: '/login?next=' + encodeURIComponent(url.pathname + url.search), 'Cache-Control': 'no-store' },
  });
}

function withAdminHeaders(res) {
  const out = new Response(res.body, res);
  out.headers.set('X-Robots-Tag', 'noindex');
  out.headers.set('Cache-Control', 'no-store');
  return out;
}

function pageKey(input) {
  let p = String(input || '/');
  try {
    p = new URL(p, 'https://x.invalid').pathname;
  } catch {
    return null;
  }
  try {
    p = decodeURIComponent(p);
  } catch {
    return null;
  }
  if (p === '/' || p === '') return '/index';
  p = p.replace(/\.html$/, '').replace(/\/+$/, '');
  if (p === '' || p === '/') return '/index';
  if (p.length > 200 || !p.startsWith('/') || p.includes('..')) return null;
  return p;
}

async function renderHtml(asset, env, url, isAdmin) {
  const key = pageKey(url.pathname);
  const row = key
    ? await env.DB.prepare('SELECT html FROM pages WHERE path = ?').bind(key).first()
    : null;

  let rewriter = new HTMLRewriter();
  if (row) {
    rewriter = rewriter.on('main', {
      element(el) {
        el.setInnerContent(row.html, { html: true });
      },
    });
  }
  if (isAdmin) {
    rewriter = rewriter
      .on('head', {
        element(el) {
          el.append('<link rel="stylesheet" href="/admin/admin.css">', { html: true });
        },
      })
      .on('body', {
        element(el) {
          el.setAttribute('data-admin-page', key || '/index');
          el.append('<script src="/admin/admin.js" defer></script>', { html: true });
        },
      });
  }

  const res = rewriter.transform(asset);
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', isAdmin ? 'no-store' : 'no-cache');
  if (isAdmin) out.headers.set('X-Robots-Tag', 'noindex');
  out.headers.delete('ETag');
  return out;
}

async function serveMedia(request, env, ctx, url, isAdmin) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405 });
  }
  const id = url.pathname.slice('/media/'.length);
  if (!/^[A-Za-z0-9-]+\.(jpg|png|webp|gif)$/.test(id)) return new Response('Not found', { status: 404 });

  const cacheKey = new Request(url.origin + '/media/' + id);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const row = await env.DB.prepare('SELECT content_type, data FROM media WHERE id = ?').bind(id).first();
  if (!row) return new Response('Not found', { status: 404 });

  const res = new Response(new Uint8Array(row.data), {
    headers: {
      'content-type': row.content_type,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      ...(isAdmin ? { 'x-robots-tag': 'noindex' } : {}),
    },
  });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}

async function handleApi(request, env, url, session) {
  const email = session.email;
  const method = request.method;
  const route = url.pathname.replace(/\/+$/, '');

  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'Cross-origin request refused' }, 403);
  }

  if (route === '/api/me' && method === 'GET') {
    return json({ email, publicUrl: env.PUBLIC_URL || '' });
  }

  const adminRes = await handleAdminApi(request, env, url, route, method, session);
  if (adminRes) return adminRes;

  if (route === '/api/media' && method === 'POST') {
    const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = MEDIA_TYPES[type];
    if (!ext) return json({ error: 'Unsupported image type' }, 415);
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_MEDIA) return json({ error: 'Image too large' }, 413);
    const data = await request.arrayBuffer();
    if (data.byteLength > MAX_MEDIA) return json({ error: 'Image too large' }, 413);
    if (data.byteLength === 0) return json({ error: 'Empty body' }, 400);
    const id = crypto.randomUUID() + ext;
    await env.DB.prepare(
      'INSERT INTO media (id, content_type, data, size, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(id, type, data, data.byteLength, new Date().toISOString(), email)
      .run();
    return json({ url: '/media/' + id });
  }

  if (route === '/api/page/restore' && method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    const key = pageKey(body && body.path);
    const id = Number(body && body.id);
    if (!key || !Number.isInteger(id)) return json({ error: 'Bad request' }, 400);
    const v = await env.DB.prepare('SELECT html FROM page_versions WHERE id = ? AND path = ?').bind(id, key).first();
    if (!v) return json({ error: 'Version not found' }, 404);
    await savePage(env, key, v.html, email);
    return json({ ok: true });
  }

  if (route === '/api/page/versions' && method === 'GET') {
    const key = pageKey(url.searchParams.get('path'));
    if (!key) return json({ error: 'Bad path' }, 400);
    const { results } = await env.DB.prepare(
      'SELECT id, saved_at, saved_by FROM page_versions WHERE path = ? ORDER BY id DESC LIMIT ?'
    )
      .bind(key, MAX_VERSIONS)
      .all();
    return json(results);
  }

  if (route === '/api/page' && (method === 'PUT' || method === 'DELETE')) {
    const key = pageKey(url.searchParams.get('path'));
    if (!key) return json({ error: 'Bad path' }, 400);
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM pages WHERE path = ?').bind(key).run();
      return json({ ok: true });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    if (!body || typeof body.html !== 'string') return json({ error: 'html must be a string' }, 400);
    if (body.html.length > MAX_HTML) return json({ error: 'Page too large' }, 413);
    const savedAt = await savePage(env, key, sanitize(body.html), email);
    return json({ ok: true, savedAt });
  }

  return json({ error: 'Not found' }, 404);
}

async function savePage(env, key, html, email) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO page_versions (path, html, saved_at, saved_by) VALUES (?, ?, ?, ?)').bind(key, html, now, email),
    env.DB.prepare(
      'INSERT INTO pages (path, html, updated_at, updated_by) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(path) DO UPDATE SET html = excluded.html, updated_at = excluded.updated_at, updated_by = excluded.updated_by'
    ).bind(key, html, now, email),
    env.DB.prepare(
      'DELETE FROM page_versions WHERE path = ? AND id NOT IN (SELECT id FROM page_versions WHERE path = ? ORDER BY id DESC LIMIT ?)'
    ).bind(key, key, MAX_VERSIONS),
  ]);
  return now;
}

function sanitize(html) {
  let out = html;
  out = out.replace(/<(script|style|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '');
  out = out.replace(/<\/?(script|style|iframe|object|embed|link|meta|base)\b[^>]*>/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/\s(?:contenteditable|data-admin-[a-z0-9-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
  out = out.replace(
    /(\s(?:href|src|action|formaction|xlink:href)\s*=\s*)("\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]*)/gi,
    '$1"#"'
  );
  return out;
}
