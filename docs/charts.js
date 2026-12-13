// Hand-drawn SVG charts for the ASI Explorer.
// Every chart is drawn at the pixel width of its container (1 SVG unit = 1 px), so text
// never scales; axis margins are measured from the actual tick labels, so large numbers
// are never cut off. Tooltips use the page's [data-tip] handler.

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------------ number formats
export const fmtInt = n => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const nf = (v, d) => v.toLocaleString('en-IN', { maximumFractionDigits: d });
// Indian units, kept short so they fit on an axis: 45.7 L Cr (lakh crore), 3,250 Cr, 12.5 L, 8.2k
export function fmtCompact(n) {
  if (n == null || isNaN(n)) return '–';
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  const u = (v, suffix) => s + nf(v, v < 10 ? 2 : v < 100 ? 1 : 0) + suffix;   // about 3 significant digits
  if (a >= 1e12) return u(a / 1e12, ' L Cr');
  if (a >= 1e7) return u(a / 1e7, ' Cr');
  if (a >= 1e5) return u(a / 1e5, ' L');
  if (a >= 1e3) return u(a / 1e3, 'k');
  return s + nf(a, a < 10 ? 2 : 1);
}
export const fmtPct = (p, d = 1) => p == null || !isFinite(p) ? '–' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${nf(Math.abs(p), d)}%`;
const fmtShare = p => `${nf(p * 100, p < 0.1 ? 1 : 0)}%`;

// ------------------------------------------------------------------ helpers
const ctx = document.createElement('canvas').getContext('2d');
function textW(s, px = 11) { ctx.font = `${px}px system-ui, -apple-system, "Segoe UI", sans-serif`; return ctx.measureText(s).width; }
function truncate(s, maxW, px = 11) {
  if (textW(s, px) <= maxW) return s;
  while (s.length > 1 && textW(s + '…', px) > maxW) s = s.slice(0, -1);
  return s + '…';
}
export function niceTicks(min, max, n = 4) {
  if (max === min) { max = min + (Math.abs(min) || 1); }
  const step0 = (max - min) / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => s >= step0);
  const ticks = [];
  const end = Math.ceil(max / step - 1e-9) * step;
  for (let t = Math.floor(min / step + 1e-9) * step; t <= end + step * 1e-9; t += step) ticks.push(+t.toFixed(10));
  return ticks;
}
const width = el => Math.max(260, Math.floor(el.clientWidth || el.parentElement?.clientWidth || 360));
const tip = (title, ...lines) => esc(`<b>${esc(title)}</b>${lines.filter(Boolean).map(esc).join('<br>')}`);
// marks resting on few sampled factories are faded and say so in their tooltip
export const MIN_N = 10;
const isLow = r => r && r.ns != null && r.ns < MIN_N;
const lowLine = r => isLow(r) ? `⚠ Only ${r.ns} sampled factor${r.ns === 1 ? 'y' : 'ies'}: treat with caution` : (r?.ns != null ? `Sampled factories: ${fmtInt(r.ns)}` : '');
const empty = (el, msg = 'No data for this selection.') => { el.innerHTML = `<p class="hint chart-empty">${esc(msg)}</p>`; };
function barPathH(x0, x1, y, h, r) {   // rounded at the value end only
  const w = Math.abs(x1 - x0); r = Math.min(r, w, h / 2);
  if (w < 0.5) return '';
  if (x1 >= x0) return `M${x0},${y}H${x1 - r}A${r},${r} 0 0 1 ${x1},${y + r}V${y + h - r}A${r},${r} 0 0 1 ${x1 - r},${y + h}H${x0}Z`;
  return `M${x0},${y}H${x1 + r}A${r},${r} 0 0 0 ${x1},${y + r}V${y + h - r}A${r},${r} 0 0 0 ${x1 + r},${y + h}H${x0}Z`;
}
function barPathV(x, w, y0, y1, r) {
  const h = Math.abs(y1 - y0); r = Math.min(r, h, w / 2);
  if (h < 0.5) return '';
  if (y1 <= y0) return `M${x},${y0}V${y1 + r}A${r},${r} 0 0 1 ${x + r},${y1}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}A${r},${r} 0 0 0 ${x + r},${y1}H${x + w - r}A${r},${r} 0 0 0 ${x + w},${y1 - r}V${y0}Z`;
}
// y axis: ticks, gridlines and a left margin wide enough for the longest label
function yAxis(lo, hi, n, fmt) {
  const ticks = niceTicks(lo, hi, n), labels = ticks.map(fmt);
  return { ticks, labels, left: Math.ceil(Math.max(...labels.map(l => textW(l)))) + 12 };
}
const shortFy = fy => String(fy).replace(/^20(\d\d)-(\d\d)$/, '’$1–$2');

// ------------------------------------------------------------------ data table (the accessible view of every chart)
export function dataTable(el, head, rows) {
  el.innerHTML = `<details class="chart-data"><summary>Data</summary><table class="plain">
    <thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

// ------------------------------------------------------------------ 1. trend over years
// mode: 'level' (area + line), 'growth' (year-on-year %, diverging columns), 'index' (first year = 100)
export function trendChart(el, rows, { mode = 'level', label = '', fmt: fmtL = fmtCompact } = {}) {
  rows = rows.filter(r => r.v != null);
  if (!rows.length) return empty(el);
  if (rows.length < 2 && mode !== 'level') return empty(el, 'Pick two or more survey years to see growth or an index.');
  const W = width(el), H = 230, T = 14, B = 24, R = 64;
  let pts, fmt;
  if (mode === 'growth') {
    pts = rows.slice(1).map((r, i) => ({ k: r.k, v: rows[i].v ? (r.v / rows[i].v - 1) * 100 : null, raw: r.v, prev: rows[i], ns: r.ns }));
    fmt = v => fmtPct(v, Math.abs(v) < 10 ? 1 : 0);
  } else if (mode === 'index') {
    const base = rows[0].v;
    pts = rows.map(r => ({ k: r.k, v: base ? (r.v / base) * 100 : null, raw: r.v, ns: r.ns }));
    fmt = v => nf(v, 0);
  } else {
    pts = rows.map((r, i) => ({ k: r.k, v: r.v, raw: r.v, prev: rows[i - 1], ns: r.ns }));
    fmt = fmtL;
  }
  const vals = pts.map(p => p.v).filter(v => v != null);
  if (!vals.length) return empty(el, 'Growth cannot be computed: a base year is zero.');
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (mode === 'level' || mode === 'growth') { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (mode === 'index') { lo = Math.min(lo, 100); hi = Math.max(hi, 100); const pad = (hi - lo) * 0.1 || 5; lo -= pad; hi += pad; }
  const ax = yAxis(lo, hi, 4, mode === 'growth' ? v => fmtPct(v, 0) : fmt);
  const L = ax.left, y0t = ax.ticks[0], y1t = ax.ticks[ax.ticks.length - 1];
  const y = v => T + (1 - (v - y0t) / (y1t - y0t)) * (H - T - B);
  const band = (W - L - R) / pts.length, cx = i => L + band * i + band / 2;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)} by survey year">`;
  ax.ticks.forEach((t, i) => { s += `<line class="grid${t === 0 ? ' base' : ''}" x1="${L}" x2="${W - R + 8}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${esc(ax.labels[i])}</text>`; });
  if (mode === 'index') s += `<line class="ref" x1="${L}" x2="${W - R + 8}" y1="${y(100)}" y2="${y(100)}"/><text class="tick" x="${W - R + 10}" y="${y(100) + 4}">100</text>`;
  const every = Math.ceil(textW('’22–23') / (band - 4));   // skip x labels when the chart is narrow
  pts.forEach((p, i) => { if (i % every === 0 || i === pts.length - 1) s += `<text class="tick" x="${cx(i)}" y="${H - 6}" text-anchor="middle">${esc(shortFy(p.k))}</text>`; });

  if (mode === 'growth') {
    const bw = Math.min(30, band * 0.6);
    pts.forEach((p, i) => {
      if (p.v == null) return;
      s += `<path class="col grow-y${p.v < 0 ? ' neg' : ''}${isLow(p) ? ' low' : ''}" style="--i:${i}" d="${barPathV(cx(i) - bw / 2, bw, y(0), y(p.v), 4)}"/>`;
    });
  } else {
    const xy = pts.map((p, i) => [cx(i), y(p.v)]);
    const line = xy.map(([a, b], i) => `${i ? 'L' : 'M'}${a},${b}`).join('');
    if (mode === 'level' && pts.length > 1) s += `<path class="area" d="${line}L${xy[xy.length - 1][0]},${y(Math.max(0, y0t))}L${xy[0][0]},${y(Math.max(0, y0t))}Z"/>`;
    if (pts.length > 1) s += `<path class="line draw" pathLength="1" d="${line}"/>`;
    xy.forEach(([a, b], i) => { s += `<circle class="dot${isLow(pts[i]) ? ' low' : ''}" style="--i:${i}" cx="${a}" cy="${b}" r="4"/>`; });
    const [ex, ey] = xy[xy.length - 1];   // value at the end of the line
    s += `<text class="endlabel" x="${ex + 9}" y="${ey + 4}">${esc(fmt(pts[pts.length - 1].v))}</text>`;
  }
  // hover bands: crosshair + one tooltip per year
  pts.forEach((p, i) => {
    const lines = [];
    if (mode === 'growth') lines.push(`Change vs ${p.prev.k}: ${fmtPct(p.v)}`, `${label}: ${fmtL(p.raw)} (was ${fmtL(p.prev.v)})`);
    else if (mode === 'index') lines.push(`Index: ${nf(p.v, 1)} (${rows[0].k} = 100)`, `${label}: ${fmtL(p.raw)}`);
    else { lines.push(fmtL === fmtCompact ? `${label}: ${fmtInt(p.v)}${Math.abs(p.v) >= 1e5 ? ` (${fmtCompact(p.v)})` : ''}` : `${label}: ${fmtL(p.v)}`); if (p.prev?.v) lines.push(`Change vs ${p.prev.k}: ${fmtPct((p.v / p.prev.v - 1) * 100)}`); }
    lines.push(lowLine(p));
    s += `<g class="band" data-tip="${tip(p.k, ...lines)}"><rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>
      <line class="xhair" x1="${cx(i)}" x2="${cx(i)}" y1="${T}" y2="${H - B}"/></g>`;
  });
  el.innerHTML = s + '</svg>';
}

// ------------------------------------------------------------------ 2. ranked horizontal bars
export function rankBars(el, rows, { label = '', total = null, max = 10, fmt = fmtCompact, extra = () => [] } = {}) {
  rows = rows.filter(r => r.v != null).slice(0, max);
  if (!rows.length) return empty(el);
  const W = width(el), rowH = 24, barH = 14, T = 2, B = 22, H = T + rows.length * rowH + B;
  const LW = Math.min(170, Math.max(90, W * 0.34));
  const vals = rows.map(r => r.v), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const endW = Math.max(...rows.map(r => textW(fmt(r.v)))) + 10;   // room for the value at the tip
  const ticks = niceTicks(lo, hi, 3), t0 = ticks[0], t1 = ticks[ticks.length - 1];
  const x = v => LW + (v - t0) / (t1 - t0) * (W - LW - endW);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">`;
  for (const t of ticks) s += `<line class="grid${t === 0 ? ' base' : ''}" x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B + 4}"/><text class="tick" x="${x(t)}" y="${H - 5}" text-anchor="middle">${esc(fmt(t))}</text>`;
  rows.forEach((r, i) => {
    const yy = T + i * rowH, name = String(r.k ?? '–'), x1 = x(r.v);
    const share = total ? ` · ${fmtShare(r.v / total)} of total` : '';
    s += `<g data-tip="${tip(name, fmt === fmtCompact ? `${label}: ${fmtInt(r.v)}${share}` : `${label}: ${fmt(r.v)}`, ...extra(r), lowLine(r))}"><rect class="hit" x="0" y="${yy}" width="${W}" height="${rowH}"/>
      <text class="cat" x="${LW - 8}" y="${yy + rowH / 2 + 4}" text-anchor="end">${esc(truncate(name, LW - 12))}</text>
      <path class="bar grow-x${r.v < 0 ? ' neg' : ''}${isLow(r) ? ' low' : ''}" style="--i:${i}" d="${barPathH(x(0), x1, yy + (rowH - barH) / 2, barH, 4)}"/>
      <text class="val" x="${r.v < 0 ? x(0) + 5 : x1 + 5}" y="${yy + rowH / 2 + 4}">${esc(fmt(r.v))}${isLow(r) ? ' ⚠' : ''}</text></g>`;
  });
  el.innerHTML = s + '</svg>';
}

// ------------------------------------------------------------------ 3. one whole split into parts (tall segmented bar)
// parts: [{k, v}] with v >= 0, at most 6 (fold the tail into "Other" before calling)
export function segmentBar(el, parts, { label = '' } = {}) {
  const total = parts.reduce((a, p) => a + p.v, 0);
  if (!parts.length || !(total > 0)) return empty(el);
  const W = width(el), H = 28, GAP = 2;
  let x = 0, s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}: share by industry">`;
  const avail = W - GAP * (parts.length - 1);
  parts.forEach((p, i) => {
    const w = Math.max(0, p.v / total * avail);
    if (w < 0.5) return;
    const share = fmtShare(p.v / total), cls = p.other ? 'seg other' : `seg s${i + 1}`;
    const fits = textW(share, 12) + 12 <= w;
    s += `<g data-tip="${tip(p.k, `${label}: ${fmtInt(p.v)}`, `Share: ${share}`)}" class="seg-g" style="--i:${i}">
      <rect class="${cls}" x="${x}" y="0" width="${w}" height="${H}" rx="4"/>
      ${fits ? `<text class="seg-label${i === 3 && !p.other ? ' dark' : ''}" x="${x + 6}" y="${H / 2 + 4}">${share}</text>` : ''}</g>`;
    x += w + GAP;
  });
  s += '</svg>';
  const legend = `<ul class="legend">${parts.map((p, i) => `<li><i class="${p.other ? 'other' : `s${i + 1}`}"></i>${esc(p.k)} <span>${fmtCompact(p.v)}</span></li>`).join('')}</ul>`;
  el.innerHTML = s + legend;
}

// ------------------------------------------------------------------ 4. share of a whole over time (100% stacked columns)
// rows: [{k: year label, parts: {seriesName: value}}], series: ordered names
export function stackedShare(el, rows, series, { label = '' } = {}) {
  rows = rows.filter(r => series.some(n => r.parts[n] > 0));
  if (!rows.length) return empty(el);
  const W = width(el), H = 210, T = 8, B = 24;
  const ax = yAxis(0, 100, 4, v => `${v}%`), L = ax.left, R = 8;
  const y = v => T + (1 - v / 100) * (H - T - B);
  const band = (W - L - R) / rows.length, bw = Math.min(34, band * 0.65);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}: share by ${series.join(' / ')}">`;
  ax.ticks.forEach((t, i) => { s += `<line class="grid${t === 0 ? ' base' : ''}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${ax.labels[i]}</text>`; });
  const every = Math.ceil(textW('’22–23') / (band - 2));
  rows.forEach((r, i) => {
    const tot = series.reduce((a, n) => a + Math.max(0, r.parts[n] || 0), 0), x = L + band * i + (band - bw) / 2;
    let acc = 0;
    const lines = series.map(n => `${n}: ${fmtShare((r.parts[n] || 0) / tot)} (${fmtCompact(r.parts[n] || 0)})`);
    s += `<g data-tip="${tip(r.k, ...lines)}" class="stack grow-y" style="--i:${i}"><rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>`;
    series.forEach((n, j) => {
      const v = Math.max(0, r.parts[n] || 0) / tot * 100; if (v <= 0) return;
      const yTop = y(acc + v), yBot = y(acc);
      s += `<rect class="seg s${j + 1}" x="${x}" y="${yTop + (acc + v < 100 ? 1 : 0)}" width="${bw}" height="${Math.max(0, yBot - yTop - (acc > 0 ? 1 : 0) - (acc + v < 100 ? 1 : 0))}" rx="${acc + v >= 100 || acc === 0 ? 3 : 0}"/>`;
      acc += v;
    });
    if (i % every === 0 || i === rows.length - 1) s += `<text class="tick" x="${L + band * i + band / 2}" y="${H - 6}" text-anchor="middle">${esc(shortFy(r.k))}</text>`;
    s += '</g>';
  });
  s += '</svg>';
  const last = rows[rows.length - 1], tot = series.reduce((a, n) => a + Math.max(0, last.parts[n] || 0), 0);
  el.innerHTML = s + `<ul class="legend">${series.map((n, j) => `<li><i class="s${j + 1}"></i>${esc(n)} <span>${fmtShare((last.parts[n] || 0) / tot)} in ${esc(last.k)}</span></li>`).join('')}</ul>`;
}

// ------------------------------------------------------------------ 5. ordered categories (columns)
export function columns(el, rows, { label = '', fmt = fmtCompact, shares = true } = {}) {
  rows = rows.filter(r => r.v != null);
  if (!rows.length) return empty(el);
  const W = width(el), H = 210, T = 16, B = 24, R = 6;
  const vals = rows.map(r => r.v), ax = yAxis(Math.min(0, ...vals), Math.max(0, ...vals), 4, fmt);
  const L = ax.left, t0 = ax.ticks[0], t1 = ax.ticks[ax.ticks.length - 1];
  const y = v => T + (1 - (v - t0) / (t1 - t0)) * (H - T - B);
  const band = (W - L - R) / rows.length, bw = Math.min(40, band - 6), total = vals.reduce((a, v) => a + Math.max(0, v), 0);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">`;
  ax.ticks.forEach((t, i) => { s += `<line class="grid${t === 0 ? ' base' : ''}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${esc(ax.labels[i])}</text>`; });
  rows.forEach((r, i) => {
    const cx = L + band * i + band / 2;
    const share = shares && total > 0 && r.v >= 0 ? fmtShare(r.v / total) : '';
    s += `<g data-tip="${tip(r.k, `${label}: ${fmt === fmtCompact ? fmtInt(r.v) : fmt(r.v)}`, share ? `Share: ${share}` : '', lowLine(r))}"><rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>
      <path class="col grow-y${r.v < 0 ? ' neg' : ''}${isLow(r) ? ' low' : ''}" style="--i:${i}" d="${barPathV(cx - bw / 2, bw, y(0), y(r.v), 4)}"/>
      ${!shares && textW(fmt(r.v)) < band ? `<text class="val" x="${cx}" y="${y(Math.max(0, r.v)) - 5}" text-anchor="middle">${esc(fmt(r.v))}</text>` : ''}
      ${share && textW(share) < band ? `<text class="val" x="${cx}" y="${y(Math.max(0, r.v)) - 5}" text-anchor="middle">${share}</text>` : ''}
      <text class="tick" x="${cx}" y="${H - 6}" text-anchor="middle">${esc(truncate(String(r.k), band))}</text></g>`;
  });
  el.innerHTML = s + '</svg>';
}

// ------------------------------------------------------------------ 6. India map (choropleth by state)
// geo: {width, height, states:[{name, codes, d}]}; regions: [{name, paths:[d], v, lines:[tooltip lines]}]
// Five classes with equal numbers of states (quantiles): state totals are very skewed, so equal-width
// classes would paint almost every state the palest shade.
export function indiaMap(el, geo, regions, { label = '', fmt = fmtCompact, fixed = null, prefix = 'm', classNames = null } = {}) {
  const vals = regions.map(r => r.v).filter(v => v != null && isFinite(v)).sort((a, b) => a - b);
  if (!vals.length) return empty(el);
  const q = p => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))];
  const breaks = fixed ?? [...new Set([0.2, 0.4, 0.6, 0.8].map(q))].filter(b => b > vals[0]);
  const cls = v => breaks.filter(b => v >= b).length;
  const W0 = width(el), H = Math.min(Math.round(W0 * geo.height / geo.width), 470), W = Math.round(H * geo.width / geo.height);
  let s = `<svg class="map" viewBox="0 0 ${geo.width} ${geo.height}" width="${W}" height="${H}" role="img" aria-label="Map of India: ${esc(label)} by state">`;
  regions.forEach((r, i) => {
    const c = r.v == null || !isFinite(r.v) ? 'nodata' : `${prefix}${cls(r.v) + 1}${isLow(r) ? ' low' : ''}`;
    s += `<g class="region ${c}" style="--i:${i % 12}" data-tip="${tip(r.name, ...(r.v == null ? ['No data in this selection'] : [...r.lines, lowLine(r)]))}">${r.paths.map(d => `<path d="${d}"/>`).join('')}</g>`;
  });
  s += '</svg>';
  const edges = fixed ? [null, ...fixed, null] : [vals[0], ...breaks, vals[vals.length - 1]];
  const legend = edges.slice(0, -1).map((lo, i) => {
    const hi = edges[i + 1], n = regions.filter(r => r.v != null && cls(r.v) === i).length;
    const txt = classNames?.[i] ?? (lo == null ? `below ${fmt(hi)}` : hi == null ? `${fmt(lo)} and above` : `${fmt(lo)} – ${fmt(hi)}`);
    return `<li><i class="${prefix}${i + 1}"></i>${esc(txt)}<span>${n} state${n === 1 ? '' : 's'}</span></li>`;
  }).join('');
  const nlow = regions.filter(isLow).length;
  const nod = regions.filter(r => r.v == null).length;
  el.innerHTML = `<div class="map-wrap">${s}<ul class="legend map-legend">${legend}${nod ? `<li><i class="nodata"></i>No data<span>${nod}</span></li>` : ''}${nlow ? `<li><i class="lowkey"></i>Faded: under ${MIN_N} sampled factories<span>${nlow}</span></li>` : ''}</ul></div>`;
}


// ------------------------------------------------------------------ 7. a few series over the years (lines)
// rows: [{k: year label, vals: {series: v}, ns: {series: n}}]
export function multiLine(el, rows, series, { label = '', fmt = fmtCompact } = {}) {
  rows = rows.filter(r => series.some(n => r.vals[n] != null));
  if (!rows.length) return empty(el);
  const W = width(el), H = 210, T = 10, B = 24, R = 70;
  const vals = rows.flatMap(r => series.map(n => r.vals[n])).filter(v => v != null);
  const ax = yAxis(Math.min(0, ...vals), Math.max(0, ...vals), 4, fmt);
  const L = ax.left, t0 = ax.ticks[0], t1 = ax.ticks[ax.ticks.length - 1];
  const y = v => T + (1 - (v - t0) / (t1 - t0)) * (H - T - B);
  const band = (W - L - R) / rows.length, cx = i => L + band * i + band / 2;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">`;
  ax.ticks.forEach((t, i) => { s += `<line class="grid${t === 0 ? ' base' : ''}" x1="${L}" x2="${W - R + 8}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${esc(ax.labels[i])}</text>`; });
  const every = Math.ceil(textW('’22–23') / (band - 4));
  rows.forEach((r, i) => { if (i % every === 0 || i === rows.length - 1) s += `<text class="tick" x="${cx(i)}" y="${H - 6}" text-anchor="middle">${esc(shortFy(r.k))}</text>`; });
  const ends = [];
  series.forEach((n, j) => {
    const xy = rows.map((r, i) => r.vals[n] == null ? null : [cx(i), y(r.vals[n]), i]).filter(Boolean);
    if (!xy.length) return;
    s += `<path class="line draw sline s${j + 1}" pathLength="1" d="${xy.map(([a, b], i) => `${i ? 'L' : 'M'}${a},${b}`).join('')}"/>`;
    xy.forEach(([a, b, i]) => { s += `<circle class="dot sdot s${j + 1}${(rows[i].ns?.[n] ?? MIN_N) < MIN_N ? ' low' : ''}" style="--i:${i}" cx="${a}" cy="${b}" r="3.5"/>`; });
    const [ex, ey] = xy[xy.length - 1];
    ends.push({ n, j, ex, ey });
  });
  ends.sort((a, b) => a.ey - b.ey).forEach((e, i, arr) => { if (i && e.ey - arr[i - 1].ey < 13) e.ey = arr[i - 1].ey + 13; });
  ends.forEach(e => { s += `<text class="endlabel" x="${e.ex + 8}" y="${e.ey + 4}">${esc(e.n)}</text>`; });
  rows.forEach((r, i) => {
    const lines = series.map(n => `${n}: ${r.vals[n] == null ? '–' : fmt(r.vals[n])}${(r.ns?.[n] ?? MIN_N) < MIN_N ? ` ⚠ only ${r.ns[n]} sampled factories` : ''}`);
    s += `<g class="band" data-tip="${tip(r.k, ...lines)}"><rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/><line class="xhair" x1="${cx(i)}" x2="${cx(i)}" y1="${T}" y2="${H - B}"/></g>`;
  });
  el.innerHTML = s + '</svg>';
}

// ------------------------------------------------------------------ 8. spread across factories (percentile bands)
// rows: [{k, p10, p25, p50, p75, p90, ns}]. Switches to a log scale when the spread is very wide.
export function bandChart(el, rows, { label = '', fmt = fmtCompact } = {}) {
  rows = rows.filter(r => r.p50 != null);
  if (!rows.length) return empty(el);
  const all = rows.flatMap(r => [r.p10, r.p90]);
  const lo0 = Math.min(...all), hi0 = Math.max(...all);
  const log = lo0 > 0 && hi0 / lo0 >= 30;
  const W = width(el), H = 240, T = 12, B = 24, R = 64;
  let ticks, labels, y, L;
  if (log) {
    const a = Math.floor(Math.log10(lo0)), b = Math.ceil(Math.log10(hi0));
    ticks = []; for (let e = a; e <= b; e++) ticks.push(10 ** e);
    if (ticks.length < 4) ticks = ticks.flatMap(t => [t, 3 * t]).filter(t => t <= 10 ** b);
    labels = ticks.map(fmt); L = Math.ceil(Math.max(...labels.map(l => textW(l)))) + 12;
    const l0 = Math.log10(ticks[0]), l1 = Math.log10(ticks[ticks.length - 1]);
    y = v => T + (1 - (Math.log10(Math.max(v, ticks[0])) - l0) / (l1 - l0)) * (H - T - B);
  } else {
    const ax = yAxis(Math.min(0, lo0), Math.max(0, hi0), 4, fmt);
    ticks = ax.ticks; labels = ax.labels; L = ax.left;
    y = v => T + (1 - (v - ticks[0]) / (ticks[ticks.length - 1] - ticks[0])) * (H - T - B);
  }
  const band = (W - L - R) / rows.length, cx = i => L + band * i + band / 2, bw = Math.min(26, band * 0.5);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}: percentiles across factories">`;
  ticks.forEach((t, i) => { s += `<line class="grid" x1="${L}" x2="${W - R + 8}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${esc(labels[i])}</text>`; });
  const every = Math.ceil(textW('’22–23') / (band - 4));
  rows.forEach((r, i) => {
    const x = cx(i);
    if (i % every === 0 || i === rows.length - 1) s += `<text class="tick" x="${x}" y="${H - 6}" text-anchor="middle">${esc(shortFy(r.k))}</text>`;
    s += `<g class="box grow-y${isLow(r) ? ' low' : ''}" style="--i:${i}" data-tip="${tip(r.k, `90th percentile: ${fmt(r.p90)}`, `75th: ${fmt(r.p75)}`, `Median: ${fmt(r.p50)}`, `25th: ${fmt(r.p25)}`, `10th: ${fmt(r.p10)}`, lowLine(r))}">
      <rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>
      <rect class="whisk" x="${x - bw / 2}" y="${y(r.p90)}" width="${bw}" height="${Math.max(1, y(r.p10) - y(r.p90))}" rx="3"/>
      <rect class="iqr" x="${x - bw / 2}" y="${y(r.p75)}" width="${bw}" height="${Math.max(1, y(r.p25) - y(r.p75))}" rx="3"/>
      <line class="med" x1="${x - bw / 2 - 3}" x2="${x + bw / 2 + 3}" y1="${y(r.p50)}" y2="${y(r.p50)}"/></g>`;
  });
  const last = rows[rows.length - 1];
  s += `<text class="endlabel" x="${cx(rows.length - 1) + bw / 2 + 8}" y="${y(last.p50) + 4}">median ${esc(fmt(last.p50))}</text>`;
  el.innerHTML = s + `</svg><ul class="legend legend-row"><li><i class="iqrkey"></i>Middle half of factories (25th–75th percentile)</li><li><i class="whiskkey"></i>10th–90th percentile</li><li><i class="medkey"></i>Median</li>${log ? '<li><span>Log scale: each gridline is a multiple of the one below</span></li>' : ''}</ul>`;
}

// ------------------------------------------------------------------ 9. shares side by side (grouped columns)
// cats: [{k, vals: {series: share 0..1}}]
export function groupedShares(el, cats, series, { label = '' } = {}) {
  if (!cats.length) return empty(el);
  const W = width(el), H = 220, T = 16, B = 24, R = 6;
  const hi = Math.max(...cats.flatMap(c => series.map(n => c.vals[n] ?? 0))) * 100;
  const ax = yAxis(0, Math.max(10, hi), 4, v => `${nf(v, 0)}%`);
  const L = ax.left, t1 = ax.ticks[ax.ticks.length - 1];
  const y = v => T + (1 - v / t1) * (H - T - B);
  const band = (W - L - R) / cats.length, gw = Math.min(54, band - 8), bw = (gw - 2 * (series.length - 1)) / series.length;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">`;
  ax.ticks.forEach((t, i) => { s += `<line class="grid${t === 0 ? ' base' : ''}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${esc(ax.labels[i])}</text>`; });
  cats.forEach((c, i) => {
    const x0 = L + band * i + (band - gw) / 2;
    s += `<g data-tip="${tip(`${c.k} persons engaged`, ...series.map(n => `${n}: ${fmtShare(c.vals[n] ?? 0)}`))}"><rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>`;
    series.forEach((n, j) => { const v = (c.vals[n] ?? 0) * 100; s += `<path class="col grow-y s${j + 1}" style="--i:${i}" d="${barPathV(x0 + j * (bw + 2), bw, y(0), y(v), 3)}"/>`; });
    s += `<text class="tick" x="${L + band * i + band / 2}" y="${H - 6}" text-anchor="middle">${esc(truncate(c.k, band))}</text></g>`;
  });
  el.innerHTML = s + `</svg><ul class="legend legend-row">${series.map((n, j) => `<li><i class="s${j + 1}"></i>${esc(n)}</li>`).join('')}</ul>`;
}
