// Shared by Director and its optional tab renderer. Keep the saved swatch independent of appearance.
export const defaultAccent = "#FF7952";
export const accentKey = "director.accent";
export const presets = [
  ["Orange", defaultAccent], ["Blue", "#539BFF"], ["Violet", "#AE83FF"],
  ["Pink", "#F363AA"], ["Teal", "#15B8AB"], ["Lime", "#A1CF42"],
];

export const dark = Object.freeze({
  backdrop: "#0E1013", panel: "#15181D", tile: "#1C2026", stroke: "#30343C", divider: "#272B32",
  text: "#F4F4F2", secondary: "#AFB5C0", muted: "#979FAB", action: defaultAccent, attention: "#F4C36D",
  working: "#66DBB0", doing: "#89B5FF", review: "#C5A3FF", danger: "#FF8791",
});
export const light = Object.freeze({
  backdrop: "#E9EDF2", panel: "#FFFFFF", tile: "#F4F6F9", stroke: "#C6CDD7", divider: "#DBE0E7",
  text: "#171C23", secondary: "#394351", muted: "#505B69", action: "#A53414", attention: "#795000",
  working: "#076448", doing: "#2359A1", review: "#6937A4", danger: "#AD203B",
});

export function parseAccent(value) {
  const match = typeof value === "string" && /^#?([\da-f]{6})$/i.exec(value.trim());
  return match ? "#" + match[1].toUpperCase() : null;
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hexColor = channels => "#" + channels.map(v => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();

// Keep the last hue on the gray axis, and saturation at black. Neither can be recovered from RGB.
export function accentHSV(hex, previous) {
  const [r, g, b] = rgb(hex), max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
  let h = previous?.h ?? 0;
  if (delta) {
    const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    h = (sector * 60 + 360) % 360;
  }
  return { h, s: max ? delta / max : previous?.s ?? 0, v: max / 255 };
}

export function accentHex({ h, s, v }) {
  const sector = h / 60, high = 255 * v, low = high * (1 - s);
  const mid = low + (high - low) * (1 - Math.abs(sector % 2 - 1));
  return hexColor([[high, mid, low], [mid, high, low], [low, high, mid],
    [low, mid, high], [mid, low, high], [high, low, mid]][Math.floor(sector) % 6]);
}

export function mix(from, to, amount) {
  const end = rgb(to);
  return hexColor(rgb(from).map((v, i) => v + amount * (end[i] - v)));
}

function luminance(hex) {
  const [r, g, b] = rgb(hex).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Move only as far toward white or black as needed. Check the rounded sRGB result.
function shade(hex, min, max) {
  const y = luminance(hex);
  if (y >= min && y <= max) return hex;
  const lighten = y < min;
  let lo = 0, hi = 1, result = lighten ? "#FFFFFF" : "#000000";
  const end = result;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2, candidate = mix(hex, end, mid);
    if (lighten ? luminance(candidate) < min : luminance(candidate) > max) lo = mid;
    else { hi = mid; result = candidate; }
  }
  return result;
}

// Leave room for the hover shade and for AA text on selected rows and translucent chips.
// If a choice matches an engine or status, separate the action by brightness as well as by icon.
export function actionColor(hex, c) {
  const semantic = [c.action, c.working, c.attention, c.danger, c.doing, c.review];
  const action = c === light ? shade(hex, 0.025, 0.085) : shade(hex, 0.39, 0.7);
  const channels = rgb(action);
  const close = semantic.some(color => rgb(color).every((v, i) => Math.abs(v - channels[i]) < 24));
  if (!close) return action;
  return c === light ? shade(hex, 0.025, 0.045) : shade(hex, 0.71, 0.75);
}
