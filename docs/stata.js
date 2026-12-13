// Write a Stata .dta file (format 118, readable by Stata 14 and later) in the browser.
// vars: [{ name, label, kind: 'int' | 'float' | 'str', values: [...], valueLabels: Map<int, string> | null }]
// Integers that fit Stata's long type are stored as long (so value labels can attach); other numbers as
// double; text as fixed-width str (up to 2045 bytes). Missing values use Stata's system missing (.).

const enc = new TextEncoder();
const LONG_MIN = -2147483647, LONG_MAX = 2147483620, LONG_MISSING = 2147483621, DOUBLE_MISSING = 2 ** 1023;
const T_DOUBLE = 65526, T_LONG = 65528;

class Buf {
  constructor(size = 1 << 16) { this.u8 = new Uint8Array(size); this.dv = new DataView(this.u8.buffer); this.n = 0; }
  need(k) {
    if (this.n + k <= this.u8.length) return;
    let size = this.u8.length * 2; while (size < this.n + k) size *= 2;
    const u = new Uint8Array(size); u.set(this.u8.subarray(0, this.n)); this.u8 = u; this.dv = new DataView(u.buffer);
  }
  tag(s) { this.bytes(enc.encode(s)); }
  bytes(b) { this.need(b.length); this.u8.set(b, this.n); this.n += b.length; }
  u8v(v) { this.need(1); this.dv.setUint8(this.n, v); this.n += 1; }
  u16(v) { this.need(2); this.dv.setUint16(this.n, v, true); this.n += 2; }
  i32(v) { this.need(4); this.dv.setInt32(this.n, v, true); this.n += 4; }
  u64(v) { this.need(8); this.dv.setBigUint64(this.n, BigInt(v), true); this.n += 8; }
  f64(v) { this.need(8); this.dv.setFloat64(this.n, v, true); this.n += 8; }
  fixed(str, width) {            // null-padded fixed-width field, cut on a UTF-8 character boundary
    const b = cut(enc.encode(str ?? ''), width - 1);
    this.need(width); this.u8.fill(0, this.n, this.n + width); this.u8.set(b, this.n); this.n += width;
  }
  result() { return this.u8.slice(0, this.n); }
}
function cut(b, max) {
  if (b.length <= max) return b;
  let k = max; while (k > 0 && (b[k] & 0xc0) === 0x80) k--;
  return b.subarray(0, k);
}
const stataName = (n, used) => {
  let s = String(n).replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z_]/.test(s)) s = '_' + s;
  s = s.slice(0, 32);
  let k = 1, base = s; while (used.has(s)) s = (base.slice(0, 29) + '_' + k++);
  used.add(s); return s;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function writeDta(vars, { dataLabel = '' } = {}) {
  const K = vars.length, N = K ? vars[0].values.length : 0;
  const used = new Set();
  const cols = vars.map(v => {
    const name = stataName(v.name, used);
    if (v.kind === 'str') {
      const enc8 = v.values.map(x => (x == null ? new Uint8Array(0) : cut(enc.encode(String(x)), 2045)));
      const w = Math.max(1, ...enc8.map(b => b.length));
      return { ...v, name, type: w, width: w, enc8, fmt: `%-${Math.min(w, 2045)}s` };
    }
    const isLong = v.kind === 'int' && v.values.every(x => x == null || (Number.isInteger(x) && x >= LONG_MIN && x <= LONG_MAX));
    return { ...v, name, type: isLong ? T_LONG : T_DOUBLE, width: isLong ? 4 : 8, fmt: isLong ? '%12.0g' : '%10.0g' };
  });
  const lblCols = cols.filter(c => c.type === T_LONG && c.valueLabels && c.valueLabels.size);

  const b = new Buf(1024 + N * cols.reduce((a, c) => a + c.width, 0));
  const map = new Array(14).fill(0);
  b.tag('<stata_dta>');
  b.tag('<header><release>118</release><byteorder>LSF</byteorder><K>'); b.u16(K); b.tag('</K><N>'); b.u64(N); b.tag('</N>');
  const lab = cut(enc.encode(dataLabel), 80);
  b.tag('<label>'); b.u16(lab.length); b.bytes(lab); b.tag('</label>');
  const d = new Date(), pad = x => String(x).padStart(2, '0');
  const ts = `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  b.tag('<timestamp>'); b.u8v(ts.length); b.tag(ts); b.tag('</timestamp></header>');
  map[1] = b.n; b.tag('<map>'); const mapAt = b.n; for (let i = 0; i < 14; i++) b.u64(0); b.tag('</map>');
  map[2] = b.n; b.tag('<variable_types>'); cols.forEach(c => b.u16(c.type)); b.tag('</variable_types>');
  map[3] = b.n; b.tag('<varnames>'); cols.forEach(c => b.fixed(c.name, 129)); b.tag('</varnames>');
  map[4] = b.n; b.tag('<sortlist>'); for (let i = 0; i <= K; i++) b.u16(0); b.tag('</sortlist>');
  map[5] = b.n; b.tag('<formats>'); cols.forEach(c => b.fixed(c.fmt, 57)); b.tag('</formats>');
  map[6] = b.n; b.tag('<value_label_names>'); cols.forEach(c => b.fixed(lblCols.includes(c) ? c.name : '', 129)); b.tag('</value_label_names>');
  map[7] = b.n; b.tag('<variable_labels>'); cols.forEach(c => b.fixed(c.label ?? '', 321)); b.tag('</variable_labels>');
  map[8] = b.n; b.tag('<characteristics></characteristics>');
  map[9] = b.n; b.tag('<data>');
  for (let i = 0; i < N; i++) {
    for (const c of cols) {
      const v = c.values[i];
      if (c.type === T_LONG) b.i32(v == null ? LONG_MISSING : v);
      else if (c.type === T_DOUBLE) b.f64(v == null || !isFinite(v) ? DOUBLE_MISSING : v);
      else { b.need(c.width); b.u8.fill(0, b.n, b.n + c.width); b.u8.set(c.enc8[i], b.n); b.n += c.width; }
    }
  }
  b.tag('</data>');
  map[10] = b.n; b.tag('<strls></strls>');
  map[11] = b.n; b.tag('<value_labels>');
  for (const c of lblCols) {
    const entries = [...c.valueLabels].filter(([k]) => Number.isInteger(k) && k >= LONG_MIN && k <= LONG_MAX).sort((x, y) => x[0] - y[0]);
    const texts = entries.map(([, t]) => cut(enc.encode(t), 32000));
    const txtLen = texts.reduce((a, t) => a + t.length + 1, 0);
    const tableLen = 8 + 8 * entries.length + txtLen;
    b.tag('<lbl>'); b.i32(tableLen); b.fixed(c.name, 129); b.bytes(new Uint8Array(3));
    b.i32(entries.length); b.i32(txtLen);
    let off = 0; texts.forEach(t => { b.i32(off); off += t.length + 1; });
    entries.forEach(([k]) => b.i32(k));
    texts.forEach(t => { b.bytes(t); b.u8v(0); });
    b.tag('</lbl>');
  }
  b.tag('</value_labels>');
  map[12] = b.n; b.tag('</stata_dta>');
  map[13] = b.n;
  const out = b.result(), dv = new DataView(out.buffer);
  map.forEach((v, i) => dv.setBigUint64(mapAt + 8 * i, BigInt(v), true));
  return out;
}
