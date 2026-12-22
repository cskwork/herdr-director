// Feed GPUI recorders through the same component and theme code as the native views.
import { readFileSync } from "node:fs";
import * as accent from "../mods/director/accent.js";
import * as tokens from "../mods/director/director.js";

function load(name, result, imports) {
  const source = readFileSync(new URL("../mods/director/" + name + ".js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "");
  return Function(...Object.keys(imports), source + "\nreturn " + result)(...Object.values(imports));
}

export function directorHost(element, shared = () => null) {
  const directorTheme = load("theme", "directorTheme", {
    ...tokens, ...accent, shared, fonts: () => ["Helvetica Neue", "Menlo"], settings: () => ({}), theme: () => ({}),
  });
  const components = load("components", "({ initControls, releaseControls, hover, focusRing, transition, button, smallButton, navTab, paneBanner, panelHeader, data, badge, iconButton, activitySignal, statusPill, engineIcon, agentTile, effortSlider, progressBar, statusPillColor, countPill, card, emptyState, chip, directorIcon, directorMark, directorMarkPath, popoverTrigger, sectionLabel, toggle, toast })",
    { ...tokens, Switch: { new: element }, div: element, h_flex: element, v_flex: element, image: element, svg: element });
  return { ...tokens, ...accent, ...components, directorTheme, svg: element };
}
