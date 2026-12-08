'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { computeScores, validateQuestionnaire } = require('../public/js/scoring.js');

const SEED_PATH = path.join(__dirname, '..', 'data', 'seed-questionnaire.json');

const DEFAULT_SETTINGS = Object.freeze({
  organisation: 'QA Community of Practice',
  dataUserName: 'Your organisation (data user) - update before launch',
  dpoName: 'Data Protection Officer',
  dpoEmail: 'dpo@example.com',
  hostingLocation: 'Malaysia',
  retentionDays: 365,
  minGroupSize: 5,
  noticeVersion: 1
});

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function todayISO(now) {
  return (now || new Date()).toISOString().slice(0, 10);
}

class Store {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS questionnaire_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS responses (
        id TEXT PRIMARY KEY,
        receipt_hash TEXT NOT NULL UNIQUE,
        version_id INTEGER NOT NULL REFERENCES questionnaire_versions(id),
        notice_version INTEGER NOT NULL,
        submitted_on TEXT NOT NULL,
        answers TEXT NOT NULL,
        scores TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admins (
        username TEXT PRIMARY KEY,
        pw_hash TEXT NOT NULL,
        must_change INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT ''
      );
    `);
    if (!this.db.prepare('SELECT 1 FROM questionnaire_versions LIMIT 1').get()) {
      const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
      this.saveQuestionnaire(seed, 'system', 'Imported from QA Skill Metrics.xlsx');
    }
    if (!this.db.prepare('SELECT 1 FROM settings WHERE id = 1').get()) {
      this.db.prepare('INSERT INTO settings (id, data) VALUES (1, ?)').run(JSON.stringify(DEFAULT_SETTINGS));
    }
  }

  close() { this.db.close(); }

  // ---------- questionnaire ----------
  currentQuestionnaire() {
    const row = this.db.prepare('SELECT id, created_at, data FROM questionnaire_versions ORDER BY id DESC LIMIT 1').get();
    return { versionId: row.id, updatedAt: row.created_at, questionnaire: JSON.parse(row.data) };
  }

  questionnaireVersion(id) {
    const row = this.db.prepare('SELECT id, data FROM questionnaire_versions WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  listVersions(limit = 50) {
    return this.db.prepare(`
      SELECT v.id, v.created_at AS createdAt, v.created_by AS createdBy, v.note,
             (SELECT COUNT(*) FROM responses r WHERE r.version_id = v.id) AS responses
      FROM questionnaire_versions v ORDER BY v.id DESC LIMIT ?`).all(limit).map((r) => ({ ...r }));
  }

  saveQuestionnaire(q, actor, note = '') {
    const errors = validateQuestionnaire(q);
    if (errors.length) {
      const err = new Error('Invalid questionnaire');
      err.status = 400;
      err.details = errors;
      throw err;
    }
    const clean = sanitizeQuestionnaire(q);
    const info = this.db.prepare('INSERT INTO questionnaire_versions (created_at, created_by, note, data) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), actor, String(note).slice(0, 200), JSON.stringify(clean));
    return Number(info.lastInsertRowid);
  }

  // ---------- settings ----------
  settings() {
    const row = this.db.prepare('SELECT data FROM settings WHERE id = 1').get();
    return { ...DEFAULT_SETTINGS, ...JSON.parse(row.data) };
  }

  updateSettings(patch) {
    const cur = this.settings();
    const next = { ...cur };
    const errors = [];
    const str = (k, max) => {
      if (patch[k] === undefined) return;
      if (typeof patch[k] !== 'string' || !patch[k].trim() || patch[k].length > max) errors.push(`${k} must be 1-${max} characters.`);
      else next[k] = patch[k].trim();
    };
    str('organisation', 120);
    str('dataUserName', 160);
    str('dpoName', 120);
    str('hostingLocation', 120);
    if (patch.dpoEmail !== undefined) {
      if (typeof patch.dpoEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.dpoEmail) || patch.dpoEmail.length > 160) errors.push('dpoEmail must be a valid email address.');
      else next.dpoEmail = patch.dpoEmail.trim();
    }
    if (patch.retentionDays !== undefined) {
      if (!Number.isInteger(patch.retentionDays) || patch.retentionDays < 30 || patch.retentionDays > 1825) errors.push('retentionDays must be a whole number between 30 and 1825.');
      else next.retentionDays = patch.retentionDays;
    }
    if (patch.minGroupSize !== undefined) {
      if (!Number.isInteger(patch.minGroupSize) || patch.minGroupSize < 3 || patch.minGroupSize > 100) errors.push('minGroupSize must be a whole number between 3 and 100.');
      else next.minGroupSize = patch.minGroupSize;
    }
    if (errors.length) {
      const err = new Error('Invalid settings');
      err.status = 400;
      err.details = errors;
      throw err;
    }
    // Any change that affects what respondents are told bumps the notice version.
    const noticeKeys = ['organisation', 'dataUserName', 'dpoName', 'dpoEmail', 'hostingLocation', 'retentionDays', 'minGroupSize'];
    if (noticeKeys.some((k) => next[k] !== cur[k])) next.noticeVersion = cur.noticeVersion + 1;
    this.db.prepare('UPDATE settings SET data = ? WHERE id = 1').run(JSON.stringify(next));
    return next;
  }

  // ---------- responses ----------
  /** Stores an anonymous response. Returns the one-time receipt code (only its hash is stored). */
  saveResponse(versionId, answers, noticeVersion, now) {
    const q = this.questionnaireVersion(versionId);
    const scores = computeScores(q, answers);
    const receipt = crypto.randomBytes(16).toString('base64url');
    this.db.prepare(`INSERT INTO responses (id, receipt_hash, version_id, notice_version, submitted_on, answers, scores)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      crypto.randomUUID(), sha256(receipt), versionId, noticeVersion, todayISO(now), JSON.stringify(answers), JSON.stringify(scores));
    return { receipt, scores };
  }

  findByReceipt(receipt) {
    if (typeof receipt !== 'string' || receipt.length < 10 || receipt.length > 64) return null;
    const row = this.db.prepare('SELECT version_id, submitted_on, answers, scores FROM responses WHERE receipt_hash = ?').get(sha256(receipt.trim()));
    if (!row) return null;
    const settings = this.settings();
    const expires = new Date(row.submitted_on + 'T00:00:00Z');
    expires.setUTCDate(expires.getUTCDate() + settings.retentionDays);
    return {
      versionId: row.version_id,
      submittedOn: row.submitted_on,
      deleteAfter: todayISO(expires),
      questionnaire: this.questionnaireVersion(row.version_id),
      answers: JSON.parse(row.answers),
      scores: JSON.parse(row.scores)
    };
  }

  deleteByReceipt(receipt) {
    if (typeof receipt !== 'string' || receipt.length < 10 || receipt.length > 64) return false;
    return this.db.prepare('DELETE FROM responses WHERE receipt_hash = ?').run(sha256(receipt.trim())).changes > 0;
  }

  purgeExpired(now) {
    const days = this.settings().retentionDays;
    const cutoff = new Date(now || Date.now());
    cutoff.setUTCDate(cutoff.getUTCDate() - days);
    return Number(this.db.prepare('DELETE FROM responses WHERE submitted_on <= ?').run(todayISO(cutoff)).changes);
  }

  deleteAllResponses() {
    return Number(this.db.prepare('DELETE FROM responses').run().changes);
  }

  /** Aggregate-only team summary; suppressed below the minimum group size to prevent re-identification. */
  summary() {
    const settings = this.settings();
    const { questionnaire } = this.currentQuestionnaire();
    const count = this.db.prepare('SELECT COUNT(*) AS n FROM responses').get().n;
    const base = { count, minGroupSize: settings.minGroupSize, suppressed: count < settings.minGroupSize };
    if (base.suppressed) return base;

    const sums = {};
    let overallSum = 0, overallN = 0;
    const levelCounts = {};
    for (const row of this.db.prepare('SELECT scores FROM responses').iterate()) {
      const s = JSON.parse(row.scores);
      if (typeof s.overall === 'number') {
        overallSum += s.overall; overallN++;
        levelCounts[s.overallLevel] = (levelCounts[s.overallLevel] || 0) + 1;
      }
      for (const d of s.domains) {
        if (typeof d.score !== 'number') continue;
        const a = (sums[d.id] = sums[d.id] || { sum: 0, n: 0 });
        a.sum += d.score; a.n++;
      }
    }
    const domains = questionnaire.domains.map((d) => {
      const a = sums[d.id];
      // Per-domain averages also need enough contributors to stay non-identifying.
      const ok = a && a.n >= settings.minGroupSize;
      return { id: d.id, name: d.name, average: ok ? Math.round((a.sum / a.n) * 100) / 100 : null, respondents: a ? a.n : 0 };
    });
    return {
      ...base,
      overallAverage: overallN ? Math.round((overallSum / overallN) * 100) / 100 : null,
      levelDistribution: questionnaire.scale.map((s) => ({ label: s.label, count: levelCounts[s.label] || 0 })),
      domains
    };
  }

  // ---------- admins ----------
  getAdmin(username) {
    const row = this.db.prepare('SELECT username, pw_hash, must_change FROM admins WHERE username = ?').get(username);
    return row ? { username: row.username, pwHash: row.pw_hash, mustChange: !!row.must_change } : null;
  }

  adminCount() { return this.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n; }

  upsertAdmin(username, pwHash, mustChange) {
    this.db.prepare(`INSERT INTO admins (username, pw_hash, must_change, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(username) DO UPDATE SET pw_hash = excluded.pw_hash, must_change = excluded.must_change`)
      .run(username, pwHash, mustChange ? 1 : 0, new Date().toISOString());
  }

  // ---------- audit ----------
  audit(actor, action, detail = '') {
    this.db.prepare('INSERT INTO audit_log (at, actor, action, detail) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), String(actor).slice(0, 80), action, String(detail).slice(0, 500));
  }

  auditLog(limit = 100) {
    return this.db.prepare('SELECT at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({ ...r }));
  }
}

/** Keeps only known fields so arbitrary data cannot be smuggled into stored questionnaires. */
function sanitizeQuestionnaire(q) {
  return {
    title: q.title.trim(),
    introduction: q.introduction,
    scale: q.scale.map((s) => ({ value: s.value, label: s.label.trim(), description: s.description })),
    domains: q.domains.map((d) => ({
      id: d.id,
      name: d.name.trim(),
      description: d.description,
      weight: d.weight,
      roleLabels: Array.isArray(d.roleLabels) ? d.roleLabels.slice() : ['', '', '', '', ''],
      questions: d.questions.map((x) => ({ id: x.id, skill: x.skill.trim(), weight: x.weight, active: x.active, levels: x.levels.map((l) => l.trim()) }))
    }))
  };
}

module.exports = { Store, DEFAULT_SETTINGS, sha256 };
