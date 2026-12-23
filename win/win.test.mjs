import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const source = readFileSync(join(repo, "mods/director/win.js"), "utf8");
let copies = 0;

// win.js를 가짜 Herdr와 함께 불러온다.
async function load(home, extra = {}) {
  const calls = [];
  const herdr = {
    home: () => home, appHome: () => home + (home.includes("\\") ? "\\app" : "/app"), hc: {}, watchFolder: {},
    readTextFile: async path => (path.endsWith("win.json") ? '{"python":"C:/Py/python.exe","git":"C:/Git","tmp":"C:/T"}' : null),
    writeTextFile: async (...args) => { calls.push(["write", ...args]); },
    exec: async (...args) => { calls.push(args); return { code: 0, stdout: "", stderr: "" }; },
    run: (...args) => { calls.push(["run", ...args]); return null; },
    terminals: () => [], spaces: () => [], panes: () => [], props: () => ({}), focused: () => null, ...extra,
  };
  globalThis.herdrMock = herdr;
  delete globalThis.directorWin;
  const code = source.replace('import * as herdr from "herdr";', "const herdr = globalThis.herdrMock;") + `\n// ${copies++}`;
  return { win: await import("data:text/javascript;base64," + Buffer.from(code).toString("base64")), herdr, calls };
}
const windows = extra => load("C:\\Users\\me", extra);

test("macOS와 Linux에서는 Herdr의 원래 함수를 그대로 쓴다", async () => {
  const { win, herdr, calls } = await load("/Users/me");
  for (const name of ["home", "appHome", "props", "spaces", "panes", "focused", "terminals", "run", "readTextFile", "writeTextFile"])
    assert.equal(win[name], herdr[name], name);
  await win.exec("python3", ["-c", "1"], { timeout: 5 });
  assert.deepEqual(calls, [["python3", ["-c", "1"], { timeout: 5 }]]);
  assert.equal(globalThis.directorWin, undefined);
});

test("경로를 /로 바꾸고 같은 값에는 같은 객체를 돌려준다", async () => {
  const list = [{ folder: "C:\\code\\my app", tabs: [{ cwd: "D:\\x" }], name: "a\\b" }];
  const { win } = await windows({ spaces: () => list });
  assert.deepEqual(win.spaces(), [{ folder: "C:/code/my app", tabs: [{ cwd: "D:/x" }], name: "a\\b" }]);
  assert.equal(win.spaces(), win.spaces());
  assert.equal(win.home(), "C:/Users/me");
});

test("명령을 Windows 프로그램으로 바꾼다", async () => {
  const { win, calls } = await windows();
  const py = ["-I", "-X", "utf8", "C:/Users/me/app/mods/director/win/py.py"];
  for (const [command, args, program, words] of [
    ["python3", ["-B", "x.py"], "C:/Py/python.exe", [...py, "--literal", "-B", "x.py"]],
    ["env", ["LC_ALL=C", "git", "status"], "git", ["status"]],
    ["env", ["A=1", "python3", "x.py"], "C:/Py/python.exe", [...py, "--env", "A=1", "--literal", "x.py"]],
    ["env", ["-u", "HC_SCOPE", "hc", "ls"], "C:/Py/python.exe", [...py, "--exec", "env", "-u", "HC_SCOPE", "hc", "ls"]],
    ["bash", ["-c", "true"], "C:/Py/python.exe", [...py, "--exec", "bash", "-c", "true"]],
    ["grep", ["it's"], "C:/Py/python.exe", [...py, "--exec", "grep", "it's"]],
    ["hc", ["ls"], "hc", ["ls"]],
  ]) {
    calls.length = 0;
    await win.exec(command, args);
    assert.deepEqual(calls[0].slice(0, 2), [program, words]);
  }
  await win.writeTextFile("/tmp/director.x/lead", "text", null);
  assert.equal(calls.at(-1)[1], "C:/T/director.x/lead");
});

test("리드 터미널은 셸 하나로 띄우고 원래 명령으로 되돌려 보여 준다", async () => {
  const { win } = await windows();
  await win.exec("hc", ["x"]); // win.json을 읽을 때까지 기다린다
  const login = 'exec "${SHELL:-bash}" -i';
  const lead = ["bash", "-c", `cd -- '/x'\n(\nclaude\n)\n${login}`, "marker"], feed = ["bash", "-c", "while :; do :; done # feed", "m2"];
  const shown = win.shellArgv(lead);
  assert.equal(shown[0], "C:/Git/usr/bin/bash.exe");
  assert.ok(!shown.join("\n").includes(login));
  assert.deepEqual(win.originalArgv(shown), lead);
  assert.deepEqual(win.originalArgv(win.shellArgv(feed)), feed);

  const waiting = win.terminal({ pid: 7, argv: shown, foreground: { pid: 7, argv: shown } });
  assert.deepEqual(waiting.foreground.argv, ["bash", "-i"]);
  // Claude가 실행 중이면 앞에 있는 프로세스가 다르다. 대기 중인 셸로 보이면 안 된다.
  const busy = win.terminal({ pid: 7, argv: shown, foreground: { pid: 9, argv: shown } });
  assert.notDeepEqual(busy.foreground.argv, ["bash", "-i"]);
  const other = { pid: 1, argv: ["powershell.exe"] };
  assert.deepEqual(win.terminal(other), other);
});

test("Git Bash가 터미널 명령의 기호를 바꾸지 않는다", { skip: process.platform !== "win32" }, async () => {
  const git = execFileSync("where.exe", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0].replace(/\\/g, "/").replace(/\/(cmd|bin|mingw64\/bin)\/git\.exe$/i, "");
  const { win } = await windows({ readTextFile: async () => JSON.stringify({ python: "x", git, tmp: "C:/T" }) });
  await win.exec("hc", ["x"]);
  const odd = ["*", "[id]", "it's", "a\\\\b", "%41", "", '"', "@x", "한글 & \n끝"];
  const [program, ...words] = win.shellArgv(["bash", "-c", `printf '%s\\0' "$0" "$@" 'a\\\\b' "it's"`, "marker", ...odd]);
  assert.deepEqual(execFileSync(program, words, { encoding: "utf8" }).split("\0").slice(0, -1), ["marker", ...odd, "a\\\\b", "it's"]);
});

test("긴 플레이북은 파일로 넘긴다", async () => {
  const { calls } = await windows();
  const path = await globalThis.directorWin.savePrompt("긴 글");
  assert.match(path, /^C:\/Users\/me\/app\/data\/director\/win\/prompts\/lead-[0-9a-f]+\.md$/);
  assert.deepEqual(calls.at(-1), ["write", path, "긴 글", null]);
});

test("다시 연결해도 결과가 같고, 고칠 줄이 없으면 멈춘다", () => {
  const copy = mkdtempSync(join(tmpdir(), "director-win-"));
  for (const path of ["mods", "win", "install.sh"]) cpSync(join(repo, path), join(copy, path), { recursive: true });
  const apply = () => execFileSync(process.execPath, [join(copy, "win/apply.mjs")], { encoding: "utf8", stdio: "pipe" });
  const main = join(copy, "mods/director/main.js"), before = readFileSync(main, "utf8");
  apply();
  assert.equal(readFileSync(main, "utf8"), before, "저장소의 파일은 이미 연결돼 있어야 한다");
  writeFileSync(main, before.replace("globalThis.directorWin?.binPath(bin) ?? bin", "somethingNew"));
  assert.throws(apply, /main\.js/);
});
