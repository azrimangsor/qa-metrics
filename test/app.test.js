'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');
const { Store } = require('../lib/store');
const { computeScores, validateAnswers } = require('../public/js/scoring.js');

const PASSWORD = 'Initial-Passw0rd!';

async function start(opts = {}) {
  const store = new Store(':memory:');
  const { server } = createApp({ store, adminPassword: PASSWORD, log: () => {}, secureCookies: false, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  return { store, server, req, close: () => new Promise((r) => server.close(r)) };
}

function fullAnswers(q, value = 3) {
  const a = {};
  q.domains.forEach((d) => d.questions.forEach((x) => { if (x.active) a[x.id] = value; }));
  return a;
}

async function adminLogin(req, store) {
  const login = await req('POST', '/api/admin/login', { username: 'admin', password: PASSWORD });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const h = { Cookie: cookie, 'X-CSRF-Token': login.body.csrf };
  const NEW = 'Changed-Passw0rd!';
  const pw = await req('POST', '/api/admin/password', { currentPassword: PASSWORD, newPassword: NEW }, h);
  assert.equal(pw.status, 200);
  return h;
}

test('seeded questionnaire matches the spreadsheet: 7 domains, 94 skills', () => {
  const store = new Store(':memory:');
  const { questionnaire } = store.currentQuestionnaire();
  assert.deepEqual(questionnaire.domains.map((d) => d.questions.length), [14, 11, 10, 13, 15, 15, 16]);
  assert.equal(questionnaire.scale.map((s) => s.label).join(','), 'Basic,Intermediate,Proficient,Advanced,Expert');
});

test('weighted scoring: skill weights, N/A exclusion and domain weights', () => {
  const q = {
    scale: ['A', 'B', 'C', 'D', 'E'].map((l, i) => ({ value: i + 1, label: l })),
    domains: [
      { id: 'a', name: 'A', weight: 3, questions: [{ id: 'a1', weight: 3, active: true }, { id: 'a2', weight: 1, active: true }, { id: 'a3', weight: 5, active: true }] },
      { id: 'b', name: 'B', weight: 1, questions: [{ id: 'b1', weight: 1, active: true }, { id: 'b2', weight: 2, active: false }] },
      { id: 'c', name: 'C', weight: 1, questions: [{ id: 'c1', weight: 1, active: true }] }
    ]
  };
  const s = computeScores(q, { a1: 5, a2: 1, a3: null, b1: 2, b2: 5, c1: null });
  assert.equal(s.domains[0].score, 4);          // (3*5 + 1*1) / 4
  assert.equal(s.domains[1].score, 2);          // inactive b2 ignored
  assert.equal(s.domains[2].score, null);       // all N/A
  assert.equal(s.overall, 3.5);                 // (3*4 + 1*2) / 4
  assert.equal(s.overallLevel, 'D');
  assert.equal(validateAnswers(q, { a1: 5, a2: 1, a3: null, b1: 2 }), 'Missing answer for c1');
  assert.match(validateAnswers(q, { a1: 6, a2: 1, a3: 1, b1: 2, c1: 1 }), /Invalid rating/);
});

test('respondent flow: consent required, receipt gives access and withdrawal', async () => {
  const { req, close, store } = await start();
  try {
    const { body: cur } = await req('GET', '/api/questionnaire');
    const { body: priv } = await req('GET', '/api/privacy');
    const answers = fullAnswers(cur.questionnaire, 4);

    const noConsent = await req('POST', '/api/responses', { consent: false, noticeVersion: priv.noticeVersion, versionId: cur.versionId, answers });
    assert.equal(noConsent.status, 400);

    const incomplete = await req('POST', '/api/responses', { consent: true, noticeVersion: priv.noticeVersion, versionId: cur.versionId, answers: {} });
    assert.equal(incomplete.status, 400);

    const ok = await req('POST', '/api/responses', { consent: true, noticeVersion: priv.noticeVersion, versionId: cur.versionId, answers });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.scores.overall, 4);
    assert.ok(ok.body.receipt.length >= 20);

    // Only the hash of the receipt is stored.
    const raw = store.db.prepare('SELECT * FROM responses').get();
    assert.notEqual(raw.receipt_hash, ok.body.receipt);
    assert.ok(!JSON.stringify(raw).includes(ok.body.receipt));

    const look = await req('POST', '/api/responses/lookup', { receipt: ok.body.receipt });
    assert.equal(look.status, 200);
    assert.equal(look.body.answers[Object.keys(answers)[0]], 4);

    assert.equal((await req('POST', '/api/responses/delete', { receipt: ok.body.receipt })).status, 200);
    assert.equal((await req('POST', '/api/responses/lookup', { receipt: ok.body.receipt })).status, 404);
  } finally { await close(); }
});

test('admin endpoints require authentication, CSRF token and a changed initial password', async () => {
  const { req, close } = await start();
  try {
    assert.equal((await req('GET', '/api/admin/questionnaire')).status, 401);
    assert.equal((await req('POST', '/api/admin/login', { username: 'admin', password: 'wrong' })).status, 401);

    const login = await req('POST', '/api/admin/login', { username: 'admin', password: PASSWORD });
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const cookie = setCookie.split(';')[0];
    assert.equal(login.body.mustChange, true);
    assert.equal((await req('GET', '/api/admin/questionnaire', undefined, { Cookie: cookie })).status, 403);

    const noCsrf = await req('POST', '/api/admin/password', { currentPassword: PASSWORD, newPassword: 'Changed-Passw0rd!' }, { Cookie: cookie });
    assert.equal(noCsrf.status, 403);
    const weak = await req('POST', '/api/admin/password', { currentPassword: PASSWORD, newPassword: 'short' }, { Cookie: cookie, 'X-CSRF-Token': login.body.csrf });
    assert.equal(weak.status, 400);
    const pw = await req('POST', '/api/admin/password', { currentPassword: PASSWORD, newPassword: 'Changed-Passw0rd!' }, { Cookie: cookie, 'X-CSRF-Token': login.body.csrf });
    assert.equal(pw.status, 200);
    assert.equal((await req('GET', '/api/admin/questionnaire', undefined, { Cookie: cookie })).status, 200);
  } finally { await close(); }
});

test('admin can update questions and weights; new version changes scoring', async () => {
  const { req, close, store } = await start();
  try {
    const h = await adminLogin(req, store);
    const { body: cur } = await req('GET', '/api/admin/questionnaire', undefined, h);
    const q = cur.questionnaire;
    q.domains[0].weight = 4;
    q.domains[0].questions[0].skill = 'Testing Fundamentals (updated)';
    q.domains[0].questions[0].weight = 10;

    const bad = JSON.parse(JSON.stringify(q));
    bad.domains[1].weight = -1;
    const badRes = await req('PUT', '/api/admin/questionnaire', { baseVersionId: cur.versionId, questionnaire: bad }, h);
    assert.equal(badRes.status, 400);
    assert.ok(badRes.body.details.some((m) => /weight/.test(m)));

    const saved = await req('PUT', '/api/admin/questionnaire', { baseVersionId: cur.versionId, questionnaire: q, note: 'weights' }, h);
    assert.equal(saved.status, 200);
    const stale = await req('PUT', '/api/admin/questionnaire', { baseVersionId: cur.versionId, questionnaire: q }, h);
    assert.equal(stale.status, 409);

    const pub = await req('GET', '/api/questionnaire');
    assert.equal(pub.body.versionId, saved.body.versionId);
    assert.equal(pub.body.questionnaire.domains[0].weight, 4);
    assert.equal(pub.body.questionnaire.domains[0].questions[0].skill, 'Testing Fundamentals (updated)');

    const answers = fullAnswers(pub.body.questionnaire, 1);
    answers[pub.body.questionnaire.domains[0].questions[0].id] = 5;
    const s = computeScores(pub.body.questionnaire, answers);
    // Domain 0: (10*5 + 13*1) / 23
    assert.equal(s.domains[0].score, Math.round(((10 * 5 + 13) / 23) * 100) / 100);

    const audit = await req('GET', '/api/admin/audit', undefined, h);
    assert.ok(audit.body.some((e) => e.action === 'questionnaire.updated'));
  } finally { await close(); }
});

test('team summary is suppressed below the minimum group size', async () => {
  const { req, close, store } = await start();
  try {
    const h = await adminLogin(req, store);
    const { body: cur } = await req('GET', '/api/questionnaire');
    const { body: priv } = await req('GET', '/api/privacy');
    for (let i = 0; i < 4; i++) {
      await req('POST', '/api/responses', { consent: true, noticeVersion: priv.noticeVersion, versionId: cur.versionId, answers: fullAnswers(cur.questionnaire, 2) });
    }
    let s = await req('GET', '/api/admin/summary', undefined, h);
    assert.equal(s.body.suppressed, true);
    assert.equal(s.body.domains, undefined);
    await req('POST', '/api/responses', { consent: true, noticeVersion: priv.noticeVersion, versionId: cur.versionId, answers: fullAnswers(cur.questionnaire, 4) });
    s = await req('GET', '/api/admin/summary', undefined, h);
    assert.equal(s.body.suppressed, false);
    assert.equal(s.body.domains[0].average, 2.4);
  } finally { await close(); }
});

test('retention purge deletes expired responses; settings change bumps notice version', async () => {
  const { req, close, store } = await start();
  try {
    const { versionId, questionnaire } = store.currentQuestionnaire();
    const old = new Date(); old.setUTCDate(old.getUTCDate() - 400);
    store.saveResponse(versionId, fullAnswers(questionnaire), 1, old);
    store.saveResponse(versionId, fullAnswers(questionnaire), 1);
    assert.equal(store.purgeExpired(), 1);

    const h = await adminLogin(req, store);
    const before = (await req('GET', '/api/privacy')).body.noticeVersion;
    const upd = await req('PUT', '/api/admin/settings', { retentionDays: 90, dpoEmail: 'privacy@company.my' }, h);
    assert.equal(upd.status, 200);
    assert.equal(upd.body.noticeVersion, before + 1);
    const invalid = await req('PUT', '/api/admin/settings', { retentionDays: 5 }, h);
    assert.equal(invalid.status, 400);

    // Old consent (previous notice version) is rejected.
    const stale = await req('POST', '/api/responses', { consent: true, noticeVersion: before, versionId, answers: fullAnswers(questionnaire) });
    assert.equal(stale.status, 409);
  } finally { await close(); }
});

test('security headers, no respondent cookies and no path traversal', async () => {
  const { req, close } = await start();
  try {
    const page = await req('GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(page.headers.get('set-cookie'), null);
    assert.equal((await req('GET', '/api/questionnaire')).headers.get('set-cookie'), null);
    assert.equal((await req('GET', '/..%2fserver.js')).status, 404);
    assert.equal((await req('GET', '/../lib/store.js')).status, 404);
  } finally { await close(); }
});

test('login is rate limited', async () => {
  const { req, close } = await start();
  try {
    let last;
    for (let i = 0; i < 6; i++) last = await req('POST', '/api/admin/login', { username: 'admin', password: 'nope' });
    assert.equal(last.status, 429);
  } finally { await close(); }
});
