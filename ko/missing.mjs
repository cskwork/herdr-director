// 표준 입력으로 받은 git diff에서 새로 생긴 화면 문구 가운데 사전에 없는 것을 찾는다.
import { readFileSync } from "node:fs";
import { strings } from "./load.mjs";

const shape = text => text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}|\{[a-z]\}/g, "{}");
const known = new Set(Object.keys(strings).map(shape)), found = new Set();
for (const line of readFileSync(0, "utf8").split("\n")) {
  if (!/^\+(?!\+\+)/.test(line) || /^\+\s*(\/\/|import )/.test(line)) continue;
  for (const [literal] of line.matchAll(/"(?:[^"\\]|\\.)+"|`(?:[^`\\]|\\.)+`/g)) {
    const text = shape(literal.slice(1, -1).replace(/\\"/g, '"')).trim();
    if (/^(?:\{\} )?[+✓▸▾]?\s?[A-Z][a-z]/.test(text) && !/^Director: |^[A-Z]\w+(?:\/|\.\w)/.test(text) && !known.has(text)) found.add(text);
  }
}
for (const text of found) console.log(`- \`${text}\``);
