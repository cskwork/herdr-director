// Claudex: the words each engine uses for its own settings, and small formatters for the headers.
// Pure module (no imports): testable with node.

export function engineTint(key, agent, fallback) {
  if (key === "claude") return "#D97757";
  if (key === "codex") return "#4E8DEB";
  return /^#[0-9a-f]{6}$/i.test(agent?.tile) ? agent.tile : fallback;
}

// Claude Code permission modes (`permissionMode` in its transcript): [label, tooltip].
export const PERMISSION = {
  default: ["Default permissions", "Asks before edits and commands"],
  acceptEdits: ["Accept edits", "Edits files without asking; asks before commands"],
  plan: ["Plan mode", "Read-only: plans, does not edit"],
  auto: ["Auto mode", "A classifier approves safe actions; asks before risky ones"],
  bypassPermissions: ["Bypass permissions", "--dangerously-skip-permissions: acts without asking"],
  dontAsk: ["Don't ask", "Refuses anything not pre-approved"],
};

// {label, tip, danger} of a Claude Code permission mode (raw string from claudex-status).
export function claudePermission(mode) {
  const p = PERMISSION[mode];
  if (p) return { label: p[0], tip: p[1], danger: mode === "bypassPermissions" };
  return { label: String(mode), tip: "Permission mode", danger: false };
}

// Codex access preset from its approval policy and sandbox (turn_context of the rollout).
export function codexAccess(approval, sandbox) {
  if (approval === "never" && sandbox === "danger-full-access") {
    return { label: "Full access", tip: "--dangerously-bypass-approvals-and-sandbox: no approvals, no sandbox", danger: true };
  }
  if (approval === "on-request" && sandbox === "workspace-write") {
    return { label: "Auto", tip: "Approvals: on-request · Sandbox: workspace-write", danger: false };
  }
  if (approval === "on-request" && sandbox === "read-only") {
    return { label: "Read only", tip: "Approvals: on-request · Sandbox: read-only", danger: false };
  }
  const text = `Approvals: ${approval || "?"} · Sandbox: ${sandbox || "?"}`;
  return { label: text, tip: text, danger: sandbox === "danger-full-access" };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");

// "14:05" when the reset is today, else "Dec 8 14:05" (local time, 24 h).
export function fmtReset(epochSec, now = Date.now()) {
  if (epochSec == null || !Number.isFinite(Number(epochSec))) return null;
  const d = new Date(Number(epochSec) * 1000), n = new Date(now);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return same ? hm : `${MONTHS[d.getMonth()]} ${d.getDate()} ${hm}`;
}

// Token counts: "950", "92k", "1.2M", "1M" (no trailing ".0").
export function tok(n) {
  if (n == null || !Number.isFinite(Number(n))) return "?";
  const v = Number(n);
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k`;
  return String(Math.round(v));
}

// "now", "5 min ago", "2 h ago", "3 d ago" (ms timestamps).
export function ago(ms, now = Date.now()) {
  if (ms == null || !Number.isFinite(Number(ms))) return null;
  const s = Math.max(0, Math.round((now - Number(ms)) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

// Tooltip name of a usage limit window ("5h", "week", "week opus", "day"…).
export function limitTip(label) {
  if (label === "5h") return "5-hour usage limit";
  if (label === "week") return "Weekly usage limit";
  if (label === "day") return "Daily usage limit";
  const m = /^week (.+)$/.exec(label || "");
  if (m) return `Weekly ${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} usage limit`;
  return `${label} usage limit`;
}
