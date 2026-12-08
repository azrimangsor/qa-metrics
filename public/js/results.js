/* Renders a respondent's weighted results: radar chart, data table and per-skill breakdown. */
(function (root) {
  'use strict';
  var el = UI.el;

  function fmt(n) { return n == null ? '—' : n.toFixed(2); }

  function render(container, questionnaire, answers, scores) {
    UI.clear(container);
    var scored = scores.domains;

    var hero = el('section', { class: 'card', 'aria-labelledby': 'res-h' },
      el('div', { class: 'score-hero' },
        el('div', null,
          el('p', { class: 'eyebrow', text: 'Weighted overall index' }),
          el('div', { class: 'score-big' }, fmt(scores.overall), el('span', { class: 'muted small', text: ' / 5' })),
          el('p', { class: 'muted', text: scores.overallLevel ? 'Overall level: ' + scores.overallLevel : 'Not enough answers to calculate an overall index.' })
        ),
        el('div', null,
          el('h2', { id: 'res-h', text: 'Your QA skills profile' }),
          el('p', { class: 'muted', text: 'Each axis is the weighted average of your ratings for that skill domain (1 = Basic, 5 = Expert). Skills marked "Not applicable" are excluded. The overall index weights each domain by its configured domain weight.' })
        )
      )
    );

    var chart = el('div', { class: 'chart-wrap' });
    var chartCard = el('section', { class: 'card', 'aria-labelledby': 'chart-h' },
      el('h2', { id: 'chart-h', text: 'Spider chart' }),
      chart,
      el('div', { class: 'legend', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'sw' }), 'Your weighted score per domain'))
    );

    var tbody = el('tbody');
    scored.forEach(function (d) {
      var bar = el('span');
      bar.style.width = ((d.score || 0) / 5 * 100) + '%';
      tbody.appendChild(el('tr', null,
        el('th', { scope: 'row' }, d.name),
        el('td', { class: 'num' }, fmt(d.score)),
        el('td', null, d.level || 'Not rated'),
        el('td', { class: 'num' }, String(d.weight)),
        el('td', { class: 'num' }, d.answered + ' / ' + d.total),
        el('td', { 'aria-hidden': 'true' }, el('div', { class: 'bar' }, bar))
      ));
    });
    var table = el('section', { class: 'card', 'aria-labelledby': 'tbl-h' },
      el('h2', { id: 'tbl-h', text: 'Scores by domain' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('caption', { class: 'visually-hidden', text: 'Weighted score, level, domain weight and answered skills for each domain' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Domain' }), el('th', { scope: 'col', class: 'num', text: 'Score' }),
          el('th', { scope: 'col', text: 'Level' }), el('th', { scope: 'col', class: 'num', text: 'Domain weight' }),
          el('th', { scope: 'col', class: 'num', text: 'Rated' }), el('th', { scope: 'col' }, el('span', { class: 'visually-hidden', text: 'Bar' }))
        )),
        tbody
      ))
    );

    var detail = el('section', { class: 'card stack', 'aria-labelledby': 'det-h' }, el('h2', { id: 'det-h', text: 'Skill-by-skill answers' }));
    questionnaire.domains.forEach(function (d) {
      var rows = el('tbody');
      d.questions.forEach(function (q) {
        if (!q.active) return;
        var v = answers[q.id];
        rows.appendChild(el('tr', null,
          el('td', null, q.skill),
          el('td', { class: 'num' }, v == null ? 'N/A' : String(v)),
          el('td', null, v == null ? 'Not applicable' : q.levels[v - 1]),
          el('td', { class: 'num' }, String(q.weight))
        ));
      });
      detail.appendChild(el('details', { class: 'disclosure' },
        el('summary', null, d.name),
        el('div', { class: 'body table-wrap' }, el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Skill' }), el('th', { scope: 'col', class: 'num', text: 'Rating' }), el('th', { scope: 'col', text: 'Statement' }), el('th', { scope: 'col', class: 'num', text: 'Weight' }))),
          rows))
      ));
    });

    container.appendChild(hero);
    container.appendChild(chartCard);
    container.appendChild(table);
    container.appendChild(detail);

    Radar.render(chart, {
      axes: scored.map(function (d) { return { label: d.name }; }),
      max: 5,
      series: [{ name: 'Your score', values: scored.map(function (d) { return d.score; }) }],
      title: 'QA skills spider chart',
      description: 'Weighted score per skill domain on a scale of 1 to 5.'
    });
  }

  function exportJson(questionnaire, answers, scores) {
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      questionnaireTitle: questionnaire.title,
      scores: scores,
      answers: questionnaire.domains.map(function (d) {
        return { domain: d.name, skills: d.questions.filter(function (q) { return q.active; }).map(function (q) { return { skill: q.skill, rating: answers[q.id] == null ? null : answers[q.id], weight: q.weight }; }) };
      })
    }, null, 2);
  }

  root.Results = { render: render, exportJson: exportJson };
})(self);
