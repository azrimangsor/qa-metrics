(function () {
  'use strict';
  var el = UI.el;
  var form = document.getElementById('lookup-form');
  var input = document.getElementById('receipt');
  var err = document.getElementById('receipt-err');
  var status = document.getElementById('status');
  var result = document.getElementById('result');
  var viewBtn = document.getElementById('view-btn');
  var delBtn = document.getElementById('delete-btn');

  function code() {
    var v = input.value.trim();
    if (v.length < 10) {
      err.textContent = 'Enter the receipt code you were given.';
      err.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return null;
    }
    err.hidden = true;
    input.removeAttribute('aria-invalid');
    return v;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var c = code();
    if (!c) return;
    UI.setBusy(viewBtn, true);
    UI.clear(status); UI.clear(result);
    UI.api('POST', '/api/responses/lookup', { receipt: c })
      .then(function (r) {
        status.appendChild(UI.alertBox('success', 'Response found', el('p', { text: 'Submitted on ' + r.submittedOn + '. It will be deleted automatically on or after ' + r.deleteAfter + '.' })));
        Results.render(result, r.questionnaire, r.answers, r.scores);
        result.appendChild(el('div', { class: 'btn-row no-print' },
          el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () { UI.downloadFile('qa-skills-results.json', Results.exportJson(r.questionnaire, r.answers, r.scores)); } }, UI.icon('download'), 'Download my data'),
          el('button', { type: 'button', class: 'btn btn-secondary', onclick: function () { window.print(); } }, UI.icon('printer'), 'Print')));
      })
      .catch(function (e2) { status.appendChild(UI.alertBox('danger', 'Not found', el('p', { text: e2.message }))); })
      .then(function () { UI.setBusy(viewBtn, false); });
  });

  delBtn.addEventListener('click', function () {
    var c = code();
    if (!c) return;
    if (!confirm('Permanently delete your saved response? This cannot be undone.')) return;
    UI.setBusy(delBtn, true);
    UI.clear(status);
    UI.api('POST', '/api/responses/delete', { receipt: c })
      .then(function () {
        UI.clear(result);
        input.value = '';
        status.appendChild(UI.alertBox('success', 'Your response has been deleted', el('p', { text: 'It will no longer be included in any team summary.' })));
      })
      .catch(function (e2) { status.appendChild(UI.alertBox('danger', 'Could not delete', el('p', { text: e2.message }))); })
      .then(function () { UI.setBusy(delBtn, false); });
  });
})();
