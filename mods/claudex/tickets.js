/*
 * Keep one new TicketsPart(root, { layout: "board" }) per Board tab. Files uses
 * layout: "panel" (default). root is the project's absolute main checkout or local folder.
 * render(t, seg, live) returns the full tab or a flex child for Files. Pass the Director palette,
 * FilesPart.prototype.seg (t, id, text, selected, tooltip, action(cx)) and a Map of
 * live devs keyed by full slug from TicketsPart.liveDevs().
 * Call poll(cx) on mount and every 500 ms while visible (reads at most every 2 s).
 * Notify on dev changes, defer project switches during edits and closeForm() on teardown.
 */
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, NumberInput, Popup, ScrollHandle, Select, Textarea, TextareaState } from "gpui-base";
import { exec, appHome, props, settings, terminals } from "herdr";
import { openEditor } from "./editor.js";

const OWNERS = [["lead", "Lead"], ["dev", "Dev"], ["user", "You"]];
const STATUSES = ["backlog", "todo", "doing", "blocked", "review", "done", "canceled"];
const closed = (status) => status === "done" || status === "canceled";
const needsReason = (status) => status === "blocked" || status === "canceled";
const LIST_ORDER = { blocked: 0, review: 1, doing: 2, todo: 3, backlog: 4, done: 5, canceled: 5 };
const POLL_MS = 2000;
const DEV_START_MS = 2 * 60 * 1000;
const message = (e) => String(e?.message ?? e).slice(0, 200);
const norm = (p) => String(p || "").replace(/\/+$/, "");
const termState = (t) => (typeof t?.status === "string" ? t.status : t?.status?.state) || null;

export function ticketView(view) {
  const owners = OWNERS.map(([key]) => key);
  // Old views stored only visible columns. Remember the migration even if both new columns are hidden.
  const selected = Array.isArray(view?.columns) ? view.columns : null;
  return {
    boardView: ["list", "decisions"].includes(view?.boardView) ? view.boardView : "board",
    showDecisions: view?.showDecisions === true,
    // Older views saved "default" even when the user never chose a layout.
    widthVersion: 1,
    boardWidth: view?.widthVersion === 1 && view.boardWidth === "default" ? "default" : "auto",
    showDone: view?.showDone === true,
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
  if (!Number.isInteger(minutes) || minutes <= 0) return "";
  if (minutes < 60) return `${minutes}m`;
  const hours = `${Math.floor(minutes / 60)}h`;
  return minutes % 60 ? `${hours} ${String(minutes % 60).padStart(2, "0")}m` : hours;
}

export const overEstimate = ({ estimate_min, spent_min }) => estimate_min > 0 && spent_min > estimate_min;
export const commentRequired = (before, after) => before !== after && needsReason(after);
export function commentError(text, before, after) {
  const comment = text.trim();
  if (!comment && commentRequired(before, after)) return `Add a comment to mark this ticket ${after}`;
  if (Array.from(comment).length > 4000) return "Keep the comment to 4000 characters or fewer";
  return null;
}

// New has one description field. For blocked/canceled the CLI also needs it as the reason.
function formComment(form) {
  const text = form.comment ? form.comment.value() : needsReason(form.status) ? form.detail.value() : "";
  const error = commentError(text, form.ticket?.status, form.status);
  return { comment: text.trim(), error: form.ticket || !error ? error
    : `Enter a reason in Detail (1–4000 characters) to create a ${form.status} ticket` };
}

export const ticketProgress = ({ status, assignee, dev, dev_round = 1, progress, progress_by, progress_dev, progress_round }) =>
  (status === "doing" || status === "blocked") && assignee === "dev" && dev && dev === progress_dev
    && (progress_by === "dev" || progress_by === "lead") && progress_round === dev_round
    && Number.isFinite(progress) ? progress : null;

export function sortTickets(items) {
  return [...items].sort((a, b) => Number(b.priority === "now") - Number(a.priority === "now")
    || LIST_ORDER[a.status] - LIST_ORDER[b.status]
    || b.created_at.localeCompare(a.created_at) || Number(b.id.slice(2)) - Number(a.id.slice(2)));
}

// Count chip changes from the default board, where only closed columns are hidden.
function filterCount({ columns, owners, onlyNow, hidePaused, hideWaiting }) {
  return STATUSES.filter((s) => closed(s) ? columns.includes(s) : !columns.includes(s)).length
    + OWNERS.length - owners.length + [onlyNow, hidePaused, hideWaiting].filter(Boolean).length;
}

export function ticketColumns(sorted, view) {
  const { columns, owners, onlyNow, hidePaused, hideWaiting } = view;
  const groups = new Map(STATUSES.filter((s) => columns.includes(s)).map((s) => [s, []]));
  for (const ticket of sorted) {
    if (!owners.includes(ticket.assignee) || (onlyNow && ticket.priority !== "now")
      || (hidePaused && ticket.paused_at) || (hideWaiting && ticket.waiting_on?.length)) continue;
    groups.get(ticket.status)?.push(ticket);
  }
  if (filterCount(view)) {
    for (const [status, tickets] of groups) if (!tickets.length) groups.delete(status);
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
  if (id && changes.ifRevision) by.push("--if-revision", changes.ifRevision);
  if (changes.kind) by.push(`--kind=${changes.kind}`);
  if (changes.estimate_min !== undefined) by.push("--estimate", String(changes.estimate_min ?? "none"));
  if (changes.depends_on !== undefined) by.push(`--depends-on=${changes.depends_on || "none"}`);
  if (changes.comment) by.push(`--comment=${changes.comment}`);
  if (!id) {
    // The form always supplies its selection. Callers omitting status inherit the CLI default.
    if (changes.status != null) by.push(`--status=${changes.status}`);
    return ["add", ...by, `--detail=${changes.detail ?? ""}`, "--assignee", changes.assignee, "--queue", queue, "--", changes.title];
  }
  const args = ["set", id, ...by];
  if (changes.ci) {
    args.push(`--ci-revision=${changes.ci.revision}`);
    if (changes.ci.pr) args.push(`--ci-pr=${changes.ci.pr}`);
  }
  for (const field of ["title", "detail", "status", "assignee"])
    if (changes[field] != null) args.push(`--${field}=${changes[field]}`);
  if (changes.priority === "now") args.push("--priority", "now");
  if (changes.paused != null) args.push("--paused", changes.paused ? "yes" : "no");
  if (changes.paused !== true) args.push("--queue", queue);
  return args;
}

// The terminal name alone is never proof of a dev's identity.
function projectSlug(d, root) {
  const labels = d.labels;
  return d.state === "live" && !d.machine && d.address && !d.address.includes("/")
    && labels?.["claudex.role"] === "dev" && labels["claudex.project"] && norm(labels["claudex.project"]) === norm(root)
    && labels["claudex.task"] && labels["claudex.slug"];
}

// Snapshot the address and launch at the click, before the asynchronous save.
export function devTerminal(dev, root, list = terminals(), instance) {
  const match = TicketsPart.matchDev({ dev, dev_instance: instance }, TicketsPart.liveDevs(root, list));
  return match && match.name === `cx-${dev}` ? match : null;
}

// After saving the pause, interrupt only the same terminal, still that ticket's dev, still working.
export async function interruptPaused(expected, dev, roots, { list = terminals, run = exec } = {}) {
  if (!dev || !expected) return "not-running";
  const all = list(), now = all.find((t) => t.address === expected.address);
  if (!now || now.state !== "live") return "not-running";
  const root = roots[0], match = devTerminal(dev, root, all, expected.instance);
  if (!match || match.address !== expected.address || match.slug !== expected.slug
    || match.instance !== expected.instance || match.created !== expected.created
    || roots.some(r => r && norm(r) !== norm(root))) return "unverified";
  if (termState(now) !== "working") return "not-working";
  const r = await run("hc", ["interrupt", now.address]).catch(() => null);
  return r?.code === 0 ? "interrupted" : "failed";
}

export async function saveTicket(root, id, changes, expected, deps = {}) {
  const run = deps.run || exec, queue = ticketQueue();
  const out = JSON.parse(await ticketCommand(saveArgs(root, id, changes, queue), run));
  // The edit (including any comment) is committed even if the interrupt or enqueue fails.
  deps.onSaved?.(out);
  if (changes.paused !== true || out?.notify?.kind !== "pause") return;
  const outcome = out.dev_instance && expected && out.dev_instance !== expected.instance ? "unverified"
    : await interruptPaused(expected, out.dev, [root, out.root], { list: deps.list || terminals, run });
  try {
    await ticketCommand(["enqueue", id, "--root", root, "--kind", "pause", "--revision", String(out.notify.revision),
      "--outcome", outcome, "--queue", queue, ...(changes.comment ? [`--comment=${changes.comment}`] : [])], run);
  } catch (e) {
    if (e.code !== 4) throw new Error(`${id} paused, but the lead could not be told: ${message(e)}`);
  }
  if (outcome === "failed") throw new Error(`${id} paused, but its dev could not be interrupted: it may still be working`);
  if (outcome === "unverified") throw new Error(`${id} paused; its dev's terminal changed, so nothing was interrupted`);
}

function decisionDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const label = `${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month - 1]} ${day}`;
  return year === new Date().getFullYear() ? label : `${label}, ${year}`;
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

function watchLabel(watch) {
  if (watch.error) return "Event queue unavailable";
  const pending = `${watch.pending} pending event${watch.pending === 1 ? "" : "s"}`;
  const last = watch.last_woken ? " · lead woken " + age(watch.last_woken * 1000, true) : "";
  return (watch.enabled ? "" : "Wake off · ") + pending + last;
}

const statusColor = (t, status) => status === "doing" ? t.doing
  : status === "blocked" ? t.attention : status === "review" ? t.review : status === "done" ? t.working : t.dim;
const pill = (text, color) => div().flex_none().text_size(10.5).text_color(color)
  .px(5).rounded(5).border_1().border_color(color).child(text);
const nowBadge = (t) => div().flex_none().px(5).rounded(5).text_size(10.5)
  .font_semibold().bg(t.accent).text_color(t.accent_foreground).child("NOW");
const disabledButton = (t, id, label, tip) => h_flex().id(id).h(20).px(7).flex_none().items_center().rounded(5)
  .border_1().border_color(t.border).text_size(11).text_color(t.dim).opacity(0.6).tooltip(tip).child(label);

function commentPreview(t, ticket, el) {
  const comments = ticket.comments;
  if (!needsReason(ticket.status) || !comments?.length) return el;
  const line = comments[comments.length - 1].text.split(/[\r\n]/, 1)[0];
  return el.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(line));
}

function ticketDev(ticket, live, view) {
  const slug = ticket?.dev;
  const terminal = TicketsPart.matchDev(ticket, live);
  const number = TicketsPart.devNumber(terminal?.number) ?? TicketsPart.devNumber(ticket?.dev_number);
  const label = number ? `Dev #${number}` : null;
  const starting = slug && !terminal && view.starting(ticket);
  const state = terminal ? terminal.state || "unknown" : starting ? "starting" : "stopped";
  const displayLabel = !terminal && label ? `Last ${label}` : label;
  const working = state === "working", task = terminal?.task;
  const last = slug ? `${label || "Dev"} · ${slug} · ${state}` + (task && task !== slug ? `\n${task}` : "")
    : ticket?.status === "review" && ticket.assignee === "dev" ? `${label || "Dev"} · stopped` : label;
  const activity = ticket?.activity;
  let lead, stale, minutes;
  if (!working && activity?.by === "lead" && ["preparing", "reviewing", "integrating", "fixing"].includes(activity.phase)) {
    const at = Date.parse(activity.at);
    minutes = Math.floor((Date.now() - at) / 60000);
    if (minutes >= 0) {
      stale = minutes >= 30;
      lead = `Lead · ${activity.phase}${stale ? "?" : ""}`;
      // Activity does not change updated_at. Redraw at expiry and as the tooltip ages.
      view.nextDevDeadline = Math.min(view.nextDevDeadline, at + (stale ? minutes + 1 : 30) * 60000);
    }
  }
  const owner = OWNERS.find(([key]) => key === ticket?.assignee)?.[1];
  const now = working ? label || "Dev" : lead && !stale ? lead : "unknown";
  const tip = [`Owner: ${owner}`, `Now: ${now}`, stale && `${lead} · set ${minutes} min ago`,
    last && (terminal || !label ? `Last dev: ${last}` : `last: ${last}`)].filter(Boolean).join("\n");
  const mismatch = working && ticket.assignee !== "dev";
  const held = working && Boolean(ticket.paused_at || ticket.waiting_on?.length || ticket.status === "blocked");
  return { terminal, label, displayLabel, tip, owner, working, lead, stale, mismatch, held,
    dim: terminal ? state === "unknown" : Boolean(slug || label || ticket?.status === "review") };
}

function workWarnings(t, dev) {
  const warnings = [];
  if (dev.mismatch) warnings.push(pill(`Dev working on a ${dev.owner} ticket`, t.ansi3).tooltip(dev.tip));
  if (dev.held) warnings.push(pill("still working", t.ansi3)
    .tooltip("The dev is still working. The interrupt may have failed."));
  return warnings;
}

function progressTip(ticket, dev) {
  const when = age(ticket.progress_at, true);
  const reporter = ticket.progress_by === "lead" ? "Lead" : dev.label || "the dev";
  return `Reported by ${reporter}` + (when ? ` ${when}` : "");
}

const commentBadge = (t, count) => pill(`💬 ${count}`, t.dim).tooltip(count === 1 ? "1 comment" : `${count} comments`);
const leadDecision = d => d.status === "decided_by_lead" || d.status === "reverted";
const unreviewed = d => d.status === "decided_by_lead" && !d.acknowledged_at;

function flaggedBadge(t, ticket) {
  const flags = ticket.comments?.filter(c => c?.by === "lead" && typeof c.text === "string" && c.text.startsWith("Flagged:"));
  return flags?.length ? pill("Flagged", t.ansi3).tooltip(flags.map(c => c.text).join("\n")) : null;
}

function ticketFooter(t, ticket, el, dev) {
  const estimate = formatMinutes(ticket.estimate_min), spent = formatMinutes(ticket.spent_min);
  const progress = ticketProgress(ticket), count = ticket.comments?.length || 0;
  const line = h_flex().items_center().gap(4).text_size(11).flex_wrap()
    .child(ticketOwner(t, ticket.assignee, dev))
    .when(Boolean(estimate), (row) => row.child(div().child(`est ${estimate}`)))
    .when(Boolean(estimate && spent), (row) => row.child(div().text_color(t.dim).child("·")))
    .when(Boolean(spent), (row) => row.child(div().text_color(overEstimate(ticket) ? t.ansi3 : t.dim)
      .tooltip("Time in doing (excluding pauses)").child(spent)))
    .child(div().flex_1())
    .when(count > 0, (row) => row.child(commentBadge(t, count)));
  if (progress != null) {
    const tip = progressTip(ticket, dev);
    line.child(div().flex_none().font_family(t.type?.data).text_color(t.doing).tooltip(tip).child(`${progress}%`));
    el.child(div().absolute().bottom(0).left(0).w_full().h(3).bg(t.selected).tooltip(tip)
      .child(div().h_full().w(`${progress}%`).bg(t.doing)));
  }
  return el.child(line);
}

function ticketOwner(t, assignee, dev, showName = false, editor = false) {
  const { terminal, label, tip, owner, working, lead, stale, dim } = dev;
  const color = assignee === "user" ? t.ansi2 : assignee === "lead" ? t.ansi5
    : dim ? t.dim : terminal?.tint || t.accent;
  const row = h_flex().flex_none().items_center().gap(4).text_size(11).tooltip(tip);
  if (!editor && !(working && assignee === "dev")) {
    row.child(div().size(8).rounded_full().flex_none().bg(color));
    if (assignee === "dev" && label) row.child(dim ? div().text_color(t.dim).child(dev.displayLabel) : label);
    else if (showName || dev.mismatch) row.child(owner);
  }
  if (working) row.child(div().size(8).rounded_full().flex_none().bg(t.working)
    .when(!t.reducedMotion, el => el.loop("opacity", { from: 0.4, to: 1, period: 1200 })))
    .child(div().text_color(t.foreground).child(label || "Dev"));
  else if (lead) row.child(pill(lead, stale ? t.dim : t.ansi5));
  return row;
}

// A pending notification the user did not make in this Herdr (it came with the project files): never sent.
export const notSent = (ticket) => Boolean(ticket.notify_lead) && ticket.notify_queued === false;

const pendingClose = (ticket) => !notSent(ticket) && (ticket.status === "done" && ticket.notify_lead === "close"
  || ticket.status === "canceled" && ticket.notify_lead === "cancel");

export function listTickets(items, showDone) {
  // Keep a newly closed ticket visible until the lead picks up its wrap-up.
  return showDone ? items : items.filter((item) => !closed(item.status) || pendingClose(item));
}

const expectsDev = ticket => ticket.status === "doing" && ticket.assignee === "dev" && !ticket.paused_at && ticket.dev;

function queuedRequest(ticket) {
  if (closed(ticket.status)) return pendingClose(ticket) ? "Waiting for the lead to wrap it up" : null;
  return !ticket.paused_at && ticket.notify_queued && ["new", "now", "reopen", "implement"].includes(ticket.notify_lead)
    ? "Waiting for the lead to pick it up" : null;
}

const investigationReview = ticket => ticket?.kind === "investigation" && ticket.status === "review";

// Compare the values as displayed, so optional defaults do not count as edits.
function editorFields(ticket) {
  return {
    title: ticket.title, detail: ticket.detail ?? "", estimate: String(ticket.estimate_min ?? ""),
    dependsOn: ticket.depends_on?.join(", ") ?? "", kind: ticket.kind ?? "change",
    status: ticket.status, assignee: ticket.assignee,
    revision: ticket.ci?.revision ?? "", pr: ticket.ci?.pr ?? "",
  };
}

const fieldName = { estimate: "estimate_min", dependsOn: "depends_on", revision: "ci.revision", pr: "ci.pr" };
const draftValue = (form, key) => typeof form[key] === "string" ? form[key] : form[key].value();

function mergeForm(form, current) {
  const previous = form.ticket, before = editorFields(previous), after = editorFields(current);
  const rebound = previous.dev !== current.dev || previous.dev_instance !== current.dev_instance;
  if (rebound || previous.status !== current.status) form.confirmClose = false;
  // A staged Pause must never turn into Resume or follow a replacement dev.
  if (form.action && (rebound || previous.status !== current.status || previous.paused_at !== current.paused_at
      || (form.action === "force" && previous.priority !== current.priority))) {
    form.action = null;
    form.actionNotice = "Ticket changed. Check the on-save action again.";
  }
  for (const [key, value] of Object.entries(after)) {
    const local = draftValue(form, key);
    if (local === value) form.conflicts.delete(key);
    else if (before[key] !== value) {
      if (local === before[key]) {
        if (typeof form[key] === "string") form[key] = value;
        else form[key].set_value(value);
        if (key === "status") form.index = STATUSES.indexOf(value);
        form.conflicts.delete(key);
      } else {
        form.conflicts.set(key, null);
        form.overwrite = null;
      }
    }
  }
  if (!previous.ci && current.ci) form.ciOpen = true;
  form.ticket = current;
}

function conflictAuthors(form, current) {
  if (!form.conflicts.size) return;
  const history = Array.isArray(current.history) ? [...current.history].reverse() : [];
  for (const key of form.conflicts.keys()) {
    const entry = history.find(e => e?.field === (fieldName[key] || key));
    // Lead title and detail edits are not logged. Never credit an older user edit.
    const by = entry && JSON.stringify(entry.to) === JSON.stringify(current[entry.field]) ? entry.by : null;
    form.conflicts.set(key, OWNERS.find(([k]) => k === by)?.[1] || "someone else");
  }
}

function activeConflicts(form) {
  if (!form.conflicts.size) return [];
  const fields = editorFields(form.ticket);
  return [...form.conflicts.keys()].filter(key => draftValue(form, key) !== fields[key]);
}

// Both a poll and a failed conditional write can uncover conflicting edits.
function overwriteKey(form) {
  const keys = activeConflicts(form);
  return keys.length ? JSON.stringify(keys.map(key => [key, draftValue(form, key)])) : null;
}

// flex_wrap moves whole items. Bound the text too, including the node inside a segment,
// so GPUI can wrap even a single long path and grow the button to fit all lines.
const decisionText = () => div().min_w(0).max_w("100%").whitespace_normal();
const decisionSegment = seg => (t, id, label, on, tip, action) =>
  seg(t, id, decisionText().child(label), on, tip, action).min_w(0).max_w("100%").h_auto().min_h(20);

export class TicketsPart {
  static decisionCount(decisions) {
    const open = decisions.filter(d => d.status === "open").length;
    const lead = decisions.filter(unreviewed).length;
    return lead ? `${open} · ${lead} by lead` : open;
  }

  static ciBadge(t, ticket, location) {
    const ci = ticket.ci, failed = ci.state === "failed", passed = ci.state === "passed";
    const label = failed ? "CI failed" : passed ? "CI passed" : ci.state === "pending" ? "CI pending" : "CI not followed";
    const checks = Array.isArray(ci.failures) ? ci.failures : [];
    const link = failed ? checks[0]?.link : ci.pr;
    const sha = typeof ci.revision === "string" ? ci.revision.slice(0, 7) : "";
    const checked = age(ci.checked_at, true), started = age(ci.started_at, true);
    const reason = failed ? "The lead needs to verify the failing checks."
      : passed ? "The lead still needs to confirm the result and close the ticket."
      : ci.state === "pending" ? "Waiting for GitHub checks to finish."
      : "The lead needs to verify CI manually.";
    const tip = [checked ? `Checked ${sha} · ${checked}` : `Target ${sha} · not checked yet${started ? " · added " + started : ""}`,
      (ticket.status === "review" || location === "dev") && `In review · ${reason}`, ci.pr,
      ...checks.map(r => [r?.name, r?.link].join(" · ")),
      label === "CI not followed" && "Check Settings → Lead → Follow GitHub CI, GitHub remote and gh sign-in."];
    const badge = pill(label, failed ? t.ansi1 : passed ? t.ansi2 : t.dim)
      .id(`cxt-${ticket.id}-ci-${location}`).tooltip(tip.filter(Boolean).join("\n"));
    return TicketsPart.ciLink(t, badge, link);
  }

  static ciLink(t, el, link) {
    // Ticket contents can arrive with a checkout. Only open GitHub links, on explicit click.
    if (typeof link === "string" && /^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./?=&:#-]+$/.test(link))
      el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => {
        cx.stop_propagation();
        cx.spawn(() => exec("python3", ["-I", "-m", "webbrowser", "-t", link], { timeout: 5000 }));
      });
    return el;
  }

  // A report survives worktree cleanup and remains reviewable while its dev waits for another brief.
  static addInvestigations(cards, tickets) {
    const reports = tickets.filter(item => investigationReview(item) && /^T-\d+$/.test(item.id));
    if (!reports.length) return;
    const ids = new Set(reports.map(item => item.id));
    cards.reviews = cards.reviews.filter(item => !ids.has(item.id)).concat(reports);
  }

  static reportActions(t, host, root, ticket, onDone, disabled = "") {
    const id = ticket.id, key = JSON.stringify([root, id, ticket.dev, ticket.updated_at]);
    const action = host.reportAction?.key === key ? host.reportAction : {};
    const row = h_flex().flex_none().items_center().flex_wrap().gap(4).text_size(11);
    const button = (name, label, click, primary = false) => h_flex().id(`cxt-${id}-${name}`)
      .h(21).px(7).flex_none().items_center().rounded(5).cursor_pointer().text_size(11)
      .border_1().border_color(primary ? t.accent : t.border).text_color(primary ? t.accent : t.foreground)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); click(cx); }).child(label);
    const request = (cmd, cx) => {
      if (host.reportAction?.busy) return;
      const state = host.reportAction = { key, busy: true };
      cx.notify();
      cx.spawn(async cx => {
        try {
          if (cmd === "confirm") {
            await ticketCommand(["implement", id, "--root", root, "--confirm", action.token, "--queue", ticketQueue()]);
            state.sent = true;
            onDone(cx);
          } else {
            const result = JSON.parse(await ticketCommand(["report", id, "--root", root]));
            if (cmd === "open") openEditor(result.report, { root: result.root, folder: root, space: props()?.space });
            else state.token = result.token;
          }
        } catch (e) { state.error = message(e); }
        finally { state.busy = false; cx.notify(); }
      });
    };
    if (action.busy || action.sent) return row.child(action.busy ? "Checking…" : "Implementation requested");
    const reason = disabled || (ticket.paused_at ? "Resume this ticket first"
      : ticket.waiting_on?.length ? "Waiting for dependencies" : "");
    if (action.token && !reason) return row
      .child(div().text_color(t.ansi3).child(`Implement ${id} as a change?`))
      .child(button("confirm-implement", "Confirm", cx => request("confirm", cx), true))
      .child(button("cancel-implement", "Cancel", cx => { host.reportAction = null; cx.notify(); }));
    return row.child(button("report", "Open report", cx => request("open", cx)))
      .child(reason ? disabledButton(t, `cxt-${id}-implement`, "Implement", reason)
        : button("implement", "Implement", cx => request("prepare", cx), true))
      .when(Boolean(action.error), el => el.child(div().text_color(t.ansi1).child(action.error)));
  }

  static liveDevs(root, devs, tint = () => null) {
    const live = new Map();
    for (const d of devs) {
      const slug = projectSlug(d, root);
      if (!slug) continue;
      const engine = d.labels["claudex.engine"], state = termState(d);
      // Don't pick an arbitrary address if more than one live terminal claims the same slug.
      live.set(slug, live.has(slug) ? null : {
        slug, address: d.address, name: d.name, created: d.created_ms, instance: d.labels["claudex.instance"],
        state, engine, tint: state && state !== "unknown" ? tint(engine) : null, task: d.labels["claudex.task"],
        number: TicketsPart.devNumber(d.labels["claudex.number"]),
      });
    }
    return live;
  }

  static matchDev(ticket, live) {
    if (closed(ticket?.status)) return null;
    const dev = ticket?.dev && live?.get(ticket.dev);
    return dev && (!ticket.dev_instance || ticket.dev_instance === dev.instance) ? dev : null;
  }

  static devSig(devs) {
    return JSON.stringify(devs.map(d => [d.address, d.name, d.created_ms, termState(d),
      d.cwd || d.foreground?.cwd, d.labels?.["claudex.project"], d.labels?.["claudex.slug"],
      d.labels?.["claudex.instance"], d.labels?.["claudex.engine"], d.labels?.["claudex.number"], d.labels?.["claudex.task"]]));
  }

  // Terminal labels are strings, ticket numbers are integers.
  static devNumber(value) {
    if (typeof value === "string" && /^[1-9]\d*$/.test(value)) value = Number(value);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  constructor(root, { layout = "panel" } = {}) {
    this.root = root;
    this.layout = layout;
    this.path = `${root}/.claudex/tickets.json`;
    this.viewKey = `claudex.tickets.view.${root}`;
    this.view = loadView(this.viewKey);
    this.collapsed = new Set();
    this.bindings = new Map();
  }

  binding(ticket) {
    let binding = this.bindings.get(ticket.id);
    if (!binding || binding.dev !== ticket.dev || binding.instance !== ticket.dev_instance) {
      binding = { dev: ticket.dev, instance: ticket.dev_instance };
      this.bindings.set(ticket.id, binding);
    }
    return binding;
  }

  starting(ticket) {
    if (!expectsDev(ticket)) return false;
    const binding = this.binding(ticket);
    if (binding.seen) return false;
    const at = Date.parse(binding.at ?? ticket.created_at), now = Date.now();
    if (!(at <= now && now < at + DEV_START_MS)) return false;
    this.nextDevDeadline = Math.min(this.nextDevDeadline, at + DEV_START_MS);
    return true;
  }

  async readBindings(items) {
    const live = TicketsPart.liveDevs(this.root, terminals());
    const open = new Set(items.filter(t => t.dev && !closed(t.status)).map(t => t.id));
    for (const id of this.bindings.keys()) if (!open.has(id)) this.bindings.delete(id);
    for (const ticket of items) {
      if (!open.has(ticket.id)) continue;
      const binding = this.binding(ticket);
      if (TicketsPart.matchDev(ticket, live)) binding.seen = true;
      if (!expectsDev(ticket) || binding.seen || binding.at) continue;
      // Board omits history. Only a recent change could include a new binding.
      // Read that ticket once per binding, never time startup from the edit.
      if (ticket.created_at === ticket.updated_at || Date.parse(ticket.updated_at) <= Date.now() - DEV_START_MS) {
        binding.at = ticket.created_at;
        continue;
      }
      const full = await this.readTicket(ticket.id).catch(() => null);
      if (full?.dev !== ticket.dev || full.dev_instance !== ticket.dev_instance || !Array.isArray(full.history)) continue;
      const change = [...full.history].reverse().find(e => e?.field === "dev");
      binding.at = change?.to === ticket.dev ? change.at : ticket.created_at;
    }
  }

  setView(changes, cx) {
    this.collapsed.clear();
    // Files and Board can be open at once. Preserve the other view's latest preferences.
    this.view = { ...loadView(this.viewKey), ...changes };
    localStorage.setItem(this.viewKey, JSON.stringify(this.view));
    cx.notify();
  }

  poll(cx) {
    const now = Date.now();
    if (this.layout === "board" && this.watch && this.watchText !== watchLabel(this.watch)) {
      this.watchText = watchLabel(this.watch);
      cx.notify();
    }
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
        if (this.lastAt == null || this.saving) return; // a save started while this read was in flight
        if (text !== this.text || this.error) {
          const board = JSON.parse(text), items = board?.tickets;
          if (!Array.isArray(items) || items.some((t) => !/^T-\d+$/.test(t?.id) || typeof t.title !== "string"
            || typeof t.created_at !== "string" || !STATUSES.includes(t.status) || !OWNERS.some(([k]) => k === t.assignee)))
            throw new Error("invalid ticket list");
          await this.readBindings(items);
          if (this.lastAt == null || this.saving) return;
          if (board.path) this.path = board.path;
          this.watch = board.watch;
          this.omitted = board.omitted_done || 0;
          this.items = sortTickets(items);
          this.decisions = items.flatMap(t => t.decisions || []);
          this.byId = new Map(Object.entries(board.omitted_dependencies ?? {}));
          for (const ticket of items) this.byId.set(ticket.id, ticket);
          this.open = this.items.filter((item) => !closed(item.status));
          this.text = text; this.error = null;
          const form = this.form;
          if (form?.ticket) {
            const current = this.byId.get(form.ticket.id);
            if (current?.id) mergeForm(form, current);
            // Board omits history and older closed tickets. Read only the open edit when needed.
            if (!current?.id || [...form.conflicts.values()].includes(null)) {
              const full = await this.readTicket(form.ticket.id);
              if (this.form !== form || this.saving || this.lastAt == null) return;
              mergeForm(form, full);
              conflictAuthors(form, full);
            }
          }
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

  async readTicket(id) {
    const ticket = JSON.parse(await ticketCommand(["show", id, "--root", this.root, "--json", "--with-revision"]));
    if (ticket?.id !== id || !STATUSES.includes(ticket.status) || !OWNERS.some(([k]) => k === ticket.assignee)
      || typeof ticket.title !== "string" || typeof ticket.revision !== "string" || !ticket.revision)
      throw new Error(`Cannot verify ${id}. Try again.`);
    return ticket;
  }

  startForm(ticket, cx) {
    if (this.saving || this.form) return;
    this.saveError = null;
    const form = this.form = {
      kind: ticket?.kind ?? "change", ticket, assignee: ticket?.assignee ?? "dev", conflicts: new Map(),
      status: ticket?.status ?? "backlog", focus: cx.focus_handle(),
      trigger: cx.focus_handle(), menu: cx.focus_handle(), thread: ticket ? ScrollHandle.new() : null,
      title: InputState.new({ placeholder: "Title (required)", value: ticket?.title ?? "" }),
      detail: TextareaState.new({ placeholder: "Detail", value: ticket?.detail ?? "", rows: 3 }),
      estimate: InputState.new({ placeholder: "Optional", value: String(ticket?.estimate_min ?? "") }),
      dependsOn: InputState.new({ placeholder: "e.g. T-4, T-7", value: ticket?.depends_on?.join(", ") ?? "" }),
      ciOpen: Boolean(ticket?.ci),
      revision: ticket ? InputState.new({ placeholder: "Full pushed commit SHA", value: ticket.ci?.revision ?? "" }) : null,
      pr: ticket ? InputState.new({ placeholder: "GitHub PR URL (optional)", value: ticket.ci?.pr ?? "" }) : null,
      comment: ticket ? TextareaState.new({ placeholder: "Comment", value: "", rows: 2 }) : null,
    };
    form.estimate.set_step(1);
    for (const input of [form.title, form.detail, form.estimate, form.dependsOn, form.comment, form.revision, form.pr])
      input?.on("change", (_e, cx) => { form.confirmClose = false; cx.notify(); });
    form.title.on("submit", (_e, cx) => this.submit(cx));
    form.title.focus();
    cx.notify();
  }

  blurForm() {
    this.form?.title.blur();
    this.form?.detail.blur();
    this.form?.estimate.blur();
    this.form?.dependsOn.blur();
    this.form?.revision?.blur();
    this.form?.pr?.blur();
    this.form?.comment?.blur();
  }

  closeForm() {
    if (!this.form) return;
    this.blurForm();
    this.form.title.release();
    this.form.detail.release();
    this.form.estimate.release();
    this.form.dependsOn.release();
    this.form.revision?.release();
    this.form.pr?.release();
    this.form.comment?.release();
    this.form.trigger.release();
    this.form.menu.release();
    this.form.thread?.release();
    this.form.focus.release();
    this.form = null;
    this.reportAction = null;
    this.saveError = null;
  }

  formChanges(cx, confirmed) {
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
    const { comment, error } = formComment(this.form);
    if (error) {
      (this.form.comment ?? this.form.detail).focus(); cx.notify(); return;
    }
    const changes = {};
    if (this.form.kind !== (ticket?.kind ?? "change")) changes.kind = this.form.kind;
    if (estimate !== (ticket?.estimate_min ?? null)) changes.estimate_min = estimate;
    const dependsOn = this.form.dependsOn.value().trim();
    if (dependsOn !== (ticket?.depends_on?.join(", ") ?? "")) changes.depends_on = dependsOn;
    if (comment) changes.comment = comment;
    if (!ticket) return { ...changes, title, detail, assignee, status };
    const revision = this.form.revision.value().trim(), pr = this.form.pr.value().trim();
    if (revision !== (ticket.ci?.revision ?? "") || pr !== (ticket.ci?.pr ?? ""))
      changes.ci = { revision, pr };
    if (assignee !== ticket.assignee) changes.assignee = assignee;
    if (title !== ticket.title) changes.title = title.trim();
    if (detail !== (ticket.detail ?? "")) changes.detail = detail;
    if (status !== ticket.status) changes.status = status;
    if (closed(changes.status) && !closed(ticket.status) && ticket.dev && devTerminal(ticket.dev, this.root, terminals(), ticket.dev_instance)
      && !(confirmed && this.form.confirmClose)) {
      this.form.confirmClose = true;
      cx.notify(); return;
    }
    if (this.form.action === "force") changes.priority = "now";
    if (this.form.action === "pause") changes.paused = !ticket.paused_at;
    if (!Object.keys(changes).length) { this.closeForm(); cx.notify(); return; }
    return changes;
  }

  submit(cx, confirmed = false) {
    if (this.saving || !this.form) return;
    const changes = this.formChanges(cx, confirmed);
    if (!changes) return;
    const { ticket } = this.form;
    const expected = changes.paused ? devTerminal(ticket.dev, this.root, terminals(), ticket.dev_instance) : null;
    this.save(ticket?.id, changes, cx, expected, confirmed);
  }

  save(id, changes, cx, expected, confirmed) {
    const form = this.form;
    this.write(id, cx, async () => {
      if (form?.ticket) {
        // A click can fall between polls. Rebase the draft before building the final CLI arguments,
        // keeping the original interrupt target even if a terminal restarts during this read.
        const current = await this.readTicket(id);
        if (this.form !== form) return;
        const action = form.action;
        mergeForm(form, current);
        conflictAuthors(form, current);
        if (action && !form.action) return;
        changes = this.formChanges(cx, confirmed);
        if (!changes) return;
        const edits = overwriteKey(form);
        if (edits && edits !== form.overwrite) {
          form.overwrite = edits;
          form.confirmClose = false;
          return;
        }
        form.confirmClose = false;
        changes.ifRevision = current.revision;
      }
      try {
        await saveTicket(this.root, id, changes, expected, { onSaved: out => {
          this.closeForm();
          this.closeNotice = out.unresolved_decisions?.length
            ? `${id} closed. Still unresolved in To decide: ${out.unresolved_decisions.join(", ")}` : null;
        } });
      } catch (e) {
        // Exit 4 also covers unrelated refusals. Only a different revision indicates a lost race.
        if (e.code !== 4 || !changes.ifRevision || this.form !== form) throw e;
        const latest = await this.readTicket(id);
        if (this.form !== form || latest.revision === changes.ifRevision) throw e;
        mergeForm(form, latest);
        conflictAuthors(form, latest);
        form.overwrite = overwriteKey(form);
        if (!form.overwrite && !form.actionNotice)
          form.actionNotice = "Ticket changed meanwhile. Review the updated fields and save again.";
      }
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
    this.lastAt = null; // discard an in-flight board read
    this.saving = id || "new"; this.saveError = this.closeNotice = null;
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

  statusSelect(t) {
    const form = this.form, open = Boolean(form.menuOpen);
    const toggle = (show, cx) => {
      form.menuOpen = show;
      form.index = STATUSES.indexOf(form.status);
      (show ? form.menu : form.trigger).focus();
      cx.notify();
    };
    const choose = (status, cx) => {
      if (form.status !== status) {
        form.action = null;
        form.confirmClose = false;
        form.status = status;
      }
      toggle(false, cx);
    };
    const trigger = h_flex().id("cxt-status-trigger").track_focus(form.trigger).tab_stop(true)
      .w_full().h(23).px(7).items_center().rounded(5).border_1().border_color(open ? t.accent : t.border)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); toggle(!open, cx); })
      .child(div().flex_1().text_color(statusColor(t, form.status)).child(form.status)).child("▾");
    const popup = Popup.new("cxt-status-popup", trigger).w_full().anchor("bottom_left");
    if (open) {
      popup.content(v_flex().id("cxt-status-options").track_focus(form.menu).role("list_box")
        .w(124).p(4).rounded(6).shadow_md().bg(t.popover ?? t.background).border_1().border_color(t.border)
        .on_mouse_down_out((_e, cx) => toggle(false, cx))
        .on_key_down((e, cx) => {
          if (e.key !== "up" && e.key !== "down") return;
          cx.stop_propagation();
          form.index = (form.index + (e.key === "up" ? -1 : 1) + STATUSES.length) % STATUSES.length;
          cx.notify();
        })
        .children(STATUSES.map((status, i) => div().id(`cxt-form-${status}`).role("list_box_option")
          .aria_selected(form.status === status).rounded(4).px(7).py(4).text_size(12)
          .when(form.index === i, (el) => el.aria_active_descendant().bg(t.selected))
          .cursor_pointer().hover((s) => s.bg(t.hover)).text_color(statusColor(t, status))
          .on_click((_e, cx) => { cx.stop_propagation(); choose(status, cx); }).child(status))));
    }
    return Select.new("cxt-status").accessibility_label("Status").open(open).track_focus(form.trigger)
      .content_focus_handle(form.menu).on_open_change(toggle)
      .on_confirm((_e, cx) => choose(STATUSES[form.index], cx)).child(popup);
  }

  thread(t, comments) {
    const form = this.form, id = form.ticket.id;
    const measure = (key) => ({ height }, cx) => {
      form[key] = height;
      const overflow = form.contentHeight > form.threadHeight;
      if (overflow !== form.overflow) { form.overflow = overflow; cx.notify(); }
    };
    return v_flex().flex_1().min_h(96).gap(4)
      .child(h_flex().flex_none().items_center().h(20).text_size(11.5)
        .child(div().flex_1().font_semibold().child(`${comments.length} comment${comments.length === 1 ? "" : "s"}`))
        .when(form.overflow, (el) => el.child(div().id("cxt-earlier").cursor_pointer().text_color(t.accent)
          .on_click((_e, cx) => { form.thread.scroll_to_item(0); cx.notify(); }).child("↑ First comment"))))
      .child(v_flex().id(`cxt-thread-${id}`).flex_1().min_h(0).track_scroll(form.thread)
        .overflow_y_scrollbar().on_size_change(measure("threadHeight")).text_size(11.5)
        .child(div().flex_none().h(1))
        .child(v_flex().id(`cxt-comments-${id}`).flex_none().gap(7).on_size_change(measure("contentHeight"))
          .children(comments.map(({ by, at, text }) => v_flex().flex_none().gap(2)
            .child(h_flex().items_center().gap(5).text_size(11)
              .child(div().font_semibold().child(OWNERS.find(([key]) => key === by)[1]))
              .child(div().text_color(t.dim).tooltip(at).child(age(at, true))))
            .child(div().child(text))))));
  }

  // Only keep native input handles while the user is composing a question, note or date.
  closeDecision() {
    for (const field of this.decisionDraft?.fields || []) { field.blur(); field.release(); }
    this.decisionDraft = null;
  }

  startDecision(mode, d, cx) {
    if (this.decisionDraft || this.saving) return;
    this.saveError = null;
    const fields = [];
    const input = (placeholder, value = "") => {
      const field = InputState.new({ placeholder, value });
      fields.push(field);
      return field;
    };
    const draft = this.decisionDraft = { mode, d, fields };
    if (mode === "add") {
      draft.tickets = input("Linked tickets, e.g. T-2, T-3", this.form?.ticket?.id || "");
      draft.question = input("What needs deciding?");
      draft.why = input("Why recommend this option?");
      draft.wait = true;
      draft.recommended = 0;
      draft.options = [];
      draft.addOption = () => draft.options.push([input("Option"), input("Cost or trade-off")]);
      draft.addOption();
      draft.addOption();
    } else if (mode === "later") {
      const tomorrow = new Date(Date.now());
      tomorrow.setDate(tomorrow.getDate() + 1);
      const pad = (n) => String(n).padStart(2, "0");
      draft.date = input("YYYY-MM-DD", [tomorrow.getFullYear(), pad(tomorrow.getMonth() + 1), pad(tomorrow.getDate())].join("-"));
    } else if (mode === "text") draft.text = input("Add a note to an option, or send your own answer");
    fields[0]?.focus();
    cx.notify();
  }

  changeDecision(d, action, args, cx) {
    if (this.saving) return;
    const draft = this.decisionDraft;
    if (draft && (draft.d?.id !== d?.id || draft.d?.revision !== d?.revision)) {
      this.saveError = "Finish editing the current decision first.";
      cx.notify(); return;
    }
    const options = ["--root", this.root, "--json"];
    if (d) options.push(d.id, "--revision", String(d.revision), "--queue", ticketQueue());
    if (draft?.text?.value()) options.push(`--text=${draft.text.value()}`);
    this.write(d?.id || "decision", cx, async () => {
      await ticketCommand(["decide", action, ...options, ...args]);
      this.closeDecision();
    });
  }

  decisionField(t, state) {
    return div().h(28).min_w(0).flex_1().flex_basis(120).px(7).rounded(5).border_1().border_color(t.input).bg(t.background)
      .cursor_text().child(Input.new(state).h_full().w_full().text_size(12.5)
        .text_color(state.value() ? t.foreground : t.dim));
  }

  newDecision(t, seg, draft, cancel) {
    const field = (state) => this.decisionField(t, state);
    const row = () => h_flex().flex_none().items_center().gap(6).flex_wrap();
    const save = (cx) => {
      const links = draft.tickets.value().split(",").map(s => s.trim());
      const options = draft.options.map(pair => pair.map(s => s.value().trim()));
      const args = ["--kind", draft.external ? "external_wait" : "user_choice",
        `--recommend=${options[draft.recommended][0]}`, `--why=${draft.why.value().trim()}`];
      if (!links.every(id => /^T-\d+$/.test(id)) || !draft.question.value().trim() || !draft.why.value().trim()
        || options.some(([label, cost]) => !label || !cost)) {
        this.saveError = "Enter ticket IDs, a question, each option and cost, and a reason for the recommendation.";
        cx.notify(); return;
      }
      if (draft.wait) args.push("--wait");
      if (links.length > 1) args.push(`--link=${links.slice(1).join(",")}`);
      for (const pair of options) args.push("--option", ...pair);
      this.changeDecision(null, "add", [...args, "--", links[0], draft.question.value().trim()], cx);
    };
    return v_flex().flex_none().p(12).gap(8).rounded(8).bg(t.chrome).border_1().border_color(t.accent)
      .child(row().child(decisionText().font_semibold().child("New decision"))
        .children(["User choice", "External wait"].map((label, i) =>
          seg(t, `cxt-kind-${i}`, label, Boolean(draft.external) === Boolean(i), null,
            cx => { draft.external = Boolean(i); cx.notify(); }))))
      .child(row().child(field(draft.tickets))
        .child(seg(t, "cxt-decision-wait", draft.wait ? "✓ Wait for answer" : "Wait for answer", draft.wait,
          "Mark each linked ticket as waiting", cx => { draft.wait = !draft.wait; cx.notify(); })))
      .child(row().child(field(draft.question)))
      .children(draft.options.map(([label, cost], i) => row().child(field(label)).child(field(cost))
        .child(seg(t, `cxt-recommend-${i}`, i === draft.recommended ? "Recommended" : "Recommend",
          i === draft.recommended, null, cx => { draft.recommended = i; cx.notify(); }))))
      .child(row().child(seg(t, "cxt-add-option", "+ Option", false, null, cx => { draft.addOption(); cx.notify(); }))
        .when(draft.options.length > 1, el => el.child(seg(t, "cxt-remove-option", "Remove last", false, null, cx => {
          draft.options.pop();
          draft.fields.splice(-2).forEach(field => field.release());
          draft.recommended = Math.min(draft.recommended, draft.options.length - 1);
          cx.notify();
        }))))
      .child(row().child(field(draft.why)))
      .child(row().child(seg(t, "cxt-create-decision", "Add decision", true, null, save)).child(cancel()));
  }

  decisionCard(t, seg, d, cancel) {
    const draft = this.decisionDraft, editing = draft?.d?.id === d.id;
    const lead = leadDecision(d);
    const row = () => h_flex().min_w(0).flex_none().items_center().flex_wrap().gap(6);
    const button = (key, label, action, selected = false) => seg(t, `cxt-${d.id}-${key}`, label, selected, null, action);
    const card = v_flex().id(`cxt-decision-${d.id}`).flex_none().min_w(0).p(12).gap(8)
      .rounded(8).bg(t.chrome).border_1().border_color(editing ? t.accent : t.border)
      .child(row().child(decisionText().font_semibold().text_color(t.accent).child(d.id))
        .child(pill(lead ? age(d.answered_at) : d.kind === "external_wait" ? "External wait" : "User choice", t.dim).max_w("100%"))
        .when(d.status === "deferred", el => el.child(pill(`Later · ${decisionDate(d.defer_until)}`, t.ansi3).max_w("100%")))
        .child(decisionText().text_size(11.5).text_color(t.dim).child(d.linked_tickets.map(id => {
          const ticket = this.byId.get(id);
          return ticket ? `${id} ${ticket.title} (${ticket.status})` : id;
        }).join("  ·  "))))
      .child(decisionText().text_size(15).font_semibold().child(d.question));
    if (d.status === "answered" || d.status === "dropped")
      return card.child(decisionText().text_color(t.dim).child(d.status === "dropped" ? "Dropped"
        : `Answered ${age(d.answered_at)} · ${d.answer}${d.answer_text ? " · " + d.answer_text : ""}`));
    const active = !lead && (!draft || (editing && draft.mode === "text" && draft.d.revision === d.revision));
    const choice = lead ? `Chosen · ${d.answer}` : `Recommended · ${d.recommended}`;
    card.child(decisionText().text_color(t.ansi2).child(`${choice} — ${d.why}`));
    for (const [i, option] of d.options.entries()) {
      card.child(row()
        .child(active ? button(`option-${i}`, option.label, cx =>
          this.changeDecision(d, "answer", [`--option=${option.label}`], cx), option.label === d.recommended).text_color(t.foreground)
          : decisionText().font_semibold().child(option.label))
        .child(decisionText().text_color(t.dim).child(option.cost)));
    }
    if (lead) {
      if (d.status === "reverted") return card.child(decisionText().text_color(t.dim).child(`Reverted · Follow-up ${d.revert_ticket}`));
      if (editing && draft.mode === "revert" && draft.d.revision === d.revision)
        return card.child(row()
          .child(decisionText().child(`Create a todo ticket to undo “${d.answer}” and notify the lead? No code changes now.`))
          .child(button("confirm", "Confirm revert", cx => this.changeDecision(d, "revert", [], cx), true)).child(cancel()));
      if (draft) return card;
      return card.child(row()
        .child(d.acknowledged_at ? decisionText().text_color(t.dim).child("Acknowledged")
          : button("ack", "OK", cx => this.changeDecision(d, "ack", [], cx), true))
        .child(button("revert", "Revert", cx => this.startDecision("revert", d, cx))));
    }
    if (!draft) return card.child(row()
      .child(button("text", "Add text", cx => this.startDecision("text", d, cx)))
      .child(button("later", "Later", cx => this.startDecision("later", d, cx)))
      .child(div().flex_1())
      .child(button("drop", "Drop", cx => this.startDecision("drop", d, cx))));
    if (!editing || draft.mode === "revert") return card;
    if (draft.d.revision !== d.revision) return card.child(row()
      .child(decisionText().child("Decision changed. Review it again.")).child(cancel()));
    if (draft.mode === "drop") return card.child(row().child(decisionText().child("Remove this wait without giving approval?"))
      .child(button("confirm", "Drop decision", cx => this.changeDecision(d, "drop", [], cx))).child(cancel()));
    if (draft.date) return card.child(row().child(decisionText().child("Show again on (YYYY-MM-DD)"))
      .child(this.decisionField(t, draft.date).max_w(130))
      .child(button("defer", "Defer", cx => this.changeDecision(d, "answer", [`--defer-until=${draft.date.value()}`], cx), true))
      .child(cancel()));
    return card.child(row().child(this.decisionField(t, draft.text))
      .child(button("send", "Send text only", cx => this.changeDecision(d, "answer", [], cx))).child(cancel()));
  }

  decisionList(t, seg) {
    const draft = this.decisionDraft;
    const cancel = () => seg(t, "cxt-decision-cancel", "Cancel", false, null, cx => {
      this.closeDecision(); this.saveError = null; cx.notify();
    });
    const decisions = this.decisions.filter(d => d.status === "open" || unreviewed(d) || this.view.showDecisions)
      .sort((a, b) => Number(b.id === this.firstDecision) - Number(a.id === this.firstDecision)
        || Number(b.status === "open") - Number(a.status === "open"));
    const lead = decisions.filter(leadDecision), others = decisions.filter(d => !leadDecision(d));
    const leadFirst = lead.length && lead[0].id === this.firstDecision;
    const current = draft?.d && decisions.find(d => d.id === draft.d.id);
    const stale = draft?.d && (draft.mode === "revert"
      ? current?.status !== "decided_by_lead" || current.revision !== draft.d.revision
      : !["open", "deferred"].includes(current?.status));
    const cards = items => items.map(d => this.decisionCard(t, seg, d, cancel));
    const section = lead.length ? [decisionText().font_semibold().child("Decided by lead"), ...cards(lead)] : [];
    const list = v_flex().id("cxt-decisions").flex_1().min_h(0).min_w(0).overflow_y_scrollbar()
      .child(v_flex().flex_none().w_full().max_w(920).gap(10).p(12)
        .when(draft?.mode === "add", el => el.child(this.newDecision(t, seg, draft, cancel)))
        .when(Boolean(stale),
          el => el.child(h_flex().flex_wrap().gap(6).child(decisionText().child("This decision has changed.")).child(cancel())))
        .when(!draft && !decisions.length, el => el.child(decisionText().text_color(t.dim).child("No open decisions.")))
        .children(leadFirst ? [...section, ...cards(others)] : [...cards(others), ...section]));
    return list;
  }

  editor(t, seg, live) {
    const form = this.form, ticket = form.ticket, id = ticket?.id;
    const conflicts = activeConflicts(form);
    const comments = ticket?.comments ?? [];
    const pending = this.decisions.filter(d => ["open", "deferred"].includes(d.status) && d.linked_tickets.includes(id));
    const dev = ticketDev(ticket, live, this);
    const required = commentRequired(ticket?.status, form.status);
    const { comment, error } = formComment(form);
    const dependencies = new Set(form.dependsOn.value().split(",").map((s) => s.trim()).filter((s) => s && s !== "none"));
    const action = (key, label, tip) => seg(t, `cxt-${id}-${key}`, label, form.action === key, tip, (cx) => {
      form.action = form.action === key ? null : key;
      form.actionNotice = null;
      cx.notify();
    });
    const canPause = id && !closed(ticket.status) && !["blocked", "backlog"].includes(ticket.status);
    const canForce = id && !closed(ticket.status) && ticket.priority !== "now";
    const step = (label) => h_flex().size(18).items_center().justify_center().text_color(t.dim)
      .rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).child(label);
    const cancel = (cx) => { this.closeForm(); cx.notify(); };
    const field = (name, state, input, height) => div().id(`cxt-${name}`).h(height).px(7).flex_none().flex().items_center()
      .rounded(5).border_1().border_color(t.input).bg(t.background).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(input.h_full().w_full().text_size(12.5).text_color(state.value() ? t.foreground : t.dim));
    return v_flex().id("cxt-form").track_focus(form.focus).flex_1().min_h(0).overflow_y_scrollbar()
      .px(10).py(7).gap(6).bg(t.chrome)
      .border_b_1().border_color(t.border)
      .on_key_down((e, cx) => { if (e.key === "escape" && !form.menuOpen) { cx.stop_propagation(); cancel(cx); } })
      .when(!form.confirmClose, (el) => el.child(h_flex().flex_none().items_center().gap(4)
        .child(div().flex_1().text_size(11.5).child(id ? `Edit ${id}` : "New ticket"))
        .child(seg(t, "cxt-cancel", "Cancel", false, "Cancel (Esc)", cancel))
        .child(error ? disabledButton(t, "cxt-save", "Save", error)
          : seg(t, "cxt-save", "Save", true, "Save (Enter in title)", (cx) => this.submit(cx)))))
      .when(form.confirmClose, (el) => el.child(h_flex().flex_none().items_center().flex_wrap().gap(4)
        .child(div().text_size(11.5).text_color(t.ansi3).child(`Close ${id}? ${dev.label || "Its dev"} keeps running`))
        .child(seg(t, "cxt-confirm", "Confirm", true, null, (cx) => this.submit(cx, true)))
        .child(seg(t, "cxt-keep", "Cancel", false, null, (cx) => {
          form.confirmClose = false; form.status = ticket.status; cx.notify();
        }))))
      .children(conflicts.map(key => div().flex_none().text_size(11.5).text_color(t.ansi3)
        .child(`Changed by ${form.conflicts.get(key) || "someone else"} meanwhile: ${fieldName[key] || key}`)))
      .when(Boolean(conflicts.length && form.overwrite), el => el.child(div().flex_none().text_size(11.5)
        .text_color(t.ansi3).child("Save again to overwrite these changes.")))
      .when(Boolean(form.actionNotice), el => el.child(div().flex_none().text_size(11.5)
        .text_color(t.ansi3).child(form.actionNotice)))
      .when(pending.length > 0, el => el.child(div().flex_none().text_size(11.5).text_color(t.ansi3)
        .tooltip(pending.map(d => d.question).join("\n"))
        .child(`Closing leaves these decisions unresolved in Board → To decide · ${pending.map(d => d.id).join(", ")}`)))
      .child(field("title", form.title, Input.new(form.title), 26))
      .child(h_flex().flex_none().items_center().gap(4)
        .child(div().text_size(11).text_color(t.dim).child("Kind"))
        .children([["change", "Change", "Deliver code for review"], ["investigation", "Investigation", "Deliver a Markdown report"]]
          .map(([value, label, tip]) => value === "change" && investigationReview(ticket)
            ? disabledButton(t, "cxt-kind-change", label, "Use Implement to approve a change")
            : seg(t, `cxt-kind-${value}`, label, form.kind === value, tip, cx => { form.kind = value; cx.notify(); }))))
      .when(investigationReview(ticket), el => {
        const dirty = () => form.action || form.status !== ticket.status || form.assignee !== ticket.assignee
          || form.kind !== ticket.kind || form.comment.value() || form.title.value() !== ticket.title
          || form.detail.value() !== (ticket.detail ?? "") || form.estimate.value() !== String(ticket.estimate_min ?? "")
          || form.dependsOn.value() !== (ticket.depends_on?.join(", ") ?? "");
        return el.child(TicketsPart.reportActions(t, this, this.root, ticket, cx => {
          if (this.form === form && !dirty()) this.closeForm();
          this.refresh(cx);
        }, dirty() ? "Save or cancel your edits first" : ""));
      })
      .when(!id && required, (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi3)
        .child("Detail is required and will also be posted as the reason.")))
      .when(Boolean(id && (ticket.ci || (!closed(ticket.status) && form.kind === "change"))), el => {
        const editable = !closed(ticket.status);
        el.child(h_flex().items_center().gap(6).flex_none()
          .when(editable, row => row.child(seg(t, "cxt-ci-toggle", "GitHub CI " + (form.ciOpen ? "▾" : "▸"),
            form.ciOpen, "Set the pushed revision and optional pull request", cx => {
              form.ciOpen = !form.ciOpen; cx.notify();
            })))
          .when(Boolean(ticket.ci), row => row.child(TicketsPart.ciBadge(t, ticket, "editor")))
          .when(Boolean(ticket.ci?.checked_at), row => row.child(div().text_size(11).text_color(t.dim)
            .child(age(ticket.ci.checked_at)))));
        if (Array.isArray(ticket.ci?.failures)) for (const run of ticket.ci.failures) {
          if (typeof run?.name !== "string" || typeof run.link !== "string") continue;
          el.child(TicketsPart.ciLink(t, div().id(`cxt-${id}-check-${run.id}`).flex_none().min_w(0).truncate()
            .tooltip(run.link).text_size(11.5).text_color(t.ansi1).child(`↗ ${run.name}`), run.link));
        }
        if (editable && form.ciOpen) el
          .child(field("revision", form.revision, Input.new(form.revision), 24))
          .child(field("pr", form.pr, Input.new(form.pr), 24))
          .when(!ticket.ci || ticket.ci.state === "not_followed", row => row.child(div()
            .text_size(11).text_color(t.dim).child("Check Follow GitHub CI in Settings → Lead.")));
        return el;
      })
      .child(field("detail", form.detail, Textarea.new(form.detail), 58))
      .child(h_flex().flex_none().items_center().gap(6)
        .child(div().text_size(11).text_color(t.dim).child("Estimate (min)"))
        .child(field("estimate", form.estimate, NumberInput.new(form.estimate)
          .decrement_button(step("−")).increment_button(step("+")), 24).w(122)))
      .child(h_flex().flex_none().items_center().gap(6)
        .child(div().text_size(11).text_color(t.dim).child("Depends on"))
        .child(div().flex_1().min_w(0).child(field("depends-on", form.dependsOn, Input.new(form.dependsOn), 24))))
      .children([...dependencies].map((depId) => {
        const dep = this.byId.get(depId);
        return h_flex().flex_none().items_center().gap(5).text_size(11.5)
          .child(div().flex_1().min_w(0).truncate().tooltip(dep?.title || depId).child(dep ? `${depId} ${dep.title}` : depId))
          .child(div().flex_none().text_color(statusColor(t, dep?.status)).child(`· ${dep?.status ?? "unknown"}`));
      }))
      .when(Boolean(this.saveError || this.error), (el) => el.child(div().flex_none().text_size(12)
        .text_color(t.ansi1).child(this.saveError || this.error)))
      .child(h_flex().flex_none().gap(6).items_center()
        .child(div().text_size(11).text_color(t.dim).child("Status"))
        .child(div().w(110).child(this.statusSelect(t))))
      .child(h_flex().flex_none().gap(4).items_center().flex_wrap()
        .child(div().text_size(11).text_color(t.dim).child("Assign to"))
        .children(OWNERS.map(([value, label]) => seg(t, `cxt-form-${value}`,
          value === "dev" && !dev.dim && !dev.working && dev.label ? dev.label : label, form.assignee === value,
          value === "dev" && id ? dev.tip : null, (cx) => { form.assignee = value; cx.notify(); })))
        .when(Boolean(dev.dim && dev.label), row => row.child(div().text_size(11).text_color(t.dim)
          .tooltip(dev.tip).child(dev.displayLabel)))
        .when(Boolean(dev.working || dev.lead), row => row.child(ticketOwner(t, ticket.assignee, dev, false, true)))
        .children(workWarnings(t, dev)))
      .when((canPause || canForce) && form.status === ticket.status, (el) =>
        el.child(h_flex().flex_none().gap(4).items_center()
          .child(div().text_size(11).text_color(t.dim).child("On save"))
          .when(canPause, (row) => row.child(action("pause", ticket.paused_at ? "Resume" : "Pause",
            ticket.paused_at ? "Ask the lead to continue" : "Interrupt its dev and tell the lead to wait")))
          .when(canForce, (row) => row.child(action("force", "Force now", "Ask the lead to do this first")))))
      .when(comments.length > 0, (el) => el.child(this.thread(t, comments)))
      .when(Boolean(id), (el) => el.child(h_flex().flex_none().items_center().gap(6)
        .child(div().flex_1().min_w(0).child(field("comment", form.comment, Textarea.new(form.comment), 42)))
        .when(required, (row) => row.child(div().text_size(11).text_color(t.ansi3).child("Required")))
        .when(!required, (row) => row.child(!comment || error
          ? disabledButton(t, "cxt-post", "Comment", error || "Type a comment first")
          : seg(t, "cxt-post", "Comment", false, "Post just this comment", (cx) => this.postComment(cx))))));
  }

  activityBadge(t, ticket, live, compact = false) {
    const queued = queuedRequest(ticket);
    const request = queued && pill("queued", t.dim).tooltip(queued);
    if (expectsDev(ticket) && !TicketsPart.matchDev(ticket, live)) {
      const badge = this.starting(ticket)
        ? div().flex_none().text_size(11).text_color(t.ansi3).tooltip("Waiting for its dev to start")
          .when(!t.reducedMotion, el => el.loop("opacity", { from: 0.3, to: 1, period: 900 })).child("dev starting")
        : pill("dev stopped", t.dim).tooltip("Its dev is not running. Ask the lead, or move the ticket to review or todo.");
      return request ? h_flex().gap(4).items_center().flex_wrap().child(request).child(badge) : badge;
    }
    if (request) return request;
    if (ticket.assignee !== "user" && notSent(ticket) && !closed(ticket.status)) {
      return div().flex_none().text_size(11).text_color(t.dim)
        .tooltip("This request came with the project files, not from you in this Herdr: it is not sent to the lead")
        .child(compact ? "↛" : "not sent");
    }
    return null;
  }

  waitingBadge(t, ticket) {
    const waiting = ticket.waiting_on;
    const canceled = waiting.find((id) => this.byId.get(id)?.status === "canceled");
    if (canceled) return pill(`${canceled} canceled`, t.ansi1)
      .tooltip(`Remove the dependency or reopen ${canceled}`);
    const tip = [...new Set([...(ticket.depends_on || []), ...waiting])].map((id) => {
      if (id.startsWith("D-")) return `To decide · ${id} · ${this.decisions.find(d => d.id === id)?.question || ""}`;
      const dep = this.byId.get(id);
      return dep ? `${id} · ${dep.title} (${dep.status})` : `${id} (unknown)`;
    }).join("\n");
    const more = waiting.length > 1 ? ` +${waiting.length - 1}` : "";
    return pill(`waits ${waiting[0]}${more}`, t.dim).tooltip(tip);
  }

  moveToTodoButton(t, id) {
    const disabled = this.form || this.saving;
    return h_flex().id(`cxt-${id}-todo`).size(20).flex_none().items_center().justify_center()
      .rounded(5).border_1().border_color(t.border).text_size(11).text_color(disabled ? t.dim : t.accent)
      .tooltip(disabled ? "Finish editing the current ticket first" : "Move to todo")
      .when(!disabled, el => el.cursor_pointer().hover(s => s.bg(t.selected)).on_click((_e, cx) => {
        cx.stop_propagation();
        if (!this.form && this.byId.get(id)?.status === "backlog") this.save(id, { status: "todo" }, cx);
      })).child("▶");
  }

  row(t, ticket, live) {
    const { id, status, title, detail, updated_at, paused_at } = ticket;
    const dev = ticketDev(ticket, live, this);
    const grouped = this.layout === "board";
    const narrow = (grouped && !this.wide) || dev.held || dev.mismatch || (dev.lead && !grouped)
      || (expectsDev(ticket) && !dev.terminal && (ticket.waiting_on?.length || queuedRequest(ticket)));
    const badge = this.activityBadge(t, ticket, live, Boolean(ticket.waiting_on?.length));
    const progress = ticketProgress(ticket);
    const estimate = formatMinutes(ticket.estimate_min), spent = formatMinutes(ticket.spent_min);
    const count = ticket.comments?.length;
    const info = [estimate && `est ${estimate}`, spent && `Time in doing ${spent} (excluding pauses)`,
      count && `${count} comment${count > 1 ? "s" : ""}`, age(updated_at)].filter(Boolean).join(" · ");
    const tip = [title, detail, info, needsReason(status) && ticket.comments?.[count - 1]?.text].filter(Boolean).join("\n");
    const row = (narrow ? v_flex().py(5).gap(3) : h_flex().items_center().h(30).gap(5))
      .id(`cxt-${id}-edit`).flex_none().px(8).border_b_1().border_color(t.border)
      .when(this.form?.ticket?.id === id, (el) => el.bg(t.selected))
      .when(!this.form && !this.saving, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.startForm(ticket, cx)));
    const heading = narrow ? h_flex().items_center().gap(5) : row;
    heading
      .when(ticket.priority === "now", (el) => el.child(nowBadge(t)))
      .child(div().flex_none().text_size(11).text_color(t.dim).font_family(t.type?.data).child(id))
      .when(grouped && status === "backlog", el => el.child(this.moveToTodoButton(t, id)))
      .when(ticket.kind === "investigation", el => el.child(pill(grouped ? "Investigation" : "INV", t.ansi5)
        .tooltip("Investigation · Markdown report")))
      .child(div().flex_1().min_w(0).truncate().tooltip(tip)
        .when(Boolean(paused_at) || closed(status), (el) => el.text_color(t.dim))
        .when(closed(status), (el) => el.line_through()).child(title))
      .when(Boolean(paused_at), (el) => el.child(div().text_color(t.ansi3).tooltip("Paused").child("Ⅱ")));
    const details = narrow ? h_flex().items_center().flex_wrap().gap(5) : row;
    const flagged = grouped && flaggedBadge(t, ticket);
    details.children(workWarnings(t, dev))
      .when(Boolean(flagged), el => el.child(flagged))
      .when(Boolean(ticket.ci), el => el.child(TicketsPart.ciBadge(t, ticket, "row")))
      .when(Boolean(ticket.waiting_on?.length), (el) => el.child(this.waitingBadge(t, ticket)))
      .when(Boolean(badge), (el) => el.child(badge));
    const percent = () => div().flex_none().font_family(t.type?.data).text_size(11).text_color(t.doing)
      .tooltip(progressTip(ticket, dev)).child(`${progress}%`);
    if (grouped) {
      // Align metadata across rows. Below 700 px let it wrap under the title, including beside the drawer.
      const cell = (width, content) => {
        if (narrow && !content) return;
        details.child(h_flex().flex_none().items_center().text_size(11).text_color(t.dim)
          .when(!narrow, (el) => el.w(width)).when(Boolean(content), (el) => el.child(content)));
      };
      cell(dev.lead ? 198 : !dev.terminal && dev.label ? 100 : 80, ticketOwner(t, ticket.assignee, dev, true));
      cell(156, (estimate || spent) && h_flex().gap(5).tooltip(info)
        .when(Boolean(estimate), (line) => line.child(div().child(`est ${estimate}`)))
        .when(Boolean(spent), (line) => line.child(div().text_color(overEstimate(ticket) ? t.ansi3 : t.dim)
          .child(`in doing ${spent}`))));
      cell(36, progress != null && percent());
      cell(52, count > 0 && commentBadge(t, count));
      return narrow ? row.child(heading).child(details) : row;
    }
    details
      .child(pill(status, statusColor(t, status)))
      .child(ticketOwner(t, ticket.assignee, dev))
      .when(progress != null, (el) => el.child(percent()))
      .when(progress == null && Boolean(estimate || spent), (el) => el.child(div().flex_none().text_size(11)
        .text_color(overEstimate(ticket) ? t.ansi3 : t.dim).tooltip(info).child(estimate ? `est ${estimate}` : spent)));
    return narrow ? row.child(heading).child(details) : row;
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
      .child(line().children(STATUSES.map((s) => choice("columns", s, s, s === "done" ? doneTip : `Show or hide ${s} tickets`))))
      .child(line().children(OWNERS.map(([key, label]) => choice("owners", key, label, `Include tickets assigned to ${label}`)))
        .child(seg(t, "cxt-now", "Only NOW", view.onlyNow, "Show only priority tickets",
          (cx) => this.setView({ onlyNow: !view.onlyNow }, cx)))
        .child(seg(t, "cxt-paused", "Hide paused", view.hidePaused, "Exclude paused tickets",
          (cx) => this.setView({ hidePaused: !view.hidePaused }, cx)))
        .child(seg(t, "cxt-waiting", "Hide waiting", view.hideWaiting, "Exclude tickets waiting on dependencies",
          (cx) => this.setView({ hideWaiting: !view.hideWaiting }, cx))));
  }

  card(t, ticket, live) {
    const { id, title, detail, status } = ticket;
    const dev = ticketDev(ticket, live, this), tint = !dev.dim && dev.terminal?.tint;
    const badge = this.activityBadge(t, ticket, live);
    // Auto columns can get very narrow: keep titles on one line; the tooltip has the full text.
    const fit = this.view.boardWidth === "auto" && this.wide;
    const card = v_flex().id(`cxt-card-${id}`).relative().overflow_hidden().flex_none().min_w(0).p(7).gap(4).rounded(6).border_1()
      .border_color(this.form?.ticket?.id === id ? t.accent : t.border)
      .bg(/^#[0-9a-f]{6}$/i.test(tint || "") ? tint + "14" : t.chrome)
      .tooltip(detail ? `${title}\n${detail}` : title)
      .when(!this.form && !this.saving, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.startForm(ticket, cx)))
      .child(h_flex().gap(4).items_start()
        .child(div().flex_none().text_size(11).text_color(t.dim).font_family(t.type?.data).child(id))
        .child(div().flex_1().min_w(0).font_semibold().overflow_hidden().when(fit, (el) => el.truncate())
          .when(Boolean(ticket.paused_at) || closed(status), (el) => el.text_color(t.dim))
          .when(closed(status), (el) => el.line_through()).child(title))
        .when(ticket.priority === "now", (el) => el.child(nowBadge(t)))
        .when(status === "backlog", el => el.child(this.moveToTodoButton(t, id))))
      .when(Boolean(ticket.paused_at || ticket.waiting_on?.length || badge || dev.mismatch || dev.held), (el) =>
        el.child(h_flex().gap(4).items_center().flex_wrap()
          .when(Boolean(ticket.paused_at), (row) => row.child(pill("PAUSED", t.ansi3)))
          .when(Boolean(ticket.waiting_on?.length), (row) => row.child(this.waitingBadge(t, ticket)))
          .when(Boolean(badge), (row) => row.child(badge))
          .children(workWarnings(t, dev))));
    if (ticket.ci) card.child(h_flex().child(TicketsPart.ciBadge(t, ticket, "card")));
    const flagged = flaggedBadge(t, ticket);
    if (flagged) card.child(h_flex().child(flagged));
    if (ticket.kind === "investigation") card.child(h_flex().child(pill("Investigation", t.ansi5)));
    if (investigationReview(ticket) && !this.form && !this.saving)
      card.child(TicketsPart.reportActions(t, this, this.root, ticket, cx => this.refresh(cx)));
    commentPreview(t, ticket, card);
    return ticketFooter(t, ticket, card, dev);
  }

  emptyMessage() {
    if (!this.items.length) return "No tickets yet.";
    if (!this.open.length && (this.layout === "panel" || !this.view.columns.some(closed)))
      return "No open tickets. Show done or canceled tickets to see them here.";
    if (!this.view.columns.length) return "Select a status to show tickets.";
    if (!this.view.owners.length) return "Select an assignee to show tickets.";
    return "No tickets match these filters.";
  }

  board(t, live) {
    const groups = ticketColumns(this.items, this.view);
    const list = this.view.boardView === "list", stacked = list || !this.wide;
    // Auto splits the width left by the drawer between the columns, with no minimum and no
    // horizontal scroll: a scroller would size the row by its content and stop flex from shrinking.
    const auto = this.view.boardWidth === "auto";
    const board = (stacked ? v_flex().id(list ? "cxt-board-list" : "cxt-stack").overflow_y_scrollbar()
      : auto ? h_flex().id("cxt-board").w_full().overflow_hidden()
      : h_flex().id("cxt-board").overflow_x_scrollbar()).flex_1().min_h(0).min_w(0).items_stretch();
    if (list) board.w_full().when(!auto, (el) => el.max_w(1060));
    for (const [status, tickets] of groups) {
      const folded = stacked && (!tickets.length || this.collapsed.has(status));
      const header = h_flex().id(`cxt-section-${status}`).h(28).px(8).gap(5).flex_none().items_center().text_size(11.5)
        .when(list, (el) => el.bg(t.chrome))
        .when(stacked && tickets.length > 0, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            if (folded) this.collapsed.delete(status);
            else this.collapsed.add(status);
            cx.notify();
          }))
        .when(stacked, (el) => el.child(div().text_color(t.dim).child(folded ? "▸" : "▾")))
        .child(div().when(!list, (el) => el.flex_1()).when(auto && !stacked, (el) => el.min_w(0).truncate())
          .font_semibold().text_color(statusColor(t, status)).child(status))
        .child(div().text_color(t.dim).child(String(tickets.length)));
      const group = v_flex().border_color(t.border).child(header);
      if (list) group.flex_none().items_stretch();
      else if (stacked) group.flex_none().border_b_1();
      else if (auto) group.flex_1().flex_basis(0).min_w(0).min_h(0).overflow_hidden().border_r_1();
      else group.flex_none().w(300).min_h(0).border_r_1();
      if (!folded && list) group.children(tickets.map((ticket) => this.row(t, ticket, live)));
      else if (!folded) group.child(v_flex().id(`cxt-column-${status}`).px(6).pb(10).gap(6).items_stretch()
        .when(stacked, (el) => el.flex_none())
        .when(!stacked, (el) => el.flex_1().min_h(0).min_w(0).overflow_y_scrollbar())
        .children(tickets.map((ticket) => this.card(t, ticket, live))));
      board.child(group);
    }
    if ([...groups.values()].some((items) => items.length)) return board;
    return v_flex().flex_1().min_h(0).min_w(0)
      .child(div().flex_none().px(8).py(5).text_size(11.5).text_color(t.dim).child(this.emptyMessage())).child(board);
  }

  header(t, seg, doneTip) {
    const board = this.layout === "board";
    const deciding = board && this.view.boardView === "decisions";
    const count = board ? filterCount(this.view) : 0;
    const showDone = board ? this.view.columns.some(closed) : this.view.showDone;
    const toggleDone = (cx) => {
      if (!board) return this.setView({ showDone: !showDone }, cx);
      // The shortcut and the individual status filters share the same selection.
      const columns = STATUSES.filter((s) => closed(s) ? !showDone : this.view.columns.includes(s));
      this.setView({ columns }, cx);
    };
    const header = h_flex().id("cxt-header").flex_none().px(8).py(5).gap(6).items_center().border_b_1().border_color(t.border)
      .when(board, (el) => el.flex_wrap().child(div().flex_none().font_semibold().text_size(14).child("Director Board")))
      .child(div().when(!board, (el) => el.flex_1()).min_w(0).truncate().text_size(11.5)
        .text_color(t.dim).tooltip(this.path).child(`${this.open.length} open`))
      .when(board, (el) => el.child(h_flex().flex_none().max_w("100%").flex_wrap().rounded(6).bg(t.chrome).p(2)
        .children(["board", "list", "decisions"].map(boardView => {
          const label = boardView === "decisions" ? `To decide · ${TicketsPart.decisionCount(this.decisions)}`
            : boardView === "board" ? "Board" : "List";
          const selected = this.view.boardView === boardView;
          const tab = boardView === "decisions" ? decisionSegment(seg) : seg;
          return tab(t, `cxt-view-${boardView}`, label, selected, null, (cx) => {
            if (!selected) this.setView({ boardView }, cx);
          }).when(selected, (button) => button.bg(t.selected));
        }))));
    if (deciding) return header
      .when(!this.decisionDraft && !this.saving, el => el
        .child(seg(t, "cxt-new-decision", "+ Decision", false, "Ask a question about one or more tickets",
          cx => this.startDecision("add", null, cx)))
        .child(seg(t, "cxt-all-decisions", this.view.showDecisions ? "✓ Show all" : "Show all", this.view.showDecisions,
          "Include deferred, answered, dropped, acknowledged and reverted decisions", cx => this.setView({ showDecisions: !this.view.showDecisions }, cx))));
    return header
      .when(board, (el) => el.child(seg(t, "cxt-filters", `Filters · ${count}`, this.filtersOpen || count > 0,
        "Show or hide board filters", (cx) => { this.filtersOpen = !this.filtersOpen; cx.notify(); })))
      .child(this.form || this.saving ? disabledButton(t, "cxt-new", "+ New", "Finish editing the current ticket first")
        : seg(t, "cxt-new", "+ New", false, "Add a ticket", (cx) => this.startForm(null, cx)))
      .child(h_flex().id("cxt-done").flex_none().px(6).h(20).items_center()
        .cursor_pointer().tooltip(doneTip).text_size(11).text_color(showDone ? t.accent : t.dim)
        .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => toggleDone(cx))
        .child(showDone ? "✓ Show done" : "Show done"))
      .when(board, (el) => el.child(h_flex().id("cxt-width").flex_1().min_w(0).justify_end().items_center().gap(5)
        .when(Boolean(this.watch), row => row.child(div().id("cxt-watch").min_w(0).truncate().mr(8).text_size(11.5)
          .text_color(this.watch.error ? t.ansi1 : this.watch.pending && this.watch.enabled ? t.accent : t.dim)
          .tooltip(watchLabel(this.watch) + "\nSettings → Lead → Wake on events")
          .child(watchLabel(this.watch))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child("Board layout"))
        .child(h_flex().flex_none().rounded(6).bg(t.chrome).p(2)
          .children([["default", "Default", "Fixed-width columns"], ["auto", "Auto", "Fit columns to the window"]]
            .map(([boardWidth, label, tip]) => {
              const selected = this.view.boardWidth === boardWidth;
              return seg(t, `cxt-width-${boardWidth}`, label, selected, tip, (cx) => {
                if (!selected) this.setView({ boardWidth }, cx);
              }).when(selected, (button) => button.bg(t.selected));
            })))));
  }

  render(t, seg, live) {
    this.nextDevDeadline = Infinity;
    if (this.items?.some(ticket => ticket.ci)) this.nextDevDeadline = Date.now() + 60000;
    for (const ticket of this.open || []) {
      if (TicketsPart.matchDev(ticket, live)) this.binding(ticket).seen = true;
    }
    const board = this.layout === "board";
    const root = v_flex().id("cxt-panel").min_h(0).min_w(0);
    if (board) root.size_full().overflow_hidden().bg(t.background).text_color(t.foreground).text_size(12.5);
    else root.flex_1();
    const note = (text, color) => div().p(10).text_size(12).text_color(color || t.dim).child(text);
    const editing = this.saving || this.form;
    const editor = () => this.saving ? note("Saving…") : this.editor(t, seg, live);
    if (!board && editing) return root.child(editor());
    if (this.closeNotice) root.child(note(this.closeNotice, t.ansi3));
    if ((!editing || (board && this.view.boardView === "decisions")) && this.saveError) root.child(note(this.saveError, t.ansi1));
    if (this.error && !editing) return root.child(note(this.error, t.ansi1));
    if (!this.items) return root.child(note("Loading tickets…"));

    const omitted = this.omitted ? ` (${this.omitted} older tickets omitted: claudex-ticket list --all)` : "";
    root.child(this.header(t, seg, "Include done and canceled tickets" + omitted));
    if (!board) {
      const shown = listTickets(this.items, this.view.showDone);
      return root.child(v_flex().id("cxt-list").flex_1().min_h(0).overflow_y_scrollbar()
        .children(shown.map((item) => this.row(t, item, live)))
        .when(!shown.length, (el) => el.child(note(this.emptyMessage()))));
    }

    const deciding = this.view.boardView === "decisions";
    if (!deciding && this.filtersOpen) root.child(this.filters(t, seg, "Show or hide done tickets" + omitted));
    // Measure the space left for tickets after the drawer has taken its share.
    const viewport = v_flex().id("cxt-viewport").flex_1().min_w(0).min_h(0).overflow_hidden()
      .on_size_change(({ width }, cx) => {
        const wide = width / (settings().zoom || 1) >= 700;
        if (wide !== this.wide) { this.wide = wide; cx.notify(); }
      }).child(deciding ? this.decisionList(t, decisionSegment(seg)) : this.board(t, live));
    return root.child(h_flex().flex_1().min_w(0).min_h(0).items_stretch().child(viewport)
      .when(Boolean(this.form), (el) => el.child(v_flex().id("cxt-drawer").flex_none().w(420).max_w("65%").min_w(280)
        .min_h(0).border_l_1().border_color(t.border).bg(t.chrome).child(editor()))));
  }
}
