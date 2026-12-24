// 한국어 문구가 곧 열쇠다. 영어는 en.js에서 찾고, 없으면 원문을 그대로 보여 준다.
// {0}은 값, {0|day|days}는 값이 1인지에 따라 고르는 낱말이다.
import { EN } from './en.js';
export let lang = 'ko';
export const setLang = l => { lang = l === 'en' ? 'en' : 'ko'; };
export const n = x => (x ?? 0).toLocaleString('en-US');
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const month = d => (lang === 'en' ? MONTHS[+d.slice(5, 7) - 1] : `${+d.slice(5, 7)}월`);
// 영어에서는 1/5이 1월 5일인지 5월 1일인지 헷갈리므로 달을 글자로 쓴다.
export const md = d => (!d ? '–' : lang === 'en' ? `${+d.slice(8)} ${month(d)}` : `${+d.slice(5, 7)}/${+d.slice(8)}`);
export const wd = d => (lang === 'en' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : [...'일월화수목금토'])[new Date(d).getUTCDay()];
export function tr(s, ...a) {
  if (s == null) return '';
  const m = lang === 'en' ? (Object.hasOwn(EN, s) ? EN[s] : s.replace(/^(\d+)반$/, 'Line $1').replace(/^본사 (.+)$/, 'HQ $1')) : s;
  return a.length ? m.replace(/\{(\d)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, i, one, many) => (one === undefined ? say(a[i]) : a[i] === 1 ? one : many)) : m;
}
// 서버가 보낸 {t, a}와 그 안의 값을 지금 언어로 바꾼다.
export const say = x => (typeof x === 'number' ? n(x) : Array.isArray(x) ? x.map(say).join(', ') : x && typeof x === 'object' ? tr(x.t, ...x.a) : tr(x));
