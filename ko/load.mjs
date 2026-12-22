// Herdr 밖에서 ko.js를 불러온다. gpui 모듈은 인자로 받은 대역을 쓴다.
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL(`../mods/director/${name}`, import.meta.url), "utf8");
const strip = source => source.replace(/^import .*$/gm, "").replace(/^export default /m, "return ").replace(/^export /gm, "");

export const strings = Function(strip(read("ko-strings.js")))();
export const load = (kit = {}, base = {}) => Function("kit", "base", "strings",
  strip(read("ko.js")) + "\nreturn { translate, div, h_flex, v_flex, InputState, TextareaState, HOLE };")(kit, base, strings);
