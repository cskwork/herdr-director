// 원본 mod를 한국어 표시 계층(mods/director/ko.js)에 연결한다. 여러 번 실행해도 결과가 같다.
// ko.js가 감싸는 이름만 ko.js에서 가져오게 하고, sectionLabel에 한 줄을 넣는다. 줄 수를 지켜 원본과 비교하기 쉽게 한다.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const mod = new URL("../mods/director/", import.meta.url);
const wrapped = new Set(["div", "h_flex", "v_flex", "InputState", "TextareaState"]);
// layout.js는 Director 레이아웃을 켤 때 다른 mod 폴더로 복사된다. 그곳에는 ko.js가 없으므로 연결하지 않는다.
const skip = new Set(["ko.js", "ko-strings.js", "layout.js"]);
const label = "export function sectionLabel(t, text) {\n";
// 원본 테스트는 import를 지우고 함수만 떼어 실행하므로 translate가 없을 수 있다.
const hook = '  text = typeof translate === "function" ? translate(text) : text;\n';
const names = list => list.split(",").map(name => name.trim()).filter(Boolean);
let linked = 0;

for (const file of readdirSync(mod).filter(name => name.endsWith(".js") && !skip.has(name))) {
  const url = new URL(file, mod), before = readFileSync(url, "utf8");
  let after = before.replace(/^import \{([^}\n]*)\} from "(gpui-kit|gpui-base)";$/gm, (line, list, from) => {
    const ours = names(list).filter(name => wrapped.has(name)), rest = names(list).filter(name => !wrapped.has(name));
    if (!ours.length) return line;
    if (file === "components.js" && from === "gpui-kit") ours.push("translate");
    return (rest.length ? `import { ${rest.join(", ")} } from "${from}"; ` : "") + `import { ${ours.join(", ")} } from "./ko.js";`;
  });
  // sectionLabel은 글자를 하나씩 나눠 그리므로 나누기 전에 바꿔야 한다.
  if (file === "components.js" && !after.includes(hook)) {
    if (after.includes(label)) after = after.replace(label, label + hook);
    else console.warn("경고: sectionLabel을 찾지 못했다. 구역 제목은 영어로 보인다.");
  }
  for (const [, what] of after.matchAll(/^import\s+([^;"]*?)\s+from "gpui-(?:kit|base)"/gm))
    if (what.startsWith("*") || names(what.replace(/[{}]/g, "")).some(name => wrapped.has(name.split(" ")[0])))
      throw new Error(`${file}: 연결하지 못한 import가 있다. ko/apply.mjs를 원본에 맞게 고쳐야 한다: ${what}`);
  if (after.includes('from "./ko.js"')) linked++;
  if (after !== before) writeFileSync(url, after);
}
if (!linked) throw new Error("연결된 파일이 없다. 원본 구조가 바뀌었는지 확인해야 한다.");
console.log(`한국어 연결: ${linked}개 파일`);
