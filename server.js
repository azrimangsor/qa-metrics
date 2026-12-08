'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store } = require('./lib/store');
const { hashPassword, verifyPassword, passwordProblem, DUMMY_HASH, SessionStore, RateLimiter, safeEqual } = require('./lib/security');
const { validateAnswers } = require('./public/js/scoring.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE = 'qa_admin';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};
const PAGES = { '/': 'index.html', '/admin': 'admin.html', '/privacy': 'privacy.html', '/my-data': 'my-data.html' };

function securityHeaders(res, secure) {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=(), browsing-topics=()');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    if (!type.startsWith('application/json')) return reject(new HttpError(415, 'Content-Type must be application/json.'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request body too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new HttpError(400, 'Malformed JSON.')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function createApp(options = {}) {
  const store = options.store || new Store(options.dbFile || path.join(__dirname, 'data', 'qa-metrics.db'));
  const secureCookies = options.secureCookies ?? (process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production');
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY === 'true';
  const log = options.log || ((...a) => console.log(...a));
  const sessions = new SessionStore();
  const loginLimiter = new RateLimiter(5, 15 * 60 * 1000);
  const submitLimiter = new RateLimiter(options.submitLimit || 20, 60 * 60 * 1000);
  const receiptLimiter = new RateLimiter(30, 15 * 60 * 1000);

  // Bootstrap the first administrator.
  if (store.adminCount() === 0) {
    const username = process.env.ADMIN_USERNAME || options.adminUsername || 'admin';
    let password = process.env.ADMIN_PASSWORD || options.adminPassword;
    let generated = false;
    if (!password || passwordProblem(password)) {
      if (password) log('ADMIN_PASSWORD does not meet the password policy; generating one instead.');
      password = crypto.randomBytes(12).toString('base64url') + 'aA1!';
      generated = true;
    }
    store.upsertAdmin(username, hashPassword(password), true);
    store.audit('system', 'admin.bootstrap', `Created administrator "${username}"`);
    if (generated) log(`\n  Initial admin account created.\n  Username: ${username}\n  Password: ${password}\n  You must change this password on first sign-in.\n`);
  }

  const purge = () => {
    const n = store.purgeExpired();
    if (n) store.audit('system', 'responses.purge', `Deleted ${n} response(s) past the retention period`);
    sessions.sweep(); loginLimiter.sweep(); submitLimiter.sweep(); receiptLimiter.sweep();
  };
  purge();
  const timer = setInterval(purge, 60 * 60 * 1000);
  timer.unref();

  function clientKey(req) {
    if (trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || 'unknown';
  }

  function isSecureReq(req) {
    return req.socket.encrypted || (trustProxy && req.headers['x-forwarded-proto'] === 'https');
  }

  function setSessionCookie(res, value, maxAge) {
    const parts = [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
    if (secureCookies) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function requireAdmin(req, { allowMustChange = false } = {}) {
    const sid = parseCookies(req.headers.cookie)[COOKIE];
    const s = sessions.get(sid);
    if (!s) throw new HttpError(401, 'Please sign in.');
    if (req.method !== 'GET' && !safeEqual(req.headers['x-csrf-token'], s.csrf)) throw new HttpError(403, 'Invalid CSRF token.');
    const admin = store.getAdmin(s.username);
    if (!admin) { sessions.destroy(sid); throw new HttpError(401, 'Please sign in.'); }
    if (admin.mustChange && !allowMustChange) throw new HttpError(403, 'You must change your password first.');
    return { sid, session: s, admin };
  }

  function publicSettings() {
    const s = store.settings();
    return {
      organisation: s.organisation, dataUserName: s.dataUserName, dpoName: s.dpoName, dpoEmail: s.dpoEmail,
      hostingLocation: s.hostingLocation, retentionDays: s.retentionDays, minGroupSize: s.minGroupSize, noticeVersion: s.noticeVersion
    };
  }

  const routes = {
    'GET /api/questionnaire': () => {
      const cur = store.currentQuestionnaire();
      return [200, cur];
    },
    'GET /api/privacy': () => [200, publicSettings()],

    'POST /api/responses': async (req) => {
      if (!submitLimiter.hit(clientKey(req))) throw new HttpError(429, 'Too many submissions. Please try again later.');
      const body = await readJson(req, 64 * 1024);
      const settings = store.settings();
      if (body.consent !== true) throw new HttpError(400, 'Consent is required to store your response.');
      if (body.noticeVersion !== settings.noticeVersion) throw new HttpError(409, 'The privacy notice has changed. Please review it and consent again.');
      const cur = store.currentQuestionnaire();
      if (body.versionId !== cur.versionId) throw new HttpError(409, 'The questionnaire was updated. Please reload and review your answers.');
      const problem = validateAnswers(cur.questionnaire, body.answers);
      if (problem) throw new HttpError(400, problem);
      const { receipt, scores } = store.saveResponse(cur.versionId, body.answers, settings.noticeVersion);
      return [201, { receipt, scores, retentionDays: settings.retentionDays }];
    },
    'POST /api/responses/lookup': async (req) => {
      if (!receiptLimiter.hit(clientKey(req))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const body = await readJson(req, 1024);
      const found = store.findByReceipt(body.receipt);
      if (!found) throw new HttpError(404, 'No response found for that receipt code.');
      return [200, found];
    },
    'POST /api/responses/delete': async (req) => {
      if (!receiptLimiter.hit(clientKey(req))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const body = await readJson(req, 1024);
      if (!store.deleteByReceipt(body.receipt)) throw new HttpError(404, 'No response found for that receipt code.');
      store.audit('respondent', 'response.withdrawn', 'A respondent withdrew their response');
      return [200, { deleted: true }];
    },

    // ---------- admin ----------
    'POST /api/admin/login': async (req, res) => {
      const body = await readJson(req, 4096);
      const username = typeof body.username === 'string' ? body.username.trim().slice(0, 80) : '';
      const ipKey = 'ip:' + clientKey(req);
      const userKey = 'user:' + username.toLowerCase();
      if (!loginLimiter.hit(ipKey) || !loginLimiter.hit(userKey)) throw new HttpError(429, 'Too many sign-in attempts. Try again in 15 minutes.');
      const admin = username ? store.getAdmin(username) : null;
      const ok = verifyPassword(String(body.password || ''), admin ? admin.pwHash : DUMMY_HASH) && !!admin;
      if (!ok) {
        store.audit(username || '(blank)', 'admin.login.failed');
        throw new HttpError(401, 'Incorrect username or password.');
      }
      loginLimiter.reset(ipKey); loginLimiter.reset(userKey);
      const { id, session } = sessions.create(admin.username);
      setSessionCookie(res, id, Math.floor(sessions.absoluteMs / 1000));
      store.audit(admin.username, 'admin.login');
      return [200, { username: admin.username, csrf: session.csrf, mustChange: admin.mustChange }];
    },
    'POST /api/admin/logout': (req, res) => {
      const { sid, admin } = requireAdmin(req, { allowMustChange: true });
      sessions.destroy(sid);
      setSessionCookie(res, '', 0);
      store.audit(admin.username, 'admin.logout');
      return [200, { ok: true }];
    },
    'GET /api/admin/me': (req) => {
      const { session, admin } = requireAdmin(req, { allowMustChange: true });
      return [200, { username: admin.username, csrf: session.csrf, mustChange: admin.mustChange }];
    },
    'POST /api/admin/password': async (req) => {
      const { sid, admin } = requireAdmin(req, { allowMustChange: true });
      const body = await readJson(req, 4096);
      if (!verifyPassword(String(body.currentPassword || ''), admin.pwHash)) throw new HttpError(400, 'Current password is incorrect.');
      const problem = passwordProblem(body.newPassword);
      if (problem) throw new HttpError(400, problem);
      if (body.newPassword === body.currentPassword) throw new HttpError(400, 'New password must differ from the current one.');
      store.upsertAdmin(admin.username, hashPassword(body.newPassword), false);
      sessions.destroyUser(admin.username, sid);
      store.audit(admin.username, 'admin.password.changed');
      return [200, { ok: true }];
    },
    'GET /api/admin/questionnaire': (req) => {
      requireAdmin(req);
      return [200, { ...store.currentQuestionnaire(), versions: store.listVersions() }];
    },
    'PUT /api/admin/questionnaire': async (req) => {
      const { admin } = requireAdmin(req);
      const body = await readJson(req, 1024 * 1024);
      const cur = store.currentQuestionnaire();
      if (body.baseVersionId !== cur.versionId) throw new HttpError(409, 'Someone else saved a newer version. Reload before saving.');
      const id = store.saveQuestionnaire(body.questionnaire, admin.username, body.note || '');
      store.audit(admin.username, 'questionnaire.updated', `Version ${id}${body.note ? ': ' + String(body.note).slice(0, 150) : ''}`);
      return [200, { versionId: id }];
    },
    'GET /api/admin/settings': (req) => { requireAdmin(req); return [200, store.settings()]; },
    'PUT /api/admin/settings': async (req) => {
      const { admin } = requireAdmin(req);
      const body = await readJson(req, 8192);
      const next = store.updateSettings(body);
      store.audit(admin.username, 'settings.updated', `Notice version ${next.noticeVersion}`);
      const purged = store.purgeExpired();
      if (purged) store.audit('system', 'responses.purge', `Deleted ${purged} response(s) past the retention period`);
      return [200, next];
    },
    'GET /api/admin/summary': (req) => { requireAdmin(req); return [200, store.summary()]; },
    'POST /api/admin/responses/delete-all': async (req) => {
      const { admin } = requireAdmin(req);
      const body = await readJson(req, 1024);
      if (body.confirm !== 'DELETE ALL') throw new HttpError(400, 'Type DELETE ALL to confirm.');
      const n = store.deleteAllResponses();
      store.audit(admin.username, 'responses.deleted_all', `Deleted ${n} response(s)`);
      return [200, { deleted: n }];
    },
    'GET /api/admin/audit': (req) => { requireAdmin(req); return [200, store.auditLog(200)]; }
  };

  function serveStatic(req, res, pathname) {
    const rel = PAGES[pathname] || pathname.replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 404, { error: 'Not found' });
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return sendJson(res, 404, { error: 'Not found' });
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-store' : 'no-cache'
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  const server = http.createServer(async (req, res) => {
    securityHeaders(res, isSecureReq(req));
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return sendJson(res, 400, { error: 'Bad request' }); }
    const pathname = url.pathname;
    try {
      if (pathname.startsWith('/api/')) {
        const handler = routes[`${req.method} ${pathname}`];
        if (!handler) throw new HttpError(404, 'Not found');
        const [status, body] = await handler(req, res);
        return sendJson(res, status, body);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return serveStatic(req, res, pathname);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) log('Unhandled error:', err && err.stack ? err.stack : err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal server error' : err.message, details: err.details });
    }
  });

  server.on('close', () => clearInterval(timer));
  return { server, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createApp({ dbFile: process.env.DB_FILE });
  server.listen(port, host, () => console.log(`QA Skills Assessment running at http://${host}:${port}`));
}

module.exports = { createApp };
