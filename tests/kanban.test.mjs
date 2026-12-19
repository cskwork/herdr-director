// Exercise Tickets with the Files panel's real segment buttons and a fake Herdr host.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function load(name, result, imports = {}) {
  const source = readFileSync(new URL("../mods/claudex/" + name + ".js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "");
  return Function(...Object.keys(imports), source + "\nreturn " + result)(...Object.values(imports));
}

const { sortTickets, ticketColumns } = load("tickets", "({ sortTickets, ticketColumns })");
const today = "2026-12-19T10:00:00Z", earlier = "2026-12-18T10:00:00Z";
const ticket = (n, status, extra = {}) => ({ id: "T-" + n, title: "Task " + n, status,
  created_at: today, updated_at: today, assignee: "lead", ...extra });
const tickets = [
  ticket(1, "backlog", { assignee: "user" }),
  ticket(2, "todo"),
  ticket(3, "todo", { priority: "now", created_at: earlier, assignee: "dev", dev: "fix", paused_at: today }),
  ticket(4, "done"),
  ticket(10, "todo"),
  ticket(11, "todo", { created_at: earlier }),
  ticket(12, "review", { assignee: "user", priority: "now" }),
];
const ids = items => items.map(item => item.id);

test("NOW first, then open before done, newest creation and numeric ID first, without changing input", () => {
  const input = [...tickets, ticket(5, "done", { priority: "now" })];
  const sorted = sortTickets(Object.freeze(input));
  assert.deepEqual(ids(sorted), ["T-12", "T-3", "T-5", "T-10", "T-2", "T-1", "T-11", "T-4"]);
});

test("filtered columns keep status order, empty columns and the list's ticket order", () => {
  const sorted = sortTickets(tickets);
  const filters = { columns: ["done", "doing", "todo", "backlog"], owners: ["lead", "dev"] };
  const columns = ticketColumns(sorted, filters);
  assert.deepEqual([...columns.keys()], ["backlog", "todo", "doing", "done"]);
  assert.deepEqual(columns.get("backlog"), []);
  assert.deepEqual(columns.get("doing"), []);
  assert.deepEqual(ids(columns.get("todo")), ["T-3", "T-10", "T-2", "T-11"]);
  assert.deepEqual(ids(columns.get("done")), ["T-4"]);
  assert.deepEqual(ids(ticketColumns(sorted, { ...filters, onlyNow: true }).get("todo")), ["T-3"]);
  assert.deepEqual(ticketColumns(sorted, { ...filters, onlyNow: true, hidePaused: true }).get("todo"), []);
  assert.equal(ticketColumns(sorted, { ...filters, columns: [] }).size, 0);
});

function host() {
  const storage = new Map(), clicks = new Map(), labels = [], colors = [], scroll = [], commands = [], tasks = [];
  function element() {
    let id;
    const el = new Proxy({}, { get: (_, method) => (...args) => {
      if (method === "id") id = args[0];
      if (method === "when" && args[0]) args[1](el);
      if (method === "child" && typeof args[0] === "string") labels.push(args[0]);
      if (method === "bg") colors.push(args[0]);
      if (method === "on_click") clicks.set(id, args[0]);
      if (method === "overflow_x_scrollbar" || method === "overflow_y_scrollbar") scroll.push([id, method]);
      return el;
    } });
    return el;
  }
  const input = { new: ({ value }) => ({ value: () => value, focus() {}, on() {}, blur() {}, release() {} }) };
  const cx = { notify() {}, spawn(fn) { tasks.push(fn(cx)); }, focus_handle: () => ({ release() {} }) };
  const imports = {
    h_flex: element, v_flex: element, div: element, InputState: input, TextareaState: input,
    Input: { new: element }, Textarea: { new: element }, appHome: () => "/app",
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    async exec(cmd, args) {
      commands.push([cmd, ...args]);
      if (args[1] === "set" && h.saveError) return { code: 2, stderr: h.saveError };
      return { code: 0, stdout: JSON.stringify(args[1] === "board" ? { tickets: h.items } : {}) };
    },
  };
  const TicketsPart = load("tickets", "TicketsPart", imports);
  const seg = load("files", "FilesPart.prototype.seg", imports);
  const live = new Map([["cx-fix", { engine: "codex", state: "idle" }]]);
  const h = {
    labels, colors, scroll, commands, clicks, storage, items: tickets,
    async open(root = "/repo") {
      h.part = new TicketsPart(root);
      h.part.refresh(cx);
      await h.render();
    },
    async render() {
      while (tasks.length) await tasks.shift();
      labels.length = colors.length = scroll.length = 0;
      clicks.clear();
      h.part.render({}, seg, live);
    },
    async click(id) {
      assert.ok(clicks.has("cxt-" + id), id);
      clicks.get("cxt-" + id)({}, cx);
      await h.render();
    },
    cards() { return [...clicks.keys()].filter(k => k.startsWith("cxt-card-")).map(k => k.slice(9)); },
  };
  return h;
}

test("Board starts with four scrollable columns, counts, owner, badges and dev tint", async () => {
  const h = host();
  await h.open();
  assert.ok(h.clicks.has("cxt-T-1-edit"));
  assert.ok(!h.labels.includes("T-4"));
  await h.click("view-board");
  assert.deepEqual(h.scroll, [["cxt-board", "overflow_x_scrollbar"],
    ...["backlog", "todo", "doing", "review"].map(s => ["cxt-column-" + s, "overflow_y_scrollbar"])]);
  assert.deepEqual(h.cards(), ["T-1", "T-3", "T-10", "T-2", "T-11", "T-12"]);
  for (const label of ["Task 3", "NOW", "PAUSED", "fix", "idle"]) assert.ok(h.labels.includes(label), label);
  assert.equal(h.labels.filter(label => label === "You").length, 3); // filter and two cards
  assert.ok(h.colors.includes("#4E8DEB14"));
  assert.equal(h.labels[h.labels.lastIndexOf("todo") + 1], "4");
  await h.click("now");
  assert.equal(h.labels[h.labels.lastIndexOf("todo") + 1], "1");
  assert.equal(h.commands.length, 1, "filtering reuses the polling snapshot");
});

test("filters and view survive reload per project without changing the open count or list actions", async () => {
  const h = host();
  await h.open();
  for (const key of ["view-board", "columns-backlog", "columns-done", "owners-lead", "now", "paused"]) await h.click(key);
  await h.open("/other");
  assert.ok(h.clicks.has("cxt-T-1-edit"));
  await h.open();
  assert.deepEqual(h.cards(), ["T-12"]);
  assert.ok(h.labels.includes("6 open"));
  await h.click("paused");
  assert.deepEqual(h.cards(), ["T-3", "T-12"]);
  await h.click("now");
  assert.deepEqual(h.cards(), ["T-3", "T-12"]);
  await h.click("owners-lead");
  assert.deepEqual(h.cards(), ["T-3", "T-10", "T-2", "T-11", "T-12", "T-4"]);
  await h.click("view-list");
  await h.click("done");
  await h.open();
  assert.ok(h.clicks.has("cxt-T-1-edit"));
  assert.ok(h.clicks.has("cxt-T-4-close"));
  h.storage.set(h.part.viewKey, "{");
  await h.open();
  assert.ok(!h.labels.includes("T-4"));
});

test("a card opens the existing editor, offers backlog and saves a status-only change through the CLI", async () => {
  const h = host();
  await h.open();
  await h.click("view-board");
  await h.click("card-T-2");
  assert.ok(h.labels.includes("Edit T-2"));
  assert.ok(h.clicks.has("cxt-form-backlog"));
  await h.click("form-doing");
  h.items = tickets.map(t => t.id === "T-2" ? { ...t, status: "doing" } : t);
  await h.click("save");
  assert.deepEqual(h.commands[1], ["python3", "/app/mods/claudex/bin/claudex-ticket", "set", "T-2",
    "--root", "/repo", "--by", "user", "--json", "--status=doing", "--queue", "/app/data/claudex/ticket-queue.json"]);
  assert.equal(h.commands[2][2], "board");
  assert.deepEqual(h.cards(), ["T-1", "T-3", "T-10", "T-11", "T-2", "T-12"]);
});

test("the editor keeps the draft and reports a CLI that does not support backlog yet", async () => {
  const h = host();
  await h.open();
  await h.click("view-board");
  await h.click("card-T-2");
  await h.click("form-backlog");
  h.saveError = "Unsupported status";
  await h.click("save");
  assert.ok(h.commands[1].includes("--status=backlog"));
  assert.ok(h.labels.includes(h.saveError));
  assert.equal(h.part.form.status, "backlog");
  await h.click("cancel");
  assert.ok(h.cards().includes("T-2"));
});

test("an empty filter selection offers a way back after reload", async () => {
  const h = host();
  await h.open();
  await h.click("view-board");
  for (const owner of ["lead", "dev", "user"]) await h.click("owners-" + owner);
  await h.open();
  assert.ok(h.labels.includes("Select an assignee to show tickets."));
  assert.equal(h.labels[h.labels.lastIndexOf("todo") + 1], "0");
  for (const status of ["todo", "backlog", "doing", "review"]) await h.click("columns-" + status);
  await h.open();
  assert.ok(h.labels.includes("Select a status to show its column."));
  await h.click("columns-backlog");
  await h.click("owners-user");
  assert.deepEqual(h.cards(), ["T-1"]);
});

test("a pending close stays in the list while done is hidden on the board", async () => {
  const h = host();
  h.items = [ticket(1, "done", { notify_lead: "close", notify_queued: true })];
  await h.open();
  assert.ok(h.labels.includes("dispatching"));
  await h.click("view-board");
  assert.deepEqual(h.cards(), []);
  await h.click("columns-done");
  assert.deepEqual(h.cards(), ["T-1"]);
  assert.ok(h.labels.includes("dispatching"));
});
