import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { agentIdentity, buttonSize, dark, light, palette, resolveType, type } from "../mods/claudex/director.js";
import { directorHost } from "./director-host.js";

function contrast(first, second) {
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255)
      .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("the same mounted view follows GPUI appearance and ignores host accent overrides", () => {
  const { directorTheme } = directorHost();
  const theme = { appearance: "dark", colors: { accent: "#123456" } };
  const cx = { theme: () => theme };
  const night = directorTheme(cx);
  assert.equal(night.action, "#FF7952");
  assert.equal(night.backdrop, "#0E1013");
  theme.appearance = "light";
  const day = directorTheme(cx);
  assert.equal(day.action, light.action);
  assert.equal(day.background, light.backdrop);
  assert.equal(day.ansi2, light.working);
  assert.equal(directorTheme(cx, true).reducedMotion, true);
  assert.equal(day.reducedMotion, false);
  theme.appearance = "dark";
  assert.equal(directorTheme(cx), night);
  assert.equal(palette({ background: "#ffffff" }).appearance, "light");
  assert.equal(palette({ background: "#141414" }).appearance, "dark");
  assert.equal(palette().appearance, "dark");
});

test("AA ink on every reading surface, including hover and selection, with documented light minima", () => {
  const minimum = { text: "13.36", secondary: "7.82", muted: "5.39", action: "5.29", attention: "5.54",
    working: "5.60", doing: "5.44", review: "6.11", danger: "5.38" };
  for (const mode of ["dark", "light"]) {
    const t = palette(mode);
    for (const [role, min] of Object.entries(minimum)) {
      const ratios = ["backdrop", "tile", "panel", "hover", "selected"].map(bg => contrast(t[role], t[bg]));
      assert.ok(Math.min(...ratios) >= 4.5, mode + " " + role);
      if (mode === "light") assert.equal(Math.min(...ratios).toFixed(2), min, role);
    }
    assert.equal(contrast(t.ink, t.primary).toFixed(2), "7.36");
    assert.equal(contrast(t.ink, t.primaryHover).toFixed(2), "9.15");
  }
});

test("font stacks resolve to one installed family in order", () => {
  assert.equal(type.title, 25);
  assert.equal(resolveType(["Arial", "Helvetica", "Helvetica Neue"]).ui, "Helvetica Neue");
  assert.equal(resolveType(["Arial", "Helvetica"]).ui, "Helvetica");
  assert.equal(resolveType(["Arial"]).ui, "Arial");
  assert.equal(resolveType(["Consolas", "Menlo"]).data, "Menlo");
  assert.equal(resolveType(["Consolas"]).data, "Consolas");
  assert.equal(resolveType([], { font_family: "Local mono" }).data, "Local mono");
});

test("dev numbers determine symbol and accent across providers, cycles and appearances", () => {
  const names = ["asterisk", "slashes", "sparkle", "grid"];
  for (const mode of ["dark", "light"]) {
    const t = palette(mode), c = mode === "dark" ? dark : light;
    for (const number of [1, 2, 3, 4, 5, 6, 12, 103]) {
      const i = (number - 1) % 4;
      const identity = agentIdentity(t, String(number));
      assert.deepEqual(identity, { number, symbol: names[i], color: [c.action, c.doing, c.attention, c.review][i] });
      assert.ok(existsSync(new URL("../mods/claudex/brand/" + identity.symbol + ".svg", import.meta.url)));
    }
    for (const invalid of ["codex", 0, -1, 2.5, null, "", Infinity]) assert.equal(agentIdentity(t, invalid), null);
  }
});

test("compact buttons, tabs and popover triggers share desktop sizes and focus rings", () => {
  assert.deepEqual(buttonSize, { height: 28, small: 24, padding: 8, smallPadding: 5, gap: 4, icon: 16 });
  assert.equal(type.control, 13);
  function element() {
    const el = new Proxy({ attrs: {} }, { get: (node, key) => node[key] ?? ((value, apply) => {
      if (key === "when" && value) apply(el);
      else node.attrs[key] = value ?? true;
      return el;
    }) });
    return el;
  }
  const { button, smallButton, iconButton, navTab, popoverTrigger, directorIcon } = directorHost(element);
  const t = palette("dark"), click = () => {}, icon = directorIcon(t, "plus");
  assert.equal(icon.attrs.size, buttonSize.icon);
  for (const control of [button(t, null, "new", "New ticket", click), iconButton(t, null, "add", icon, "Add", click),
    navTab(t, null, "board", "Board", true, click), popoverTrigger(t, null, "more", "More", click, icon)]) {
    assert.equal(control.attrs.h, buttonSize.height);
    assert.equal(control.attrs.text_size, type.control);
    assert.equal(typeof control.attrs.focus, "function");
  }
  const small = smallButton(t, null, "brief", "Brief", click);
  assert.equal(small.attrs.h, buttonSize.small);
  assert.equal(small.attrs.px, buttonSize.smallPadding);
  assert.equal(typeof small.attrs.focus, "function");
});

test("activity and hover use native timing only while enabled, focus stays immediate", () => {
  const calls = [];
  function element() {
    const el = new Proxy({}, { get: (_, method) => (...args) => {
      calls.push([method, ...args]);
      if (method === "when" && args[0]) args[1](el);
      return el;
    } });
    return el;
  }
  const { initControls, releaseControls, activitySignal, button, directorTheme, agentTile } = directorHost(element);
  for (const reduced of [false, true]) {
    const t = directorTheme(null, reduced);
    for (const state of ["working", "doing", "waiting", "idle", "done"]) {
      calls.length = 0;
      activitySignal(t, state);
      const active = state === "working" || state === "doing";
      assert.deepEqual(calls.filter(([m]) => m === "bg").map(([, color]) => color), Array(6).fill(active ? t[state] : t.muted));
      const loops = calls.filter(([m]) => m === "loop");
      assert.equal(loops.length, active && !reduced ? 6 : 0);
      assert.ok(loops.every(([, property, policy]) => property === "height" && policy.period === 1650));
    }
    const view = {};
    let clicks = 0, releases = 0;
    const handle = { release: () => releases++ };
    initControls(view, { focus_handle: () => handle }, ["go"]);
    button(t, view, "go", "Go", () => clicks++, "primary");
    assert.ok(calls.some(([m]) => m === "focus"));
    assert.ok(calls.some(([m, h]) => m === "track_focus" && h === handle));
    const transitions = calls.filter(([m]) => m === "transition");
    assert.equal(transitions.length, reduced ? 0 : 1);
    if (!reduced) {
      assert.equal(transitions[0][2].duration, 120);
      calls.find(([m]) => m === "on_hover")[1](true, { notify() {} });
      assert.equal(view.directorHover, "go");
    }
    const key = calls.find(([m]) => m === "on_key_down")[1];
    for (const keystroke of ["enter", "space", "a"]) key({ keystroke }, { stop_propagation() {} });
    key({ keystroke: "enter", is_held: true }, { stop_propagation() {} });
    assert.equal(clicks, 2);
    releaseControls(view);
    assert.equal(releases, 1);
    agentTile(t, 5);
    assert.ok(calls.some(([method, text]) => method === "child" && text === "Dev 05"));
  }
});
