// 일정 계산. 서버와 화면이 같은 파일을 쓴다.
// 정해진 기준이 없는 회사라서 아래 값이 기준이 된다. 공장마다 '기준' 화면에서 바꿀 수 있다. [값, 단위, 이름, 근거]
import { COUNTRY } from './country.js';
export const STD = {
  work: [10, '시간', '평일 근무', '회사 기록: 1~8월 평일 156일 중 134일이 10시간'],
  sat: [8, '시간', '토요일 근무', '회사 기록: 1~8월 토요일 29일 중 28일이 8시간'],
  payday: [5, '일(매달)', '급여일 (8시간만 근무)', '회사 메모와 1~8월 기록'],
  week: [60, '시간', '한 주 근무 한도', '현지 법 안내: 주 44시간 + 특별한 경우 연장 16시간. 현지 확인 필요'],
  finish: [7, '일', '봉제 끝 → 출고 (완성·검사·포장)', '회사 기록: 출고 35건 중 빠른 쪽 4분의 1이 7일 이내. 업계 예시 6일'],
  wash: [10, '일', '워싱이 있으면 추가', '워싱 업체 안내: 7~10일'],
  etd: [3, '일', '공장 출고(EXF) → 선적(ETD)', '회사 일정표 1건'],
  due: [15, '일', '공장 출고(EXF) → 납기', '회사 일정표 4건: 10~24일의 가운데'],
  fabric: [8, '일 전', '원단이 와야 하는 때 (봉제 시작 기준)', '업계 일정표 예시'],
  fabricMin: [4, '일', '원단이 온 뒤 봉제까지 최소', '업계: 검사와 풀어 두기 1~2일, 재단 2일'],
  trim: [6, '일 전', '부자재가 와야 하는 때', '업계 일정표 예시'],
  sample: [15, '일 전', '샘플 승인을 받아야 하는 때', '업계 일정표 예시'],
  short: [5, '%', '이만큼 적어도 끝난 것으로 봄', '회사 출고 기록은 최대 3.7% 적음. 해외 유통사 기준 5%'],
  low: [60, '%', '예상보다 이만큼 못 만들면 이유를 물음', '회사 기록에서 전체 작업일의 4%만 해당'],
};
// 그 공장 나라의 처음 값과 근거. 공장이 바꾼 값(f.std)이 있으면 그것을 먼저 쓴다.
export const stdBase = (f, k) => COUNTRY[f?.country]?.std[k] ?? [STD[k][0], STD[k][3]];
const stdAt = (f, k) => f?.std?.[k] ?? stdBase(f, k)[0];
export const stdOf = f => Object.fromEntries(Object.keys(STD).map(k => [k, stdAt(f, k)]));
// 새 스타일의 상승 속도: 한 공장의 1년치 작업 89건 중앙값 (최고 속도 대비, 근무시간으로 나눈 값)
export const CURVE = [0.15, 0.31, 0.5, 0.67, 0.83, 0.86, 0.91];
const curve = n => CURVE[Math.min(n, CURVE.length - 1)];
export const REASONS = ['정전', '자재 없음', '기계·부속', '결근', '스타일 교체', '불량 수선', '기타'];
const PASSING = new Set(['정전', '자재 없음', '기계·부속', '결근']); // 하루 사정이라 앞으로의 속도 계산에서 뺀다
export const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
// 근무시간: 반별로 정한 값 → 공장이 정한 값(공휴일 포함) → 기본값
export function hoursOn(f, d, lineId) {
  const set = f.lineDays?.[lineId]?.[d] ?? f.days?.[d]; if (set != null) return set;
  const w = new Date(d).getUTCDay(), h = w === 0 ? 0 : stdAt(f, w === 6 ? 'sat' : 'work'); // 날마다 부르므로 필요한 기준만 읽는다
  return +d.slice(8) === stdAt(f, 'payday') ? Math.min(8, h) : h;
}
export const weekHours = (f, d, lineId) => { const mon = addDays(d, -((new Date(d).getUTCDay() + 6) % 7)); return Array.from({ length: 7 }, (_, i) => hoursOn(f, addDays(mon, i), lineId)).reduce((a, b) => a + b, 0); };
export const blockQty = b => b.items.reduce((s, i) => s + i.qty, 0);
export const blockDone = b => b.opening + b.out.reduce((s, o) => s + o.qty, 0);
const max = (...a) => a.reduce((x, y) => (x > y ? x : y));

// 봉제 전 준비. 항목마다 권장 여유(lead)와 최소 여유(min)가 있다. 예정일이 지났는데 안 끝났으면 빨라야 오늘 끝난다고 본다.
export const PREP = ['원단', '부자재', '재단'];
export function prepOf(order, today, s = stdOf()) {
  const cut = order.prep.find(p => p.name === '재단'), covered = n => cut && (n === '원단' || n === '샘플 승인'); // 재단 날짜가 있으면 그 날짜를 따른다
  const lead = n => ({ 원단: s.fabric, 부자재: s.trim, '샘플 승인': s.sample })[n] ?? 1, min = n => (n === '원단' || n === '샘플 승인') && !cut ? s.fabricMin : 1;
  const open = order.prep.filter(p => !p.doneOn && !(cut?.doneOn && covered(p.name))).map(p => ({ ...p, ready: addDays(max(p.due, today), min(p.name)), overdue: p.due < today }));
  return { open, lead, ready: open.length ? max(...open.map(p => p.ready)) : null, missing: PREP.filter(n => !order.prep.some(p => p.name === n) && !covered(n)) };
}
export function orderBlocks(blocks) {
  const started = blocks.filter(b => b.out.length).sort((a, b) => a.out[0].date < b.out[0].date ? -1 : a.out[0].date > b.out[0].date ? 1 : a.out.at(-1).date < b.out.at(-1).date ? -1 : 1);
  const planned = blocks.filter(b => !b.out.length).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : a.id - b.id);
  return [...started, ...planned];
}
// 최근 5일 실적을 근무시간과 상승 곡선으로 나눠, 평일 하루 기준 최고 생산량을 추정한다.
export function impliedPeak(out, f, lineId) {
  const { work } = stdOf(f), real = out.filter(o => o.qty > 0).map((o, i) => ({ q: o.qty, w: curve(i) * (hoursOn(f, o.date, lineId) || work) / work, skip: PASSING.has(o.reason) })).filter(o => !o.skip).slice(-5);
  return real.length ? real.reduce((s, o) => s + o.q, 0) / real.reduce((s, o) => s + o.w, 0) : 0;
}
// 그날 이전 실적으로 본 그날의 예상 생산량. 실적이 3일보다 적으면 판단하지 않는다.
export function expectedOn(b, f, date) {
  const before = b.out.filter(o => o.date < date && o.qty > 0); if (before.length < 3) return null;
  return Math.round(impliedPeak(before, f, b.lineId) * curve(before.length) * hoursOn(f, date, b.lineId) / stdOf(f).work);
}
function linePeak(blocks, f) {
  const { work } = stdOf(f), q = blocks.flatMap(b => b.out.map(o => ({ d: o.date, v: o.qty / (hoursOn(f, o.date, b.lineId) || work) * work }))).sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-40).map(o => o.v).sort((a, b) => a - b);
  return q[Math.floor(q.length * 0.9)] || 200; // 실적이 없거나 0장뿐이면 200
}
// 외주: 여러 일이 동시에 나가 있을 수 있어 줄을 세우지 않는다. 남은 수량은 받기로 한 날(지났으면 오늘)에 들어온다고 본다.
function planOutside(blocks, today) {
  return new Map(blocks.map(b => {
    const qty = blockQty(b), left = qty - blockDone(b), first = b.out[0]?.date, start = first && first < b.start ? first : b.start, base = { start, pushed: 0, held: 0, peak: null };
    if (left <= 0) return [b.id, { ...base, end: b.out.at(-1)?.date ?? b.start, state: 'done', wants: new Map(), daily: [] }];
    const end = max(b.backOn ?? b.start, today), sent = first || b.start <= today;
    return [b.id, { ...base, end, state: sent ? 'running' : 'planned', wants: new Map(sent ? [] : b.items.map(i => [i.orderId, b.start])), daily: [{ date: end, qty: left }] }];
  }));
}
// 한 반의 막대마다 {start, end, state, pushed, held, wants, peak, daily} 를 돌려준다. daily는 앞으로의 예상 일생산량.
// f: 공장의 근무일과 기준. ready: 오더별로 봉제를 시작할 수 있는 날. held: 준비를 기다리느라 라인이 비는 작업일 수. wants: 오더별로 라인이 비어 시작할 수 있는 날.
export function planLine(blocks, f, today, ready = new Map(), outside = false) {
  if (outside) return planOutside(blocks, today);
  const list = orderBlocks(blocks), res = new Map(), fallback = Math.round(linePeak(blocks, f)), { work } = stdOf(f);
  const lastStarted = list.findLastIndex(b => b.out.length);
  let free = today;
  list.forEach((b, i) => {
    const qty = blockQty(b), done = blockDone(b), last = b.out.at(-1)?.date;
    if (last && (i < lastStarted || (qty && done >= qty))) {
      res.set(b.id, { start: b.out[0].date, end: last, state: 'done', pushed: 0, held: 0, wants: new Map(), peak: null, daily: [] });
      free = max(free, addDays(last, 1));
      return;
    }
    const peak = b.peak ?? Math.max(1, Math.round(last ? impliedPeak(b.out, f, b.lineId) || fallback : fallback));
    let d = last ? max(addDays(last, 1), today) : max(b.start, free), n = b.out.filter(o => o.qty > 0).length, left = qty - done;
    const daily = [], wants = new Map(), want = (g, day) => { if (!wants.has(g.orderId)) wants.set(g.orderId, day); };
    let c = done, from = 0, held = 0, first = null;
    const gates = b.items.map(x => { const g = { from, orderId: x.orderId, ready: ready.get(x.orderId) ?? '' }; from += x.qty; return g; }).filter(g => g.from >= done); // 아직 시작하지 않은 스타일
    for (let guard = 0; left > 0 && guard < 1500; guard++, d = addDays(d, 1)) {
      const h = hoursOn(f, d, b.lineId);
      if (!h) continue;
      first ??= d; gates.filter(g => g.from === c).forEach(g => want(g, d));
      const stop = gates.find(g => g.from >= c && g.ready > d);
      if (stop?.from === c) { held++; continue; }
      const q = Math.min(left, Math.max(1, Math.round(peak * curve(n++) * h / work)), stop ? stop.from - c : left);
      gates.filter(g => g.from > c && g.from < c + q).forEach(g => want(g, d));
      daily.push({ date: d, qty: q }); left -= q; c += q;
    }
    const start = last ? b.out[0].date : daily[0]?.date ?? max(b.start, free), end = daily.at(-1)?.date ?? last ?? start;
    res.set(b.id, { start, end, state: last ? 'running' : 'planned', pushed: last ? 0 : Math.max(0, dayDiff(b.start, first ?? start)), held, wants, peak, daily });
    free = addDays(end, 1);
  });
  return res;
}
// 봉제가 끝난 뒤 출고까지 필요한 날
export const afterDays = (o, s) => o.afterDays ?? s.finish + (o.wash ? s.wash : 0);
// 이 막대들에서 한 오더가 차지하는 몫: 날짜별 생산량(실적과 예상), 시작 전 누계, 배정 수량
export function shareOf(order, blocks, plans) {
  const byDate = new Map(); let opening = 0, allocated = 0;
  for (const b of blocks) {
    if (!b.items.some(i => i.orderId === order.id)) continue;
    let cursor = 0; const spans = b.items.map(i => ({ ...i, from: cursor, to: (cursor += i.qty) }));
    const take = (a, z) => spans.filter(x => x.orderId === order.id).reduce((t, x) => t + Math.max(0, Math.min(z, x.to) - Math.max(a, x.from)), 0);
    allocated += spans.filter(x => x.orderId === order.id).reduce((t, x) => t + x.qty, 0);
    let c = b.opening; opening += take(0, c);
    for (const o of [...b.out, ...plans.get(b.id).daily]) { const q = take(c, c + o.qty); c += o.qty; if (q) byDate.set(o.date, (byDate.get(o.date) ?? 0) + q); }
  }
  return { opening, allocated, days: [...byDate] };
}
// 오더의 납기 차수마다 봉제가 끝나는 날(sewn)과 출고할 수 있는 날(ready)을 구해 공장 출고 기한(limit)과 비교한다. 여러 반의 생산을 합친다.
// order.other: 다른 공장이 맡은 몫. 공장 계정에는 다른 공장의 일정을 보내지 않으므로 서버가 합계만 넣어 준다.
export function planOrder(order, blocks, plans, std = stdOf()) {
  const s = order.other?.std ?? std, own = shareOf(order, blocks, plans), byDate = new Map(own.days);
  for (const [d, q] of order.other?.days ?? []) byDate.set(d, (byDate.get(d) ?? 0) + q);
  const opening = own.opening + (order.other?.opening ?? 0), allocated = own.allocated + (order.other?.allocated ?? 0);
  const dates = [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)), total = opening + dates.reduce((t, d) => t + d[1], 0), shipped = (order.ships ?? []).reduce((t, x) => t + x.qty, 0), enough = 1 - s.short / 100, after = afterDays(order, s);
  let need = 0;
  const deliveries = order.deliveries.map(v => {
    need += v.qty ?? order.qty ?? allocated;
    const limit = v.exf ?? (v.etd ? addDays(v.etd, -s.etd) : v.due ? addDays(v.due, -s.due) : null), goal = total >= need ? need : total >= need * enough ? total : null;
    let sum = opening, sewn = null;
    if (goal != null) for (const [d, q] of dates) { sum += q; if (sum >= goal) { sewn = d; break; } }
    const out = shipped > 0 && shipped >= need * enough, ready = sewn && addDays(sewn, after);
    return { ...v, limit, sewn, ready, shipped: out, short: sewn ? 0 : need - total, late: limit && allocated && !out ? (ready ? Math.max(0, dayDiff(limit, ready)) : null) : 0 }; // late가 null이면 수량 부족
  });
  return { allocated, shipped, after, deliveries };
}
// 여러 공장의 일정과 오더를 한 번에 계산한다. 화면과 서버가 같은 순서로 쓴다.
// keep: { plans, lineId }를 주면 그 반만 다시 계산하고 나머지 반은 plans를 그대로 쓴다.
export function planAll(factories, lines, blocks, orders, fallback, keep) {
  const plans = new Map(keep?.plans), fac = id => factories.find(f => f.id === id), at = new Map(lines.map(l => [l.id, l.factoryId]));
  for (const f of factories) {
    const std = stdOf(f), ready = new Map(orders.map(o => [o.id, prepOf(o, f.today, std).ready]));
    for (const l of lines) if (l.factoryId === f.id && (!keep || l.id === keep.lineId)) for (const [k, v] of planLine(blocks.filter(b => b.lineId === l.id), f, f.today, ready, !!l.outside)) plans.set(k, v);
  }
  const home = o => { const b = blocks.find(x => x.items.some(i => i.orderId === o.id)); return fac(b ? at.get(b.lineId) : o.factoryId) ?? fac(fallback) ?? factories[0]; };
  return { plans, home, orders: new Map(orders.map(o => [o.id, planOrder(o, blocks, plans, stdOf(home(o)))])) };
}
