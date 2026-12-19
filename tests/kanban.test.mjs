// Exercise Tickets with the Files panel's real segment buttons and a fake Herdr host.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function load(name, result, imports = {}) {
  const source = readFileSync(new URL("../mods/claudex/" + name + ".js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "");
  return Function(...Object.keys(imports), source + "\nreturn " + result)(...Object.values(imports));
}

const { sortTickets, ticketColumns, ticketView, listTickets, formatMinutes, overEstimate, ticketProgress,
  commentRequired, commentError } = load("tickets", `({ sortTickets, ticketColumns, ticketView, listTickets,
    formatMinutes, overEstimate, ticketProgress, commentRequired, commentError })`);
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

test("durations keep zero spent, pad minutes and flag only time over a known estimate", () => {
  assert.deepEqual([undefined, null, 0, 1, 59, 60, 65, 125].map(formatMinutes),
    ["", "", "0m", "1m", "59m", "1h 00m", "1h 05m", "2h 05m"]);
  for (const [estimate_min, spent_min] of [[undefined, 14], [null, 14], [20, null], [20, 19], [20, 20]])
    assert.equal(overEstimate({ estimate_min, spent_min }), false);
  assert.equal(overEstimate({ estimate_min: 20, spent_min: 21 }), true);
});

test("only doing and blocked show numeric progress, including zero", () => {
  for (const status of ["doing", "blocked"]) {
    for (const progress of [0, 40, 100]) assert.equal(ticketProgress({ status, progress }), progress);
    for (const progress of ["40", undefined, null]) assert.equal(ticketProgress({ status, progress }), null);
  }
  for (const status of ["backlog", "todo", "review", "done", "canceled"])
    assert.equal(ticketProgress({ status, progress: 40 }), null);
});

test("only moving into blocked or canceled requires a fresh comment", () => {
  for (const target of ["blocked", "canceled"]) {
    assert.ok(commentRequired("doing", target));
    assert.ok(commentError("  \n ", "doing", target));
    assert.equal(commentError(" reason ", "doing", target), null);
    assert.equal(commentRequired(target, target), false);
    assert.equal(commentRequired(target, "todo"), false);
  }
  assert.ok(commentRequired("blocked", "canceled"));
  assert.equal(commentError("  " + "😀".repeat(4000)), null);
  assert.ok(commentError("a".repeat(4001)));
});

test("migrate saved columns once and keep canceled hidden independently of done", () => {
  assert.deepEqual(ticketView().columns, ["backlog", "todo", "doing", "blocked", "review"]);
  const legacy = ticketView({ board: true, columns: ["done", "review", "todo"], owners: ["dev"], onlyNow: true });
  assert.deepEqual(legacy.columns, ["todo", "blocked", "review", "done"]);
  assert.deepEqual(legacy.owners, ["dev"]);
  assert.ok(legacy.board && legacy.onlyNow);
  assert.deepEqual(ticketView({ ...legacy, columns: ["todo"] }).columns, ["todo"]);
  assert.deepEqual(ticketView({ ...legacy, columns: ["canceled", "done"] }).columns, ["done", "canceled"]);
});

test("List keeps pending cancellations until delivery, excluding unqueued events", () => {
  const items = sortTickets([ticket(1, "blocked"), ticket(2, "canceled"), ticket(3, "done"),
    ticket(4, "canceled", { notify_lead: "cancel", notify_queued: true }),
    ticket(5, "canceled", { notify_lead: "cancel", notify_queued: false })]);
  assert.deepEqual(ids(listTickets(items, false)), ["T-1", "T-4"]);
  assert.deepEqual(ids(listTickets(items, true)), ["T-1", "T-5", "T-4", "T-3", "T-2"]);
});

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
  const tips = [], styles = [], widths = [], dimmed = [];
  function element() {
    let id, color;
    const el = new Proxy({}, { get: (_, method) => (...args) => {
      if (method === "id") id = args[0];
      if (method === "when" && args[0]) args[1](el);
      if (method === "text_color") color = args[0];
      if (method === "tooltip") tips.push(args[0]);
      if (method === "opacity" && args[0] < 1) dimmed.push(id);
      if (method === "w") widths.push(args[0]);
      if (method === "child" && typeof args[0] === "string") {
        labels.push(args[0]);
        styles.push([args[0], color]);
      }
      if (method === "bg") colors.push(args[0]);
      if (method === "on_click") clicks.set(id, args[0]);
      if (method === "overflow_x_scrollbar" || method === "overflow_y_scrollbar") scroll.push([id, method]);
      return el;
    } });
    return el;
  }
  const cx = { notify() {}, spawn(fn) { tasks.push(fn(cx)); }, focus_handle: () => ({ release() {} }) };
  const input = { new: ({ value }) => {
    const handlers = {};
    return {
      value: () => value, on(event, handler) { handlers[event] = handler; },
      set_value(next) { value = next; handlers.change?.({}, cx); }, submit() { handlers.submit({}, cx); },
      set_step() {}, focus() {}, blur() {}, release() {},
    };
  } };
  const imports = {
    h_flex: element, v_flex: element, div: element, InputState: input, TextareaState: input,
    Input: { new: element }, NumberInput: { new: element }, Textarea: { new: element }, appHome: () => "/app",
    Date: class extends Date { static now() { return Date.parse(today) + 300000; } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    async exec(cmd, args) {
      commands.push([cmd, ...args]);
      if (args[1] !== "board" && h.saveError) return { code: 2, stderr: h.saveError };
      return { code: 0, stdout: JSON.stringify(args[1] === "board"
        ? { tickets: h.items, omitted_dependencies: h.omitted } : {}) };
    },
  };
  const TicketsPart = load("tickets", "TicketsPart", imports);
  const seg = load("files", "FilesPart.prototype.seg", imports);
  const live = new Map([["cx-fix", { engine: "codex", state: "idle", tint: "#4E8DEB" }]]);
  const h = {
    labels, colors, scroll, tips, styles, widths, dimmed, commands, clicks, storage, items: tickets,
    async open(root = "/repo") {
      h.part = new TicketsPart(root);
      h.part.refresh(cx);
      await h.render();
    },
    async render() {
      while (tasks.length) await tasks.shift();
      labels.length = colors.length = scroll.length = tips.length = styles.length = widths.length = dimmed.length = 0;
      clicks.clear();
      h.part.render({ ansi3: "warning", dim: "dim", accent: "accent" }, seg, live);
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

test("Board starts with five scrollable columns, counts, owner, badges and dev tint", async () => {
  const h = host();
  await h.open();
  assert.ok(h.clicks.has("cxt-T-1-edit"));
  assert.ok(!h.labels.includes("T-4"));
  await h.click("view-board");
  assert.deepEqual(h.scroll, [["cxt-board", "overflow_x_scrollbar"],
    ...["backlog", "todo", "doing", "blocked", "review"].map(s => ["cxt-column-" + s, "overflow_y_scrollbar"])]);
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
  for (const status of ["todo", "backlog", "doing", "blocked", "review"]) await h.click("columns-" + status);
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

const thread = [
  { by: "lead", at: earlier, text: "Check the build" },
  { by: "dev", at: today, text: "Missing key\nSee logs" },
];

test("List and Board share timing, progress, comment counts and a one-line reason", async () => {
  const h = host();
  h.items = [
    ticket(1, "blocked", { estimate_min: 20, spent_min: 65, progress: 40, progress_at: today, comments: thread }),
    ticket(2, "doing", { estimate_min: 20, spent_min: 14, progress: 0 }),
    ticket(3, "review", { spent_min: 0, progress: 90, comments: thread.slice(0, 1) }),
  ];
  await h.open();
  for (const board of [false, true]) {
    if (board) await h.click("view-board");
    for (const label of ["est 20m", "·", "40%", "0%", "0m", "💬 2", "💬 1", "Missing key"])
      assert.ok(h.labels.includes(label), label);
    assert.ok(!h.labels.includes("90%"));
    assert.ok(!h.labels.some(label => label.includes("See logs") || label.includes("Check the build")));
    assert.ok(h.tips.includes("Reported by the dev 5 min ago"));
    for (const [label, expected] of [["14m", "dim"], ["1h 05m", "warning"], ["blocked", "warning"], ["Missing key", "dim"]])
      assert.ok(h.styles.some(([s, color]) => s === label && color === expected), label);
    assert.equal(h.widths.includes("40%"), board);
    assert.equal(h.widths.includes("0%"), board);
    assert.equal(h.colors.includes("accent"), board);
  }
});

test("canceled tickets are closed and independently filterable on the board", async () => {
  const h = host();
  h.items = [ticket(1, "canceled", { comments: thread }), ticket(2, "blocked")];
  await h.open();
  assert.ok(h.labels.includes("1 open"));
  assert.ok(!h.labels.includes("T-1"));
  await h.click("done");
  assert.ok(h.labels.includes("Reopen"));
  assert.ok(h.labels.includes("Missing key"));
  assert.ok(!h.clicks.has("cxt-T-1-pause") && !h.clicks.has("cxt-T-1-force"));
  await h.click("view-board");
  assert.deepEqual(h.cards(), ["T-2"]);
  await h.click("columns-canceled");
  await h.click("columns-blocked");
  await h.open();
  assert.deepEqual(h.cards(), ["T-1"]);
  assert.ok(h.labels.includes("Missing key"));
  await h.click("view-list");
  await h.click("T-1-close");
  assert.ok(h.commands.at(-2).includes("--status=todo"));
});

test("List and Board show waits, including canceled dependencies beyond the closed ticket limit", async () => {
  const h = host();
  h.items = [
    ticket(1, "doing"), ticket(2, "done"),
    ticket(3, "todo", { depends_on: ["T-1"], waiting_on: ["T-1"] }),
    ticket(4, "todo", { depends_on: ["T-1", "T-2", "T-5"], waiting_on: ["T-1", "T-5"], priority: "now" }),
    ticket(6, "todo", { depends_on: ["T-2"], waiting_on: [] }),
  ];
  h.omitted = { "T-5": { title: "Discarded", status: "canceled" } };
  await h.open();
  for (const board of [false, true]) {
    if (board) await h.click("view-board");
    assert.ok(h.styles.some(([label, color]) => label === "waits T-1" && color === "dim"));
    assert.ok(h.styles.some(([label, color]) => label === "waits T-1 +1" && color === "warning"));
    assert.ok(h.tips.includes("T-1 · Task 1 (doing)\nT-2 · Task 2 (done)\nT-5 · Discarded (canceled)"));
    assert.ok(!h.labels.includes("waits T-2"));
  }
  assert.deepEqual(h.dimmed.filter(id => id?.startsWith("cxt-card")), ["cxt-card-T-4", "cxt-card-T-3"]);
  assert.ok(h.labels.includes("Hide waiting"));
  await h.click("waiting");
  assert.deepEqual(h.cards(), ["T-6", "T-1"]);
  await h.open();
  assert.deepEqual(h.cards(), ["T-6", "T-1"]);
  await h.click("view-list");
  assert.ok(h.labels.includes("waits T-1"));
});

test("Depends on sends edits to the CLI, keeps invalid drafts and clears with none", async () => {
  const h = host();
  h.items = [ticket(1, "todo"), ticket(2, "todo", { depends_on: ["T-1"], waiting_on: ["T-1"] })];
  await h.open();
  await h.click("new");
  assert.ok(h.labels.includes("Depends on"));
  h.part.form.title.set_value("Ship");
  h.part.form.dependsOn.set_value("T-1,T-2");
  await h.click("save");
  assert.equal(h.commands.at(-2)[2], "add");
  assert.ok(h.commands.at(-2).includes("--depends-on=T-1,T-2"));
  await h.click("T-2-edit");
  const form = h.part.form;
  assert.equal(form.dependsOn.value(), "T-1");
  form.dependsOn.set_value("T-2");
  h.saveError = "claudex-ticket: T-2 cannot depend on itself";
  await h.click("save");
  assert.ok(h.commands.at(-2).includes("--depends-on=T-2"));
  assert.ok(h.labels.includes("T-2 cannot depend on itself"));
  assert.equal(h.part.form.dependsOn.value(), "T-2");
  h.saveError = null;
  form.dependsOn.set_value("");
  await h.click("save");
  assert.ok(h.commands.at(-2).includes("--depends-on=none"));
  assert.equal(h.part.form, null);
});

test("estimate is optional, uses integer minutes on add and clears explicitly on set", async () => {
  const h = host();
  h.items = [ticket(1, "todo", { estimate_min: 20 })];
  await h.open();
  await h.click("new");
  assert.ok(h.labels.includes("Estimate (min)"));
  h.part.form.title.set_value("New job");
  for (const value of ["0", "-2", "1.5", "1e2"]) {
    h.part.form.estimate.set_value(value);
    await h.click("save");
    assert.equal(h.commands.length, 1);
    assert.match(h.part.saveError, /whole minutes/);
  }
  h.part.form.estimate.set_value("65");
  await h.click("save");
  const add = h.commands.at(-2);
  assert.equal(add[2], "add");
  assert.equal(add[add.indexOf("--estimate") + 1], "65");
  assert.deepEqual(add.slice(-2), ["--", "New job"]);
  await h.click("T-1-edit");
  assert.equal(h.part.form.estimate.value(), "20");
  h.part.form.estimate.set_value("");
  await h.click("save");
  assert.deepEqual(h.commands.at(-2).slice(-4), ["--estimate", "none", "--queue", "/app/data/claudex/ticket-queue.json"]);
});

test("a required reason gates both Save and Enter and goes with the status in one queued edit", async () => {
  for (const status of ["blocked", "canceled"]) {
    const h = host();
    h.items = [ticket(1, "doing", { comments: thread })];
    await h.open();
    await h.click("T-1-edit");
    await h.click("form-" + status);
    assert.ok(!h.clicks.has("cxt-save"));
    assert.ok(h.tips.some(tip => tip.includes("comment") && tip.includes(status)));
    h.part.form.comment.set_value(" \n ");
    h.part.form.title.submit();
    await h.render();
    assert.equal(h.commands.length, 1);
    assert.ok(!h.clicks.has("cxt-save"));
    h.part.form.comment.set_value(" --reason\nmore ");
    h.part.form.estimate.set_value("12");
    await h.render();
    await h.click("save");
    assert.deepEqual(h.commands[1].slice(2), ["set", "T-1", "--root", "/repo", "--by", "user", "--json",
      "--estimate", "12", "--comment=--reason\nmore", "--status=" + status, "--queue", "/app/data/claudex/ticket-queue.json"]);
    assert.equal(h.commands.length, 3);
    assert.equal(h.part.form, null);
  }
});

test("posting a standalone comment refreshes the thread and preserves other edits, including on retry", async () => {
  const h = host();
  const original = ticket(1, "blocked", { comments: thread });
  h.items = [original];
  await h.open();
  await h.click("T-1-edit");
  assert.ok(h.scroll.some(([id, method]) => id === "cxt-thread-T-1" && method === "overflow_y_scrollbar"));
  assert.ok(h.labels.includes("5 min ago"));
  assert.ok(!h.clicks.has("cxt-post"));
  const form = h.part.form;
  form.title.set_value("Local edit");
  form.comment.set_value("  --hello\nworld  ");
  await h.render();
  h.saveError = "Try again";
  await h.click("post");
  assert.ok(h.labels.includes(h.saveError));
  assert.equal(form.comment.value().trim(), "--hello\nworld");
  h.saveError = null;
  h.items = [{ ...original, comments: [...thread, { by: "user", at: today, text: "--hello\nworld" }] }];
  await h.click("post");
  assert.deepEqual(h.commands.at(-2).slice(2), ["comment", "T-1", "--root", "/repo", "--by", "user", "--json",
    "--queue", "/app/data/claudex/ticket-queue.json", "--", "--hello\nworld"]);
  assert.equal(h.part.form, form);
  assert.equal(form.comment.value(), "");
  assert.equal(form.title.value(), "Local edit");
  const start = h.labels.indexOf("Check the build") - 2;
  assert.deepEqual(h.labels.slice(start, start + 9), ["Lead", "1 d ago", "Check the build",
    "Dev", "5 min ago", "Missing key\nSee logs", "You", "5 min ago", "--hello\nworld"]);
  await h.click("save");
  assert.deepEqual(h.commands.at(-2).slice(-3), ["--title=Local edit", "--queue", "/app/data/claudex/ticket-queue.json"]);
});
