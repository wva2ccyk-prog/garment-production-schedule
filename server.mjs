import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, readdirSync, rmSync, renameSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { blockQty, planLine, planAll, shareOf, stdOf, stdBase, STD, REASONS } from './public/schedule.js';
import { COUNTRY } from './public/country.js';

const here = p => new URL(p, import.meta.url);
// 화면에 보일 문구는 번역하지 않은 원문과 값으로 보낸다. 보는 사람의 언어로 화면이 바꾼다 (public/lang.js).
const M = (t, ...a) => ({ t, a });
class Fail extends Error { constructor(code, msg, ...a) { super(msg); this.code = code; this.say = M(msg, ...a); } }
const need = (ok, code, msg, ...a) => { if (!ok) throw new Fail(code, msg, ...a); };
export const hashPassword = (p, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(p, salt, 32).toString('hex')}`;
const checkPassword = (p, h) => timingSafeEqual(Buffer.from(hashPassword(p, h.split(':')[0])), Buffer.from(h));
const NOBODY = hashPassword(randomBytes(9).toString('hex')); // 없는 아이디도 똑같은 시간이 걸리게 한다
export const tempPassword = () => Array.from({ length: 10 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('');
const isDate = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
const isQty = q => Number.isInteger(q) && q > 0 && q < 1e7;
const text = (v, n = 500) => { if (v == null || v === '') return null; need(typeof v === 'string' && v.length <= n, 400, '글자가 너무 깁니다.'); return v.trim() || null; };

// 서버에 올린 뒤 데이터 구조를 바꿀 때는 schema.sql을 고치고, 쓰던 파일을 바꾸는 SQL을 여기에 하나씩 더한다.
// 맡은 공장이 비어 있는 오더를 채운다: 배정된 반의 공장, 없으면 첫 공장
const FILL_HOME = `UPDATE style_order SET factory_id=COALESCE((SELECT l.factory_id FROM block_item i JOIN block b ON b.id=i.block_id JOIN line l ON l.id=b.line_id WHERE i.order_id=style_order.id ORDER BY b.id LIMIT 1),(SELECT MIN(id) FROM factory)) WHERE factory_id IS NULL;`;
export const MIGRATIONS = [
  // 2: 공장 여러 곳. 나라와 운영 끝난 날, 오더를 맡은 공장. 오더 기록도 공장에 붙인다
  `ALTER TABLE factory ADD COLUMN country TEXT NOT NULL DEFAULT 'MM'; ALTER TABLE factory ADD COLUMN closed_on TEXT;
   ALTER TABLE style_order ADD COLUMN factory_id INTEGER REFERENCES factory(id); ${FILL_HOME}
   UPDATE change_log SET factory_id=(SELECT id FROM factory) WHERE factory_id IS NULL AND (SELECT COUNT(*) FROM factory)=1;`,
  // 3: 확정 전 오더, 처음 계획, 외주
  `ALTER TABLE style_order ADD COLUMN tentative INTEGER NOT NULL DEFAULT 0 CHECK (tentative IN (0,1)); ALTER TABLE line ADD COLUMN outside INTEGER NOT NULL DEFAULT 0 CHECK (outside IN (0,1));
   ALTER TABLE block ADD COLUMN back_on TEXT; ALTER TABLE block ADD COLUMN base_start TEXT; ALTER TABLE block ADD COLUMN base_end TEXT;`,
];
const versionOf = db => db.prepare('PRAGMA user_version').get().user_version;
export function openDb(file, seed, migrations = MIGRATIONS) {
  const db = new DatabaseSync(file), latest = migrations.length + 1;
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000');
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='factory'").get()) {
    db.exec('BEGIN'); db.exec(readFileSync(here('schema.sql'), 'utf8'));
    for (const [table, rows] of Object.entries(seed)) for (const r of rows) {
      const row = table === 'app_user' ? { ...r, password: hashPassword(r.password) } : r, k = Object.keys(row);
      db.prepare(`INSERT INTO ${table}(${k}) VALUES(${k.map(() => '?')})`).run(...Object.values(row));
    }
    db.exec(`${FILL_HOME} PRAGMA user_version=${latest}; COMMIT`); return db;
  }
  const v = versionOf(db); if (v < 1 || v > latest) throw new Error(`이 프로그램으로 열 수 없는 데이터입니다 (데이터 ${v}, 프로그램 ${latest}).`);
  if (v < latest) copyDb(db, `${file}.before-v${latest}`);
  for (let n = v; n < latest; n++) { db.exec('BEGIN'); try { db.exec(migrations[n - 1]); db.exec(`PRAGMA user_version=${n + 1}; COMMIT`); } catch (e) { db.exec('ROLLBACK'); throw e; } }
  return db;
}
// 쓰는 중에도 안전한 사본을 만든다. 로그인 정보는 빼고, 깨지지 않았는지 확인한 뒤에만 이름을 붙인다.
function copyDb(db, file) {
  const tmp = `${file}.tmp`; rmSync(tmp, { force: true }); db.prepare('VACUUM INTO ?').run(tmp);
  const c = new DatabaseSync(tmp); try { c.exec('DELETE FROM session'); if (c.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('사본이 깨졌습니다.'); } finally { c.close(); }
  renameSync(tmp, file); return file;
}
const backups = dir => (existsSync(dir) ? readdirSync(dir).filter(f => /^app-\d{4}-\d\d-\d\d\.db$/.test(f)).sort() : []);
export function backupDaily(db, dir, day, keep = 30) {
  mkdirSync(dir, { recursive: true }); const file = join(dir, `app-${day}.db`); if (!existsSync(file)) copyDb(db, file);
  for (const old of backups(dir).slice(0, -keep)) rmSync(join(dir, old)); return file;
}
// 서버를 끈 상태에서 백업 파일로 되돌린다. 지금 파일은 지우지 않고 옆에 남긴다.
export function restoreDb(file, from, stamp) {
  if (!from || !existsSync(from)) throw new Error('백업 파일을 찾을 수 없습니다.');
  const c = new DatabaseSync(from, { readOnly: true }); try { if (c.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || versionOf(c) < 1 || versionOf(c) > MIGRATIONS.length + 1) throw new Error('쓸 수 없는 백업 파일입니다.'); } finally { c.close(); }
  let kept = null;
  if (existsSync(file)) {
    const now = new DatabaseSync(file); let mode; try { mode = now.prepare('PRAGMA journal_mode=DELETE').get().journal_mode; } catch { mode = 'wal'; } finally { now.close(); }
    if (mode !== 'delete') throw new Error('서버가 켜져 있습니다. 먼저 끄고 다시 해 주세요.'); kept = `${file}.replaced-${stamp}`; renameSync(file, kept);
  }
  copyFileSync(from, file); return kept;
}

export function createApp(db, { now = () => Date.now(), prod = false, backupDir = null } = {}) {
  const get = (q, ...a) => db.prepare(q).get(...a), all = (q, ...a) => db.prepare(q).all(...a), run = (q, ...a) => db.prepare(q).run(...a);
  const clients = new Set(), tries = new Map(), answered = new Map(), trash = new Map(); // answered: 끝난 저장의 답, trash: 방금 지운 일정. 둘 다 서버를 끄면 비워진다
  const tokenKey = t => createHash('sha256').update(t).digest('hex');
  const todayAt = tz => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(now());
  const canPlan = u => need(u.role !== 'INPUT', 403, '일정과 오더는 일정 담당자만 고칠 수 있습니다.');
  const inFactory = (u, fid) => need(u.role === 'HQ' || u.factory_id === fid, 403, '다른 공장의 자료입니다.');
  const lineOf = (u, id) => { const l = get('SELECT * FROM line WHERE id=?', id ?? 0); need(l, 404, '반을 찾을 수 없습니다.'); inFactory(u, l.factory_id); return l; };
  const blockOf = (u, id) => { const b = loadBlocks('b.id=?', id ?? 0)[0]; need(b, 404, '이미 삭제된 일정입니다.'); return { b, line: lineOf(u, b.lineId) }; };
  // 공장이 여럿이면 공장마다 한 줄씩 남긴다. 같은 시각과 문구라서 본사 화면에서는 한 줄로 합쳐진다.
  const logAll = (u, fids, msg, before, after, at = now()) => { for (const f of fids.length ? new Set(fids) : [null]) log(u, f, msg, before, after, at); };
  const log = (u, fid, msg, before, after, at = now()) => run('INSERT INTO change_log(at,user_id,factory_id,message,before_data,after_data) VALUES(?,?,?,?,?,?)', at, u.id, fid, JSON.stringify(msg), before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);
  const isOpen = fid => { const f = get('SELECT * FROM factory WHERE id=?', fid ?? 0); need(f, 400, '공장을 골라 주세요.'); need(!f.closed_on, 400, '운영이 끝난 공장입니다.'); return f; };
  // 오더와 관계있는 공장: 맡은 공장과 배정된 반의 공장. 공장 계정은 자기 공장이 들어 있는 오더만 보고 고친다.
  const placedIn = id => all('SELECT DISTINCT l.factory_id f FROM block_item i JOIN block b ON b.id=i.block_id JOIN line l ON l.id=b.line_id WHERE i.order_id=?', id).map(x => x.f);
  const orderFacs = id => [...new Set([get('SELECT factory_id f FROM style_order WHERE id=?', id)?.f, ...placedIn(id)])].filter(f => f != null);
  const orderOn = (u, id) => { const o = get('SELECT * FROM style_order WHERE id=?', id ?? 0); need(o, 404, '오더를 찾을 수 없습니다.'); need(u.role === 'HQ' || orderFacs(id).includes(u.factory_id), 403, '다른 공장의 자료입니다.'); return o; };
  const working = line => { need(!line.closed_on, 400, '운영이 끝난 반입니다.'); isOpen(line.factory_id); };
  // 화면을 연 뒤 다른 사람이 같은 반을 저장했으면 막는다.
  const claim = (line, seen) => { working(line); need(run('UPDATE line SET plan_version=plan_version+1 WHERE id=? AND plan_version=?', line.id, seen?.[line.id] ?? 0).changes, 409, '{0} 일정을 다른 사람이 먼저 고쳤습니다. 최신 내용을 확인하고 다시 해 주세요.', line.name); };
  function loadBlocks(where, ...args) {
    const bs = all(`SELECT b.id, b.line_id lineId, b.start_date start, b.peak, b.opening, b.memo, b.source_text source, b.back_on backOn, b.base_start baseStart, b.base_end baseEnd FROM block b JOIN line l ON l.id=b.line_id WHERE ${where}`, ...args).map(b => ({ ...b, items: [], out: [] }));
    const by = new Map(bs.map(b => [b.id, b])), only = bs.length === 1 ? ` WHERE block_id=${bs[0].id}` : '';
    for (const i of all(`SELECT block_id, order_id orderId, qty FROM block_item${only} ORDER BY block_id,pos`)) by.get(i.block_id)?.items.push({ orderId: i.orderId, qty: i.qty });
    for (const o of all(`SELECT block_id, work_date date, qty, reason, version FROM output${only} ORDER BY work_date`)) by.get(o.block_id)?.out.push({ date: o.date, qty: o.qty, reason: o.reason, version: o.version });
    return bs;
  }
  const orderName = id => { const o = get('SELECT * FROM style_order WHERE id=?', id); return o ? [o.file_no, o.style_no].filter(Boolean).join(' ') : '?'; };
  const blockName = b => (b.items.length > 1 ? M('{0} 외 {1}종', orderName(b.items[0].orderId), b.items.length - 1) : b.items.length ? orderName(b.items[0].orderId) : (b.source ?? '이전 작업').slice(0, 40));
  function putItems(u, id, items) {
    need(Array.isArray(items) && items.length && items.length <= 30, 400, '오더와 수량을 넣어 주세요.');
    const had = new Set(all('SELECT order_id o FROM block_item WHERE block_id=?', id).map(x => x.o)); run('DELETE FROM block_item WHERE block_id=?', id);
    items.forEach((i, n) => { need(isQty(i.qty), 400, '오더와 수량을 확인해 주세요.'); if (!had.has(i.orderId)) orderOn(u, i.orderId); run('INSERT INTO block_item VALUES(?,?,?,?)', id, n, i.orderId, i.qty); });
  }
  const allocated = id => get('SELECT COALESCE(SUM(qty),0) n FROM block_item WHERE order_id=?', id).n;
  const sameLeft = (id, had) => need(allocated(id) === had, 409, '다른 사람이 이 오더를 먼저 배정했습니다. 최신 내용을 확인하고 다시 해 주세요.');
  // 공장을 안 정했거나 맡은 공장이 문을 닫은 오더는 반에 놓은 공장이 맡는다.
  const adopt = (items, fid) => { for (const i of items) run('UPDATE style_order SET factory_id=?, version=version+1 WHERE id=? AND (factory_id IS NULL OR factory_id IN (SELECT id FROM factory WHERE closed_on IS NOT NULL))', fid, i.orderId); };
  function putDeliveries(id, ds) {
    need(Array.isArray(ds) && ds.length <= 20, 400, '납기를 확인해 주세요.');
    run('DELETE FROM delivery WHERE order_id=?', id);
    ds.forEach((d, n) => {
      for (const k of ['exf', 'etd', 'due']) need(d[k] == null || isDate(d[k]), 400, '날짜를 확인해 주세요.');
      need(d.qty == null || isQty(d.qty), 400, '납기 수량을 확인해 주세요.');
      run('INSERT INTO delivery(order_id,seq,qty,exf,etd,due) VALUES(?,?,?,?,?,?)', id, n + 1, d.qty ?? null, d.exf ?? null, d.etd ?? null, d.due ?? null);
    });
  }
  const loadOrders = () => {
    const os = all('SELECT id, file_no fileNo, style_no styleNo, buyer, qty, memo, wash, after_days afterDays, factory_id factoryId, tentative, version FROM style_order').map(o => ({ ...o, deliveries: [], prep: [], ships: [] })), by = new Map(os.map(o => [o.id, o]));
    for (const { order_id, ...d } of all('SELECT order_id, seq, qty, exf, etd, due FROM delivery ORDER BY order_id, seq')) by.get(order_id).deliveries.push(d);
    for (const { order_id, ...p } of all('SELECT order_id, name, due, done_on doneOn, version FROM prep ORDER BY order_id, rowid')) by.get(order_id).prep.push(p);
    for (const { order_id, ...s } of all('SELECT order_id, id, ship_date date, qty FROM ship ORDER BY ship_date, id')) by.get(order_id).ships.push(s);
    return os;
  };
  // 공장, 반, 일정. fid가 없으면 모든 공장
  function world(fid) {
    const scope = fid == null ? '1' : `l.factory_id=${Number(fid)}`;
    return {
      factories: all(`SELECT * FROM factory WHERE ${fid == null ? '1' : `id=${Number(fid)}`} ORDER BY id`).map(x => {
        const wd = all('SELECT * FROM work_day WHERE factory_id=?', x.id), lineDays = {}; for (const d of all('SELECT d.* FROM line_day d JOIN line l ON l.id=d.line_id WHERE l.factory_id=?', x.id)) (lineDays[d.line_id] ??= {})[d.work_date] = d.hours;
        return { id: x.id, name: x.name, nameEn: x.name_en, country: x.country, closedOn: x.closed_on, today: todayAt(x.time_zone), days: Object.fromEntries(wd.map(d => [d.work_date, d.hours])), names: Object.fromEntries(wd.filter(d => d.name).map(d => [d.work_date, d.name])), lineDays, std: Object.fromEntries(all('SELECT key, value FROM standard WHERE factory_id=?', x.id).map(s => [s.key, s.value])) };
      }),
      lines: all(`SELECT l.id, l.factory_id factoryId, l.name, l.closed_on closedOn, l.outside, l.plan_version version FROM line l WHERE ${scope} ORDER BY l.factory_id, l.sort_order`),
      blocks: loadBlocks(scope),
    };
  }

  const manage = u => need(u.role !== 'INPUT', 403, '계정과 반은 일정 담당자만 관리할 수 있습니다.');
  const userOn = (u, id) => { manage(u); const t = get('SELECT * FROM app_user WHERE id=?', id ?? 0); need(t, 404, '계정을 찾을 수 없습니다.'); need(u.role === 'HQ' || t.factory_id === u.factory_id, 403, '다른 곳의 계정입니다.'); return t; };
  const finished = l => [...planLine(loadBlocks('b.line_id=?', l.id), {}, todayAt(get('SELECT time_zone z FROM factory WHERE id=?', l.factory_id).z), undefined, !!l.outside).values()].every(p => p.state === 'done');
  // 지금 계산한 시작일과 완료일을 처음 계획으로 남긴다.
  const setBase = (fid, ids) => { const w = world(fid), { plans } = planAll(w.factories, w.lines, w.blocks, loadOrders()); for (const id of ids) { const p = plans.get(id); run('UPDATE block SET base_start=?, base_end=? WHERE id=?', p.start, p.end, id); } };
  // 외주로 보내는 일정은 받기로 한 날이 꼭 있어야 하고, 우리 반이면 비운다.
  const backFor = (line, start, backOn) => { if (!line.outside) return null; need(isDate(backOn) && backOn >= start, 400, '받기로 한 날을 확인해 주세요.'); return backOn; };
  const signOut = id => run('DELETE FROM session WHERE user_id=?', id);
  const peakOk = p => need(p == null || isQty(p), 400, '하루 최고 생산량을 확인해 주세요.');

  const api = {
    state(u) {
      const s = { me: { name: u.name, role: u.role }, ...world(u.role === 'HQ' ? null : u.factory_id) }; if (u.role === 'HQ') return { ...s, orders: loadOrders() };
      const mine = new Set(all('SELECT id FROM style_order WHERE factory_id=? UNION SELECT i.order_id FROM block_item i JOIN block b ON b.id=i.block_id JOIN line l ON l.id=b.line_id WHERE l.factory_id=?', u.factory_id, u.factory_id).map(x => x.id)), every = loadOrders(), orders = every.filter(o => mine.has(o.id));
      // 다른 공장과 나눠 만드는 오더는 그 공장의 몫을 합계로만 더해 준다. 다른 공장의 일정은 보내지 않는다.
      const shared = orders.filter(o => placedIn(o.id).some(f => f !== u.factory_id)); if (!shared.length) return { ...s, orders };
      const w = world(null), at = new Map(w.lines.map(l => [l.id, l.factoryId])), p = planAll(w.factories, w.lines, w.blocks, every), away = w.blocks.filter(b => at.get(b.lineId) !== u.factory_id);
      for (const o of shared) o.other = { ...shareOf(o, away, p.plans), std: stdOf(p.home(o)), open: away.some(b => p.plans.get(b.id).state !== 'done' && b.items.some(i => i.orderId === o.id)) };
      return { ...s, orders };
    },
    log: u => all(`SELECT MAX(c.id) id, c.at, u.name who, u.role, c.message, group_concat(c.factory_id) facs FROM change_log c JOIN app_user u ON u.id=c.user_id WHERE ${u.role === 'HQ' ? '1' : `c.factory_id=${u.factory_id}`} GROUP BY c.at, c.user_id, c.message ORDER BY id DESC LIMIT 200`).map(c => ({ ...c, facs: (c.facs ?? '').split(',').filter(Boolean).map(Number), message: JSON.parse(c.message) })),
    admin(u) {
      manage(u); const list = backupDir ? backups(backupDir) : [];
      return { users: all(`SELECT id, login, name, role, factory_id factoryId, disabled, must_change mustChange FROM app_user WHERE ${u.role === 'HQ' ? '1' : `factory_id=${u.factory_id}`} ORDER BY disabled, role, name`), me: u.id, backup: u.role === 'HQ' ? { last: list.at(-1)?.slice(4, 14) ?? null, count: list.length } : null };
    },
    addUser(u, { login, name, role, factoryId }) {
      manage(u); const id = String(login ?? '').trim().toLowerCase(), who = text(name, 40), fid = role === 'HQ' ? null : u.role === 'HQ' ? factoryId : u.factory_id;
      need(/^[a-z0-9._-]{2,30}$/.test(id), 400, '아이디는 영어 소문자와 숫자로 2~30자입니다.'); need(who, 400, '이름을 넣어 주세요.'); need(['INPUT', 'PLAN', 'HQ'].includes(role), 400, '역할을 골라 주세요.');
      need(role !== 'HQ' || u.role === 'HQ', 403, '본사 계정은 본사에서 만듭니다.'); if (role !== 'HQ') isOpen(fid); need(!get('SELECT 1 FROM app_user WHERE login=?', id), 409, '이미 있는 아이디입니다.');
      const password = tempPassword(); run('INSERT INTO app_user(login,name,password,role,factory_id,must_change) VALUES(?,?,?,?,?,1)', id, who, hashPassword(password), role, fid); log(u, fid, M('계정 추가: {0} ({1})', who, id)); return { login: id, password };
    },
    resetUser(u, { id }) {
      const t = userOn(u, id); need(t.id !== u.id, 400, '내 비밀번호는 이름을 눌러 바꿔 주세요.'); const password = tempPassword();
      run('UPDATE app_user SET password=?, must_change=1 WHERE id=?', hashPassword(password), t.id); signOut(t.id); log(u, t.factory_id, M('비밀번호 초기화: {0} ({1})', t.name, t.login)); return { login: t.login, password };
    },
    disableUser(u, { id, disabled }) {
      const t = userOn(u, id); need(t.id !== u.id, 400, '내 계정은 막을 수 없습니다.');
      run('UPDATE app_user SET disabled=? WHERE id=?', disabled ? 1 : 0, t.id); if (disabled) signOut(t.id); log(u, t.factory_id, M(disabled ? '계정 사용 중지: {0} ({1})' : '계정 다시 사용: {0} ({1})', t.name, t.login));
    },
    changePassword(u, { old, password }) {
      need(checkPassword(String(old ?? '').slice(0, 200), u.password), 400, '지금 비밀번호가 맞지 않습니다.');
      need(typeof password === 'string' && password.length >= 8 && password.length <= 200, 400, '새 비밀번호는 8자 이상이어야 합니다.'); need(password !== old && password.toLowerCase() !== u.login, 400, '지금 비밀번호나 아이디와 다르게 정해 주세요.');
      run('UPDATE app_user SET password=?, must_change=0 WHERE id=?', hashPassword(password), u.id); run('DELETE FROM session WHERE user_id=? AND token<>?', u.id, u.token);
    },
    saveLine(u, { id, factoryId, name, closed, outside }) {
      manage(u); const l = id ? lineOf(u, id) : null, fid = l?.factory_id ?? factoryId; inFactory(u, fid); const n = text(name ?? l?.name, 20); isOpen(fid); need(n, 400, '반 이름을 넣어 주세요.');
      need(!get('SELECT 1 FROM line WHERE factory_id=? AND name=? AND id<>?', fid, n, id ?? 0), 409, '같은 이름의 반이 있습니다.');
      if (!l) { run('INSERT INTO line(factory_id,name,outside,sort_order) VALUES(?,?,?,(SELECT COALESCE(MAX(sort_order),0)+1 FROM line WHERE factory_id=?))', fid, n, outside ? 1 : 0, fid); return log(u, fid, M(outside ? '외주 추가: {0}' : '반 추가: {0}', n)); }
      need(!closed || l.closed_on || finished(l), 400, '남은 일정을 다른 반으로 옮긴 뒤에 닫아 주세요.');
      run('UPDATE line SET name=?, closed_on=? WHERE id=?', n, closed === undefined ? l.closed_on : closed ? l.closed_on ?? todayAt(isOpen(fid).time_zone) : null, l.id); log(u, fid, n !== l.name ? M('반 이름 변경: {0} → {1}', l.name, n) : M(closed ? '반 운영 끝: {0}' : '반 다시 운영: {0}', n));
    },
    // 공장 추가, 이름 바꾸기, 빼기(closed: true), 다시 넣기(closed: false). 본사만 한다.
    saveFactory(u, { id, name, nameEn, country, lines, closed }) {
      need(u.role === 'HQ', 403, '공장은 본사에서 추가하고 뺍니다.'); const f = id ? get('SELECT * FROM factory WHERE id=?', id) : null; need(!id || f, 404, '공장을 찾을 수 없습니다.');
      const n = text(name ?? f?.name, 40), en = nameEn === undefined ? f?.name_en ?? null : text(nameEn, 40); need(n, 400, '공장 이름을 넣어 주세요.'); need(!get('SELECT 1 FROM factory WHERE name=? AND id<>?', n, id ?? 0), 409, '같은 이름의 공장이 있습니다.');
      if (!f) {
        need(Object.hasOwn(COUNTRY, country ?? ''), 400, '나라를 골라 주세요.'); need(lines == null || (Number.isInteger(lines) && lines >= 0 && lines <= 60), 400, '반은 60개까지 한 번에 만들 수 있습니다.'); const c = COUNTRY[country];
        const fid = Number(run('INSERT INTO factory(name,name_en,time_zone,country) VALUES(?,?,?,?)', n, en, c.tz, country).lastInsertRowid);
        for (const [d, h] of c.holidays) run('INSERT INTO work_day(factory_id,work_date,hours,name) VALUES(?,?,0,?)', fid, d, h); for (let k = 1; k <= (lines ?? 0); k++) run('INSERT INTO line(factory_id,name,sort_order) VALUES(?,?,?)', fid, k + '반', k);
        log(u, fid, M('공장 추가: {0}', n)); return { id: fid };
      }
      if (closed === true && !f.closed_on) {
        need(get('SELECT COUNT(*) n FROM factory WHERE closed_on IS NULL').n > 1, 400, '공장이 하나는 있어야 합니다.');
        need(all('SELECT * FROM line WHERE factory_id=?', id).every(finished), 400, '남은 일정이 있습니다. 다른 공장으로 옮기거나 삭제한 뒤에 빼 주세요.');
        // 잘못 만든 빈 공장은 아예 지운다. 기록이 하나라도 있으면 닫기만 한다.
        if (!get('SELECT 1 FROM block b JOIN line l ON l.id=b.line_id WHERE l.factory_id=? UNION SELECT 1 FROM style_order WHERE factory_id=? UNION SELECT 1 FROM app_user WHERE factory_id=? UNION SELECT 1 FROM standard WHERE factory_id=? UNION SELECT 1 FROM work_day WHERE factory_id=? AND name IS NULL UNION SELECT 1 FROM line_day d JOIN line l ON l.id=d.line_id WHERE l.factory_id=?', id, id, id, id, id, id)) {
          run('UPDATE change_log SET factory_id=NULL WHERE factory_id=?', id); for (const t of ['line', 'work_day']) run(`DELETE FROM ${t} WHERE factory_id=?`, id);
          run('DELETE FROM factory WHERE id=?', id); log(u, null, M('빈 공장 지움: {0}', n)); return { deleted: true };
        }
        run('UPDATE factory SET closed_on=? WHERE id=?', todayAt(f.time_zone), id); run('DELETE FROM session WHERE user_id IN (SELECT id FROM app_user WHERE factory_id=?)', id); log(u, id, M('공장 뺌: {0}', n)); return { closed: true };
      }
      if (closed === false && f.closed_on) { run('UPDATE factory SET closed_on=NULL WHERE id=?', id); log(u, id, M('공장 다시 넣음: {0}', n)); }
      if (n !== f.name || en !== f.name_en) { run('UPDATE factory SET name=?, name_en=? WHERE id=?', n, en, id); log(u, id, M('공장 이름 변경: {0} → {1}', f.name, n)); }
    },
    output(u, { blockId, date, qty, version }) {
      const { b, line } = blockOf(u, blockId), fac = get('SELECT * FROM factory WHERE id=?', line.factory_id); working(line);
      need(isDate(date) && date <= todayAt(fac.time_zone), 400, '오늘까지의 생산량만 넣을 수 있습니다.');
      need(Number.isInteger(qty) && qty >= 0 && qty < 1e5, 400, '생산량은 0 이상의 숫자로 넣어 주세요.');
      const old = b.out.find(o => o.date === date);
      need((old?.version ?? 0) === (version ?? 0), 409, '다른 사람이 이 생산량을 먼저 저장했습니다. 최신 숫자를 확인해 주세요.');
      if (old?.qty === qty) return;
      run('INSERT INTO output(block_id,work_date,qty) VALUES(?,?,?) ON CONFLICT DO UPDATE SET qty=excluded.qty, version=version+1', b.id, date, qty);
      // 만들기 시작한 오더는 확정된 것으로 본다.
      for (const i of b.items) if (qty && run('UPDATE style_order SET tentative=0, version=version+1 WHERE id=? AND tentative=1', i.orderId).changes) logAll(u, orderFacs(i.orderId), M('생산을 시작해 확정으로 바뀜: {0}', orderName(i.orderId)));
      if (line.outside) return log(u, line.factory_id, old ? M('{0} {1} 받은 수량 {2} → {3} ({4})', line.name, date, old.qty, qty, blockName(b)) : M('{0} {1} 받은 수량 {2} ({3})', line.name, date, qty, blockName(b)), old ?? null, { date, qty });
      log(u, line.factory_id, old ? M('{0} {1} 생산량 {2} → {3} ({4})', line.name, date, old.qty, qty, blockName(b)) : M('{0} {1} 생산량 {2} ({3})', line.name, date, qty, blockName(b)), old, { date, qty });
    },
    reason(u, { blockId, date, reason }) {
      const { b, line } = blockOf(u, blockId), old = b.out.find(o => o.date === date); working(line); need(old, 400, '생산량을 먼저 넣어 주세요.'); need(reason == null || REASONS.includes(reason), 400, '이유를 골라 주세요.');
      run('UPDATE output SET reason=? WHERE block_id=? AND work_date=?', reason ?? null, b.id, date); log(u, line.factory_id, M('{0} {1} 생산이 적은 이유: {2}', line.name, date, reason ?? '(지움)'), { reason: old.reason }, { reason });
    },
    memo(u, { blockId, memo }) {
      const { b, line } = blockOf(u, blockId), m = text(memo); working(line);
      run('UPDATE block SET memo=? WHERE id=?', m, b.id); log(u, line.factory_id, M('{0} {1} 메모: {2}', line.name, blockName(b), m ?? '(지움)'), { memo: b.memo }, { memo: m });
    },
    addBlock(u, { lineId, start, items, peak, backOn, seen }) { // items의 had: 화면에서 본, 그 오더에 이미 배정된 수량
      canPlan(u); const line = lineOf(u, lineId); need(isDate(start), 400, '시작일을 확인해 주세요.'); peakOk(peak); claim(line, seen); if (Array.isArray(items)) for (const i of items) { orderOn(u, i.orderId); sameLeft(i.orderId, i.had ?? 0); }
      const id = Number(run('INSERT INTO block(line_id,start_date,peak,back_on) VALUES(?,?,?,?)', line.id, start, peak ?? null, backFor(line, start, backOn)).lastInsertRowid);
      putItems(u, id, items); adopt(items, line.factory_id); setBase(line.factory_id, [id]); const b = loadBlocks('b.id=?', id)[0];
      log(u, line.factory_id, M('{0} {1} 일정 추가: {2} {3}장', line.name, start, blockName(b), blockQty(b)), null, b); return { id };
    },
    editBlock(u, { blockId, lineId, start, items, peak, backOn, seen }) {
      canPlan(u); const { b, line } = blockOf(u, blockId), to = lineId && lineId !== line.id ? lineOf(u, lineId) : line;
      need(to === line || !b.out.length, 400, '생산이 시작된 일정은 나누기로 남은 수량만 옮길 수 있습니다.');
      need(start === undefined || isDate(start), 400, '시작일을 확인해 주세요.'); peakOk(peak);
      claim(line, seen); if (to !== line) claim(to, seen);
      run('UPDATE block SET line_id=?, start_date=?, peak=?, back_on=? WHERE id=?', to.id, start ?? b.start, peak === undefined ? b.peak : peak, backFor(to, start ?? b.start, backOn === undefined ? b.backOn : backOn), b.id);
      if (items) putItems(u, b.id, items); adopt(items ?? b.items, to.factory_id);
      const a = loadBlocks('b.id=?', b.id)[0], ch = [];
      if (to !== line) ch.push(M('{0} → {1}', line.name, to.name)); if (a.start !== b.start) ch.push(M('시작 {0} → {1}', b.start, a.start));
      if (blockQty(a) !== blockQty(b)) ch.push(M('수량 {0} → {1}', blockQty(b), blockQty(a))); if (a.peak !== b.peak) ch.push(M('하루 최고 {0} → {1}', b.peak ?? '자동', a.peak ?? '자동'));
      if (a.backOn && a.backOn !== b.backOn) ch.push(M('받을 날 {0} → {1}', b.backOn ?? '없음', a.backOn));
      logAll(u, [line.factory_id, to.factory_id], M('{0} {1}: {2}', to.name, blockName(a), ch.length ? ch : '구성 변경'), b, a);
    },
    splitBlock(u, { blockId, qty, lineId, start, backOn, seen }) {
      canPlan(u); const { b, line } = blockOf(u, blockId), to = lineOf(u, lineId), total = blockQty(b), done = b.opening + b.out.reduce((s, o) => s + o.qty, 0);
      need(isDate(start), 400, '시작일을 확인해 주세요.'); need(isQty(qty) && qty < total && total - qty >= done, 400, '나눌 수 있는 수량은 최대 {0}장입니다.', Math.max(0, Math.min(total - 1, total - done)));
      claim(line, seen); if (to.id !== line.id) claim(to, seen);
      const keep = b.items.map(i => ({ ...i })), move = []; let left = qty;       // 뒤쪽 스타일부터 떼어 낸다
      while (left) { const i = keep.at(-1), q = Math.min(left, i.qty); move.unshift({ orderId: i.orderId, qty: q }); left -= q; if (!(i.qty -= q)) keep.pop(); }
      putItems(u, b.id, keep); const id = Number(run('INSERT INTO block(line_id,start_date,back_on) VALUES(?,?,?)', to.id, start, backFor(to, start, backOn)).lastInsertRowid); putItems(u, id, move); setBase(to.factory_id, [id]);
      logAll(u, [line.factory_id, to.factory_id], M('{0} {1}장을 {2}에서 {3}(으)로 나눔', blockName({ items: move }), qty, line.name, to.name), b, { id, qty, line: to.name, start }); return { id };
    },
    // 처음 계획을 지금 계산으로 정한다. blockId면 그 일정만 새로, factoryId면 처음 계획이 없는 일정 모두.
    rebase(u, { blockId, factoryId }) {
      canPlan(u); if (blockId) { const { b, line } = blockOf(u, blockId); isOpen(line.factory_id); setBase(line.factory_id, [b.id]); return log(u, line.factory_id, M('{0} {1} 처음 계획을 새로 정함', line.name, blockName(b)), { start: b.baseStart, end: b.baseEnd }, null); }
      inFactory(u, factoryId); isOpen(factoryId); const w = world(factoryId), { plans } = planAll(w.factories, w.lines, w.blocks, loadOrders()), ids = w.blocks.filter(b => !b.baseEnd && plans.get(b.id).state !== 'done').map(b => b.id);
      if (ids.length) { setBase(factoryId, ids); log(u, factoryId, M('일정 {0}개의 처음 계획을 정함', ids.length), null, ids); } return { count: ids.length };
    },
    deleteBlock(u, { blockId, seen }) {
      canPlan(u); const { b, line } = blockOf(u, blockId); need(!b.out.length, 400, '생산 실적이 있는 일정은 삭제할 수 없습니다.');
      claim(line, seen); const row = get('SELECT * FROM block WHERE id=?', b.id), undo = randomBytes(9).toString('base64url'); run('DELETE FROM block WHERE id=?', b.id); log(u, line.factory_id, M('{0} 일정 삭제: {1}', line.name, blockName(b)), b, null);
      trash.set(undo, { user: u.id, row, items: b.items.map(i => ({ ...i, had: allocated(i.orderId) })) }); if (trash.size > 200) trash.delete(trash.keys().next().value); return { undo };
    },
    // 방금 지운 일정을 메모와 처음 계획까지 그대로 되돌린다. 지운 사람만 할 수 있다.
    undoDelete(u, { undo, seen }) {
      canPlan(u); const t = trash.get(undo); need(t?.user === u.id, 400, '되돌릴 수 없습니다. 일정을 새로 배정해 주세요.'); const line = lineOf(u, t.row.line_id); claim(line, seen); for (const i of t.items) sameLeft(i.orderId, i.had);
      const { id: was, ...row } = t.row, k = Object.keys(row), id = Number(run(`INSERT INTO block(${k}) VALUES(${k.map(() => '?')})`, ...Object.values(row)).lastInsertRowid);
      t.items.forEach((i, n) => run('INSERT INTO block_item VALUES(?,?,?,?)', id, n, i.orderId, i.qty)); const b = loadBlocks('b.id=?', id)[0]; log(u, line.factory_id, M('{0} 일정 되돌림: {1}', line.name, blockName(b)), null, b); return { id };
    },
    saveOrder(u, { id, version, fileNo, styleNo, buyer, qty, memo, wash, afterDays, deliveries, factoryId, tentative }) {
      canPlan(u); const was = id ? orderOn(u, id) : null, home = u.role !== 'HQ' ? (was ? was.factory_id : u.factory_id) : factoryId === undefined ? was?.factory_id ?? null : factoryId; if (home != null && home !== was?.factory_id) isOpen(home); const v = [text(fileNo, 40), text(styleNo, 80), text(buyer, 80), qty ?? null, text(memo), wash ? 1 : 0, afterDays ?? null, tentative === undefined ? was?.tentative ?? 0 : tentative ? 1 : 0];
      need(afterDays == null || (Number.isInteger(afterDays) && afterDays >= 0 && afterDays <= 365), 400, '봉제 뒤 필요한 날을 확인해 주세요.');
      need(v[1], 400, '스타일 번호를 넣어 주세요.'); need(qty == null || isQty(qty), 400, '오더 수량을 확인해 주세요.');
      const dup = v[0] && get('SELECT id FROM style_order WHERE file_no=? AND style_no=? AND id<>?', v[0], v[1], id ?? 0); need(!dup || !(u.role === 'HQ' || orderFacs(dup.id).includes(u.factory_id)), 409, '번호와 스타일이 같은 오더가 이미 있습니다.'); need(!dup, 409, '번호와 스타일이 같은 오더가 다른 공장에 있습니다. 나눠 만들려면 본사에 말해 주세요.');
      let before = null, oid = id;
      if (id) {
        before = loadOrders().find(o => o.id === id); need(before, 404, '오더를 찾을 수 없습니다.');
        need(run('UPDATE style_order SET file_no=?,style_no=?,buyer=?,qty=?,memo=?,wash=?,after_days=?,tentative=?,factory_id=?,version=version+1 WHERE id=? AND version=?', ...v, home, id, version ?? 0).changes, 409, '다른 사람이 이 오더를 먼저 고쳤습니다. 최신 내용을 확인하고 다시 해 주세요.');
      } else oid = Number(run('INSERT INTO style_order(file_no,style_no,buyer,qty,memo,wash,after_days,tentative,factory_id) VALUES(?,?,?,?,?,?,?,?,?)', ...v, home).lastInsertRowid);
      putDeliveries(oid, deliveries ?? []); logAll(u, [was?.factory_id, ...orderFacs(oid)].filter(f => f != null), M(id ? (was.tentative && !v[7] ? '오더 확정: {0}' : '오더 수정: {0}') : v[7] ? '확정 전 오더 등록: {0}' : '오더 등록: {0}', qty ? M('{0} {1}장', orderName(oid), qty) : orderName(oid)), before, loadOrders().find(o => o.id === oid)); return { id: oid };
    },
    // 엑셀에서 붙여 넣은 오더. 하나라도 틀리면 아무것도 넣지 않고 몇 번째인지 알려 준다.
    saveOrders(u, { orders, factoryId, tentative }) {
      canPlan(u); need(Array.isArray(orders) && orders.length && orders.length <= 300, 400, '한 번에 300건까지 넣을 수 있습니다.');
      orders.forEach((o, i) => { try { api.saveOrder(u, { ...o, id: undefined, factoryId, tentative }); } catch (e) { if (!(e instanceof Fail)) throw e; throw new Fail(e.code, '{0}번째 오더 {1}: {2}', i + 1, String(o?.styleNo ?? '').slice(0, 80), e.say); } });
      return { count: orders.length };
    },
    // 예정일과 완료일을 모두 비우면 항목을 지운다.
    prep(u, { orderId, name, due, doneOn, version }) {
      canPlan(u); const k = text(name, 40); need(k, 400, '준비 항목을 확인해 주세요.'); orderOn(u, orderId);
      need((due == null || isDate(due)) && (doneOn == null || (isDate(doneOn) && doneOn <= todayAt('Asia/Seoul'))), 400, '날짜를 확인해 주세요.');
      const old = get('SELECT due, done_on doneOn, version FROM prep WHERE order_id=? AND name=?', orderId, k);
      need((old?.version ?? 0) === (version ?? 0), 409, '다른 사람이 이 준비 항목을 먼저 고쳤습니다. 최신 내용을 확인해 주세요.');
      if ((old?.due ?? null) === (due ?? null) && (old?.doneOn ?? null) === (doneOn ?? null)) return;
      if (due == null && doneOn == null) run('DELETE FROM prep WHERE order_id=? AND name=?', orderId, k);
      else run('INSERT INTO prep(order_id,name,due,done_on) VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET due=excluded.due, done_on=excluded.done_on, version=version+1', orderId, k, due ?? null, doneOn ?? null);
      const at = p => (p?.doneOn ? M('완료 {0}', p.doneOn) : p?.due ? M('예정 {0}', p.due) : '없음'); logAll(u, orderFacs(orderId), M('{0} {1}: {2} → {3}', orderName(orderId), k, at(old), at({ due, doneOn })), old, { name: k, due, doneOn });
    },
    ship(u, { orderId, date, qty }) {
      canPlan(u); orderOn(u, orderId); need(isDate(date) && date <= todayAt('Asia/Seoul') && isQty(qty), 400, '출고일과 수량을 확인해 주세요.');
      const id = Number(run('INSERT INTO ship(order_id,ship_date,qty) VALUES(?,?,?)', orderId, date, qty).lastInsertRowid); logAll(u, orderFacs(orderId), M('{0} {1} 출고 {2}장', orderName(orderId), date, qty), null, { id, date, qty }); return { id };
    },
    unship(u, { id, orderId, date, qty }) { // 번호는 다시 쓰일 수 있어 내용까지 같은지 본다
      canPlan(u); const s = get('SELECT * FROM ship WHERE id=? AND order_id=? AND ship_date=? AND qty=?', id ?? 0, orderId ?? 0, date ?? '', qty ?? 0); need(s, 404, '이미 지운 출고 기록입니다.'); orderOn(u, s.order_id);
      run('DELETE FROM ship WHERE id=?', id); logAll(u, orderFacs(s.order_id), M('{0} {1} 출고 {2}장 기록 지움', orderName(s.order_id), s.ship_date, s.qty), s, null);
    },
    // hours를 비우면 기준값(반이면 공장 값)으로 돌아간다. lineId가 있으면 그 반만 바꾼다.
    setDay(u, { factoryId, lineId, date, hours }) {
      const line = lineId ? lineOf(u, lineId) : null, fid = line ? line.factory_id : factoryId; inFactory(u, fid); if (line) working(line); else isOpen(fid);
      need(isDate(date) && (hours == null || (typeof hours === 'number' && hours >= 0 && hours <= 24)), 400, '근무시간을 확인해 주세요.');
      const [t, k, id] = line ? ['line_day', 'line_id', line.id] : ['work_day', 'factory_id', fid], old = get(`SELECT hours FROM ${t} WHERE ${k}=? AND work_date=?`, id, date);
      if (hours == null) run(`DELETE FROM ${t} WHERE ${k}=? AND work_date=?`, id, date);
      else run(`INSERT INTO ${t}(${k},work_date,hours) VALUES(?,?,?) ON CONFLICT DO UPDATE SET hours=excluded.hours`, id, date, hours);
      log(u, fid, M('{0} {1} 근무: {2}', line?.name ?? '공장 전체', date, hours == null ? '기준대로' : hours ? M('{0}시간', hours) : '휴무'), old, { date, hours });
    },
    std(u, { factoryId, key, value, seen }) {
      canPlan(u); inFactory(u, factoryId); const base = Object.hasOwn(STD, key ?? '') ? stdBase(isOpen(factoryId), key)[0] : null; need(base != null, 400, '없는 기준입니다.');
      need(value == null || (typeof value === 'number' && value >= 0 && value <= 365), 400, '숫자를 확인해 주세요.'); need(!['work', 'week'].includes(key) || value == null || value > 0, 400, '0보다 큰 숫자를 넣어 주세요.');
      const now = get('SELECT value FROM standard WHERE factory_id=? AND key=?', factoryId, key)?.value ?? base; need(now === seen, 409, '다른 사람이 이 기준을 먼저 바꿨습니다. 최신 값을 확인해 주세요.');
      if (value == null || value === base) run('DELETE FROM standard WHERE factory_id=? AND key=?', factoryId, key); else run('INSERT INTO standard VALUES(?,?,?) ON CONFLICT DO UPDATE SET value=excluded.value', factoryId, key, value);
      log(u, factoryId, M('기준 변경: {0} {1} → {2} {3}', STD[key][2], now, value ?? base, STD[key][1]), { value: now }, { value });
    },
  };
  const reads = new Set(['state', 'log', 'admin']);
  const userOf = req => { const t = /(?:^|; )sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]; return t && get('SELECT u.*, s.token FROM session s JOIN app_user u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>? AND u.disabled=0 AND NOT EXISTS (SELECT 1 FROM factory f WHERE f.id=u.factory_id AND f.closed_on IS NOT NULL)', tokenKey(t), now()); };
  const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/schedule.js': ['schedule.js', 'text/javascript'], '/lang.js': ['lang.js', 'text/javascript'], '/en.js': ['en.js', 'text/javascript'], '/country.js': ['country.js', 'text/javascript'], '/paste.js': ['paste.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
  const body = async (req, max = 1e5) => { const parts = []; let n = 0; for await (const c of req) { parts.push(c); need((n += c.length) < max, 413, '요청이 너무 큽니다.'); } try { return JSON.parse(Buffer.concat(parts).toString() || '{}') ?? {}; } catch { throw new Fail(400, '잘못된 요청입니다.'); } };

  // 로그인 실패 횟수: 같은 곳에서 같은 아이디 10번, 같은 곳에서 모두 50번까지. 5분 뒤 풀린다.
  const fails = k => { const t = tries.get(k); return t && t.until > now() ? t.n : 0; }, fail = k => { if (tries.size > 1e4) for (const [x, t] of tries) if (t.until <= now()) tries.delete(x); tries.set(k, { n: fails(k) + 1, until: now() + 3e5 }); };
  const ipOf = req => (prod && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
  const ping = setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000); ping.unref(); // 중간 장비가 조용한 연결을 끊지 않게 한다

  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname, send = (code, data, h = {}) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...h }); res.end(JSON.stringify(data ?? {})); };
    const cookie = (v, age) => ({ 'set-cookie': `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${prod ? '; Secure' : ''}` });
    try {
      if (path === '/healthz') { get('SELECT 1'); return send(200, { ok: true }); }
      if (files[path] && req.method === 'GET') {
        const data = readFileSync(here(`public/${files[path][0]}`)), etag = `"${createHash('sha256').update(data).digest('base64url').slice(0, 20)}"`, h = { etag, 'cache-control': 'no-cache', 'content-type': `${files[path][1]}; charset=utf-8`, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" };
        const same = req.headers['if-none-match'] === etag; res.writeHead(same ? 304 : 200, h); return res.end(same ? undefined : data);
      }
      need(req.method === 'GET' || !req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin', 403, '다른 사이트에서 온 요청입니다.');
      need(path.startsWith('/api/'), 404, '없는 주소입니다.'); const name = path.slice(5);
      if (name === 'login' && req.method === 'POST') {
        const { login, password } = await body(req), id = String(login ?? '').trim().toLowerCase().slice(0, 60), ip = ipOf(req), key = `${ip} ${id}`;
        need(fails(key) < 10 && fails(ip) < 50, 429, '여러 번 틀렸습니다. 5분 뒤에 다시 해 주세요.'); const u = get('SELECT * FROM app_user WHERE login=?', id), ok = checkPassword(String(password ?? '').slice(0, 200), u?.password ?? NOBODY);
        if (!ok || !u || u.disabled) { fail(key); fail(ip); throw new Fail(401, '아이디나 비밀번호가 맞지 않습니다.'); }
        need(!get('SELECT 1 FROM factory WHERE id=? AND closed_on IS NOT NULL', u.factory_id), 403, '운영이 끝난 공장의 계정입니다. 본사에 문의해 주세요.'); tries.delete(key); const sid = randomBytes(32).toString('base64url'); run('DELETE FROM session WHERE expires_at<?', now()); run('INSERT INTO session VALUES(?,?,?)', tokenKey(sid), u.id, now() + 30 * 864e5);
        return send(200, {}, cookie(sid, 30 * 86400));
      }
      const u = userOf(req); need(u, 401, '로그인이 필요합니다.');
      if (name === 'logout' && req.method === 'POST') { run('DELETE FROM session WHERE token=?', tokenKey(/sid=([\w-]+)/.exec(req.headers.cookie)[1])); return send(200, {}, cookie('', 0)); }
      need(!u.must_change || name === 'changePassword', 428, '임시 비밀번호입니다. 새 비밀번호를 정해 주세요.');
      if (name === 'backup' && req.method === 'GET') {
        need(u.role === 'HQ', 403, '백업은 본사 계정만 받을 수 있습니다.'); const day = todayAt('Asia/Seoul'), tmp = join(tmpdir(), `schedule-${randomBytes(8).toString('hex')}.db`);
        try { copyDb(db, tmp); const data = readFileSync(tmp); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="app-${day}.db"`, 'cache-control': 'no-store' }); return res.end(data); } finally { rmSync(tmp, { force: true }); }
      }
      if (name === 'events') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(': ok\n\n'); clients.add(res); return req.on('close', () => clients.delete(res)); }
      need(Object.hasOwn(api, name), 404, '없는 기능입니다.');
      if (reads.has(name)) { need(req.method === 'GET', 405, '잘못된 요청입니다.'); return send(200, api[name](u)); }
      need(req.method === 'POST', 405, '잘못된 요청입니다.'); const data = await body(req, name === 'saveOrders' ? 2e6 : 2e5), key = data._id && `${u.id} ${String(data._id).slice(0, 60)}`; let out; if (key && answered.has(key)) return send(200, answered.get(key)); // 응답만 끊겨 다시 보낸 저장
      db.exec('BEGIN IMMEDIATE'); try { out = api[name](u, data); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      if (key) { answered.set(key, out); if (answered.size > 2000) answered.delete(answered.keys().next().value); }
      send(200, out); for (const c of clients) c.write('data: changed\n\n');
    } catch (e) { if (!(e instanceof Fail)) console.error(e); if (!res.headersSent) send(e.code > 99 && e instanceof Fail ? e.code : 500, { error: e instanceof Fail ? e.say : M('서버 오류입니다.') }); }
  });
  server.on('close', () => clearInterval(ping)); return server;
}

if (import.meta.main) {
  const env = process.env, prod = env.NODE_ENV === 'production', file = env.DB ?? fileURLToPath(here('data/app.db')), backupDir = env.BACKUP_DIR ?? join(dirname(file), 'backup'), host = env.HOST ?? '127.0.0.1', port = Number(env.PORT ?? 4310), [cmd, arg] = process.argv.slice(2);
  const stop = m => { console.error(m); process.exit(1); };
  if (!prod && !['127.0.0.1', 'localhost', '::1'].includes(host)) stop('시험 계정이 있는 상태로는 밖에 열 수 없습니다. NODE_ENV=production으로 실행하세요.');
  mkdirSync(dirname(file), { recursive: true });
  if (cmd === 'restore') { try { const kept = restoreDb(file, arg, new Date().toISOString().replace(/\D/g, '').slice(0, 14)); console.log(`되돌렸습니다.${kept ? ` 바꾸기 전 파일: ${kept}` : ''}`); process.exit(0); } catch (e) { stop(e.message); } }
  const own = existsSync(here('seed.local.json')), seed = JSON.parse(readFileSync(here(own ? 'seed.local.json' : 'seed.json'), 'utf8')), tests = seed.app_user; // 회사 데이터가 있으면 그것을, 없으면 예시 데이터를 쓴다
  if (prod) for (const k of Object.keys(seed)) if (k === 'app_user' || !own && !['factory', 'line', 'work_day'].includes(k)) seed[k] = []; // 서버에는 시험 계정과 예시 오더를 넣지 않는다
  if (prod && !own) { seed.factory = seed.factory.slice(0, 1); for (const k of ['line', 'work_day']) seed[k] = seed[k].filter(x => x.factory_id === seed.factory[0].id); }
  const db = openDb(file, seed);
  if (cmd === 'reset-password') {
    const u = db.prepare('SELECT id FROM app_user WHERE login=?').get(arg ?? ''); if (!u) stop('없는 아이디입니다.');
    const p = tempPassword(); db.prepare('UPDATE app_user SET password=?, must_change=1, disabled=0 WHERE id=?').run(hashPassword(p), u.id); db.prepare('DELETE FROM session WHERE user_id=?').run(u.id); console.log(`${arg} 임시 비밀번호: ${p}`); db.close(); process.exit(0);
  }
  if (cmd) stop('쓸 수 있는 명령: restore <백업 파일>, reset-password <아이디>');
  if (prod) {
    for (const t of tests) { const u = db.prepare('SELECT * FROM app_user WHERE login=? AND disabled=0').get(t.login); if (u && checkPassword(t.password, u.password)) { db.prepare('UPDATE app_user SET disabled=1 WHERE id=?').run(u.id); db.prepare('DELETE FROM session WHERE user_id=?').run(u.id); console.log(`시험 계정 ${t.login}을(를) 막았습니다.`); } }
    if (!db.prepare("SELECT 1 FROM app_user WHERE role='HQ' AND disabled=0").get()) { const p = tempPassword(); db.prepare("INSERT INTO app_user(login,name,password,role,must_change) VALUES('admin','본사 관리자',?,'HQ',1) ON CONFLICT(login) DO UPDATE SET password=excluded.password, role='HQ', factory_id=NULL, disabled=0, must_change=1").run(hashPassword(p)); console.log(`첫 계정: admin / 임시 비밀번호: ${p}`); }
    const daily = () => { try { backupDaily(db, backupDir, new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format()); } catch (e) { console.error('백업 실패:', e); } }; daily(); setInterval(daily, 36e5).unref();
  }
  const app = createApp(db, { prod, backupDir }).listen(port, host, () => console.log(`http://${host}:${app.address().port}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { app.close(() => { db.close(); process.exit(0); }); app.closeAllConnections(); });
}
