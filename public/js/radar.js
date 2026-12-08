/* Accessible SVG radar (spider web) chart. No third-party chart library: nothing leaves the browser. */
(function (root) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';

  function s(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n);
    return n;
  }

  /**
   * renderRadar(container, {
   *   axes: [{ label }], max: 5,
   *   series: [{ name, values: [number|null] }]   // up to 2 series
   *   title, description
   * })
   */
  function renderRadar(container, opts) {
    var axes = opts.axes, max = opts.max || 5, n = axes.length;
    var width = 760, height = 600, cx = width / 2, cy = height / 2, radius = 215;
    while (container.firstChild) container.removeChild(container.firstChild);

    var svg = s('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-labelledby': 'radar-title radar-desc', preserveAspectRatio: 'xMidYMid meet' }, container);
    s('title', { id: 'radar-title' }, svg).textContent = opts.title || 'Skills radar chart';
    var summary = opts.series.map(function (ser) {
      return ser.name + ': ' + axes.map(function (a, i) { var v = ser.values[i]; return a.label + ' ' + (v == null ? 'not rated' : v.toFixed(1)); }).join(', ');
    }).join('. ');
    s('desc', { id: 'radar-desc' }, svg).textContent = (opts.description ? opts.description + ' ' : '') + summary;

    function point(i, v) {
      var ang = -Math.PI / 2 + (2 * Math.PI * i) / n;
      var r = (Math.max(0, Math.min(max, v)) / max) * radius;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    }

    var g = s('g', { 'aria-hidden': 'true' }, svg);
    for (var lvl = 1; lvl <= max; lvl++) {
      var pts = [];
      for (var i = 0; i < n; i++) pts.push(point(i, lvl).join(','));
      s('polygon', { class: 'radar-grid', points: pts.join(' ') }, g);
      var lp = point(0, lvl);
      var t = s('text', { class: 'radar-ring-label', x: lp[0] + 6, y: lp[1] + 4 }, g);
      t.textContent = String(lvl);
    }
    for (var a = 0; a < n; a++) {
      var end = point(a, max);
      s('line', { class: 'radar-axis', x1: cx, y1: cy, x2: end[0], y2: end[1] }, g);
      var lab = point(a, max + 0.75);
      var anchor = Math.abs(lab[0] - cx) < 8 ? 'middle' : lab[0] > cx ? 'start' : 'end';
      var text = s('text', { class: 'radar-label', x: lab[0], y: lab[1], 'text-anchor': anchor, 'dominant-baseline': 'middle' }, g);
      wrapLabel(text, axes[a].label, lab[0]);
    }

    opts.series.slice(0, 2).forEach(function (ser, si) {
      var cls = si + 1;
      var pts = ser.values.map(function (v, i) { return point(i, v == null ? 0 : v).join(','); });
      s('polygon', { class: 'radar-series-' + cls, points: pts.join(' ') }, svg).setAttribute('aria-hidden', 'true');
      ser.values.forEach(function (v, i) {
        if (v == null) return;
        var p = point(i, v);
        var c = s('circle', { class: 'radar-point-' + cls, cx: p[0], cy: p[1], r: 5 }, svg);
        s('title', {}, c).textContent = ser.name + ' — ' + axes[i].label + ': ' + v.toFixed(2) + ' / ' + max;
      });
    });
    return svg;
  }

  // Splits long axis labels across up to 3 lines so they do not overflow.
  function wrapLabel(textEl, label, x) {
    var words = label.split(/\s+/), lines = [], cur = '';
    words.forEach(function (w) {
      if ((cur + ' ' + w).trim().length > 16 && cur) { lines.push(cur); cur = w; }
      else cur = (cur + ' ' + w).trim();
    });
    if (cur) lines.push(cur);
    lines = lines.slice(0, 3);
    var offset = -((lines.length - 1) * 16) / 2;
    lines.forEach(function (line, i) {
      var ts = document.createElementNS(NS, 'tspan');
      ts.setAttribute('x', x);
      ts.setAttribute('dy', i === 0 ? offset : 16);
      ts.textContent = line;
      textEl.appendChild(ts);
    });
  }

  root.Radar = { render: renderRadar };
})(self);
