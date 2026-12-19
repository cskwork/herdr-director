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

function render(slot, width, stacked, { opened = false, status = lead, multi = false, session = dev, state = "working", progress,
  engines = ["codex"], agents = null, profiles = { codex: { profile: dev, account: "default" } }, devRole = {}, devLabels = {} } = {}) {
  const h = { ...terms, View: class {}, TicketsPart: { devNumber: (n) => /^[1-9]\d*$/.test(String(n ?? "")) ? Number(n) : null }, div: element, h_flex: element, v_flex: element, svg: element,
    props: () => ({ slot, space: "s", folder: "/repo" }), spaces: () => [{ id: "s" }], panes: () => [],
    shared: () => stacked ? 64 : 32, setShared() {},
    terminals: () => [{ address: "t2", state: "live", cwd: "/repo", name: "cx-task", status: state,
      labels: { "claudex.role": "dev", "claudex.task": "A long task title ".repeat(10), ...devLabels } }] };
  const { Claudex, live, setPrograms } = vm.runInNewContext(source + "\n({ Claudex, live, setPrograms: (m) => { programs = m; } })", h);
  if (agents) setPrograms(new Map(agents.map(a => [a.key, a])));
  live.set("s", { batch: { lead: "t1", status: { t1: status, t2: session }, profiles }, review: { cards: { progress: { task: progress } } } });
  const view = Object.assign(new Claudex(), { ready: true, spaceId: "s", shownDev: () => opened ? "t2" : null,
    roles: () => ({ lead, dev: { engine: "codex", account: "default", mode: "yolo", multi_account: { enabled: multi }, engines,
      agents: { claude: { account: "/claude-b", mode: "safe" }, codex: { account: "default", mode: "yolo" } }, ...devRole } }) });
  const header = tree(view.renderHead(theme)).find(el => el.attrs.id === "claudex-head-" + slot);
  header.attrs.on_size_change({ width, height: stacked ? 64 : 32 }, { notify() {} });
  const nodes = tree(view.renderHead(theme));
  return Object.assign(id => tree(nodes.find(el => el.attrs.id === id)), { view });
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

// The Dev Team header: every allowed agent, the default first, with each full engine's usage beside its badge.
const catalog = [{ key: "claude", name: "Claude", installed: true }, { key: "codex", name: "Codex", installed: true },
  { key: "agy", name: "Antigravity", installed: false }, { key: "pi", name: "Pi", installed: true }];
const claudeProfile = { engine: "claude", account: { label: "b@example.org", dir: "/claude-b" }, limits: [five, week] };
const codexProfile = { ...dev, account: { label: "c@example.org", dir: "/codex-c" }, limits: [{ ...week, percent: 30 }] };
const team = (width, stacked, options = {}) => render("feed", width, stacked, { engines: ["agy", "pi", "claude", "codex"],
  agents: catalog, profiles: { codex: { profile: codexProfile, account: "default" }, claude: { profile: claudeProfile, account: "" } },
  ...options })("claudex-head-feed");
const badge = (header, name) => header.find(el => el.attrs.tooltip?.startsWith(`${name} · `) && el.attrs.font_semibold);

test("the team header shows every allowed agent, the default first, then the Settings order", () => {
  const header = team(1200, true);
  const names = header.filter(el => el.attrs.font_semibold && el.attrs.border_1).map(el => labels(tree(el))[0]);
  assert.deepEqual(names, ["Codex", "Claude", "Pi", "Antigravity"]);
  const codex = badge(header, "Codex");
  assert.match(codex.attrs.tooltip, /^Codex · Default for new devs\nRunning now: 1 dev \(A long task title A lon…\)\nAccount: c@example\.org \(\/codex-c\)\nModel: Default · Reasoning: Default\nMode: Full access\n\nPlan usage\nWeek ▓▓▓░{7} 30% used · resets .+\nPlenty left$/);
  assert.deepEqual(labels(tree(codex)), ["Codex", "1"]);
  assert.notEqual(codex.attrs.border_color, badge(header, "Claude").attrs.border_color);
  assert.match(badge(header, "Claude").attrs.tooltip,
    /^Claude · Allowed for new devs\nNo dev running on it\nAccount: b@example\.org \(\/claude-b\)\nModel: Default · Effort: Default\nMode: Default permissions\n/);
  const agy = badge(header, "Antigravity");
  assert.equal(agy.attrs.opacity, 0.45);
  assert.match(agy.attrs.tooltip, /Not installed/);
  assert.equal(badge(header, "Pi").attrs.opacity, undefined);
  assert.match(badge(header, "Pi").attrs.tooltip, /Configured mode: yolo/);
});

test("legacy settings allow the lead engine, and a dev on a removed agent still shows", () => {
  const legacy = team(1200, true, { engines: null, session: { engine: "pi" } });
  assert.deepEqual(legacy.filter(el => el.attrs.font_semibold && el.attrs.border_1).map(el => labels(tree(el))[0]),
    ["Codex", "Claude", "Pi"]);
  assert.match(badge(legacy, "Pi").attrs.tooltip, /^Pi · No longer allowed for new devs\nRunning now: 1 dev \(/);
  const off = team(1200, true, { engines: null, devRole: { lead_as_dev: false } });
  assert.deepEqual(off.filter(el => el.attrs.font_semibold && el.attrs.border_1).map(el => labels(tree(el))[0]), ["Codex"]);
});

// roles() keeps Claude's saved /claude-b, but without the lead on that account claudex-dev starts it on the default one.
test("each full engine shows its own limits and account, collapsing to badges when narrow", () => {
  const wide = team(1200, true);
  const text = labels(wide);
  for (const label of ["Devs", "1 · 1 working", "b@example.org", "c@example.org", "5h", "week"]) assert.ok(text.includes(label), label);
  assert.equal(text.filter(l => l === "week").length, 2);
  const compact = labels(team(700, true));
  for (const label of ["5h 13%", "wk 54%", "wk 30%", "b@example.org"]) assert.ok(compact.includes(label), label);
  const noAccounts = labels(team(440, true));
  assert.ok(noAccounts.includes("5h 13%") && !noAccounts.includes("b@example.org"));
  const weeks = labels(team(380, true));
  assert.ok(weeks.includes("wk 30%") && weeks.includes("wk 54%") && !weeks.includes("5h 13%"));
  const main = labels(team(340, true));
  assert.ok(main.includes("wk 30%") && !main.includes("wk 54%"));
  assert.ok(!labels(team(300, true)).some(l => /%$/.test(l)));
  for (const stacked of [true, false]) {
    const narrow = team(stacked ? 200 : 300, stacked);
    const shown = labels(narrow);
    assert.ok(shown.includes("Devs") && shown.includes("1 · 1 working") && shown.includes("⚙"));
    assert.ok(!shown.some(l => /%$/.test(l)));
    assert.match(badge(narrow, "Claude").attrs.tooltip, /\nPlan usage\n5h ▓░{9} 13% used · resets .+\nWeek ▓{5}░{5} 54% used · resets .+\nPlenty left$/);
    assert.match(badge(narrow, "Codex").attrs.tooltip, /\nWeek ▓▓▓░{7} 30% used/);
    assert.match(badge(narrow, "Pi").attrs.tooltip, /\nPlan usage\nBasic agent: no usage data$/);
  }
  const devs = narrow => narrow.find(el => el.kids.includes("Devs"));
  assert.equal(devs(team(120, false)).attrs.flex_none, true);
});

test("a profile for another account is ignored, multiple accounts keep the warning and hide usage", () => {
  const stale = labels(team(1200, true, { profiles: { claude: { profile: claudeProfile, account: "/other" } } }));
  assert.ok(!stale.includes("b@example.org") && !stale.includes("5h"));
  const multi = team(1200, true, { multi: true });
  const text = labels(multi);
  assert.ok(text.includes("⚠ MULTI") && text.includes("multi user"));
  assert.ok(badge(multi, "Codex") && badge(multi, "Claude"));
  assert.ok(!text.some(l => /%$|^week$|@/.test(l)));
});

test("usage words: levels at 75 and 90 %, ten-cell bars, 5h before week, rounded percentages", () => {
  assert.deepEqual([0, 74.9, 75, 89.9, 90, 100].map(terms.usageLevel), ["ok", "ok", "high", "high", "out", "out"]);
  assert.equal(terms.usageVerdict([{ label: "5h", percent: 20 }, { label: "week", percent: 76 }]), "Getting high");
  assert.equal(terms.usageVerdict([{ label: "week", percent: 91 }]), "Nearly out");
  assert.equal(terms.usageVerdict([{ label: "5h", percent: null }]), null);
  assert.equal(terms.usageBar(31), "▓▓▓░░░░░░░");
  assert.equal(terms.usageBar(0), "░".repeat(10));
  assert.equal(terms.usageBar(140), "▓".repeat(10));
  assert.deepEqual(terms.usageLimits([{ label: "week opus", percent: 3 }, week, { label: "day", percent: null }, five])
    .map(l => l.label), ["5h", "week", "week opus"]);
  assert.equal(terms.usageLine({ ...five, percent: 31.4 }), `5h ▓▓▓░░░░░░░ 31% used · resets ${terms.fmtReset(five.resets_at)}`);
  assert.equal(terms.usageLine({ label: "week", percent: 54, resets_at: null }), "Week ▓▓▓▓▓░░░░░ 54% used");
});

test("a badge tooltip names its devs, warns as usage climbs and says why usage is missing", () => {
  const high = { ...codexProfile, limits: [{ ...five, percent: 80 }, { ...week, percent: 40 }] };
  const tip = (options, name = "Codex") => badge(team(1200, true, options), name).attrs.tooltip;
  const codex = tip({ devLabels: { "claudex.number": "3" }, profiles: { codex: { profile: high, account: "default" } } });
  assert.match(codex, /\nRunning now: 1 dev \(Dev #3\)\n/);
  assert.match(codex, /\n5h ▓{8}░░ 80% used · resets .+\nWeek ▓{4}░{6} 40% used · resets .+\nGetting high$/);
  const out = { ...codexProfile, limits: [{ ...week, percent: 95 }] };
  assert.match(tip({ profiles: { codex: { profile: out, account: "default" } } }), /\nNearly out$/);
  assert.match(tip({ profiles: {} }), /\nAccount: default account\n[\s\S]*\nPlan usage\nNo usage report yet$/);
  assert.match(tip({ profiles: { codex: { profile: { ...codexProfile, limits: null }, account: "default" } } }),
    /\nPlan usage\nNo usage report yet for this account: it shows after its first session$/);
  assert.match(tip({ multi: true }), /\nPlan usage\nMultiple account devs: each dev's header shows its own usage$/);
  assert.ok(!tip({ multi: true }).includes("Account:"));
  assert.match(tip({}, "Claude"), /\nNo dev running on it\n/);
});

test("planUsage lists each polled account with usage once, then the lead's own account", () => {
  const usage = options => render("feed", 1200, true, options).view.planUsage();
  const leadAccount = { label: "lead@example.org", dir: "/claude-lead", default: true };
  const rows = usage({ status: { ...lead, account: leadAccount },
    profiles: { codex: { profile: codexProfile, account: "default" }, claude: { profile: claudeProfile, account: "" },
      pi: { profile: { engine: "pi", account: null, limits: null }, account: "" } } });
  assert.deepEqual(JSON.parse(JSON.stringify(rows)).map(r => [r.engine, r.account?.label, r.roles.join("+"), r.limits.map(l => l.label).join(",")]), [
    ["codex", "c@example.org", "devs", "week"], ["claude", "b@example.org", "devs", "5h,week"],
    ["claude", "lead@example.org", "lead", "5h,week"]]);
  assert.equal(rows[2].account.default, true);
  const shared = usage({ status: { ...lead, account: claudeProfile.account },
    profiles: { claude: { profile: claudeProfile, account: "" } } });
  assert.equal(JSON.stringify(shared.map(r => r.roles)), '[["devs","lead"]]');
  assert.equal(usage({ status: { ...lead, limits: null }, profiles: {} }).length, 0);
});
