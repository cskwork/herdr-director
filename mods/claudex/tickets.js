// Tickets belong to the whole project, even when Files shows a linked worktree.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, NumberInput, Textarea, TextareaState } from "gpui-base";
import { exec, appHome, terminals } from "herdr";

const OWNERS = [["lead", "Lead"], ["dev", "Dev"], ["user", "You"]];
const STATUSES = ["backlog", "todo", "doing", "blocked", "review", "done", "canceled"];
const closed = (status) => status === "done" || status === "canceled";
const needsReason = (status) => status === "blocked" || status === "canceled";
const POLL_MS = 2000;
const DEV_START_MS = 2 * 60 * 1000;
const WAIT_DEV = "Waiting for its dev to start";
const message = (e) => String(e?.message ?? e).slice(0, 200);
const norm = (p) => String(p || "").replace(/\/+$/, "");
const termState = (t) => (typeof t?.status === "string" ? t.status : t?.status?.state) || null;

export function ticketView(view) {
  const owners = OWNERS.map(([key]) => key);
  // Old views stored only visible columns. Remember the migration even if both new columns are hidden.
  const selected = Array.isArray(view?.columns) ? view.columns : null;
  return {
    board: view?.board === true, showDone: view?.showDone === true,
    columnsVersion: 2,
    columns: STATUSES.filter((s) => selected
      ? selected.includes(s) || (s === "blocked" && !view.columnsVersion && !selected.includes("canceled"))
      : !closed(s)),
    owners: owners.filter((key) => !Array.isArray(view?.owners) || view.owners.includes(key)),
    onlyNow: view?.onlyNow === true, hidePaused: view?.hidePaused === true, hideWaiting: view?.hideWaiting === true,
  };
}

function loadView(key) {
  let view;
  try { view = JSON.parse(localStorage.getItem(key)); } catch {}
  return ticketView(view);
}

export function formatMinutes(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0) return "";
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export const overEstimate = ({ estimate_min, spent_min }) => estimate_min > 0 && spent_min > estimate_min;
export const commentRequired = (before, after) => before !== after && needsReason(after);
export function commentError(text, before, after) {
  const comment = text.trim();
  if (!comment && commentRequired(before, after)) return `Add a comment to mark this ticket ${after}`;
  if (Array.from(comment).length > 4000) return "Keep the comment to 4000 characters or fewer";
  return null;
}

export const ticketProgress = ({ status, progress }) =>
  (status === "doing" || status === "blocked") && Number.isFinite(progress) ? progress : null;

export function sortTickets(items) {
  return [...items].sort((a, b) => Number(b.priority === "now") - Number(a.priority === "now")
    || Number(closed(a.status)) - Number(closed(b.status))
    || b.created_at.localeCompare(a.created_at) || Number(b.id.slice(2)) - Number(a.id.slice(2)));
}

// Keep the list's order within each column, even after filtering. Empty columns keep their place.
export function ticketColumns(sorted, { columns, owners, onlyNow, hidePaused, hideWaiting }) {
  const groups = new Map(STATUSES.filter((s) => columns.includes(s)).map((s) => [s, []]));
  for (const ticket of sorted) {
    if (!owners.includes(ticket.assignee) || (onlyNow && ticket.priority !== "now")
      || (hidePaused && ticket.paused_at) || (hideWaiting && ticket.waiting_on?.length)) continue;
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
  if (changes.estimate_min !== undefined) by.push("--estimate", String(changes.estimate_min ?? "none"));
  if (changes.depends_on !== undefined) by.push(`--depends-on=${changes.depends_on || "none"}`);
  if (changes.comment) by.push(`--comment=${changes.comment}`);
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

function age(iso, relative = false) {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const minutes = Math.floor((Date.now() - d.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  if (relative) return `${Math.floor(minutes / 1440)} d ago`;
  return `${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getMonth()]} ${d.getDate()}`;
}

// Match claudex-dev's terminal name, including its 32-character limit.
const termName = (dev) => `cx-${dev.replace(/^-+/, "").replace(/^cx-/, "")}`.slice(0, 32).replace(/-+$/, "");

const statusColor = (t, status) => status === "doing" ? t.accent
  : status === "blocked" || status === "review" ? t.ansi3 : t.dim;
const pill = (text, color) => div().flex_none().text_size(10.5).text_color(color)
  .px(5).rounded(5).border_1().border_color(color).child(text);
const nowBadge = (t) => div().flex_none().px(5).rounded(5).text_size(10.5)
  .font_semibold().bg(t.accent).text_color(t.accent_foreground).child("NOW");

function commentPreview(t, ticket, el) {
  const comments = ticket.comments;
  if (!needsReason(ticket.status) || !comments?.length) return el;
  const line = comments[comments.length - 1].text.split(/[\r\n]/, 1)[0];
  return el.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(line));
}

function ticketFooter(t, ticket, el, card = false) {
  const estimate = formatMinutes(ticket.estimate_min), spent = formatMinutes(ticket.spent_min);
  const progress = ticketProgress(ticket), count = ticket.comments?.length || 0;
  if (!estimate && !spent && !count && progress == null) return el;
  const line = h_flex().items_center().gap(4).text_size(11)
    .when(Boolean(estimate), (row) => row.child(div().child(`est ${estimate}`)))
    .when(Boolean(estimate && spent), (row) => row.child(div().text_color(t.dim).child("·")))
    .when(Boolean(spent), (row) => row.child(div().text_color(overEstimate(ticket) ? t.ansi3 : t.dim)
      .tooltip("Time spent in doing").child(spent)))
    .child(div().flex_1())
    .when(count > 0, (row) => row.child(pill(`💬 ${count}`, t.dim).tooltip(count === 1 ? "1 comment" : `${count} comments`)));
  if (progress != null) {
    const when = age(ticket.progress_at, true);
    const tip = when ? `Reported by the dev ${when}` : "Reported by the dev";
    line.child(div().flex_none().text_color(t.accent).tooltip(tip).child(`${progress}%`));
    if (card) el.child(div().absolute().bottom(0).left(0).w_full().h(3).bg(t.selected).tooltip(tip)
      .child(div().h_full().w(`${progress}%`).bg(t.accent)));
  }
  return el.child(line);
}

function ownerLabel(t, { assignee, dev, status }, live) {
  const label = (text) => div().flex_1().min_w(0).truncate().text_color(t.dim).tooltip(text).child(text);
  const row = h_flex().flex_1().min_w(0).items_center().gap(4);
  if (!dev) return row;
  if (closed(status)) return label(`by ${dev}`);
  if (assignee === "lead" || assignee === "user") return label(`started by ${dev}`);
  const terminal = live.get(termName(dev));
  let activity = "(stopped)";
  if (terminal) {
    const { tint, state } = terminal;
    activity = state === "working" ? "working" : state === "blocked" || state === "waiting" ? "waiting" : "idle";
    row.child(div().size(7).flex_none().rounded_full().bg(tint || t.accent)
      .when(state === "working", (el) => el.loop("opacity", { from: 0.4, to: 1, period: 1200 })));
  }
  return row.child(div().min_w(0).truncate().text_color(terminal ? t.foreground : t.dim).tooltip(dev).child(dev))
    .child(div().flex_none().child(activity));
}

// A pending notification the user did not make in this Herdr (it came with the project files): never sent.
export const notSent = (ticket) => Boolean(ticket.notify_lead) && ticket.notify_queued === false;

const pendingClose = (ticket) => !notSent(ticket) && (ticket.status === "done" && ticket.notify_lead === "close"
  || ticket.status === "canceled" && ticket.notify_lead === "cancel");

export function listTickets(items, showDone) {
  // Keep a newly closed ticket visible until the lead picks up its wrap-up.
  return showDone ? items : items.filter((item) => !closed(item.status) || pendingClose(item));
}

const missingDev = (ticket, live) => ticket.status === "doing" && ticket.assignee === "dev"
  && !ticket.paused_at && ticket.dev && !live.has(termName(ticket.dev));

export function dispatching(ticket, live) {
  const queued = ticket.notify_lead && !notSent(ticket);
  if (closed(ticket.status)) return pendingClose(ticket) ? "Waiting for the lead to wrap it up" : null;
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
          this.byId = new Map(Object.entries(board.omitted_dependencies ?? {}));
          for (const ticket of items) this.byId.set(ticket.id, ticket);
          this.open = this.items.filter((item) => !closed(item.status));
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
      estimate: InputState.new({ placeholder: "None", value: String(ticket?.estimate_min ?? "") }),
      dependsOn: InputState.new({ placeholder: "T-12, T-13", value: ticket?.depends_on?.join(", ") ?? "" }),
      comment: TextareaState.new({ placeholder: "Comment", value: "", rows: 2 }),
    };
    form.estimate.set_step(1);
    form.comment.on("change", (_e, cx) => cx.notify());
    form.title.on("submit", (_e, cx) => this.submit(cx));
    form.title.focus();
    cx.notify();
  }

  blurForm() {
    this.form?.title.blur();
    this.form?.detail.blur();
    this.form?.estimate.blur();
    this.form?.dependsOn.blur();
    this.form?.comment.blur();
  }

  closeForm() {
    if (!this.form) return;
    this.blurForm();
    this.form.title.release();
    this.form.detail.release();
    this.form.estimate.release();
    this.form.dependsOn.release();
    this.form.comment.release();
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
    const raw = this.form.estimate.value().trim(), estimate = raw ? Number(raw) : null;
    if (raw && (!/^\d+$/.test(raw) || !Number.isSafeInteger(estimate) || estimate < 1)) {
      this.saveError = "Enter whole minutes (at least 1), or clear the estimate";
      this.form.estimate.focus(); cx.notify(); return;
    }
    const comment = this.form.comment.value().trim();
    if (commentError(comment, ticket?.status, status)) {
      this.form.comment.focus(); cx.notify(); return;
    }
    const changes = {};
    if (estimate !== (ticket?.estimate_min ?? null)) changes.estimate_min = estimate;
    const dependsOn = this.form.dependsOn.value().trim();
    if (dependsOn !== (ticket?.depends_on?.join(", ") ?? "")) changes.depends_on = dependsOn;
    if (comment) changes.comment = comment;
    if (!ticket) return this.save(null, { ...changes, title, detail, assignee }, cx);
    if (title !== ticket.title) changes.title = title.trim();
    if (detail !== (ticket.detail ?? "")) changes.detail = detail;
    if (status !== ticket.status) changes.status = status;
    if (!Object.keys(changes).length) { this.closeForm(); cx.notify(); return; }
    this.save(ticket.id, changes, cx);
  }

  save(id, changes, cx, expected) {
    this.write(id, cx, async () => {
      await saveTicket(this.root, id, changes, expected);
      this.closeForm();
    });
  }

  postComment(cx) {
    const form = this.form, id = form.ticket.id, text = form.comment.value().trim();
    if (!text || commentError(text) || commentRequired(form.ticket.status, form.status)) return;
    this.write(id, cx, async () => {
      await ticketCommand(["comment", id, "--root", this.root, "--by", "user", "--json", "--queue", ticketQueue(), "--", text]);
      if (this.form === form) form.comment.set_value("");
    });
  }

  write(id, cx, action) {
    if (this.saving) return;
    this.saving = id || "new"; this.saveError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try { await action(); }
      catch (e) { this.saveError = message(e); }
      finally {
        this.saving = null;
        this.refresh(cx);
        cx.notify();
      }
    });
  }

  editor(t, seg) {
    const form = this.form, id = form.ticket?.id;
    // Read the live thread without replacing the snapshot used to diff the user's edits.
    const comments = this.items?.find((item) => item.id === id)?.comments ?? form.ticket?.comments ?? [];
    const required = commentRequired(form.ticket?.status, form.status);
    const comment = form.comment.value().trim();
    const error = commentError(comment, form.ticket?.status, form.status);
    const disabled = (id, label, tip) => h_flex().id(id).h(20).px(7).flex_none().items_center().rounded(5)
      .border_1().border_color(t.border).text_size(11).text_color(t.dim).opacity(0.6).tooltip(tip).child(label);
    const step = (label) => h_flex().size(18).items_center().justify_center().text_color(t.dim)
      .rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).child(label);
    const cancel = (cx) => { this.closeForm(); cx.notify(); };
    const field = (name, input, height) => div().id(`cxt-${name}`).h(height).px(7).flex_none().flex().items_center()
      .rounded(5).border_1().border_color(t.input).bg(t.background).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(input.h_full().w_full().text_size(12.5).text_color(t.foreground));
    const choices = id ? STATUSES.map((key) => [key, key]) : OWNERS;
    const key = id ? "status" : "assignee";
    return v_flex().id("cxt-form").track_focus(form.focus).flex_none().max_h_full().overflow_y_scrollbar()
      .px(10).py(7).gap(6).bg(t.chrome)
      .border_b_1().border_color(t.border)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); cancel(cx); } })
      .child(h_flex().flex_none().items_center().gap(4)
        .child(div().flex_1().text_size(11.5).child(id ? `Edit ${id}` : "New ticket"))
        .child(seg(t, "cxt-cancel", "Cancel", false, "Cancel (Esc)", cancel))
        .child(error ? disabled("cxt-save", "Save", error)
          : seg(t, "cxt-save", "Save", true, "Save (Enter in title)", (cx) => this.submit(cx))))
      .child(field("title", Input.new(form.title), 26))
      .child(field("detail", Textarea.new(form.detail), 58))
      .child(h_flex().flex_none().items_center().gap(6)
        .child(div().text_size(11).text_color(t.dim).child("Estimate (min)"))
        .child(field("estimate", NumberInput.new(form.estimate)
          .decrement_button(step("−")).increment_button(step("+")), 24).w(122)))
      .child(h_flex().flex_none().items_center().gap(6)
        .child(div().text_size(11).text_color(t.dim).child("Depends on"))
        .child(div().flex_1().min_w(0).child(field("depends-on", Input.new(form.dependsOn), 24))))
      .when(Boolean(this.saveError), (el) => el.child(div().flex_none().text_size(12).text_color(t.ansi1).child(this.saveError)))
      .child(h_flex().flex_none().flex_wrap().gap(4).items_center()
        .child(div().text_size(11).text_color(t.dim).child(id ? "Status" : "Assign to"))
        .children(choices.map(([value, label]) => seg(t, `cxt-form-${value}`, label, form[key] === value,
          null, (cx) => { form[key] = value; cx.notify(); }))))
      .when(comments.length > 0, (el) => el.child(v_flex().id(`cxt-thread-${id}`).flex_none().max_h(132)
        .overflow_y_scrollbar().gap(5).text_size(11.5)
        .children(comments.map(({ by, at, text }) => v_flex().flex_none().gap(2)
          .child(h_flex().items_center().gap(5).text_size(11)
            .child(div().font_semibold().child(OWNERS.find(([key]) => key === by)[1]))
            .child(div().text_color(t.dim).tooltip(at).child(age(at, true))))
          .child(div().child(text))))))
      .child(h_flex().flex_none().items_center().gap(6)
        .child(div().flex_1().min_w(0).child(field("comment", Textarea.new(form.comment), 42)))
        .when(required, (el) => el.child(div().text_size(11).text_color(t.ansi3).child("Required")))
        .when(id && !required, (el) => el.child(!comment || error
          ? disabled("cxt-post", "Comment", error || "Type a comment first")
          : seg(t, "cxt-post", "Comment", false, "Post just this comment", (cx) => this.postComment(cx)))));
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
    } else if (notSent(ticket) && !closed(ticket.status)) {
      return div().flex_none().text_size(11).text_color(t.dim)
        .tooltip("This request came with the project files, not from you in this Herdr: it is not sent to the lead")
        .child("not sent");
    }
    return null;
  }

  waitingBadge(t, ticket) {
    const waiting = ticket.waiting_on;
    const canceled = waiting.some((id) => this.byId.get(id)?.status === "canceled");
    const tip = (ticket.depends_on ?? waiting).map((id) => {
      const dep = this.byId.get(id);
      return dep ? `${id} · ${dep.title} (${dep.status})` : `${id} (unknown)`;
    }).join("\n");
    const more = waiting.length > 1 ? ` +${waiting.length - 1}` : "";
    return pill(`waits ${waiting[0]}${more}`, canceled ? t.ansi3 : t.dim).self_start().tooltip(tip);
  }

  row(t, ticket, seg, live) {
    const { id, status, title, detail, updated_at } = ticket;
    const isClosed = closed(status);
    const paused = Boolean(ticket.paused_at);
    const badge = this.activityBadge(t, ticket, live);
    const updated = div().text_size(11).text_color(t.dim).tooltip(`Updated ${updated_at}`)
      .child(this.saving === id ? "Saving…" : age(updated_at));
    const row = v_flex().flex_none().px(10).py(7).gap(5).border_b_1().border_color(t.border)
      .child(h_flex().items_center().gap(6).tooltip(detail ? `${title}\n${detail}` : title)
        .when(ticket.priority === "now", (el) => el.child(nowBadge(t)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(id))
        .child(div().flex_1().min_w(0).truncate().when(paused || isClosed, (el) => el.text_color(t.dim))
          .when(isClosed, (el) => el.line_through()).child(title))
        .child(pill(status, statusColor(t, status))).when(paused, (el) => el.child(pill("paused", t.ansi3))))
      .when(Boolean(ticket.waiting_on?.length), (el) => el.child(this.waitingBadge(t, ticket)));
    commentPreview(t, ticket, row)
      .child(h_flex().items_center().gap(4).text_size(11).text_color(t.dim)
        .when(Boolean(this.form) && ticket.assignee !== "lead", (el) => el.child(OWNERS.find(([key]) => key === ticket.assignee)[1]))
        .when(!this.form, (el) => el.children(OWNERS.map(([key, label]) => seg(t, `cxt-${id}-${key}`, label, ticket.assignee === key,
          `Assign ${id} to ${label}`, (cx) => { if (ticket.assignee !== key) this.save(id, { assignee: key }, cx); }))))
        .child(ownerLabel(t, ticket, live))
        .when(Boolean(this.form), (el) => el.child(updated)))
      .when(!this.form, (el) => el.child(h_flex().items_center().gap(4).flex_wrap()
        .child(seg(t, `cxt-${id}-edit`, "Edit", false, `Edit ${id}`, (cx) => this.startForm(ticket, cx)))
        .when(!isClosed, (bar) => bar.child(seg(t, `cxt-${id}-pause`, paused ? "Resume" : "Pause", false,
          paused ? `Resume ${id}: the lead continues it` : `Pause ${id}: interrupts its dev, the lead leaves it alone`,
          (cx) => this.save(id, { paused: !paused }, cx, paused ? null : devTerminal(ticket.dev, this.root)))))
        .child(seg(t, `cxt-${id}-close`, isClosed ? "Reopen" : "Close", false, null,
          (cx) => this.save(id, { status: isClosed ? "todo" : "done" }, cx)))
        .when(!isClosed, (bar) => bar.child(seg(t, `cxt-${id}-force`, "Force now", false,
          "Ask the lead to do this first", (cx) => this.save(id, { priority: "now" }, cx))))
        .child(div().flex_1()).when(Boolean(badge), (bar) => bar.child(badge.self_center())).child(updated)))
      .when(Boolean(this.form && badge), (el) => el.child(h_flex().child(div().flex_1()).child(badge)));
    return ticketFooter(t, ticket, row);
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
          (cx) => this.setView({ hidePaused: !view.hidePaused }, cx)))
        .child(seg(t, "cxt-waiting", "Hide waiting", view.hideWaiting, "Exclude tickets waiting on dependencies",
          (cx) => this.setView({ hideWaiting: !view.hideWaiting }, cx))));
  }

  card(t, ticket, live) {
    const { id, title, detail, dev, status, assignee } = ticket;
    const tint = dev && /^#[0-9a-f]{6}$/i.test(live.get(termName(dev))?.tint || "") && live.get(termName(dev)).tint;
    const badge = this.activityBadge(t, ticket, live);
    const card = v_flex().id(`cxt-card-${id}`).relative().overflow_hidden().flex_none().p(7).gap(4).rounded(6).border_1()
      .border_color(this.form?.ticket?.id === id ? t.accent : t.border).bg(tint ? tint + "14" : t.chrome)
      .tooltip(detail ? `${title}\n${detail}` : title)
      .when(!this.form && !this.saving, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.startForm(ticket, cx)))
      .child(h_flex().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(id))
        .when(ticket.priority === "now", (el) => el.child(nowBadge(t)))
        .when(Boolean(ticket.paused_at), (el) => el.child(pill("PAUSED", t.ansi3))))
      .child(div().font_semibold().overflow_hidden().when(Boolean(ticket.paused_at) || closed(status), (el) => el.text_color(t.dim))
        .when(closed(status), (el) => el.line_through()).child(title))
      .when(Boolean(ticket.waiting_on?.length), (el) => el.opacity(0.8).child(this.waitingBadge(t, ticket)));
    commentPreview(t, ticket, card)
      .child(h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_none().child(OWNERS.find(([key]) => key === assignee)[1]))
        .child(ownerLabel(t, ticket, live)))
      .when(Boolean(badge), (el) => el.child(badge.self_start()));
    return ticketFooter(t, ticket, card, true);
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
    if (!this.form && this.saveError) panel.child(note(this.saveError, t.ansi1));
    if (this.error) return panel.child(list().child(note(this.error, t.ansi1)));
    if (!this.items) return panel.child(list().child(note("Loading tickets…")));
    const { board, showDone } = this.view;
    const doneLabel = board ? "Show or hide the done column" : "Include done and canceled tickets";
    const doneTip = this.omitted
      ? `${doneLabel} (${this.omitted} older tickets omitted: claudex-ticket list --all)` : doneLabel;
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
    const shown = listTickets(this.items, showDone);
    return panel.child(list().children(shown.map((item) => this.row(t, item, seg, live)))
      .when(!shown.length && !this.form, (el) => el.child(note(this.items.length
        ? "No open tickets. Select Done to see done and canceled tickets." : "No tickets yet."))));
  }
}
