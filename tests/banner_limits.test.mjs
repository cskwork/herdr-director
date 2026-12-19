// Render the real lead, team and dev banners against a small GPUI tree recorder.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as terms from "../mods/claudex/terms.js";

const source = readFileSync(new URL("../mods/claudex/main.js", import.meta.url), "utf8")
  .replace(/^import .*$/gm, "").replace("export default class", "class");
const theme = { background: "#151515", dim: "#888888", ansi1: "#ff0000", ansi2: "#11cc44", ansi3: "#fcaf22" };
const five = { label: "5h", percent: 13.2, resets_at: 1893456000 };
const week = { label: "week", percent: 54, resets_at: 1893459600 };
const lead = { engine: "claude", limits: [five, week], model: "Opus", effort: "high", mode: "yolo",
  cost_usd: 2, skill: "claudex", context: { percent: 42 }, account: { label: "long-account@example.org" } };
const dev = { ...lead, engine: "codex", limits: [week], model: "GPT", tokens: { total: 1234 } };

function element() {
  const node = { kids: [], attrs: {} };
  const el = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "when") { if (args[0]) args[1](el); }
      else if (key === "child") node.kids.push(args[0]);
      else if (key === "children") node.kids.push(...args[0]);
      else node.attrs[key] = args[0] ?? true;
      return el;
    };
  } });
  return el;
}

function tree(el) {
  return [el, ...el.kids.filter(child => typeof child !== "string").flatMap(tree)];
}

function render(slot, width, stacked, { opened = false, status = lead, multi = false, session = dev, state = "working", progress } = {}) {
  const h = { ...terms, View: class {}, div: element, h_flex: element, v_flex: element, svg: element,
    props: () => ({ slot, space: "s", folder: "/repo" }), spaces: () => [{ id: "s" }], panes: () => [],
    shared: () => stacked ? 64 : 32, setShared() {},
    terminals: () => [{ address: "t2", state: "live", cwd: "/repo", name: "cx-task", status: state,
      labels: { "claudex.role": "dev", "claudex.task": "A long task title ".repeat(10) } }] };
  const { Claudex, live } = vm.runInNewContext(source + "\n({ Claudex, live })", h);
  live.set("s", { batch: { lead: "t1", status: { t1: status, t2: session }, profile: dev, account: "default" }, review: { cards: { progress: { task: progress } } } });
  const view = Object.assign(new Claudex(), { ready: true, spaceId: "s", shownDev: () => opened ? "t2" : null,
    roles: () => ({ lead, dev: { engine: "codex", account: "default", mode: "yolo", multi_account: { enabled: multi } } }) });
  const header = tree(view.renderHead(theme)).find(el => el.attrs.id === "claudex-head-" + slot);
  header.attrs.on_size_change({ width, height: stacked ? 64 : 32 }, { notify() {} });
  const nodes = tree(view.renderHead(theme));
  return id => tree(nodes.find(el => el.attrs.id === id));
}

const labels = nodes => nodes.flatMap(el => el.kids.filter(child => typeof child === "string"));

for (const stacked of [true, false]) for (const width of [300, 380, 440]) {
  test(`usage at ${width}px, ${stacked ? "two lines" : "one line"}`, () => {
    const header = render("lead", width, stacked)("claudex-head-lead");
    assert.ok(labels(header).includes("5h 13%"));
    const feed = render("feed", width, stacked);
    const opened = render("feed", width, stacked, { opened: true })("claudex-dev-t2");
    assert.ok(labels(opened).includes("← Devs"));
    for (const banner of [header, feed("claudex-head-feed"), feed("claudex-dev-t2"), opened]) {
      const chip = banner.find(el => el.kids.includes("wk 54%"));
      assert.ok(chip);
      assert.equal(chip.attrs.flex_none, true);
      assert.equal(chip.attrs.tooltip, `Weekly usage limit · 54% used · resets ${terms.fmtReset(week.resets_at)}`);
    }
  });
}

test("one compact limit outlasts all other figures, then disappears if even that cannot fit", () => {
  const narrow = width => render("lead", width, true)("claudex-head-lead");
  const one = narrow(90);
  assert.deepEqual(labels(tree(one[0].kids[1])), ["5h 13%"]);
  assert.ok(!labels(narrow(40)).includes("5h 13%"));
  const wide = narrow(900);
  const bar = wide.find(el => el.kids.includes("5h"));
  assert.ok(labels(wide).includes("week"));
  const compact = one.find(el => el.kids.includes("5h 13%"));
  assert.equal(compact.attrs.tooltip, bar.attrs.tooltip);
  assert.match(compact.attrs.tooltip, /13\.2% used/);
  assert.equal(compact.attrs.text_color, tree(bar).find(el => el.attrs.h_full === true).attrs.bg);
});

test("missing and multi-account usage stay distinct from zero usage", () => {
  const status = { ...lead, limits: [{ ...five, percent: null }, { ...week, percent: 0 }] };
  const header = render("lead", 300, true, { status })("claudex-head-lead");
  assert.ok(labels(header).includes("wk 0%"));
  assert.ok(!labels(header).includes("5h 0%"));
  const feed = render("feed", 300, false, { multi: true });
  assert.ok(!labels(feed("claudex-head-feed")).includes("wk 54%"));
  assert.ok(labels(feed("claudex-dev-t2")).includes("wk 54%"));
});

test("the lead header stays compact and gives the place priority below 700px", () => {
  const status = { ...lead, place: { cwd: "/acme-shop", repo_name: "acme-shop", branch: "main" } };
  const header = width => render("lead", width, true, { status })("claudex-head-lead");
  const narrow = header(620);
  assert.equal(narrow[0].attrs.max_h, 52);
  assert.equal(narrow[0].attrs.justify_center, undefined);
  assert.ok(labels(narrow).includes("acme-shop · main"));
  assert.ok(!labels(narrow).includes(lead.account.label));
  assert.ok(narrow.some(el => el.attrs.tooltip?.includes(lead.account.label)));
  assert.ok(labels(header(700)).includes(lead.account.label));
  const team = render("feed", 620, true, { status })("claudex-head-feed");
  assert.ok(!labels(team).includes("acme-shop · main"));
  assert.ok(labels(team).includes("1 · 1 working"));
});

test("limits stay dim below 70% in both compact and expanded form", () => {
  const status = { ...lead, limits: [{ ...five, percent: 69 }, { ...week, percent: 70 }] };
  const compact = render("lead", 320, true, { status })("claudex-head-lead");
  assert.equal(compact.find(el => el.kids.includes("5h 69%")).attrs.text_color, theme.dim);
  assert.match(compact.find(el => el.kids.includes("wk 70%")).attrs.text_color, /^#fa/);
  const expanded = render("lead", 900, true, { status })("claudex-head-lead");
  const fill = label => tree(expanded.find(el => el.kids.includes(label))).find(el => el.attrs.h_full).attrs.bg;
  assert.equal(fill("5h"), theme.dim);
  assert.match(fill("week"), /^#fa/);
});

test("dev title, state, slug, mode and progress have distinct space at 320px and on a wide screen", () => {
  for (const width of [320, 1000]) {
    const session = { engine: "gemini", engine_name: "Gemini" };
    const card = render("feed", width, true, { state: "blocked", session, progress: { pct: 30 } })("claudex-dev-t2");
    const body = card[0].kids[0];
    assert.equal(body.attrs.max_w, 640);
    assert.equal(body.kids.length, 2);
    assert.deepEqual(labels(tree(body.kids[0])), ["A long task title ".repeat(10)]);
    const info = tree(body.kids[1]);
    assert.deepEqual(labels(info), ["Needs lead", "task", "Gemini · yolo", "30%"]);
    assert.equal(info[1].attrs.flex_none, true);
    assert.equal(info[1].attrs.whitespace_nowrap, true);
    assert.ok(info.some(el => el.attrs.tooltip?.includes("Configured mode")));
    const full = render("feed", width, true, { state: "working" })("claudex-dev-t2");
    const working = full.find(el => el.kids.includes("working"));
    assert.equal(working.attrs.text_color, theme.ansi2);
    assert.equal(working.attrs.truncate, undefined);
  }
});
