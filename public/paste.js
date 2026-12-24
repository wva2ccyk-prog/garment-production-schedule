// 엑셀에서 복사한 표를 오더 목록으로 바꾼다. 화면 문구는 넣지 않고 까닭만 짧은 이름으로 돌려준다(app.js가 문구로 바꾼다).
export const FIELDS = ['fileNo', 'styleNo', 'buyer', 'qty', 'exf', 'etd', 'due', 'memo'];
const DATES = new Set(['exf', 'etd', 'due']);
// 제목 줄에서 찾는 낱말. 앞에 있는 것부터 맞춰 본다.
const HEAD = [
  ['exf', /exf|ex-?fac|공장\s*출고|출고/i], ['etd', /etd|선적|ship/i], ['due', /납기|due|deliver|in-?dc|eta/i],
  ['qty', /수량|q'?ty|quantity|pcs|장수/i], ['buyer', /바이어|buyer|customer|브랜드|brand|거래처/i], ['memo', /비고|메모|remark|note|memo/i],
  ['fileNo', /오더\s*(번호|no)|order\s*(no|#|num)|file|p\.?o\.?\b|관리\s*번호|^(no|번호)\.?$/i], ['styleNo', /스타일|style|품번|item|art/i], ['fileNo', /오더|order/i],
];
// 탭으로 나뉜 표. 칸 안에 줄바꿈이 있으면 엑셀이 따옴표로 감싼다. 탭이 없으면 쉼표로 나눈다.
export function readTable(text) {
  const sep = text.includes('\t') ? '\t' : ',', rows = [[]]; let cell = '', q = false;
  const end = () => { rows.at(-1).push(cell.replace(/\s+/g, ' ').trim()); cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) end();
    else if (c === '\n') { end(); rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  end(); const w = Math.max(...rows.map(r => r.length));
  return rows.map(r => [...r, ...Array(w - r.length).fill('')]);
}
const num = s => { const m = /^([\d,]+)(\.0+)?\s*(장|pcs?|ea)?\.?$/i.exec(s); return m ? +m[1].replaceAll(',', '') : null; };
const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const ymd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
// 날짜 글자를 읽는다. 돌려주는 값: 날짜, 빈 칸이면 '', 못 읽으면 null. 해가 없으면 오늘에서 두 달 전부터 1년 안의 날짜로 본다.
export function readDate(s, today, dayFirst = false) {
  if (!s || /^[-–.]$/.test(s)) return ''; if (/^\d{1,2}월/.test(s)) dayFirst = false; // '3월 4일'은 헷갈릴 것이 없다
  const t = s.replace(/\(.\)|[년월]/g, m => (m.length > 1 ? '' : '/')).replace(/일/g, '').trim(); let m;
  const year = (mo, d) => { const min = new Date(Date.parse(today) - 60 * 864e5).toISOString().slice(0, 10), y = +min.slice(0, 4); for (const k of [y, y + 1]) { const v = ymd(k, mo, d); if (v && v >= min) return v; } return null; }, full = y => (y < 100 ? 2000 + y : y);
  if ((m = /^(\d{4})[-/. ]+(\d{1,2})[-/. ]+(\d{1,2})\.?( .*)?$/.exec(t))) return ymd(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/. ]+([a-z]{3})[a-z]*\.?(?:[-/., ]+(\d{4}|\d{2}))?$/i.exec(t)) || ((m = /^([a-z]{3})[a-z]*\.?[-/. ]+(\d{1,2})(?:[-/., ]+(\d{4}|\d{2}))?$/i.exec(t)) && (m = [m[0], m[2], m[1], m[3]]))) { const mo = MON.indexOf(m[2].toLowerCase()) + 1; return mo ? (m[3] ? ymd(full(+m[3]), mo, +m[1]) : year(mo, +m[1])) : null; }
  if ((m = /^(\d{1,2})[-/. ]+(\d{1,2})(?:[-/. ]+(\d{4}|\d{2}))?\.?$/.exec(t))) { const [mo, d] = dayFirst ? [+m[2], +m[1]] : [+m[1], +m[2]]; return m[3] ? ymd(full(+m[3]), mo, d) : year(mo, d); }
  if (/^\d{5}$/.test(t) && +t > 40000 && +t < 60000) return new Date(Date.UTC(1899, 11, 30) + +t * 864e5).toISOString().slice(0, 10); // 엑셀 날짜 숫자
  return null;
}
// '3/4'처럼 월과 일이 헷갈리는 날짜가 있는지, 일이 먼저인 것이 분명한지 본다.
export function dateOrder(cells) {
  const ps = cells.map(c => /^(\d{1,2})[-/. ]+(\d{1,2})(?:[-/. ]+\d{2,4})?\.?$/.exec(c)).filter(Boolean).map(m => [+m[1], +m[2]]);
  const day = ps.some(([a]) => a > 12), mon = ps.some(([, b]) => b > 12); return { dayFirst: day && !mon, unsure: ps.some(([a, b]) => a !== b) && day === mon };
}
// 제목 줄이 있는지와 칸마다 무엇인지 짐작한다. 사람이 화면에서 고칠 수 있다.
export function guess(rows, today) {
  const w = rows[0]?.length ?? 0, hits = r => { const m = Array(w).fill(null); for (const [f, re] of HEAD) if (!m.includes(f)) { const i = r.findIndex((c, k) => !m[k] && c && c.length < 30 && num(c) == null && re.test(c)); if (i >= 0) m[i] = f; } return m; };
  let head = -1, map = Array(w).fill(null);
  rows.slice(0, 8).forEach((r, i) => { const m = hits(r); if (m.filter(Boolean).length >= 2 && m.filter(Boolean).length > map.filter(Boolean).length) { head = i; map = m; } });
  if (head < 0) { // 제목이 없으면 내용으로 짐작한다
    const col = k => rows.map(r => r[k]).filter(Boolean), most = (xs, f) => xs.length > 0 && xs.filter(f).length >= xs.length * 0.7; let dates = ['exf', 'etd', 'due'];
    for (let k = 0; k < w; k++) { const xs = col(k); if (most(xs, x => readDate(x, today) || readDate(x, today, true))) map[k] = dates.shift() ?? null; else if (!map.includes('qty') && most(xs, x => num(x) >= 10)) map[k] = 'qty'; }
    const codes = map.map((f, k) => (f ? -1 : k)).filter(k => k >= 0 && most(col(k), x => /\d/.test(x) && /[a-z]/i.test(x) && !/\s\S+\s/.test(x))); if (codes.length > 1) { map[codes[0]] = 'fileNo'; map[codes[1]] = 'styleNo'; } else if (codes.length) map[codes[0]] = 'styleNo';
  }
  return { head, map };
}
// 합계 줄. 메모에 'Total 5 boxes'라고 적힌 오더를 빼지 않도록 첫 칸과 번호, 스타일, 바이어 칸만 본다.
const isTotal = (r, map) => r.some((c, k) => (k === r.findIndex(Boolean) || ['fileNo', 'styleNo', 'buyer'].includes(map[k])) && /^(합계|소계|총계|(sub[- ]?|grand )?total\b)/i.test(c));
// 줄을 오더로 묶는다. 번호와 스타일이 같은 줄, 스타일이 빈 줄(병합된 칸)은 같은 오더의 다음 차수로 본다.
// 돌려주는 값: orders [{ rows, order }], bad [{ row, why, cell }], known [{ row, name }] (이미 있는 오더)
export function toOrders(rows, { head, map, today, dayFirst, has = () => false }) {
  const by = new Map(), bad = [], known = [], broken = new Set(); let last = null;
  rows.forEach((r, i) => {
    if (i <= head || r.every(c => !c) || isTotal(r, map)) return;
    const v = {}; map.forEach((f, k) => { if (f && v[f] === undefined) v[f] = r[k]; }); const row = i + 1, qty = v.qty ? num(v.qty) : null, d = {};
    let key = `${v.fileNo ?? ''}\n${v.styleNo ?? ''}`;
    if (!v.styleNo) { if (!v.fileNo && last && (v.qty || [...DATES].some(f => v[f]))) key = last; else { last = null; return bad.push({ row, why: 'style', cell: '' }); } }
    last = key; const fail = (why, cell) => { bad.push({ row, why, cell }); broken.add(key); }; // 한 줄이라도 틀리면 그 오더는 통째로 뺀다
    for (const f of DATES) if (v[f]) { d[f] = readDate(v[f], today, dayFirst); if (d[f] === null) fail('date', v[f]); }
    if (v.qty && !(qty > 0 && qty < 1e7)) fail('qty', v.qty);
    const dates = Object.fromEntries(Object.entries(d).filter(([, x]) => x)); let o = by.get(key);
    if (!o) by.set(key, (o = { rows: [], order: { fileNo: v.fileNo || null, styleNo: v.styleNo, buyer: v.buyer || null, memo: v.memo || null, qty: null, deliveries: [] } }));
    o.rows.push(row); if (qty) o.order.qty = (o.order.qty ?? 0) + qty; o.order.buyer ??= v.buyer || null; if (qty || Object.keys(dates).length) o.order.deliveries.push({ qty, ...dates });
  });
  const orders = [];
  for (const [key, o] of by) {
    if (has(o.order)) known.push({ row: o.rows[0], name: [o.order.fileNo, o.order.styleNo].filter(Boolean).join(' ') });
    else if (broken.has(key)) continue;
    else if (!o.order.qty) bad.push({ row: o.rows[0], why: 'noqty', cell: '' });
    else { if (!o.order.deliveries.some(x => x.exf || x.etd || x.due)) o.order.deliveries = []; orders.push(o); }
  }
  return { orders, bad: bad.sort((a, b) => a.row - b.row), known };
}
