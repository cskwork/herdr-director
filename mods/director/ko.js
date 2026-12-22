// 한국어 표시 계층. 원본 코드의 문구는 그대로 두고, 화면에 그리는 순간에만 한국어로 바꾼다.
// 터미널로 보내는 메시지, 저장 파일, 상태 비교에는 관여하지 않는다. 사전에 없는 문구는 영어로 보인다.
// 원본 파일은 아래에서 내보내는 이름만 이 파일에서 가져온다(ko/apply.mjs).
import * as kit from "gpui-kit";
import * as base from "gpui-base";
import strings from "./ko-strings.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = `(${MONTHS.join("|")}) (\\d{1,2})(?:,? (\\d\\d:\\d\\d))?`, DATE = new RegExp(`^${DAY}$`);
const TICKETS = "[TD]-\\d+(?:, [TD]-\\d+)*(?: \\+\\d+)?";
// 티켓 제목처럼 사용자가 쓴 글이 문형에 걸리지 않게 빈칸마다 들어갈 수 있는 형식을 정한다.
// {s}는 줄바꿈과 " · "를 넘지 않는다. 여러 조각을 이은 문구는 pieces()가 나눠서 바꾼다.
const HOLE = {
  "{n}": "([\\d.,]+)",                                  // 숫자
  "{s}": "((?:(?! · ).)+?)",                            // 임의의 글자. 고정 글자가 충분히 긴 문형에만 쓴다
  "{w}": "(\\S+)",                                      // 공백 없는 한 단어
  "{t}": `(${TICKETS})`,                                // T-4, D-1
  "{d}": "(\\d+[mh](?: \\d+m)?)",                       // 1h 05m
  "{h}": "([0-9a-f]{7,40})",                            // 커밋
  "{v}": "(v?\\d[\\w.+-]*)",                            // 버전
  "{a}": `(now|\\d+ (?:min|h|d) ago|\\d{1,2}:\\d\\d(?::\\d\\d)?(?: [AP]M)?|${DAY.replace(/\((?!\?)/g, "(?:")})`, // 시각
  "{m}": "(\\S*[@/]\\S*(?: \\(.+\\))?)",                // 계정(메일이나 경로)
  "{o}": "(Lead|You|the dev|unknown|Dev|Dev #\\d+)",     // 담당이나 보고한 쪽
  "{g}": "(Default permissions|Bypass permissions|Skip permissions|Full access|Default approvals|Accept edits|Plan mode|Read only|Don't ask|Auto|Engine review)", // 권한 모드
  "{u}": "(Nearly out|Burning fast|Burning fast: .+|Getting high|Plenty left|On track)", // 사용량 판정
  "{e}": "(Claude Code|Codex|Antigravity|Pi|OpenCode|Cursor|goose|Hermes|Gemini CLI)", // 엔진
  "{k}": "(Backlog|To do|Doing|Blocked|In review|Done|Canceled|backlog|todo|doing|blocked|review|done|canceled)", // 상태
  "{p}": "(?:e?s)?",                                    // 복수형 어미
};
const SLOT = /(\{[a-z]\})/;
const exact = new Map(), patterns = [];
for (const [en, ko] of Object.entries(strings)) {
  if (!SLOT.test(en)) { exact.set(en, ko); continue; }
  const source = en.split(SLOT).map(part =>
    HOLE[part] ?? part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("");
  patterns.push({ size: en.replace(/\{[a-z]\}/g, "").length, regex: new RegExp(`^${source}$`), ko });
}
// 고정 글자가 많은 문형이 먼저 맞아야 한다.
patterns.sort((a, b) => b.size - a.size);

const cache = new Map();
// 소문자 한 단어는 파일이나 브랜치 이름일 수 있다. 조각으로 나뉜 상태 이름과 아래 단어만 바꾼다.
const WORDS = new Set(["installed", "queued", "week", "now"]);

function lookup(text) {
  if (exact.has(text)) return exact.get(text);
  if (text.length > 600) return null;
  const date = DATE.exec(text);
  if (date) return `${MONTHS.indexOf(date[1]) + 1}월 ${date[2]}일${date[3] ? " " + date[3] : ""}`;
  for (const { regex, ko } of patterns) {
    const found = regex.exec(text);
    if (!found) continue;
    // {1}, {2}는 원문에 나온 순서의 값이다. 값 자체가 사전에 있으면 함께 바꾼다.
    return ko.replace(/\{(\d)\}/g, (_, i) => translate(found[i] ?? ""));
  }
  return null;
}

const show = text => typeof text === "string" && /^[a-z]+$/.test(text) && !WORDS.has(text) ? text : translate(text);

function pieces(text, separator, all) {
  if (!text.includes(separator)) return null;
  const parts = text.split(separator), done = parts.map(part =>
    // 줄 하나를 통째로 차지한 소문자 단어도 브랜치 이름일 수 있다.
    !part.trim() ? part : separator === "\n" ? show(part) : translate(part));
  const changed = done.filter((part, i) => part !== parts[i]).length;
  return changed && (!all || changed === parts.filter(part => part.trim()).length) ? done.join(separator) : null;
}

export function translate(text) {
  if (typeof text !== "string" || !/[A-Za-z]/.test(text)) return text;
  if (cache.has(text)) return cache.get(text);
  const body = text.trim();
  const found = lookup(body) ?? pieces(body, "\n") ?? pieces(body, " · ") ?? pieces(body, ". ", true);
  const result = found === null ? text : text.replace(body, () => found);
  if (cache.size > 4000) cache.clear();
  cache.set(text, result);
  return result;
}

const each = value => Array.isArray(value) ? value.map(show) : show(value);

// 요소마다 글자를 받는 메서드만 감싼다. 다른 mod와 공유하는 원형(prototype)은 건드리지 않는다.
function localized(el) {
  for (const name of ["child", "children", "tooltip", "accessibility_label"]) {
    const original = el[name];
    if (typeof original === "function") el[name] = (value, ...rest) => original.call(el, each(value), ...rest);
  }
  return el;
}

export const div = (...args) => localized(kit.div(...args));
export const h_flex = (...args) => localized(base.h_flex(...args));
export const v_flex = (...args) => localized(base.v_flex(...args));

const withPlaceholder = State => ({
  new: options => State.new(options?.placeholder ? { ...options, placeholder: translate(options.placeholder) } : options),
});
export const InputState = withPlaceholder(base.InputState);
export const TextareaState = withPlaceholder(base.TextareaState);
