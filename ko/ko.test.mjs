import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const read = () => readdirSync(mod).filter(name => name.endsWith(".js")).concat("bin/director-dev").map(name => [name, readFileSync(new URL(name, mod), "utf8")]);
  const before = read();
  const { stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("apply.mjs", import.meta.url))], { encoding: "utf8" });
  assert.equal(stderr, "");
  assert.deepEqual(read(), before);
  for (const [name, text] of before) if (!["ko.js", "ko-strings.js", "layout.js", "bin/director-dev"].includes(name))
    assert.doesNotMatch(text, /import \{[^}]*\b(div|h_flex|v_flex|InputState|TextareaState)\b[^}]*\} from "gpui-/, name);
});

const role_defaults = { lead: { claude: { model: "opus", effort: "high" } }, dev: { claude: { model: "opus", effort: "medium" } } };

test("role_defaults: Dev는 옵션, 프로젝트 설정, 역할 기본값 순서로 쓴다", () => {
  const home = mkdtempSync(join(tmpdir(), "ko-roles-")), data = join(home, "data/director"), root = join(home, "repo");
  try {
    mkdirSync(data, { recursive: true });
    mkdirSync(root);
    const tool = fileURLToPath(new URL("../mods/director/bin/director-dev", import.meta.url));
    const env = { ...process.env, HERDR_APP_HOME: home };
    delete env.DIRECTOR_CLAUDE;
    const listed = () => JSON.parse(execFileSync("python3", [tool, "engines", "--json"], { env, cwd: root, encoding: "utf8" }))
      .find(row => row.key === "claude").settings;
    const flags = (saved, ...options) => {
      const projects = saved ? Object.fromEntries([root, execFileSync("pwd", ["-P"], { cwd: root, encoding: "utf8" }).trim()]
        .map(path => [path, { dev: { engine: "claude", agents: { claude: saved } } }])) : {};
      writeFileSync(join(data, "state.json"), JSON.stringify({ projects }));
      const out = execFileSync("python3", [tool, "start", "probe", "--cwd", root, "--dry-run", ...options], { env, cwd: root, encoding: "utf8" });
      return [out.match(/--model (\S+)/)?.[1], out.match(/--effort (\S+)/)?.[1]];
    };
    writeFileSync(join(data, "config.json"), JSON.stringify({ roles: { dev: "claude" }, claude: "claude --model opus --effort high", role_defaults }));
    assert.deepEqual(flags(), ["opus", "medium"]);
    // 설정 창은 이 값을 저장의 바탕으로 쓴다. 역할 기본값이 섞이면 프로젝트 설정으로 굳는다.
    assert.deepEqual([listed().model, listed().effort], ["", ""]);
    assert.deepEqual(flags({ model: "", effort: "low" }), ["opus", "low"]);
    assert.deepEqual(flags(null, "--model", "sonnet", "--effort", "max"), ["sonnet", "max"]);
    writeFileSync(join(data, "config.json"), JSON.stringify({ roles: { dev: "claude" }, role_defaults: { dev: [] } }));
    assert.deepEqual(flags(), [undefined, undefined]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("role_defaults: 리드 실행에 쓰되 저장과 역할 교체로 프로젝트 설정에 굳히지 않는다", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ko-lead-"))), app = join(home, "app"), data = join(app, "data/director"), root = join(home, "repo");
  try {
    for (const dir of [data, join(app, "mods"), root]) mkdirSync(dir, { recursive: true });
    symlinkSync(fileURLToPath(new URL("../mods/director", import.meta.url)), join(app, "mods/director"));
    execFileSync("git", ["init", "-q", root]);
    const env = { ...process.env, HOME: home, HERDR_APP_HOME: app };
    for (const name of ["DIRECTOR_CLAUDE", "CLAUDE_CONFIG_DIR"]) delete env[name];
    const read = async file => existsSync(file) ? readFileSync(file, "utf8") : null;
    const stubs = {
      View: class {}, hc: async () => ({ code: 0 }), home: () => home, appHome: () => app, readTextFile: read,
      writeTextFile: async (file, text) => writeFileSync(file, text),
      exec: async (command, args) => {
        const r = spawnSync(command, args, { env, cwd: root, encoding: "utf8" });
        return { code: r.status, stdout: r.stdout, stderr: r.stderr };
      },
      shared: () => null, setShared() {}, panes: () => [], terminals: () => [], localStorage: { setItem() {} }, run() {},
    };
    const source = readFileSync(new URL("../mods/director/main.js", import.meta.url), "utf8")
      .replace(/^import {.*$/gm, "").replace("export default class", "class") + "\nreturn { Director, live, shownDefaults };";
    const { Director, live, shownDefaults } = Function(...Object.keys(stubs), source)(...Object.values(stubs));
    const open = async part => {
      const view = Object.assign(new Director(), { part, ready: true, folder: () => root, live: {}, spaceId: "s", inTab: () => [],
        space: () => ({ id: "s" }), restartLead() {}, config: {}, stateFile: {} });
      live.set("s", view.live);
      assert.ok(await view.loadSettings(), view.settingsError);
      return view;
    };
    // 설정 창의 "기본값" 표시도 실제 실행과 같아야 한다. 계정 설정이나 모델의 기본 수준이 덮으면 안 된다.
    const terms = readFileSync(new URL("../mods/director/terms.js", import.meta.url), "utf8").replace(/^import .*$/gm, "").replace(/^export /gm, "");
    const modelPicker = new Function(`${terms}\nreturn modelPicker;`)();
    const account = { model: "Opus", modelId: "opus", effort: "xhigh", effortSource: "settings" };
    const catalog = { models: [{ id: "opus", label: "Opus", default_effort: "xhigh", efforts: ["medium", "high", "xhigh"] }], efforts: [] };
    const shown = (config, role) => modelPicker("claude", { model: "", effort: "" }, catalog, shownDefaults(account, config, role, "claude"), []).fallback;
    assert.deepEqual([shown({ role_defaults }, "lead"), shown({ role_defaults }, "dev"), shown({}, "dev")], ["high", "medium", "xhigh"]);
    const agy = { role_defaults: { dev: { agy: { model: "g-high", effort: "low" } } } };
    assert.equal(shownDefaults({ modelId: "g-low", effort: "low" }, agy, "dev", "agy").effort, "high");
    const options = view => ["--model", "--effort"].map(name => view.leadBase.argv[view.leadBase.argv.indexOf(name) + 1]);
    const saved = () => JSON.parse(readFileSync(join(data, "state.json"), "utf8")).projects[root];
    writeFileSync(join(data, "config.json"), JSON.stringify({ roles: { lead: "claude", dev: "codex" }, role_defaults }));

    const main = await open("main");
    assert.deepEqual(options(main), ["opus", "high"]);
    const cx = { notify() {}, timer: { after() {} }, spawn(fn) { this.task = fn(cx); } };
    const swap = async () => { main.swapRoles(cx); main.swapRoles(cx); await cx.task; };
    const pinned = () => [saved().lead, ...Object.values(saved().dev?.agents || {})].some(values => values?.model || values?.effort);
    await swap();
    assert.deepEqual([saved().lead.engine, saved().dev.engine, pinned()], ["codex", "claude", false]);
    await swap();
    assert.deepEqual([saved().lead.engine, saved().dev.engine, pinned()], ["claude", "codex", false]);
    assert.deepEqual(options(await open("main")), ["opus", "high"]);

    rmSync(join(data, "state.json"));
    writeFileSync(join(data, "config.json"), JSON.stringify({ roles: { lead: "claude", dev: "claude" }, role_defaults }));
    const settings = await open("settings");
    await settings.loadEngines();
    assert.ok(settings.engines?.length);
    settings.draftBase = settings.roles();
    const edit = settings.roles();
    edit.lead.integration = "merge";
    await settings.saveRoles(edit);
    assert.equal(saved().lead.integration, "merge");
    assert.equal(pinned(), false);
    writeFileSync(join(data, "state.json"), JSON.stringify({ projects: { [root]: { lead: { effort: "xhigh" } } } }));
    assert.deepEqual(options(await open("main")), ["opus", "xhigh"]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
