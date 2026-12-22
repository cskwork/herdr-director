import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { load, strings } from "./load.mjs";

const { translate, HOLE } = load();

test("화면 문구를 한국어로 바꾼다", () => {
  for (const [en, ko] of [
    ["Settings", "설정"], ["Dec 25 08:17", "12월 25일 08:17"], ["e.g. T-4, T-7", "예: T-4, T-7"],
    ["4 · 1 waiting", "4 · 1 응답 대기"], ["1 dev connected", "Dev 1개 연결됨"], ["12 devs connected", "Dev 12개 연결됨"],
    ["Edit T-11", "T-11 편집"], ["Est. 1h 05m", "예상 1h 05m"], ["waits T-11 +1", "대기: T-11 +1"],
    ["Weekly usage limit · 52% used · 31% of the week gone · resets Dec 22 09:00", "주간 사용 한도 · 52% 사용 · 한 주의 31% 지남 · 12월 22일 09:00 초기화"],
    ["Burning fast: out around Dec 21 14:00 at this pace", "빠르게 소진 중: 이 속도면 12월 21일 14:00쯤 소진"],
    ["Owner: Lead\nNow: unknown", "담당: 리드\n현재: 알 수 없음"], ["Reported by Lead 5 min ago", "리드 보고 · 5분 전"],
    ["T-7 Build search (doing)", "T-7 Build search(진행 중)"], ["Default (high)", "기본값(high)"],
  ]) assert.equal(translate(en), ko);
});

test("사용자가 쓴 글과 경로는 바꾸지 않는다", () => {
  for (const text of [
    "Dark mode toggle in the account menu", "account menu", "Edit profile page", "Allow guest checkout", "Waiting for payment",
    "Use dark theme by default", "Since launch day", "Last order total", "Add review reminders", "Show or hide old tickets",
    "Open ticket export", "Orders canceled", "Reported bugs list", "Branch protection", "Checked items stay checked",
    "Fix the settings page. Then update docs.", "/Users/me/Settings/file.ts", "director/auth-refactor", "결제 화면 수정",
    "Failed: login on Safari", "Last sync broken on Safari", "Rename model (default)", "Cannot verify email address. Try again.",
    "Mode: dark by default", "Owner: billing team", "Day: night cycle", "Engine: replace renderer", "Account: merge duplicates",
    "Director: the user paused T-4: \"Add search\".",
  ]) assert.equal(translate(text), text);
});

test("사전의 빈칸이 양쪽에서 맞는다", () => {
  for (const [en, ko] of Object.entries(strings)) {
    const slots = en.match(/\{[a-z]\}/g) ?? [], values = slots.filter(slot => slot !== "{p}").length;
    for (const slot of slots) assert.ok(HOLE[slot], `${en}: 모르는 빈칸 ${slot}`);
    for (const [, i] of ko.matchAll(/\{(\d)\}/g)) assert.ok(i >= 1 && i <= values, `${en}: {${i}}에 해당하는 빈칸이 없다`);
    assert.doesNotMatch(ko, /\{[a-z]\}/, en);
    assert.doesNotMatch(en, /^Director: (the user|event)/, "리드에게 보내는 메시지는 번역하지 않는다");
  }
});

test("글자를 받는 메서드만 감싸고 요소는 그대로 돌려준다", () => {
  const seen = [];
  const element = () => ({
    child(v) { seen.push(v); return this; }, children(v) { seen.push(...v); return this; },
    tooltip(v) { seen.push(v); return this; }, id() { return this; },
  });
  const State = { new: options => options };
  const ko = load({ div: element }, { h_flex: element, v_flex: element, InputState: State, TextareaState: State });
  const inner = {}, el = ko.div();
  assert.equal(el.id("x").child("Save").tooltip("Close").children(["Files", inner]).child(inner), el);
  assert.deepEqual(seen, ["저장", "닫기", "파일", inner, inner]);
  // 파일이나 브랜치 이름과 겹치는 소문자 한 단어는 그대로 둔다.
  seen.length = 0;
  ko.div().child("review").child("docs/review").child("dev · review").child("installed").child("Git · repo\nreview");
  assert.deepEqual(seen, ["review", "docs/review", "dev · 검토 중", "설치됨", "Git · repo\nreview"]);
  assert.deepEqual(ko.InputState.new({ placeholder: "Find", value: "Find" }), { placeholder: "찾기", value: "Find" });
});

test("원본 연결은 되풀이해도 결과가 같고 빠진 파일이 없다", () => {
  const mod = new URL("../mods/director/", import.meta.url);
  const read = () => readdirSync(mod).filter(name => name.endsWith(".js")).map(name => [name, readFileSync(new URL(name, mod), "utf8")]);
  const before = read();
  execFileSync(process.execPath, [fileURLToPath(new URL("apply.mjs", import.meta.url))]);
  assert.deepEqual(read(), before);
  for (const [name, text] of before) if (!["ko.js", "ko-strings.js", "layout.js"].includes(name))
    assert.doesNotMatch(text, /import \{[^}]*\b(div|h_flex|v_flex|InputState|TextareaState)\b[^}]*\} from "gpui-/, name);
});
