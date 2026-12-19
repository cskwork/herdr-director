// Tickets belong to the whole project, even when Files shows a linked worktree.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { exec, appHome, terminals } from "herdr";

const OWNERS = [["lead", "Lead"], ["dev", "Dev"], ["user", "You"]];
const STATUSES = ["backlog", "todo", "doing", "review", "done"];
const ENGINE_TINT = { claude: "#D97757", codex: "#4E8DEB" };
const POLL_MS = 2000;
const DEV_START_MS = 2 * 60 * 1000;
const WAIT_DEV = "Waiting for its dev to start";
const message = (e) => String(e?.message ?? e).slice(0, 200);
const norm = (p) => String(p || "").replace(/\/+$/, "");
const termState = (t) => (typeof t?.status === "string" ? t.status : t?.status?.state) || null;

function loadView(key) {
  let view;
  try { view = JSON.parse(localStorage.getItem(key)); } catch {}
  const owners = OWNERS.map(([key]) => key);
  return {
    board: view?.board === true, showDone: view?.showDone === true,
    columns: STATUSES.filter((s) => Array.isArray(view?.columns) ? view.columns.includes(s) : s !== "done"),
    owners: owners.filter((key) => !Array.isArray(view?.owners) || view.owners.includes(key)),
    onlyNow: view?.onlyNow === true, hidePaused: view?.hidePaused === true,
  };
}

export function sortTickets(items) {
  return [...items].sort((a, b) => Number(b.priority === "now") - Number(a.priority === "now")
    || Number(a.status === "done") - Number(b.status === "done")
    || b.created_at.localeCompare(a.created_at) || Number(b.id.slice(2)) - Number(a.id.slice(2)));
}

// Keep the list's order within each column, even after filtering. Empty columns keep their place.
export function ticketColumns(sorted, { columns, owners, onlyNow, hidePaused }) {
  const groups = new Map(STATUSES.filter((s) => columns.includes(s)).map((s) => [s, []]));
  for (const ticket of sorted) {
    if (!owners.includes(ticket.assignee) || (onlyNow && ticket.priority !== "now") || (hidePaused && ticket.paused_at)) continue;
    groups.get(ticket.status)?.push(ticket);
  }
  return groups;
}

// Every change goes through claudex-ticket, which holds the project's ticket lock for the lead and the view
// alike. By absolute path through python3, so neither PATH nor a lost +x bit matters.
export const ticketCli = () => `${appHome()}/mods/claudex/bin/claudex-ticket`;
// The user's own actions, outside any checkout: only these are ever sent to the lead.
export const ticketQueue = () => `${appHome()}/data/claudex/ticket-queue.json`;

export async function ticketCommand(args, run = exec) {
  const r = await run("python3", [ticketCli(), ...args], { timeout: 15000 });
  if (r?.code === 0) return r.stdout;
  const error = new Error((r?.stderr || r?.stdout || `claudex-ticket exited ${r?.code}`).replace(/claudex-ticket: /g, "").trim());
  error.code = r?.code;
  throw error;
}

// The CLI arguments for the user's change. A pause is queued only once its interrupt is settled.
export function saveArgs(root, id, changes, queue) {
  const by = ["--root", root, "--by", "user", "--json"];
  if (!id) return ["add", ...by, `--detail=${changes.detail ?? ""}`, "--assignee", changes.assignee, "--queue", queue,
    "--", changes.title];
  const args = ["set", id, ...by];
  for (const field of ["title", "detail", "status", "assignee"])
    if (changes[field] != null) args.push(`--${field}=${changes[field]}`);
  if (changes.priority === "now") args.push("--priority", "now");
  if (changes.paused != null) args.push("--paused", changes.paused ? "yes" : "no");
  if (changes.paused !== true) args.push("--queue", queue);
  return args;
}

const sameProject = (t, roots) => !t.labels?.["claudex.project"] || roots.map(norm).includes(norm(t.labels["claudex.project"]));

// The dev terminal of a ticket as the user sees it at the click: its address is what Pause may interrupt.
export function devTerminal(dev, root, list = terminals()) {
  if (!dev) return null;
  return list.find((t) => t.name === termName(dev) && t.state === "live" && t.labels?.["claudex.role"] === "dev"
    && sameProject(t, [root])) || null;
}

// After saving the pause, interrupt only the same terminal, still that ticket's dev, still working.
export async function interruptPaused(expected, dev, roots, { list = terminals, run = exec } = {}) {
  if (!dev || !expected) return "not-running";
  const now = list().find((t) => t.address === expected.address);
  if (!now || now.state !== "live") return "not-running";
  if (now.name !== termName(dev) || now.labels?.["claudex.role"] !== "dev" || !sameProject(now, roots)) return "unverified";
  if (termState(now) !== "working") return "not-working";
  const r = await run("hc", ["interrupt", now.address]).catch(() => null);
  return r?.code === 0 ? "interrupted" : "failed";
}

export async function saveTicket(root, id, changes, expected, deps = {}) {
  const run = deps.run || exec, queue = ticketQueue();
  const out = JSON.parse(await ticketCommand(saveArgs(root, id, changes, queue), run));
  if (changes.paused !== true || out?.notify?.kind !== "pause") return;
  const outcome = await interruptPaused(expected, out.dev, [root, out.root], { list: deps.list || terminals, run });
  try {
    await ticketCommand(["enqueue", id, "--root", root, "--kind", "pause", "--revision", String(out.notify.revision),
      "--outcome", outcome, "--queue", queue], run);
  } catch (e) {
    if (e.code !== 4) throw new Error(`${id} paused, but the lead could not be told: ${message(e)}`);
  }
  if (outcome === "failed") throw new Error(`${id} paused, but its dev could not be interrupted: it may still be working`);
  if (outcome === "unverified") throw new Error(`${id} paused; its dev's terminal changed, so nothing was interrupted`);
}

function age(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const minutes = Math.floor((Date.now() - d.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return `${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getMonth()]} ${d.getDate()}`;
}

// Match claudex-dev's terminal name, including its 32-character limit.
const termName = (dev) => `cx-${dev.replace(/^-+/, "").replace(/^cx-/, "")}`.slice(0, 32).replace(/-+$/, "");

const statusColor = (t, status) => status === "doing" ? t.accent : status === "review" ? t.ansi3 : t.dim;
const pill = (text, color) => div().flex_none().text_size(10.5).text_color(color)
  .px(5).rounded(5).border_1().border_color(color).child(text);
const nowBadge = (t) => div().flex_none().px(5).rounded(5).text_size(10.5)
  .font_semibold().bg(t.accent).text_color(t.accent_foreground).child("NOW");

function ownerLabel(t, { assignee, dev, status }, live) {
  const label = (text) => div().flex_1().min_w(0).truncate().text_color(t.dim).tooltip(text).child(text);
  const row = h_flex().flex_1().min_w(0).items_center().gap(4);
  if (!dev) return row;
  if (status === "done") return label(`by ${dev}`);
  if (assignee === "lead" || assignee === "user") return label(`started by ${dev}`);
  const terminal = live.get(termName(dev));
  let activity = "(stopped)";
  if (terminal) {
    const { engine, state } = terminal;
    activity = state === "working" ? "working" : state === "blocked" || state === "waiting" ? "waiting" : "idle";
    row.child(div().size(7).flex_none().rounded_full().bg(ENGINE_TINT[engine] || t.accent)
      .when(state === "working", (el) => el.loop("opacity", { from: 0.4, to: 1, period: 1200 })));
  }
  return row.child(div().min_w(0).truncate().text_color(terminal ? t.foreground : t.dim).tooltip(dev).child(dev))
    .child(div().flex_none().child(activity));
}

// A pending notification the user did not make in this Herdr (it came with the project files): never sent.
export const notSent = (ticket) => Boolean(ticket.notify_lead) && ticket.notify_queued === false;

const missingDev = (ticket, live) => ticket.status === "doing" && ticket.assignee === "dev"
  && !ticket.paused_at && ticket.dev && !live.has(termName(ticket.dev));

export function dispatching(ticket, live) {
  const queued = ticket.notify_lead && !notSent(ticket);
  if (ticket.status === "done") return queued && ticket.notify_lead === "close" ? "Waiting for the lead to wrap it up" : null;
  if (ticket.paused_at) return null;
  if (queued && ["new", "now", "reopen"].includes(ticket.notify_lead)) return "Waiting for the lead to pick it up";
  if (missingDev(ticket, live)) {
    const elapsed = Date.now() - Date.parse(ticket.updated_at);
    if (elapsed >= 0 && elapsed < DEV_START_MS) return WAIT_DEV;
  }
  return null;
}

export class TicketsPart {
  constructor(root) {
    this.root = root;
    this.path = `${root}/.claudex/tickets.json`;
    this.viewKey = `claudex.tickets.view.${root}`;
    this.view = loadView(this.viewKey);
  }

  setView(changes, cx) {
    Object.assign(this.view, changes);
    localStorage.setItem(this.viewKey, JSON.stringify(this.view));
    cx.notify();
  }

  poll(cx) {
    const now = Date.now();
    // Files polls every 500 ms, but an unchanged board and dev list don't trigger a render.
    if (now >= this.nextDevDeadline) {
      this.nextDevDeadline = Infinity;
      cx.notify();
    }
    if (!this.reading && !this.saving && (this.lastAt == null || now - this.lastAt >= POLL_MS)) this.refresh(cx);
  }

  refresh(cx) {
    if (this.reading || this.saving) { this.lastAt = null; return; }
    this.reading = true; this.lastAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        // Through the CLI: the whole store is read there, the view gets a bounded board.
        const text = await ticketCommand(["board", "--root", this.root, "--queue", ticketQueue()]);
        if (this.lastAt == null) return; // a save finished while this read was in flight
        if (text !== this.text || this.error) {
          const board = JSON.parse(text), items = board?.tickets;
          if (!Array.isArray(items) || items.some((t) => !/^T-\d+$/.test(t?.id) || typeof t.title !== "string"
            || typeof t.created_at !== "string" || !STATUSES.includes(t.status) || !OWNERS.some(([k]) => k === t.assignee)))
            throw new Error("invalid ticket list");
          if (board.path) this.path = board.path;
          this.omitted = board.omitted_done || 0;
          this.items = sortTickets(items);
          this.open = this.items.filter((item) => item.status !== "done");
          this.text = text; this.error = null;
          cx.notify();
        }
      } catch (e) {
        const error = `Cannot read tickets.json: ${message(e)}`;
        if (this.error !== error) { this.error = error; cx.notify(); }
      } finally {
        this.reading = false;
      }
    });
  }

  startForm(ticket, cx) {
    if (this.saving || this.form) return;
    this.saveError = null;
    const form = this.form = {
      ticket, assignee: "dev", status: ticket?.status, focus: cx.focus_handle(),
      title: InputState.new({ placeholder: "Title (required)", value: ticket?.title ?? "" }),
      detail: TextareaState.new({ placeholder: "Detail (optional)", value: ticket?.detail ?? "", rows: 3 }),
    };
    form.title.on("submit", (_e, cx) => this.submit(cx));
    form.title.focus();
    cx.notify();
  }

  blurForm() {
    this.form?.title.blur();
    this.form?.detail.blur();
  }

  closeForm() {
    if (!this.form) return;
    this.blurForm();
    this.form.title.release();
    this.form.detail.release();
    this.form.focus.release();
    this.form = null;
    this.saveError = null;
  }

  submit(cx) {
    if (this.saving || !this.form) return;
    const { ticket, status, assignee } = this.form;
    const title = this.form.title.value(), detail = this.form.detail.value();
    if (!title.trim()) {
      this.saveError = "Title is required";
      this.form.title.focus(); cx.notify(); return;
    }
    if (!ticket) return this.save(null, { title, detail, assignee }, cx);
    const changes = {};
    if (title !== ticket.title) changes.title = title.trim();
    if (detail !== (ticket.detail ?? "")) changes.detail = detail;
    if (status !== ticket.status) changes.status = status;
    if (!Object.keys(changes).length) { this.closeForm(); cx.notify(); return; }
    this.save(ticket.id, changes, cx);
  }

  save(id, changes, cx, expected) {
    if (this.saving) return;
    this.saving = id || "new"; this.saveError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await saveTicket(this.root, id, changes, expected);
        this.closeForm();
      } catch (e) { this.saveError = message(e); }
      finally {
        this.saving = null;
        this.refresh(cx);
        cx.notify();
      }
    });
  }

  editor(t, seg) {
    const form = this.form, id = form.ticket?.id;
    const cancel = (cx) => { this.closeForm(); cx.notify(); };
    const field = (name, input, height) => div().id(`cxt-${name}`).h(height).px(7).flex_none().flex().items_center()
      .rounded(5).border_1().border_color(t.input).bg(t.background).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(input.h_full().w_full().text_size(12.5).text_color(t.foreground));
    const choices = id ? STATUSES.map((key) => [key, key]) : OWNERS;
    const key = id ? "status" : "assignee";
    return v_flex().id("cxt-form").track_focus(form.focus).flex_none().px(10).py(7).gap(6).bg(t.chrome)
      .border_b_1().border_color(t.border)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); cancel(cx); } })
      .child(h_flex().items_center().gap(4)
        .child(div().flex_1().text_size(11.5).child(id ? `Edit ${id}` : "New ticket"))
        .child(seg(t, "cxt-cancel", "Cancel", false, "Cancel (Esc)", cancel))
        .child(seg(t, "cxt-save", "Save", true, "Save (Enter in title)", (cx) => this.submit(cx))))
      .child(field("title", Input.new(form.title), 26))
      .child(field("detail", Textarea.new(form.detail), 58))
      .child(h_flex().flex_wrap().gap(4).items_center()
        .child(div().text_size(11).text_color(t.dim).child(id ? "Status" : "Assign to"))
        .children(choices.map(([value, label]) => seg(t, `cxt-form-${value}`, label, form[key] === value,
          null, (cx) => { form[key] = value; cx.notify(); }))));
  }

  activityBadge(t, ticket, live) {
    const waiting = dispatching(ticket, live);
    if (waiting) {
      if (waiting === WAIT_DEV) this.nextDevDeadline = Math.min(this.nextDevDeadline, Date.parse(ticket.updated_at) + DEV_START_MS);
      return div().flex_none().text_size(11).text_color(t.ansi3)
        .tooltip(waiting).loop("opacity", { from: 0.3, to: 1, period: 900 }).child("dispatching");
    } else if (missingDev(ticket, live)) {
      return pill("dev stopped", t.dim)
        .tooltip("Its dev is not running. Ask the lead, or move the ticket to review or todo.");
    } else if (notSent(ticket) && ticket.status !== "done") {
      return div().flex_none().text_size(11).text_color(t.dim)
        .tooltip("This request came with the project files, not from you in this Herdr: it is not sent to the lead")
        .child("not sent");
    }
    return null;
  }

  row(t, ticket, seg, live) {
    const { id, status, title, detail, updated_at } = ticket;
    const paused = Boolean(ticket.paused_at);
    const badge = this.activityBadge(t, ticket, live);
    const updated = div().text_size(11).text_color(t.dim).tooltip(`Updated ${updated_at}`)
      .child(this.saving === id ? "Saving…" : age(updated_at));
    return v_flex().flex_none().px(10).py(7).gap(5).border_b_1().border_color(t.border)
      .child(h_flex().items_center().gap(6).tooltip(detail ? `${title}\n${detail}` : title)
        .when(ticket.priority === "now", (el) => el.child(nowBadge(t)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(id))
        .child(div().flex_1().min_w(0).truncate().when(paused || status === "done", (el) => el.text_color(t.dim))
          .when(status === "done", (el) => el.line_through()).child(title))
        .child(pill(status, statusColor(t, status))).when(paused, (el) => el.child(pill("paused", t.ansi3))))
      .child(h_flex().items_center().gap(4).text_size(11).text_color(t.dim)
        .when(Boolean(this.form) && ticket.assignee !== "lead", (el) => el.child(OWNERS.find(([key]) => key === ticket.assignee)[1]))
        .when(!this.form, (el) => el.children(OWNERS.map(([key, label]) => seg(t, `cxt-${id}-${key}`, label, ticket.assignee === key,
          `Assign ${id} to ${label}`, (cx) => { if (ticket.assignee !== key) this.save(id, { assignee: key }, cx); }))))
        .child(ownerLabel(t, ticket, live))
        .when(Boolean(this.form), (el) => el.child(updated)))
      .when(!this.form, (el) => el.child(h_flex().items_center().gap(4).flex_wrap()
        .child(seg(t, `cxt-${id}-edit`, "Edit", false, `Edit ${id}`, (cx) => this.startForm(ticket, cx)))
        .when(status !== "done", (bar) => bar.child(seg(t, `cxt-${id}-pause`, paused ? "Resume" : "Pause", false,
          paused ? `Resume ${id}: the lead continues it` : `Pause ${id}: interrupts its dev, the lead leaves it alone`,
          (cx) => this.save(id, { paused: !paused }, cx, paused ? null : devTerminal(ticket.dev, this.root)))))
        .child(seg(t, `cxt-${id}-close`, status === "done" ? "Reopen" : "Close", false, null,
          (cx) => this.save(id, { status: status === "done" ? "todo" : "done" }, cx)))
        .when(status !== "done", (bar) => bar.child(seg(t, `cxt-${id}-force`, "Force now", false,
          "Ask the lead to do this first", (cx) => this.save(id, { priority: "now" }, cx))))
        .child(div().flex_1()).when(Boolean(badge), (bar) => bar.child(badge.self_center())).child(updated)))
      .when(Boolean(this.form && badge), (el) => el.child(h_flex().child(div().flex_1()).child(badge)));
  }

  filters(t, seg, doneTip) {
    const view = this.view;
    const choice = (field, key, label, tip) => {
      const selected = view[field], on = selected.includes(key);
      return seg(t, `cxt-${field}-${key}`, label, on, tip, (cx) => this.setView({
        [field]: on ? selected.filter((item) => item !== key) : [...selected, key],
      }, cx));
    };
    const line = () => h_flex().flex_wrap().gap(4).items_center();
    return v_flex().flex_none().px(8).py(5).gap(4).border_b_1().border_color(t.border)
      .child(line().children(STATUSES.map((s) => choice("columns", s, s, s === "done" ? doneTip : `Show or hide the ${s} column`))))
      .child(line().children(OWNERS.map(([key, label]) => choice("owners", key, label, `Include tickets assigned to ${label}`)))
        .child(seg(t, "cxt-now", "Only NOW", view.onlyNow, "Show only priority tickets",
          (cx) => this.setView({ onlyNow: !view.onlyNow }, cx)))
        .child(seg(t, "cxt-paused", "Hide paused", view.hidePaused, "Exclude paused tickets",
          (cx) => this.setView({ hidePaused: !view.hidePaused }, cx))));
  }

  card(t, ticket, live) {
    const { id, title, detail, dev, status, assignee } = ticket;
    const tint = dev && ENGINE_TINT[live.get(termName(dev))?.engine];
    const badge = this.activityBadge(t, ticket, live);
    return v_flex().id(`cxt-card-${id}`).flex_none().p(7).gap(4).rounded(6).border_1()
      .border_color(this.form?.ticket?.id === id ? t.accent : t.border).bg(tint ? tint + "14" : t.chrome)
      .tooltip(detail ? `${title}\n${detail}` : title)
      .when(!this.form && !this.saving, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.startForm(ticket, cx)))
      .child(h_flex().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(id))
        .when(ticket.priority === "now", (el) => el.child(nowBadge(t)))
        .when(Boolean(ticket.paused_at), (el) => el.child(pill("PAUSED", t.ansi3))))
      .child(div().font_semibold().overflow_hidden().when(Boolean(ticket.paused_at) || status === "done", (el) => el.text_color(t.dim))
        .when(status === "done", (el) => el.line_through()).child(title))
      .child(h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_none().child(OWNERS.find(([key]) => key === assignee)[1]))
        .child(ownerLabel(t, ticket, live)))
      .when(Boolean(badge), (el) => el.child(badge.self_start()));
  }

  board(t, live) {
    const groups = ticketColumns(this.items, this.view);
    if (!groups.size) return div().p(10).text_color(t.dim).child("Select a status to show its column.");
    const board = h_flex().id("cxt-board").flex_1().min_h(0).min_w(0).items_stretch().overflow_x_scrollbar();
    for (const [status, tickets] of groups) {
      board.child(v_flex().w(210).flex_none().min_h(0).border_r_1().border_color(t.border)
        .child(h_flex().h(28).px(8).flex_none().items_center().text_size(11.5)
          .child(div().flex_1().font_semibold().text_color(statusColor(t, status)).child(status))
          .child(div().text_color(t.dim).child(String(tickets.length))))
        .child(v_flex().id(`cxt-column-${status}`).flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(10).gap(6)
          .children(tickets.map((ticket) => this.card(t, ticket, live)))));
    }
    if ([...groups.values()].some((items) => items.length)) return board;
    const hint = !this.items.length ? "No tickets yet." : !this.view.owners.length
      ? "Select an assignee to show tickets." : "No tickets match these filters.";
    return v_flex().flex_1().min_h(0).min_w(0)
      .child(div().flex_none().px(8).py(5).text_size(11.5).text_color(t.dim).child(hint)).child(board);
  }

  render(t, seg, live) {
    this.nextDevDeadline = Infinity;
    const list = () => v_flex().id("cxt-list").flex_1().min_h(0).overflow_y_scrollbar();
    const note = (text, color) => div().p(10).text_size(12).text_color(color || t.dim).child(text);
    const panel = v_flex().flex_1().min_h(0).min_w(0);
    if (this.form) panel.child(this.saving ? note("Saving…") : this.editor(t, seg));
    if (this.saveError) panel.child(note(this.saveError, t.ansi1));
    if (this.error) return panel.child(list().child(note(this.error, t.ansi1)));
    if (!this.items) return panel.child(list().child(note("Loading tickets…")));
    const { board, showDone } = this.view;
    const doneTip = this.omitted
      ? `Include completed tickets (the ${this.omitted} oldest are not shown: claudex-ticket list --all)` : "Include completed tickets";
    if (!this.form) panel.child(h_flex().flex_none().flex_wrap().px(8).py(5).gap(4).items_center().border_b_1().border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).tooltip(this.path).child(`${this.open.length} open`))
      .child(seg(t, "cxt-view-list", "List", !board, "Show ticket list", (cx) => this.setView({ board: false }, cx)))
      .child(seg(t, "cxt-view-board", "Board", board, "Group tickets by status", (cx) => this.setView({ board: true }, cx)))
      .when(!board, (el) => el.child(seg(t, "cxt-done", "Done", showDone, doneTip,
        (cx) => this.setView({ showDone: !showDone }, cx))))
      .child(seg(t, "cxt-new", "+ New", false, "Add a ticket", (cx) => this.startForm(null, cx))));
    if (board) {
      if (!this.form) panel.child(this.filters(t, seg, doneTip));
      return panel.child(this.board(t, live));
    }
    // A ticket just closed stays listed until the lead has picked up its wrap-up.
    const shown = showDone ? this.items
      : this.items.filter((item) => item.status !== "done" || (item.notify_lead === "close" && !notSent(item)));
    return panel.child(list().children(shown.map((item) => this.row(t, item, seg, live)))
      .when(!shown.length && !this.form, (el) => el.child(note(this.items.length
        ? "No open tickets. Select Done to see completed tickets." : "No tickets yet."))));
  }
}
