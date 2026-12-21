import { fonts, settings, theme } from "herdr";
import { palette, resolveType } from "./director.js";

let nativeType;
const variants = new Map();

// Resolve the available fonts once, but read appearance on every draw.
export function directorTheme(cx, reducedMotion = false) {
  const colors = palette(cx?.theme?.()?.appearance ?? theme(), reducedMotion);
  if (!variants.has(colors)) {
    nativeType ??= resolveType(fonts(), settings());
    variants.set(colors, Object.freeze({ ...colors, type: nativeType }));
  }
  return variants.get(colors);
}
