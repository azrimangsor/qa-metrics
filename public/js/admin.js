/* Admin console: authentication, questionnaire + weight editor, team summary, privacy settings, audit log. */
(function () {
  'use strict';
  var el = UI.el, icon = UI.icon, api = UI.api;
  var root = document.getElementById('admin-app');
  var who = document.getElementById('who');

  var me = null;
  var current = null;     // { versionId, questionnaire, versions }
  var draft = null;       // editable deep copy
  var dirty = false;
  var activeTab = 'questions';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item'; }
  function uid() { return Math.random().toString(36).slice(2, 7); }

  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- auth ----------
  function showLogin(message) {
    me = null; UI.setCsrf(null); UI.clear(who);
    UI.clear(root);
    var user = el('input', { id: 'u', type: 'text', autocomplete: 'username', required: true });
    var pass = el('input', { id: 'p', type: 'password', autocomplete: 'current-password', required: true });
    var status = el('div', { 'aria-live': 'assertive' });
    var btn = el('button', { type: 'submit', class: 'btn btn-primary' }, icon('key'), 'Sign in');
    var form = el('form', { class: 'card stack', novalidate: true },
      el('h1', { text: 'Administrator sign-in' }),
      el('p', { class: 'muted', text: 'Only authorised administrators may edit the questionnaire, weights and privacy settings. All actions are logged.' }),
      message ? UI.alertBox('info', null, el('p', { text: message })) : null,
      el('div', { class: 'field' }, el('label', { for: 'u', text: 'Username' }), user),
      el('div', { class: 'field' }, el('label', { for: 'p', text: 'Password' }), pass),
      status,
      el('div', { class: 'btn-row' }, btn));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      UI.clear(status);
      if (!user.value.trim() || !pass.value) { status.appendChild(UI.alertBox('danger', null, el('p', { text: 'Enter your username and password.' }))); return; }
      UI.setBusy(btn, true);
      api('POST', '/api/admin/login', { username: user.value.trim(), password: pass.value })
        .then(function (r) { pass.value = ''; onSignedIn(r); })
        .catch(function (err) { UI.setBusy(btn, false); status.appendChild(UI.alertBox('danger', 'Sign-in failed', el('p', { text: err.message }))); pass.focus(); });
    });
    var wrap = el('div', { class: 'grid' }); wrap.appendChild(form);
    root.appendChild(wrap);
    user.focus();
  }

  function onSignedIn(r) {
    me = r; UI.setCsrf(r.csrf);
    UI.clear(who);
    who.appendChild(el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: logout }, icon('logout'), 'Sign out ' + r.username));
    if (r.mustChange) return showPasswordForm(true);
    loadConsole();
  }

  function logout() {
    if (dirty && !confirm('You have unsaved changes. Sign out anyway?')) return;
    dirty = false;
    api('POST', '/api/admin/logout', {}).catch(function () {}).then(function () { showLogin('You have been signed out.'); });
  }

  function apiErr(err) {
    if (err.status === 401) { dirty = false; showLogin('Your session has expired. Please sign in again.'); return true; }
    return false;
  }

  function passwordForm(forced, onDone) {
    var cur = el('input', { id: 'pw-cur', type: 'password', autocomplete: 'current-password' });
    var nw = el('input', { id: 'pw-new', type: 'password', autocomplete: 'new-password', 'aria-describedby': 'pw-hint' });
    var cf = el('input', { id: 'pw-conf', type: 'password', autocomplete: 'new-password' });
    var status = el('div', { 'aria-live': 'assertive' });
    var btn = el('button', { type: 'submit', class: 'btn btn-primary' }, icon('key'), 'Change password');
    var form = el('form', { class: 'card stack', novalidate: true },
      el(forced ? 'h1' : 'h2', { text: forced ? 'Set a new password' : 'Change password' }),
      forced ? UI.alertBox('warning', 'Password change required', el('p', { text: 'You are using an initial password. Choose a new one before continuing.' })) : null,
      el('div', { class: 'field' }, el('label', { for: 'pw-cur', text: 'Current password' }), cur),
      el('div', { class: 'field' }, el('label', { for: 'pw-new', text: 'New password' }), nw, el('p', { class: 'hint', id: 'pw-hint', text: 'At least 12 characters, using three of: lowercase, uppercase, digits, symbols.' })),
      el('div', { class: 'field' }, el('label', { for: 'pw-conf', text: 'Confirm new password' }), cf),
      status, el('div', { class: 'btn-row' }, btn));
    form.addEventListener('submit', function (e) {
      e.preventDefault(); UI.clear(status);
      if (nw.value !== cf.value) { status.appendChild(UI.alertBox('danger', null, el('p', { text: 'The new passwords do not match.' }))); cf.focus(); return; }
      UI.setBusy(btn, true);
      api('POST', '/api/admin/password', { currentPassword: cur.value, newPassword: nw.value })
        .then(function () { cur.value = nw.value = cf.value = ''; UI.toast('Password changed'); onDone(); })
        .catch(function (err) { if (!apiErr(err)) status.appendChild(UI.alertBox('danger', 'Password not changed', el('p', { text: err.message }))); })
        .then(function () { UI.setBusy(btn, false); });
    });
    return form;
  }

  function showPasswordForm(forced) {
    UI.clear(root);
    root.appendChild(passwordForm(forced, function () { me.mustChange = false; loadConsole(); }));
  }

  // ---------- console ----------
  function loadConsole() {
    return api('GET', '/api/admin/questionnaire').then(function (r) {
      current = r; draft = clone(r.questionnaire); dirty = false;
      renderConsole();
    }).catch(function (err) { if (!apiErr(err)) { UI.clear(root).appendChild(UI.alertBox('danger', 'Could not load', el('p', { text: err.message }))); } });
  }

  var TABS = [
    ['questions', 'Questionnaire'],
    ['weights', 'Weights'],
    ['summary', 'Team summary'],
    ['privacy', 'Privacy & retention'],
    ['audit', 'Audit log'],
    ['account', 'Account']
  ];

  function renderConsole() {
    UI.clear(root);
    root.appendChild(el('section', { class: 'hero' },
      el('p', { class: 'eyebrow', text: 'Administration' }),
      el('h1', { text: 'QA skills questionnaire' }),
      el('p', { class: 'muted', text: 'Published version ' + current.versionId + '. Saving creates a new version, and earlier responses keep the version they were answered with.' })));

    var tablist = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Admin sections' });
    var panel = el('div', { role: 'tabpanel', id: 'panel', tabindex: '0' });
    TABS.forEach(function (t, i) {
      var b = el('button', { type: 'button', role: 'tab', id: 'tab-' + t[0], 'aria-selected': String(activeTab === t[0]), 'aria-controls': 'panel', tabindex: activeTab === t[0] ? '0' : '-1', text: t[1] });
      b.addEventListener('click', function () { activeTab = t[0]; renderConsole(); document.getElementById('tab-' + t[0]).focus(); });
      b.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        activeTab = TABS[(i + d + TABS.length) % TABS.length][0];
        renderConsole();
        document.getElementById('tab-' + activeTab).focus();
      });
      tablist.appendChild(b);
    });
    panel.setAttribute('aria-labelledby', 'tab-' + activeTab);
    root.appendChild(tablist);
    root.appendChild(panel);

    if (activeTab === 'questions') renderQuestions(panel);
    else if (activeTab === 'weights') renderWeights(panel);
    else if (activeTab === 'summary') renderSummary(panel);
    else if (activeTab === 'privacy') renderPrivacy(panel);
    else if (activeTab === 'audit') renderAudit(panel);
    else renderAccount(panel);

    if (activeTab === 'questions' || activeTab === 'weights') root.appendChild(saveBar());
  }

  function markDirty() {
    dirty = true;
    var s = document.getElementById('dirty-state');
    if (s) s.textContent = 'Unsaved changes';
  }

  function saveBar() {
    var note = el('input', { id: 'save-note', type: 'text', maxlength: '200', placeholder: 'e.g. Added cloud skills; raised security weight' });
    var errors = el('div', { 'aria-live': 'assertive' });
    var save = el('button', { type: 'button', class: 'btn btn-primary' }, icon('save'), 'Save & publish');
    var discard = el('button', { type: 'button', class: 'btn btn-ghost', onclick: function () { if (!dirty || confirm('Discard all unsaved changes?')) { draft = clone(current.questionnaire); dirty = false; renderConsole(); } } }, 'Discard changes');
    save.addEventListener('click', function () {
      UI.clear(errors);
      var problems = QAScoring.validateQuestionnaire(draft);
      if (problems.length) return showErrors(errors, problems);
      UI.setBusy(save, true);
      api('PUT', '/api/admin/questionnaire', { baseVersionId: current.versionId, questionnaire: draft, note: note.value })
        .then(function (r) { UI.toast('Published version ' + r.versionId); return loadConsole(); })
        .catch(function (err) { UI.setBusy(save, false); if (!apiErr(err)) showErrors(errors, err.details || [err.message]); });
    });
    return el('div', { class: 'sticky-actions' },
      errors,
      el('div', { class: 'grid', role: 'group', 'aria-label': 'Publish changes' },
        el('div', { class: 'field' }, el('label', { for: 'save-note' }, 'Change note ', el('span', { class: 'muted small', text: '(optional, shown in version history)' })), note),
        el('div', { class: 'btn-row between' }, el('span', { id: 'dirty-state', class: 'muted small', text: dirty ? 'Unsaved changes' : 'No unsaved changes' }), el('div', { class: 'btn-row' }, discard, save))));
  }

  function showErrors(box, list) {
    UI.clear(box);
    var a = UI.alertBox('danger', 'Please fix ' + list.length + ' problem' + (list.length > 1 ? 's' : '') + ' before publishing',
      el('ul', { class: 'error-list' }, list.slice(0, 15).map(function (m) { return el('li', { text: m }); }), list.length > 15 ? el('li', { text: '…and ' + (list.length - 15) + ' more' }) : null));
    a.setAttribute('tabindex', '-1');
    box.appendChild(a);
    a.focus();
  }

  // ---------- questionnaire editor ----------
  function textField(id, label, value, onInput, opts) {
    opts = opts || {};
    var input = el(opts.multiline ? 'textarea' : 'input', { id: id, type: opts.multiline ? null : 'text', maxlength: opts.max || null, value: value });
    if (opts.multiline) input.value = value;
    input.addEventListener('input', function () { onInput(input.value); markDirty(); });
    return el('div', { class: 'field' }, el('label', { for: id, class: opts.srOnly ? 'visually-hidden' : null, text: label }), input);
  }

  function numberField(id, label, value, onInput) {
    var input = el('input', { id: id, type: 'number', min: '0', max: String(QAScoring.MAX_WEIGHT), step: '0.5', value: String(value), inputmode: 'decimal' });
    input.addEventListener('input', function () {
      var v = input.value === '' ? NaN : Number(input.value);
      input.setAttribute('aria-invalid', String(!(v >= 0 && v <= QAScoring.MAX_WEIGHT)));
      onInput(v); markDirty();
    });
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), input);
  }

  function iconBtn(name, label, onclick, disabled) {
    return el('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': label, title: label, disabled: !!disabled, onclick: onclick }, icon(name));
  }

  function move(arr, i, d) { var t = arr[i]; arr[i] = arr[i + d]; arr[i + d] = t; }

  function renderQuestions(panel) {
    var q = draft;
    panel.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'gen-h' },
      el('h2', { id: 'gen-h', text: 'General' }),
      textField('q-title', 'Survey title', q.title, function (v) { q.title = v; }, { max: 200 }),
      textField('q-intro', 'Introduction shown to respondents', q.introduction, function (v) { q.introduction = v; }, { multiline: true, max: 2000 })));

    var scale = el('section', { class: 'card stack', 'aria-labelledby': 'scale-h' },
      el('h2', { id: 'scale-h', text: 'Proficiency scale (1–5)' }),
      el('p', { class: 'muted small', text: 'The numeric values are fixed at 1–5 so that scores stay comparable across versions. You can edit the labels and descriptions.' }));
    q.scale.forEach(function (s, i) {
      scale.appendChild(el('div', { class: 'inline-fields' },
        textField('sc-d-' + i, 'Level ' + s.value + ' description', s.description, function (v) { s.description = v; }, { multiline: true, max: 2000 }),
        textField('sc-l-' + i, 'Level ' + s.value + ' label', s.label, function (v) { s.label = v; }, { max: 60 })));
    });
    panel.appendChild(scale);

    var head = el('div', { class: 'btn-row between' },
      el('h2', { text: 'Skill domains & questions' }),
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: exportDraft }, icon('download'), 'Export JSON'),
        importButton()));
    panel.appendChild(el('div', { class: 'stack' }, head,
      el('p', { class: 'muted small', text: 'Each domain is one axis of the spider chart. Question IDs are fixed once created so that saved answers stay linked. To retire a question without losing history, untick "Active" instead of deleting it.' })));

    q.domains.forEach(function (d, di) {
      var body = el('div', { class: 'body stack' });
      var details = el('details', { class: 'domain-editor', open: d._open ? true : null },
        el('summary', null, el('h3', { text: d.name || 'Untitled domain' }),
          el('span', { class: 'badge badge-primary', text: 'Weight ' + d.weight }),
          el('span', { class: 'badge', text: d.questions.filter(function (x) { return x.active; }).length + ' active skills' })),
        body);
      details.addEventListener('toggle', function () { d._open = details.open; });

      body.appendChild(el('div', { class: 'inline-fields' },
        textField('d-name-' + di, 'Domain name (chart axis)', d.name, function (v) { d.name = v; }, { max: 80 }),
        numberField('d-w-' + di, 'Domain weight', d.weight, function (v) { d.weight = v; })));
      body.appendChild(textField('d-desc-' + di, 'Definition', d.description, function (v) { d.description = v; }, { multiline: true, max: 2000 }));
      body.appendChild(el('div', { class: 'btn-row' },
        iconBtn('up', 'Move domain up', function () { move(q.domains, di, -1); markDirty(); renderConsole(); }, di === 0),
        iconBtn('down', 'Move domain down', function () { move(q.domains, di, 1); markDirty(); renderConsole(); }, di === q.domains.length - 1),
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: function () {
          if (!confirm('Remove domain "' + d.name + '" and all its questions from the next version?')) return;
          q.domains.splice(di, 1); markDirty(); renderConsole();
        } }, icon('trash'), 'Remove domain')));

      d.questions.forEach(function (qq, qi) {
        var pre = 'q-' + di + '-' + qi;
        var active = el('input', { type: 'checkbox', id: pre + '-active', checked: qq.active });
        var row = el('div', { class: 'q-row' + (qq.active ? '' : ' inactive') });
        active.addEventListener('change', function () { qq.active = active.checked; row.classList.toggle('inactive', !qq.active); markDirty(); });
        var levels = el('div', { class: 'levels-grid' });
        qq.levels.forEach(function (lv, li) {
          levels.appendChild(textField(pre + '-l' + li, (li + 1) + ' · ' + (q.scale[li] ? q.scale[li].label : ''), lv, function (v) { qq.levels[li] = v; }, { multiline: true, max: 500 }));
        });
        row.appendChild(el('div', { class: 'q-head' },
          textField(pre + '-skill', 'Skill ' + (qi + 1), qq.skill, function (v) { qq.skill = v; }, { max: 160 }),
          numberField(pre + '-w', 'Weight', qq.weight, function (v) { qq.weight = v; }),
          el('div', { class: 'btn-row' },
            el('label', { class: 'check', for: pre + '-active' }, active, 'Active'),
            iconBtn('up', 'Move skill ' + qq.skill + ' up', function () { move(d.questions, qi, -1); markDirty(); renderConsole(); }, qi === 0),
            iconBtn('down', 'Move skill ' + qq.skill + ' down', function () { move(d.questions, qi, 1); markDirty(); renderConsole(); }, qi === d.questions.length - 1),
            iconBtn('trash', 'Delete skill ' + qq.skill, function () { if (confirm('Delete "' + qq.skill + '"? Consider marking it inactive instead.')) { d.questions.splice(qi, 1); markDirty(); renderConsole(); } }))));
        row.appendChild(el('p', { class: 'muted small mono', text: 'ID: ' + qq.id }));
        row.appendChild(levels);
        body.appendChild(row);
      });

      body.appendChild(el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: function () {
        d.questions.push({ id: d.id + '.new-' + uid(), skill: 'New skill', weight: 1, active: true, levels: ['Describe level 1', 'Describe level 2', 'Describe level 3', 'Describe level 4', 'Describe level 5'] });
        d._open = true; markDirty(); renderConsole();
      } }, icon('plus'), 'Add skill to ' + d.name));
      panel.appendChild(details);
    });

    panel.appendChild(el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () {
      var name = prompt('Name of the new skill domain');
      if (!name || !name.trim()) return;
      var id = slug(name) + '-' + uid();
      q.domains.push({ id: id, name: name.trim().slice(0, 80), description: '', weight: 1, roleLabels: ['', '', '', '', ''], _open: true,
        questions: [{ id: id + '.skill-' + uid(), skill: 'New skill', weight: 1, active: true, levels: ['Describe level 1', 'Describe level 2', 'Describe level 3', 'Describe level 4', 'Describe level 5'] }] });
      markDirty(); renderConsole();
    } }, icon('plus'), 'Add skill domain'));

    var hist = el('tbody');
    current.versions.forEach(function (v) {
      hist.appendChild(el('tr', null, el('td', { class: 'num', text: String(v.id) }), el('td', { text: new Date(v.createdAt).toLocaleString() }), el('td', { text: v.createdBy }), el('td', { text: v.note || '—' }), el('td', { class: 'num', text: String(v.responses) })));
    });
    panel.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'hist-h' },
      el('h2', { id: 'hist-h', text: 'Version history' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { scope: 'col', class: 'num', text: 'Version' }), el('th', { scope: 'col', text: 'Published' }), el('th', { scope: 'col', text: 'By' }), el('th', { scope: 'col', text: 'Note' }), el('th', { scope: 'col', class: 'num', text: 'Responses' }))),
        hist))));
  }

  function exportDraft() {
    var data = clone(draft);
    data.domains.forEach(function (d) { delete d._open; });
    UI.downloadFile('qa-questionnaire-v' + current.versionId + '.json', JSON.stringify(data, null, 2));
  }

  function importButton() {
    var file = el('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'import-file', tabindex: '-1' });
    file.addEventListener('change', function () {
      var f = file.files[0]; if (!f) return;
      if (f.size > 1024 * 1024) { UI.toast('File is too large (max 1 MB)'); return; }
      f.text().then(function (t) {
        var data = JSON.parse(t);
        var problems = QAScoring.validateQuestionnaire(data);
        if (problems.length) { alert('This file is not a valid questionnaire:\n- ' + problems.slice(0, 10).join('\n- ')); return; }
        if (!confirm('Replace the current draft with the imported questionnaire? Nothing is published until you save.')) return;
        draft = data; markDirty(); renderConsole(); UI.toast('Imported into draft — review and save to publish');
      }).catch(function () { alert('Could not read that file as JSON.'); });
      file.value = '';
    });
    var btn = el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: function () { file.click(); } }, icon('upload'), 'Import JSON');
    return el('span', null, file, btn);
  }

  // ---------- weights ----------
  function pct(part, total) { return total > 0 ? Math.round((part / total) * 1000) / 10 + '%' : '—'; }

  function renderWeights(panel) {
    var q = draft;
    panel.appendChild(el('section', { class: 'card stack' },
      el('h2', { text: 'How weighting works' }),
      el('ul', null,
        el('li', { text: 'Domain score (spider chart axis) = Σ(skill weight × rating) ÷ Σ(skill weight), over the skills the respondent rated. "Not applicable" answers are excluded.' }),
        el('li', { text: 'Overall index = Σ(domain weight × domain score) ÷ Σ(domain weight).' }),
        el('li', { text: 'A weight of 0 excludes a skill or domain from the calculation but still shows the question. Weights can be 0–' + QAScoring.MAX_WEIGHT + ' in steps of 0.5.' }))));

    var totalD = q.domains.reduce(function (s, d) { return s + (d.weight > 0 ? d.weight : 0); }, 0);
    var dBody = el('tbody');
    q.domains.forEach(function (d, di) {
      var share = el('td', { class: 'num weight-share', text: pct(d.weight, totalD) });
      var input = el('input', { type: 'number', id: 'wd-' + di, min: '0', max: String(QAScoring.MAX_WEIGHT), step: '0.5', value: String(d.weight), 'aria-label': 'Weight for ' + d.name });
      input.addEventListener('input', function () {
        d.weight = input.value === '' ? NaN : Number(input.value); markDirty();
        var t = q.domains.reduce(function (s, x) { return s + (x.weight > 0 ? x.weight : 0); }, 0);
        dBody.querySelectorAll('.weight-share').forEach(function (c, i) { c.textContent = pct(q.domains[i].weight, t); });
      });
      dBody.appendChild(el('tr', null, el('th', { scope: 'row', text: d.name }), el('td', null, input), share));
    });
    panel.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'wd-h' },
      el('h2', { id: 'wd-h', text: 'Domain weights (overall index)' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Domain' }), el('th', { scope: 'col', text: 'Weight' }), el('th', { scope: 'col', class: 'num', text: 'Share' }))),
        dBody))));

    q.domains.forEach(function (d, di) {
      var body = el('tbody');
      var totalQ = function () { return d.questions.reduce(function (s, x) { return s + (x.active && x.weight > 0 ? x.weight : 0); }, 0); };
      d.questions.forEach(function (qq, qi) {
        var input = el('input', { type: 'number', min: '0', max: String(QAScoring.MAX_WEIGHT), step: '0.5', value: String(qq.weight), 'aria-label': 'Weight for ' + qq.skill });
        input.addEventListener('input', function () {
          qq.weight = input.value === '' ? NaN : Number(input.value); markDirty();
          var t = totalQ();
          body.querySelectorAll('.weight-share').forEach(function (c, i) { var x = d.questions[i]; c.textContent = x.active ? pct(x.weight, t) : 'inactive'; });
        });
        body.appendChild(el('tr', null, el('th', { scope: 'row', text: qq.skill }), el('td', null, input), el('td', { class: 'num weight-share', text: qq.active ? pct(qq.weight, totalQ()) : 'inactive' })));
      });
      panel.appendChild(el('details', { class: 'disclosure' },
        el('summary', null, d.name + ' — skill weights'),
        el('div', { class: 'body table-wrap' }, el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Skill' }), el('th', { scope: 'col', text: 'Weight' }), el('th', { scope: 'col', class: 'num', text: 'Share of domain' }))),
          body))));
    });
  }

  // ---------- team summary ----------
  function renderSummary(panel) {
    panel.appendChild(el('p', { class: 'muted', text: 'Loading summary…' }));
    api('GET', '/api/admin/summary').then(function (s) {
      UI.clear(panel);
      panel.appendChild(el('div', { class: 'grid grid-3' },
        el('div', { class: 'card' }, el('p', { class: 'eyebrow', text: 'Saved responses' }), el('div', { class: 'score-big', text: String(s.count) })),
        el('div', { class: 'card' }, el('p', { class: 'eyebrow', text: 'Team overall index' }), el('div', { class: 'score-big', text: s.suppressed || s.overallAverage == null ? '—' : s.overallAverage.toFixed(2) })),
        el('div', { class: 'card' }, el('p', { class: 'eyebrow', text: 'Minimum group size' }), el('div', { class: 'score-big', text: String(s.minGroupSize) }))));
      if (s.suppressed) {
        panel.appendChild(el('div', { class: 'card' }, UI.alertBox('info', 'Summary hidden to protect anonymity',
          el('p', { text: 'Aggregates are shown only when at least ' + s.minGroupSize + ' responses exist (currently ' + s.count + '). This prevents individuals from being identified in small groups.' }))));
      } else {
        var chart = el('div', { class: 'chart-wrap' });
        var rows = el('tbody');
        s.domains.forEach(function (d) {
          rows.appendChild(el('tr', null, el('th', { scope: 'row', text: d.name }), el('td', { class: 'num', text: d.average == null ? 'Hidden (<' + s.minGroupSize + ')' : d.average.toFixed(2) }), el('td', { class: 'num', text: String(d.respondents) })));
        });
        var dist = el('tbody');
        s.levelDistribution.forEach(function (l) { dist.appendChild(el('tr', null, el('th', { scope: 'row', text: l.label }), el('td', { class: 'num', text: l.count < s.minGroupSize && l.count > 0 ? '<' + s.minGroupSize : String(l.count) }))); });
        panel.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'team-h' },
          el('h2', { id: 'team-h', text: 'Team average spider chart' }), chart,
          el('div', { class: 'legend', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'sw' }), 'Team average'))));
        panel.appendChild(el('div', { class: 'grid grid-2' },
          el('section', { class: 'card' }, el('h2', { text: 'Averages by domain' }), el('div', { class: 'table-wrap' }, el('table', null,
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Domain' }), el('th', { scope: 'col', class: 'num', text: 'Average' }), el('th', { scope: 'col', class: 'num', text: 'Rated by' }))), rows))),
          el('section', { class: 'card' }, el('h2', { text: 'Overall level distribution' }), el('div', { class: 'table-wrap' }, el('table', null,
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Level' }), el('th', { scope: 'col', class: 'num', text: 'Respondents' }))), dist)))));
        Radar.render(chart, {
          axes: s.domains.map(function (d) { return { label: d.name }; }), max: 5,
          series: [{ name: 'Team average', values: s.domains.map(function (d) { return d.average; }) }],
          title: 'Team average QA skills spider chart', description: 'Average weighted domain scores across ' + s.count + ' anonymous responses.'
        });
      }

      var confirmInput = el('input', { id: 'del-all', type: 'text', autocomplete: 'off', 'aria-describedby': 'del-hint' });
      var delBtn = el('button', { type: 'button', class: 'btn btn-danger' }, icon('trash'), 'Delete all responses');
      delBtn.addEventListener('click', function () {
        if (confirmInput.value !== 'DELETE ALL') { confirmInput.setAttribute('aria-invalid', 'true'); confirmInput.focus(); UI.toast('Type DELETE ALL to confirm'); return; }
        UI.setBusy(delBtn, true);
        api('POST', '/api/admin/responses/delete-all', { confirm: 'DELETE ALL' })
          .then(function (r) { UI.toast('Deleted ' + r.deleted + ' response(s)'); renderConsole(); })
          .catch(function (err) { UI.setBusy(delBtn, false); if (!apiErr(err)) UI.toast(err.message); });
      });
      panel.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'dz-h' },
        el('h2', { id: 'dz-h', text: 'Delete all responses' }),
        el('p', { class: 'muted', text: 'Permanently deletes every saved response, for example at the end of an assessment cycle or after a data protection request. This cannot be undone.' }),
        el('div', { class: 'field' }, el('label', { for: 'del-all', text: 'Type DELETE ALL to confirm' }), confirmInput, el('p', { class: 'hint', id: 'del-hint', text: 'Case-sensitive.' })),
        el('div', { class: 'btn-row' }, delBtn)));
    }).catch(function (err) { if (!apiErr(err)) { UI.clear(panel).appendChild(UI.alertBox('danger', 'Could not load summary', el('p', { text: err.message }))); } });
  }

  // ---------- privacy settings ----------
  function renderPrivacy(panel) {
    panel.appendChild(el('p', { class: 'muted', text: 'Loading…' }));
    api('GET', '/api/admin/settings').then(function (s) {
      UI.clear(panel);
      var fields = {
        dataUserName: ['Data user (organisation legally responsible)', 'text'],
        organisation: ['Team / programme name', 'text'],
        dpoName: ['Data Protection Officer name or role', 'text'],
        dpoEmail: ['Data Protection Officer email', 'email'],
        hostingLocation: ['Where the data is hosted', 'text'],
        retentionDays: ['Retention period (days, 30–1825)', 'number'],
        minGroupSize: ['Minimum group size for team summaries (3–100)', 'number']
      };
      var inputs = {};
      var form = el('form', { class: 'card stack', novalidate: true }, el('h2', { text: 'Privacy notice & retention' }));
      if (/example\.com$/i.test(s.dpoEmail) || /update before launch/i.test(s.dataUserName)) {
        form.appendChild(UI.alertBox('warning', 'Update before launch', el('p', { text: 'Placeholder data user and Data Protection Officer details are still configured. Respondents see these in the privacy notice.' })));
      }
      Object.keys(fields).forEach(function (k) {
        var f = fields[k];
        var input = el('input', { id: 'set-' + k, type: f[1], value: String(s[k]), min: f[1] === 'number' ? '1' : null, step: f[1] === 'number' ? '1' : null });
        inputs[k] = input;
        form.appendChild(el('div', { class: 'field' }, el('label', { for: 'set-' + k, text: f[0] }), input));
      });
      form.appendChild(el('p', { class: 'muted small', text: 'Changing these details publishes a new privacy notice version (currently v' + s.noticeVersion + '). Respondents with the old version open must consent again. Reducing the retention period deletes older responses immediately.' }));
      var status = el('div', { 'aria-live': 'assertive' });
      var btn = el('button', { type: 'submit', class: 'btn btn-primary' }, icon('save'), 'Save settings');
      form.appendChild(status);
      form.appendChild(el('div', { class: 'btn-row' }, btn, el('a', { class: 'btn btn-ghost', href: '/privacy', target: '_blank', rel: 'noopener' }, 'Preview notice')));
      form.addEventListener('submit', function (e) {
        e.preventDefault(); UI.clear(status);
        var body = {};
        Object.keys(fields).forEach(function (k) { body[k] = fields[k][1] === 'number' ? Number(inputs[k].value) : inputs[k].value; });
        UI.setBusy(btn, true);
        api('PUT', '/api/admin/settings', body)
          .then(function () { UI.toast('Settings saved'); renderConsole(); })
          .catch(function (err) { UI.setBusy(btn, false); if (!apiErr(err)) showErrors(status, err.details || [err.message]); });
      });
      panel.appendChild(form);
      panel.appendChild(el('section', { class: 'card stack' },
        el('h2', { text: 'Built-in PDPA safeguards' }),
        el('ul', null,
          el('li', { text: 'Notice & Choice: bilingual (English / Bahasa Malaysia) notice; consent is opt-in and only needed to save answers; "this device only" mode sends nothing.' }),
          el('li', { text: 'Data minimisation: ratings only. There are no free-text, name, email or ID fields, and IP addresses are never stored or logged.' }),
          el('li', { text: 'Disclosure: admins see only aggregates, and only above the minimum group size. No third-party scripts, fonts or analytics are used.' }),
          el('li', { text: 'Retention: automatic hourly purge after the retention period, plus a "Delete all" control.' }),
          el('li', { text: 'Access & correction: respondents can view, download or withdraw their response with a hashed one-time receipt code.' }),
          el('li', { text: 'Security: scrypt password hashing, HttpOnly SameSite=Strict session cookies, CSRF tokens, rate limiting, strict CSP and an audit log.' }))));
    }).catch(function (err) { if (!apiErr(err)) { UI.clear(panel).appendChild(UI.alertBox('danger', 'Could not load settings', el('p', { text: err.message }))); } });
  }

  // ---------- audit ----------
  function renderAudit(panel) {
    api('GET', '/api/admin/audit').then(function (rows) {
      var body = el('tbody');
      rows.forEach(function (r) { body.appendChild(el('tr', null, el('td', { text: new Date(r.at).toLocaleString() }), el('td', { text: r.actor }), el('td', { class: 'mono small', text: r.action }), el('td', { text: r.detail }))); });
      panel.appendChild(el('section', { class: 'card stack' },
        el('h2', { text: 'Audit log' }),
        el('p', { class: 'muted small', text: 'The latest 200 administrative and system events. Respondent identities and IP addresses are never recorded.' }),
        el('div', { class: 'table-wrap' }, el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'When' }), el('th', { scope: 'col', text: 'Actor' }), el('th', { scope: 'col', text: 'Action' }), el('th', { scope: 'col', text: 'Detail' }))), body))));
    }).catch(function (err) { if (!apiErr(err)) panel.appendChild(UI.alertBox('danger', 'Could not load audit log', el('p', { text: err.message }))); });
  }

  function renderAccount(panel) {
    panel.appendChild(passwordForm(false, function () {}));
  }

  // ---------- boot ----------
  api('GET', '/api/admin/me').then(onSignedIn).catch(function () { showLogin(); });
})();
