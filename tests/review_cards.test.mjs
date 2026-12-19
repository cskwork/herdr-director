// Exercise Dev Team and Files together without a Herdr window or access to the user's project.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as terms from "../mods/claudex/terms.js";
import * as git from "../mods/claudex/gitstat.js";

function load(name, result, imports) {
  const source = readFileSync(new URL("../mods/claudex/" + name + ".js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export (default )?/gm, "");
  return Function(...Object.keys(imports), source + "\nreturn " + result)(...Object.values(imports));
}

const ticket = { id: "T-1", title: "Add overview", dev: "readme-overview", assignee: "dev",
  status: "review", created_at: "2026-01-01T00:00:00Z" };
const branch = "claudex/" + ticket.dev, path = "/repo/linked checkout";
const main = "worktree /repo\nbranch refs/heads/main\n\n";
const linked = "worktree " + path + "\nbranch refs/heads/" + branch + "\n";

function host() {
  const labels = [], clicks = new Map(), storage = new Map(), tasks = [], timers = [], shared = new Map();
  function element() {
    let id;
    const el = new Proxy({}, { get: (_, method) => (...args) => {
      if (method === "id") id = args[0];
      if (method === "when" && args[0]) args[1](el);
      if (method === "child" && typeof args[0] === "string") labels.push(args[0]);
      if (method === "on_click") clicks.set(id, args[0]);
      return el;
    } });
    return el;
  }
  const cx = {
    spawn(fn) { tasks.push(fn(cx)); }, notify() {},
    timer: { every(ms, fn) { timers.push({ ms, fn }); } },
  };
  const h = {
    terms: [], tickets: [{ ...ticket }], git: main + linked, commands: [], storage, shared,
    async drain() { while (tasks.length) await tasks.shift(); },
    async tick(ms) {
      for (const timer of timers) if (timer.ms === ms) timer.fn(cx);
      await h.drain();
    },
    render() {
      labels.length = 0;
      clicks.clear();
      h.feed.renderHead({});
      return labels.slice();
    },
    click(id = "claudex-review-T-1") { assert.ok(clicks.has(id), id); clicks.get(id)({}, cx); },
    async openFiles() {
      const files = new FilesPart(newView());
      files.watch = () => {};
      files.measure = async root => ({ root });
      files.init(cx);
      await h.drain();
      return files;
    },
  };
  const imports = {
    ...terms,
    View: class {}, div: element, h_flex: element, v_flex: element,
    props: () => ({ space: "s", folder: "/repo/sub", part: "head", slot: "feed" }),
    spaces: () => [{ id: "s", active: true, tabs: [{ id: "tab", active: true }] }],
    panes: () => [{ mod: "claudex", tab: "tab", pane: "bar" }], terminals: () => h.terms,
    window: () => ({ visible: true }), checking: () => false, appHome: () => "/app",
    shared: key => shared.get(key), setShared: (key, value) => shared.set(key, value),
    localStorage: { getItem: key => storage.get(key), setItem: (key, val) => storage.set(key, val) },
    async exec(cmd, args) {
      h.commands.push([cmd, ...args]);
      if (cmd === "env") return { code: 0, stdout: h.git };
      if (args[1] === "board" && !h.error) return { code: 0, stdout: JSON.stringify({ tickets: h.tickets }) };
      return { code: 1, stderr: "unreadable" };
    },
  };
  const tickets = load("tickets", "({ TicketsPart, ticketCommand })", imports);
  const FilesPart = load("files", "FilesPart", { ...imports, ...tickets, ...git });
  const { Claudex, live, devCounts } = load("main", "({ Claudex, live, devCounts })", { ...imports, FilesPart });
  const newView = () => Object.assign(new Claudex(), { spaceId: "s", project: "/repo", settingsError: true });
  h.main = newView();
  h.main.live = {};
  live.set("s", h.main.live);
  h.feed = newView();
  h.feed.loadSettings = async () => {};
  h.feed.init({}, cx);
  h.counts = () => devCounts(h.feed.devs(h.terms));
  return h;
}

test("a live card takes precedence until exit, then only live teammates count", async () => {
  const h = host();
  const dev = { address: "t1", state: "live", status: "working", name: "cx-short",
    labels: { "claudex.role": "dev", "claudex.project": "/repo", "claudex.slug": ticket.dev } };
  h.terms.push(dev, { ...dev, address: "t2", status: "blocked", labels: { ...dev.labels, "claudex.slug": "other" } });
  await h.tick(2000);
  assert.ok(!h.render().includes("in review"));
  h.click("claudex-dev-t1");
  assert.equal(h.shared.get("claudex.pick").terminal, "t1");
  dev.state = "exited";
  const labels = h.render();
  for (const text of [ticket.id, ticket.title, ticket.dev, branch, "in review", "1 · 0 working · 1 waiting"])
    assert.ok(labels.includes(text), text);
  assert.equal(h.counts(), "1 dev · 0 working · 1 waiting");
  h.terms = [];
  assert.ok(!h.render().includes("No dev running."));
  assert.equal(h.counts(), "0 devs · 0 working · 0 waiting");
});

test("hidden Files opens on the Git path, even if Tickets was saved and the feed is rebuilt", async () => {
  const h = host();
  h.main.setFilesWanted(false);
  h.storage.set("claudex.files.tab.s", "tickets");
  await h.tick(2000);
  assert.ok(h.render().includes("in review"));
  assert.deepEqual(h.commands[0].slice(2), ["board", "--root", "/repo/sub", "--done", "0"]);
  h.click();
  assert.equal(h.main.chosen([]), undefined);
  assert.ok(h.main.filesWanted());
  assert.equal(h.shared.has("claudex.pick"), false);
  await h.feed.close();
  const files = await h.openFiles();
  assert.equal(files.sel, path);
  assert.equal(files.showTickets, false);
  assert.equal(h.storage.get(files.tabKey), "files");
  assert.equal(JSON.parse(h.storage.get("claudex.files.view"))["/repo/sub"].sel, path);
});

test("open Files supplies the board without duplicate reads and switches from Tickets just once", async () => {
  const h = host(), files = await h.openFiles();
  assert.equal(files.sel, "/repo");
  h.commands.length = 0;
  await h.tick(2000);
  assert.deepEqual(h.commands, []);
  assert.ok(h.render().includes("in review"));
  files.showTickets = true;
  h.click();
  await h.tick(500);
  assert.equal(files.sel, path);
  assert.equal(files.showTickets, false);
  files.sel = "/repo";
  await h.tick(500);
  assert.equal(files.sel, "/repo");
  files.tickets.open = [];
  await h.tick(2000);
  assert.ok(h.render().includes("No dev running."));
});

test("a click in the Files view checks the branch again and never selects a reused path", async () => {
  const h = host(), files = await h.openFiles();
  await h.tick(2000);
  h.render();
  h.git = main + linked.replace(branch, "unrelated");
  h.click();
  await h.tick(500);
  assert.equal(files.sel, "/repo");
  await h.tick(2000);
  assert.ok(h.render().includes("No dev running."));
  await files.close();
  h.git = main + linked;
  await h.tick(2000);
  assert.ok(h.render().includes("in review"));
});

test("only review tickets with a checked-out dev branch survive refresh", async () => {
  const h = host();
  h.tickets.push({ ...ticket, id: "T-2", dev: null }, { ...ticket, id: "T-3", dev: "missing" });
  await h.tick(2000);
  assert.equal(h.render().filter(x => x === "in review").length, 1);
  for (const git of [main, main + linked + "prunable missing\n", main + linked.replace(branch, ticket.dev), linked]) {
    h.git = git;
    await h.tick(2000);
    assert.ok(h.render().includes("No dev running."));
  }
  h.git = main + linked;
  for (const status of ["todo", "doing", "done"]) {
    h.tickets = [{ ...ticket, status }];
    await h.tick(2000);
    assert.ok(h.render().includes("No dev running."));
  }
  h.tickets = [ticket];
  await h.tick(2000);
  assert.ok(h.render().includes("in review"));
  h.error = true;
  await h.tick(2000);
  assert.ok(h.render().includes("No dev running."));
});
