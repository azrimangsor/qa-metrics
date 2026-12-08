'use strict';
const crypto = require('node:crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(expected, actual);
}

// Used to keep login timing similar when the username does not exist.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 12) return 'Password must be at least 12 characters.';
  if (pw.length > 200) return 'Password is too long.';
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length;
  if (classes < 3) return 'Use at least three of: lowercase, uppercase, digits, symbols.';
  return null;
}

class SessionStore {
  constructor({ idleMs = 30 * 60 * 1000, absoluteMs = 8 * 60 * 60 * 1000 } = {}) {
    this.idleMs = idleMs;
    this.absoluteMs = absoluteMs;
    this.sessions = new Map();
  }

  create(username) {
    const id = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const s = { username, csrf: crypto.randomBytes(24).toString('base64url'), created: now, seen: now };
    this.sessions.set(id, s);
    return { id, session: s };
  }

  get(id) {
    if (!id) return null;
    const s = this.sessions.get(id);
    if (!s) return null;
    const now = Date.now();
    if (now - s.seen > this.idleMs || now - s.created > this.absoluteMs) {
      this.sessions.delete(id);
      return null;
    }
    s.seen = now;
    return s;
  }

  destroy(id) { this.sessions.delete(id); }

  destroyUser(username, exceptId) {
    for (const [id, s] of this.sessions) if (s.username === username && id !== exceptId) this.sessions.delete(id);
  }

  sweep() {
    const now = Date.now();
    for (const [id, s] of this.sessions) if (now - s.seen > this.idleMs || now - s.created > this.absoluteMs) this.sessions.delete(id);
  }
}

/** Fixed-window in-memory limiter. Keys (e.g. IPs) live only in memory and are never persisted or logged. */
class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  hit(key) {
    const now = Date.now();
    let e = this.hits.get(key);
    if (!e || now - e.start > this.windowMs) { e = { start: now, count: 0 }; this.hits.set(key, e); }
    e.count++;
    return e.count <= this.limit;
  }

  reset(key) { this.hits.delete(key); }

  sweep() {
    const now = Date.now();
    for (const [k, e] of this.hits) if (now - e.start > this.windowMs) this.hits.delete(k);
  }
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

module.exports = { hashPassword, verifyPassword, passwordProblem, DUMMY_HASH, SessionStore, RateLimiter, safeEqual };
