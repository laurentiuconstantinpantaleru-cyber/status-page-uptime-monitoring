/* The response time chart (D-047, D-024): draws the chosen monitor and period from the page's JSON.
   Text goes in through textContent only, so a monitor's name cannot become markup. Its words come in the JSON (D-055). */
(function () {
  var data = JSON.parse(document.getElementById('chart-data').textContent), t = data.text;
  var box = document.getElementById('chart'), select = document.getElementById('chart-monitor');
  var rows = document.getElementById('chart-rows'), unit = rows.parentNode.querySelector('thead th');
  var SVG = 'http://www.w3.org/2000/svg', HOUR = 3600e3, DAY = 864e5;
  document.getElementById('chart-controls').hidden = false;

  function el(name, attrs, text) {
    var node = document.createElementNS(SVG, name);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function period() { return document.querySelector('input[name="period"]:checked').value; }
  /* The labels come from the server's one formatter (D-049): hours in Romania time, days as their UTC date. */
  function label(i, p) { return (p === 'hours' ? data.hourLabels : data.dayLabels)[i]; }

  function draw() {
    var m = data.monitors[Number(select.value)], p = period(), points = m[p];
    var answered = points.filter(function (v) { return v[0] !== null; });
    var mean = answered.length ? Math.round(answered.reduce(function (a, v) { return a + v[0]; }, 0) / answered.length) : null;
    var max = answered.length ? Math.max.apply(null, answered.map(function (v) { return v[1]; })) : null;
    document.getElementById('chart-name').textContent = m.name + ', ' + (p === 'hours' ? t.lastHours : t.lastDays);
    document.getElementById('chart-mean').textContent = mean === null ? '—' : mean + ' ms';
    document.getElementById('chart-max').textContent = max === null ? '—' : max + ' ms';

    var W = Math.max(280, box.clientWidth || 700), H = 180, L = 44, R = 8, T = 10, B = 24, n = points.length;
    var top = Math.max(100, Math.ceil(((max || 0) * 1.15) / 100) * 100);
    function x(i) { return L + (i / (n - 1)) * (W - L - R); }
    function y(v) { return T + (1 - v / top) * (H - T - B); }
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': m.name + ': ' + (p === 'hours' ? t.perHour : t.perDay) +
        (mean === null ? '; ' + t.noAnswersAria : '; ' + t.meanAria + ' ' + mean + ' ms, ' + t.slowestAria + ' ' + max + ' ms') });
    [0, top / 2, top].forEach(function (t) {
      svg.appendChild(el('line', { 'class': 'rule', x1: L, x2: W - R, y1: y(t), y2: y(t) }));
      svg.appendChild(el('text', { 'class': 'axis', x: L - 6, y: y(t) + 4, 'text-anchor': 'end' }, String(t)));
    });
    var d = '', peak = -1;
    points.forEach(function (v, i) {
      if (v[0] === null) {
        if (v[2] > 0) {
          var x0 = x(Math.max(0, i - 0.5)), x1 = x(Math.min(n - 1, i + 0.5));
          svg.appendChild(el('rect', { 'class': 'gap', x: x0, y: T, width: x1 - x0, height: H - T - B }));
          svg.appendChild(el('text', { 'class': 'gap-label', x: (x0 + x1) / 2, y: T + 14, 'text-anchor': 'middle' }, t.gap));
        }
        return;
      }
      /* A stepped trace, like a signal timeline. */
      d += (i === 0 || points[i - 1][0] === null) ? 'M' + x(i) + ',' + y(v[0]) : 'H' + x(i) + 'V' + y(v[0]);
      if (peak < 0 || v[0] > points[peak][0]) peak = i;
    });
    if (d) svg.appendChild(el('path', { 'class': 'trace', d: d }));
    if (peak >= 0) svg.appendChild(el('circle', { 'class': 'peak', cx: x(peak), cy: y(points[peak][0]), r: 4 }));
    var ends = p === 'hours' ? [t.hoursAgo, t.now] : [t.daysAgo, t.todayAxis];
    svg.appendChild(el('text', { 'class': 'axis', x: L, y: H - 6, 'text-anchor': 'start' }, ends[0]));
    svg.appendChild(el('text', { 'class': 'axis', x: W - R, y: H - 6, 'text-anchor': 'end' }, ends[1]));
    box.replaceChildren(svg);

    unit.textContent = p === 'hours' ? t.hourCol : t.dayCol;
    rows.replaceChildren();
    points.forEach(function (v, i) {
      var tr = document.createElement('tr'), a = document.createElement('td'), b = document.createElement('td');
      a.textContent = label(i, p);
      b.textContent = v[0] !== null ? v[0] + ' ms' : v[2] > 0 ? t.noAnswers : t.noChecks;
      tr.append(a, b);
      rows.appendChild(tr);
    });
  }

  select.addEventListener('change', draw);
  document.querySelectorAll('input[name="period"]').forEach(function (r) { r.addEventListener('change', draw); });
  var resized;
  window.addEventListener('resize', function () { clearTimeout(resized); resized = setTimeout(draw, 100); });
  draw();
})();
