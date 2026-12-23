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

// config.json의 role_defaults: 역할(lead, dev)과 엔진마다 모델과 추론 수준의 기본값을 따로 둔다.
// 저장된 값과 섞으면 역할 교체나 설정 저장 때 프로젝트 설정으로 굳으므로, 실행하거나 화면에 보일 때만 읽는다.
// 원본 동기화가 파일을 통째로 바꾸므로 여기서 다시 넣는다. [파일, 원본 줄, 바꾼 줄, 표시 전용]
const choice = 'const defaultChoice = value => value ? `Default (${value})` : "Default";\n';
const effort = '        spec.effort = effort if effort is not None else _text(defaults.get("effort"))\n';
const patches = [
  ["main.js", choice, choice + `const roleDefault = (config, role, engine) => {
  const saved = config?.role_defaults?.[role]?.[engine];
  return Object.fromEntries(["model", "effort"].filter(k => validText(saved?.[k])).map(k => [k, saved[k]]));
};
const withRoleDefault = (values, config, role, engine) => {
  const preset = roleDefault(config, role, engine);
  return values && { ...values, model: values.model || preset.model || "", effort: values.effort || preset.effort || "" };
};
const shownDefaults = (defaults, config, role, engine) => {
  const preset = roleDefault(config, role, engine);
  const effort = variantLevel(engine, preset.model) || preset.effort;
  return { ...defaults, ...preset, ...(preset.model && { modelId: preset.model }), ...(effort && { effort, effortSource: "config" }) };
};
`],
  ["main.js", "this.leadEngineFlags(lead, snapshot.leadBase.argv)",
    'this.leadEngineFlags(withRoleDefault(lead, snapshot.config, "lead", lead.engine), snapshot.leadBase.argv)'],
  ["main.js", "const defaults = accountDefaults(cx, engine, account);\n",
    "const defaults = shownDefaults(accountDefaults(cx, engine, account), this.config, role, engine);\n", true],
  ["main.js", "const model = concrete(lead.model) || accountDefaults(",
    'const model = concrete(lead.model) || roleDefault(this.config, "lead", lead.engine).model || accountDefaults(', true],
  ["main.js", "const agent = roles.dev.agents?.[key] || {};\n    const model = concrete(agent.model)",
    'const agent = withRoleDefault(roles.dev.agents?.[key] || {}, this.config, "dev", key);\n    const model = concrete(agent.model)', true],
  ["main.js", "this.sessionLabels(cx, engine, st && { ...st, state }, settings)",
    'this.sessionLabels(cx, engine, st && { ...st, state }, withRoleDefault(settings, this.config, "dev", engine))', true],
  ["main.js", "? { ...roles.lead, account: this.leadAccountDir(roles.lead) } : null);",
    '? { ...withRoleDefault(roles.lead, this.config, "lead", engine), account: this.leadAccountDir(roles.lead) } : null);', true],
  // 목록(listing)은 설정 창이 저장할 값의 바탕이므로 저장된 값만 돌려준다.
  ["bin/director-dev", effort, effort + `        preset = None if listing else self.cfg
        for name in ("role_defaults", "dev", key):
            preset = preset.get(name) if isinstance(preset, dict) else None
        if isinstance(preset, dict):
            if model is None:
                spec.model = spec.model or _text(preset.get("model"))
            if effort is None:
                spec.effort = spec.effort or _text(preset.get("effort"))
`],
];
for (const [file, from, to, display] of patches) {
  const url = new URL(file, mod), before = readFileSync(url, "utf8");
  if (before.includes(to)) continue;
  if (before.split(from).length === 2) writeFileSync(url, before.replace(from, () => to));
  else if (display) console.warn(`경고: ${file}에서 role_defaults를 보여 줄 자리를 찾지 못했다. 화면의 기본값 표시만 다를 수 있다: ${from.trim()}`);
  else throw new Error(`${file}: role_defaults를 넣을 자리를 찾지 못했다. ko/apply.mjs를 원본에 맞게 고쳐야 한다: ${from.trim()}`);
}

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
