// Render the real lead, team and dev banners against a small GPUI tree recorder.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as terms from "../mods/claudex/terms.js";

const source = readFileSync(new URL("../mods/claudex/main.js", import.meta.url), "utf8")
  .replace(/^import .*$/gm, "").replace("export default class", "class");
const theme = { background: "#151515", ansi1: "#ff0000" };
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

function render(slot, width, stacked, { opened = false, status = lead, multi = false } = {}) {
  const h = { ...terms, View: class {}, div: element, h_flex: element, v_flex: element, svg: element,
    props: () => ({ slot, space: "s", folder: "/repo" }), spaces: () => [{ id: "s" }], panes: () => [],
    shared: () => stacked ? 64 : 32, setShared() {},
    terminals: () => [{ address: "t2", state: "live", cwd: "/repo", name: "cx-task",
      labels: { "claudex.role": "dev", "claudex.task": "A long task title ".repeat(10) } }] };
  const { Claudex, live } = vm.runInNewContext(source + "\n({ Claudex, live })", h);
  live.set("s", { batch: { lead: "t1", status: { t1: status, t2: dev }, profile: dev, account: "default" } });
  const view = Object.assign(new Claudex(), { ready: true, shownDev: () => opened ? "t2" : null,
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
