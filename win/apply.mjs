// 원본 mod를 Windows 계층(mods/director/win.js, mods/director/win/)에 연결한다. 여러 번 실행해도 결과가 같다.
// 바꾼 줄은 macOS와 Linux에서 원본과 똑같이 동작한다. 원본이 바뀌어 고칠 줄을 찾지 못하면 오류로 멈춘다.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url), mod = new URL("mods/director/", root);
const ABS = String.raw`/^(\/|[A-Za-z]:\/)/.test`;
const PY = 'globalThis.directorWin?.python ?? "python3"';
const BIN = "getattr(sys, '_director_bin', None) or Path(__file__).resolve().parent";

const edits = {
  "mods/director/main.js": [
    ['info.source.startsWith("/")', `${ABS}(info.source)`],
    ['!verified?.root?.startsWith("/")', `!${ABS}(verified?.root ?? "")`],
    ['label.startsWith("/")', `${ABS}(label)`],
    ['selected.startsWith("/")', `${ABS}(selected)`],
    ['!account.startsWith("/")', `!${ABS}(account)`],
    ["| python3 -I ${helper}", `| \${${PY}} -I \${helper}`],
    ["command: `python3 ${quote(", `command: \`\${${PY}} \${quote(`],
    ["${account}python3 ${quote(", `\${account}\${${PY}} \${quote(`],
    ["lead_path=${quote(bin)}:", "lead_path=${quote(globalThis.directorWin?.binPath(bin) ?? bin)}:"],
    ["[...prefix.map(quote), 'PATH=", "[...(globalThis.directorWin?.env(prefix) ?? prefix.map(quote)), 'PATH="],
    ['claude && prompt ? ["--append-system-prompt", prompt]',
      'claude && prompt ? this.prompts.file ? ["--append-system-prompt-file", this.prompts.file] : ["--append-system-prompt", prompt]'],
    ['claude: book ? core + "\\n\\n" + book : core };',
      'claude: book ? core + "\\n\\n" + book : core };\n      if (globalThis.directorWin) this.prompts.file = await globalThis.directorWin.savePrompt(this.prompts.claude);'],
    ["await hcSend(terminal, `bash -c '[[ -O ${dir} && ! -L ${dir} ]] && source ${path}'`)",
      "await hcSend(terminal, globalThis.directorWin ? `( [[ -O ${dir} && ! -L ${dir} ]] && source ${path} )` : `bash -c '[[ -O ${dir} && ! -L ${dir} ]] && source ${path}'`)"],
  ],
  "mods/director/activity.py": [
    ['lead.project.startswith("/")', '(lead.project.startswith("/") or lead.project[1:3] == ":/")'],
  ],
  "mods/director/layout.py": [['HELPERS = ("layout.js", "accent.js")', 'HELPERS = ("layout.js", "accent.js", "win.js")']],
  "mods/director/bin/director-status": [
    ['"system": "--append-system-prompt" in flags', '"system": bool({"--append-system-prompt", "--append-system-prompt-file"} & set(flags))'],
  ],
  "mods/director/bin/director-dev": [
    ['if line.startswith(("/", "~/"))]', 'if line.startswith(("/", "~/")) or line[1:3] == ":/"]', 2],
    ['here = Path(__file__).resolve().parent / "director-statusline"', `here = Path(${BIN}) / "director-statusline"`],
    ['os.environ["PATH"] = str(Path(__file__).resolve().parent) +', `os.environ["PATH"] = str(${BIN}) +`],
    // Codex는 신뢰한 폴더를 c:\users\me처럼 소문자와 \로 저장한다.
    ['path = json.dumps(cwd, ensure_ascii=False)',
      'path = json.dumps(cwd.replace("/", "\\\\").lower() if os.name == "nt" else cwd, ensure_ascii=False)'],
  ],
  "install.sh": [
    ['MENU_RUN = [str(herdr / "mods/director/bin/director-open"), "--menu"]',
      'MENU_RUN = [str(herdr / ("data/director/win/bin/director-open.exe" if os.name == "nt" else "mods/director/bin/director-open")), "--menu"]'],
  ],
};

for (const [file, list] of Object.entries(edits)) {
  const url = new URL(file, root), before = readFileSync(url, "utf8");
  let after = before;
  for (const [from, to, count = 1] of list) {
    if (after.split(to).length - 1 === count) continue;
    const found = after.split(from).length - 1;
    if (found !== count) throw new Error(`${file}: 고칠 줄이 ${count}개여야 하는데 ${found}개다. win/apply.mjs를 원본에 맞게 고쳐야 한다: ${from}`);
    after = after.replaceAll(from, () => to);
  }
  if (after !== before) writeFileSync(url, after);
}

let linked = 0;
for (const file of readdirSync(mod).filter(name => name.endsWith(".js") && name !== "win.js")) {
  const url = new URL(file, mod), before = readFileSync(url, "utf8");
  const after = before.replace(/^(import \{[^}]*\} from )"herdr";/gm, '$1"./win.js";');
  if (/from "herdr"/.test(after)) throw new Error(`${file}: 연결하지 못한 herdr import가 있다.`);
  if (after.includes('from "./win.js"')) linked++;
  if (after !== before) writeFileSync(url, after);
}
if (!linked) throw new Error("연결된 파일이 없다. 원본 구조가 바뀌었는지 확인해야 한다.");
console.log(`Windows 연결: ${linked}개 파일`);
