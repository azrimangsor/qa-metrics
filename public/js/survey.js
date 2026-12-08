/* Survey flow: welcome + consent → one step per domain → review → weighted results. */
(function () {
  'use strict';
  var el = UI.el, icon = UI.icon;
  var KEY = 'qa-survey-progress';
  var app = document.getElementById('app');

  var state = {
    versionId: null, questionnaire: null, privacy: null,
    step: -1,                 // -1 welcome, 0..n-1 domains, n review, n+1 results
    answers: {},
    storage: 'local',         // 'local' (nothing sent) | 'save' (anonymous storage with consent)
    consent: false,
    result: null
  };

  // Progress is kept in sessionStorage only (cleared when the tab closes or on completion).
  function persist() {
    if (state.result || !Object.keys(state.answers).length) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ versionId: state.versionId, step: state.step, answers: state.answers, storage: state.storage }));
    } catch (e) { /* storage unavailable — progress simply isn't kept */ }
  }
  function restore() {
    try {
      var s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (s && s.versionId === state.versionId) {
        state.answers = s.answers || {};
        state.storage = s.storage === 'save' ? 'save' : 'local';
        return Object.keys(state.answers).length > 0;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  function forget() { try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ } }

  function domains() { return state.questionnaire.domains; }
  function activeQs(d) { return d.questions.filter(function (q) { return q.active; }); }
  function answeredCount(d) { return activeQs(d).filter(function (q) { return Object.prototype.hasOwnProperty.call(state.answers, q.id); }).length; }
  function totalActive() { return domains().reduce(function (n, d) { return n + activeQs(d).length; }, 0); }
  function totalAnswered() { return domains().reduce(function (n, d) { return n + answeredCount(d); }, 0); }

  function go(step) {
    state.step = step;
    persist();
    render();
    var main = document.getElementById('main');
    window.scrollTo(0, 0);
    var h = app.querySelector('h1');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } else main.focus();
  }

  function render() {
    UI.clear(app);
    var n = domains().length;
    if (state.step < 0) return renderWelcome();
    if (state.step < n) return renderDomain(state.step);
    if (state.step === n) return renderReview();
    return renderResults();
  }

  // ---------- welcome ----------
  function renderWelcome() {
    var q = state.questionnaire, p = state.privacy;
    var hasProgress = totalAnswered() > 0;

    var features = el('div', { class: 'grid grid-3' },
      feature('shield', 'Anonymous', 'No name, email, staff ID or IP address is collected or stored.'),
      feature('eye', 'You choose', 'Keep results on this device only, or save them anonymously for team insights.'),
      feature('check', domains().length + ' domains · ' + totalActive() + ' skills', 'About 15–20 minutes. Your progress stays in this browser tab only.')
    );

    var radioLocal = el('input', { type: 'radio', name: 'storage', value: 'local', id: 'st-local', checked: state.storage === 'local' });
    var radioSave = el('input', { type: 'radio', name: 'storage', value: 'save', id: 'st-save', checked: state.storage === 'save' });
    var consentBox = el('input', { type: 'checkbox', id: 'consent', 'aria-describedby': 'consent-hint' });
    var consentErr = el('p', { class: 'error', id: 'consent-err', hidden: true });
    var consentWrap = el('div', { class: 'field', hidden: state.storage !== 'save' },
      el('label', { class: 'check', for: 'consent' }, consentBox,
        el('span', null, 'I have read the ', el('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, 'Privacy Notice / Notis Privasi'),
          ' and I consent to my anonymous answers being stored and used for aggregated QA skills reporting for ' + p.retentionDays + ' days. ',
          el('span', { lang: 'ms', class: 'muted' }, 'Saya bersetuju jawapan tanpa nama saya disimpan dan digunakan untuk laporan agregat.'))),
      el('p', { class: 'hint', id: 'consent-hint', text: 'Participation is voluntary. Not consenting has no consequences — choose "this device only" instead.' }),
      consentErr);

    function syncStorage() {
      state.storage = radioSave.checked ? 'save' : 'local';
      consentWrap.hidden = state.storage !== 'save';
      persist();
    }
    radioLocal.addEventListener('change', syncStorage);
    radioSave.addEventListener('change', syncStorage);

    var start = el('button', { type: 'button', class: 'btn btn-primary' }, hasProgress ? 'Continue assessment' : 'Start assessment', icon('arrowRight'));
    start.addEventListener('click', function () {
      if (state.storage === 'save' && !consentBox.checked) {
        consentErr.textContent = 'Tick the consent box to save your answers, or choose "Show my results on this device only".';
        consentErr.hidden = false;
        consentBox.setAttribute('aria-invalid', 'true');
        consentBox.setAttribute('aria-describedby', 'consent-hint consent-err');
        consentBox.focus();
        return;
      }
      state.consent = state.storage === 'save' && consentBox.checked;
      var firstIncomplete = domains().findIndex(function (d) { return answeredCount(d) < activeQs(d).length; });
      go(firstIncomplete === -1 ? domains().length : firstIncomplete);
    });

    app.appendChild(el('section', { class: 'hero' },
      el('p', { class: 'eyebrow', text: 'Self-assessment' }),
      el('h1', { text: q.title }),
      el('p', { class: 'muted', text: q.introduction })
    ));
    app.appendChild(features);
    app.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'scale-h' },
      el('h2', { id: 'scale-h', text: 'Proficiency levels' }),
      el('div', { class: 'stack' }, q.scale.map(function (s) {
        return el('details', { class: 'disclosure' }, el('summary', null, s.value + ' · ' + s.label), el('div', { class: 'body' }, el('p', { class: 'muted', text: s.description })));
      }))
    ));
    app.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'privacy-h' },
      el('h2', { id: 'privacy-h' }, 'Your privacy ', el('span', { lang: 'ms', class: 'muted small', text: '· Privasi anda' })),
      UI.alertBox('info', 'Privacy summary (PDPA 2010, Malaysia)',
        el('ul', null,
          el('li', { text: 'Data collected: only your skill ratings (1–5 or not applicable). There are no free-text fields — please do not try to identify yourself.' }),
          el('li', { text: 'Purpose: to show your personal skills profile and, if you choose, to produce aggregated team skill insights for training planning.' }),
          el('li', { text: 'Team reports only show aggregates when at least ' + p.minGroupSize + ' people have responded. Nobody can view an individual response.' }),
          el('li', { text: 'Saved responses are deleted automatically after ' + p.retentionDays + ' days. You get a receipt code to view or withdraw your response at any time.' }),
          el('li', null, 'Contact: ', p.dpoName, ' — ', el('a', { href: 'mailto:' + p.dpoEmail }, p.dpoEmail), '. Full details: ', el('a', { href: '/privacy' }, 'Privacy Notice'), '.')
        )),
      el('fieldset', { class: 'stack' },
        el('legend', { class: 'label', text: 'How should we handle your answers?' }),
        el('label', { class: 'check', for: 'st-local' }, radioLocal, el('span', null, el('strong', { text: 'Show my results on this device only' }), el('br'), el('span', { class: 'muted small', text: 'Nothing is sent to or stored on the server. Recommended if you just want your own chart.' }))),
        el('label', { class: 'check', for: 'st-save' }, radioSave, el('span', null, el('strong', { text: 'Save my answers anonymously' }), el('br'), el('span', { class: 'muted small', text: 'Contributes to aggregated team reporting. Requires your consent below.' })))
      ),
      consentWrap,
      el('div', { class: 'btn-row' }, start,
        hasProgress ? el('button', { type: 'button', class: 'btn btn-ghost', onclick: function () { if (confirm('Clear all answers in progress?')) { state.answers = {}; forget(); render(); } } }, icon('trash'), 'Clear my answers') : null)
    ));
  }

  function feature(ic, title, text) {
    return el('div', { class: 'card feature' }, el('span', { class: 'icon' }, icon(ic)), el('div', null, el('h3', { text: title }), el('p', { text: text })));
  }

  // ---------- domain step ----------
  function progressHeader(current) {
    var pct = totalActive() ? totalAnswered() / totalActive() : 0;
    var fill = el('span');
    fill.style.transform = 'scaleX(' + pct + ')';
    var steps = el('ol', { class: 'steps', 'aria-label': 'Assessment sections' });
    domains().forEach(function (d, i) {
      var done = answeredCount(d) === activeQs(d).length;
      var b = el('button', { type: 'button', class: done ? 'done' : '', 'aria-current': i === current ? 'step' : null, onclick: function () { go(i); } },
        done ? icon('check') : null, (i + 1) + '. ' + d.name, done ? el('span', { class: 'visually-hidden', text: ' (complete)' }) : null);
      steps.appendChild(el('li', null, b));
    });
    steps.appendChild(el('li', null, el('button', { type: 'button', 'aria-current': current === domains().length ? 'step' : null, onclick: function () { go(domains().length); } }, 'Review')));
    return el('div', { class: 'progress no-print' },
      el('div', { class: 'btn-row between' },
        el('span', { class: 'small muted', text: totalAnswered() + ' of ' + totalActive() + ' skills answered' }),
        el('span', { class: 'small muted', text: Math.round(pct * 100) + '%' })),
      el('div', { class: 'progress-bar', role: 'progressbar', 'aria-label': 'Overall progress', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(pct * 100) }, fill),
      el('nav', { 'aria-label': 'Sections' }, steps));
  }

  function renderDomain(i) {
    var d = domains()[i];
    var qs = activeQs(d);
    app.appendChild(progressHeader(i));
    app.appendChild(el('section', { class: 'hero' },
      el('p', { class: 'eyebrow', text: 'Section ' + (i + 1) + ' of ' + domains().length }),
      el('h1', { text: d.name }),
      el('p', { class: 'muted', text: d.description })));

    var summary = el('div', { id: 'err-summary', tabindex: '-1', hidden: true });
    app.appendChild(summary);

    var form = el('form', { novalidate: true, 'aria-label': d.name + ' questions' });
    qs.forEach(function (q, qi) {
      var name = 'q-' + q.id;
      var opts = el('div', { class: 'options' });
      for (var lv = 1; lv <= 5; lv++) {
        var id = name + '-' + lv;
        var input = el('input', { type: 'radio', name: name, id: id, value: lv, checked: state.answers[q.id] === lv });
        opts.appendChild(el('div', { class: 'option' }, input,
          el('label', { class: 'box', for: id },
            el('span', { class: 'lvl' }, el('span', { class: 'num', text: String(lv) }), state.questionnaire.scale[lv - 1].label,
              d.roleLabels && d.roleLabels[lv - 1] ? el('span', { class: 'visually-hidden', text: ' (' + d.roleLabels[lv - 1] + ')' }) : null),
            el('span', { class: 'desc', text: q.levels[lv - 1] }))));
      }
      var naId = name + '-na';
      opts.appendChild(el('div', { class: 'option na' },
        el('input', { type: 'radio', name: name, id: naId, value: 'na', checked: state.answers[q.id] === null }),
        el('label', { class: 'box', for: naId }, el('span', { class: 'lvl', text: 'Not applicable' }), el('span', { class: 'desc', text: 'Outside my current role' }))));

      var fs = el('fieldset', { class: 'question', id: 'fs-' + q.id, 'data-qid': q.id },
        el('legend', null, (qi + 1) + '. ' + q.skill),
        el('div', { class: 'q-meta' }, el('span', { class: 'muted small', text: 'Choose the statement that best describes what you consistently do today.' })),
        el('p', { class: 'error', id: 'err-' + q.id, hidden: true }),
        opts);
      fs.addEventListener('change', function (e) {
        var v = e.target.value;
        state.answers[q.id] = v === 'na' ? null : Number(v);
        fs.removeAttribute('data-invalid');
        fs.removeAttribute('aria-describedby');
        document.getElementById('err-' + q.id).hidden = true;
        persist();
        var head = app.querySelector('.progress');
        if (head) head.replaceWith(progressHeader(i));
      });
      form.appendChild(fs);
    });
    app.appendChild(form);

    var back = el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () { go(i - 1); } }, icon('arrowLeft'), i === 0 ? 'Back to introduction' : 'Previous');
    var next = el('button', { type: 'button', class: 'btn btn-primary' }, i === domains().length - 1 ? 'Review answers' : 'Next section', icon('arrowRight'));
    next.addEventListener('click', function () {
      var missing = qs.filter(function (q) { return !Object.prototype.hasOwnProperty.call(state.answers, q.id); });
      if (!missing.length) return go(i + 1);
      missing.forEach(function (q) {
        var fs = document.getElementById('fs-' + q.id);
        fs.setAttribute('data-invalid', 'true');
        fs.setAttribute('aria-describedby', 'err-' + q.id);
        var e = document.getElementById('err-' + q.id);
        e.textContent = 'Choose a level or "Not applicable" for ' + q.skill + '.';
        e.hidden = false;
      });
      UI.clear(summary);
      summary.className = 'alert alert-danger';
      summary.setAttribute('role', 'alert');
      summary.appendChild(icon('alert'));
      summary.appendChild(el('div', null, el('p', null, el('strong', { text: missing.length + ' skill' + (missing.length > 1 ? 's need' : ' needs') + ' an answer' })),
        el('ul', null, missing.map(function (q) { return el('li', null, el('a', { href: '#fs-' + q.id, text: q.skill })); }))));
      summary.hidden = false;
      summary.focus();
    });
    app.appendChild(el('div', { class: 'sticky-actions' }, el('div', { class: 'btn-row between' }, back, next)));
  }

  // ---------- review ----------
  function renderReview() {
    var n = domains().length;
    app.appendChild(progressHeader(n));
    app.appendChild(el('section', { class: 'hero' }, el('p', { class: 'eyebrow', text: 'Final step' }), el('h1', { text: 'Review and submit' }),
      el('p', { class: 'muted', text: 'Check that each section is complete. You can go back and change any answer before you see your results.' })));

    var incomplete = domains().filter(function (d) { return answeredCount(d) < activeQs(d).length; });
    var rows = el('tbody');
    domains().forEach(function (d, i) {
      var done = answeredCount(d) === activeQs(d).length;
      rows.appendChild(el('tr', null,
        el('th', { scope: 'row' }, d.name),
        el('td', { class: 'num' }, answeredCount(d) + ' / ' + activeQs(d).length),
        el('td', null, done ? el('span', { class: 'badge badge-accent' }, icon('check'), 'Complete') : el('span', { class: 'badge', text: 'Incomplete' })),
        el('td', null, el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: function () { go(i); } }, 'Edit', el('span', { class: 'visually-hidden', text: ' ' + d.name })))));
    });
    app.appendChild(el('section', { class: 'card' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('caption', { class: 'visually-hidden', text: 'Completion by section' }),
      el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Section' }), el('th', { scope: 'col', class: 'num', text: 'Answered' }), el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col' }, el('span', { class: 'visually-hidden', text: 'Action' })))),
      rows))));

    var status = el('div', { 'aria-live': 'assertive' });
    var card = el('section', { class: 'card stack' }, status);
    if (state.storage === 'save') {
      card.appendChild(UI.alertBox(state.consent ? 'info' : 'warning', state.consent ? 'Your anonymous answers will be saved' : 'Consent needed',
        el('p', { text: state.consent ? 'You consented to anonymous storage for ' + state.privacy.retentionDays + ' days. You will receive a receipt code to view or withdraw your response.' : 'Go back to the introduction and tick the consent box, or switch to "this device only".' })));
    } else {
      card.appendChild(UI.alertBox('info', 'Results stay on this device', el('p', { text: 'Nothing will be sent to the server. Your chart is calculated in your browser.' })));
    }
    var submit = el('button', { type: 'button', class: 'btn btn-primary', disabled: incomplete.length > 0 || (state.storage === 'save' && !state.consent) },
      state.storage === 'save' ? 'Submit and see my chart' : 'See my chart', icon('arrowRight'));
    submit.addEventListener('click', function () { finish(submit, status); });
    card.appendChild(el('div', { class: 'btn-row' },
      el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () { go(-1); } }, icon('arrowLeft'), 'Change privacy choice'),
      submit));
    if (incomplete.length) card.appendChild(el('p', { class: 'muted small', text: 'Complete all sections to continue.' }));
    app.appendChild(card);
  }

  function finish(btn, status) {
    var q = state.questionnaire;
    if (state.storage !== 'save') {
      state.result = { scores: QAScoring.computeScores(q, state.answers), receipt: null };
      forget();
      return go(domains().length + 1);
    }
    UI.setBusy(btn, true);
    UI.clear(status);
    UI.api('POST', '/api/responses', { consent: true, noticeVersion: state.privacy.noticeVersion, versionId: state.versionId, answers: state.answers })
      .then(function (res) {
        state.result = { scores: res.scores, receipt: res.receipt, retentionDays: res.retentionDays };
        forget();
        go(domains().length + 1);
      })
      .catch(function (err) {
        UI.setBusy(btn, false);
        status.appendChild(UI.alertBox('danger', 'Could not save your response', el('p', { text: err.message + (err.status === 409 ? ' Reload the page to continue (your answers in this tab are kept).' : '') })));
      });
  }

  // ---------- results ----------
  function renderResults() {
    var q = state.questionnaire, r = state.result;
    app.appendChild(el('section', { class: 'hero' }, el('p', { class: 'eyebrow', text: 'Results' }), el('h1', { text: 'Your weighted QA skills profile' })));
    if (r.receipt) {
      app.appendChild(el('section', { class: 'card stack', 'aria-labelledby': 'rc-h' },
        el('h2', { id: 'rc-h', text: 'Your receipt code' }),
        el('p', { text: 'Save this code somewhere private. It is the only way to view or withdraw your anonymous response — we cannot recover it because we do not know who you are.' }),
        el('div', { class: 'receipt', id: 'receipt', text: r.receipt }),
        el('div', { class: 'btn-row no-print' },
          el('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: function () {
            (navigator.clipboard ? navigator.clipboard.writeText(r.receipt) : Promise.reject()).then(function () { UI.toast('Receipt code copied'); }, function () { UI.toast('Select the code and copy it manually'); });
          } }, 'Copy code'),
          el('a', { class: 'btn btn-ghost btn-sm', href: '/my-data' }, 'Manage my response')),
        el('p', { class: 'muted small', text: 'Your response will be deleted automatically after ' + r.retentionDays + ' days.' })));
    } else {
      app.appendChild(UI.alertBox('info', 'Not saved', el('p', { text: 'These results were calculated on your device and have not been sent anywhere. Download or print them if you want to keep a copy.' })));
    }
    var holder = el('div', { class: 'stack' });
    app.appendChild(holder);
    Results.render(holder, q, state.answers, r.scores);
    app.appendChild(el('div', { class: 'btn-row no-print' },
      el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () { UI.downloadFile('qa-skills-results.json', Results.exportJson(q, state.answers, r.scores)); } }, icon('download'), 'Download my results'),
      el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () { window.print(); } }, icon('printer'), 'Print / save as PDF'),
      el('button', { type: 'button', class: 'btn btn-ghost', onclick: function () { state.answers = {}; state.result = null; state.consent = false; forget(); go(-1); } }, icon('refresh'), 'Start again')));
  }

  // ---------- boot ----------
  Promise.all([UI.api('GET', '/api/questionnaire'), UI.api('GET', '/api/privacy')])
    .then(function (res) {
      state.versionId = res[0].versionId;
      state.questionnaire = res[0].questionnaire;
      state.privacy = res[1];
      document.title = state.questionnaire.title;
      restore();
      render();
    })
    .catch(function (err) {
      UI.clear(app).appendChild(UI.alertBox('danger', 'The questionnaire could not be loaded', el('p', { text: err.message })));
    });
})();
