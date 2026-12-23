// Windows layer for the mod. Director's own files import these names from here instead of "herdr" (win/apply.mjs).
// Everywhere but Windows each wrapper is Herdr's original function.
import * as herdr from "herdr";
/* The original tests build their fake Herdr from lines like this one. home() is left out: without it this is not Windows.
import { appHome, checking, closeOverlay, exec, focused, fonts, hc, knownAgents, nextCommand, notify, openOverlay, panes, props, readTextFile, run, setShared, settings, shared, spaces, terminals, theme, watchFolder, window, writeTextFile } from "herdr";
*/

export const { checking, closeOverlay, fonts, knownAgents, nextCommand, notify, openOverlay, setShared, settings, shared,
  theme, window } = herdr;

const DRIVE = /^[A-Za-z]:[\\/]/;
export const isWindows = DRIVE.test(herdr.home?.() ?? "");
const fwd = s => (typeof s === "string" && DRIVE.test(s) && !s.includes("\n") ? s.replace(/\\/g, "/") : s);
const memo = new WeakMap();

// Herdr reports C:\folders. Director compares, joins and splits paths on "/".
function tidy(value) {
  if (typeof value === "string") return fwd(value);
  if (!value || typeof value !== "object" || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)) return value;
  if (memo.has(value)) return memo.get(value);
  const out = Array.isArray(value) ? value.map(tidy) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tidy(v)]));
  memo.set(value, out);
  return out;
}

const root = () => `${fwd(herdr.appHome())}/data/director/win`;
const runner = () => `${fwd(herdr.appHome())}/mods/director/win/py.py`;
const rcfile = () => `${fwd(herdr.appHome())}/mods/director/win/shell.rc`;
const quote = s => `'${String(s).replace(/'/g, "'\\''")}'`;
const posix = p => fwd(p).replace(/^([A-Za-z]):/, (_, d) => "/" + d.toLowerCase());

// win/setup.py records where Python and Git Bash live. PATH's bash.exe can be WSL, python3.exe the Store's stub.
let config = { python: "python.exe", git: "C:/Program Files/Git", tmp: "C:/Windows/Temp" };
let loaded;
const load = () => loaded ??= herdr.readTextFile(root() + "/win.json").then(text => {
  if (!text) throw new Error("missing win.json");
  config = JSON.parse(text);
}).catch(() => { loaded = null; throw new Error("Director's Windows files are missing. Run win/install.sh again."); });
if (isWindows) load().catch(() => {});

const python = () => [config.python, "-I", "-X", "utf8", runner()];
const unix = name => `${config.git}/usr/bin/${name}.exe`;
const tmpPath = p => (/^\/tmp\//.test(p) ? config.tmp + p.slice(4) : p);

// ── Terminals ──
const PATH_SETUP = 'export PATH="/mingw64/bin:/usr/bin:$PATH" MSYSTEM=MINGW64; ';
const LOGIN = 'exec "${SHELL:-bash}" -i';
// Git Bash expands *, [ ] and quotes in the arguments of a program Windows starts. Send those characters as %XX.
export const encode = s => String(s).replace(/[^\w ./:=,+\-\u0080-\uffff]/g, c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"));
export const decode = s => s.replace(/%([0-9a-f]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16)));
const RUN = `${PATH_SETUP}a=(); b='\\x'; for i; do printf -v i %b "\${i//%/"$b"}"; a+=("$i"); done; `
  + 'BASH_ARGV0=${a[1]-bash}; set -- "${a[@]}"; unset a b i; __run=$1; shift; [ $# = 0 ] || shift; eval "$__run"';

// Git Bash cannot exec a second bash without breaking the process chain Herdr follows to find the agent. A launcher that
// ends in an interactive shell therefore runs inside that shell from the start (win/shell.rc).
export function shellArgv(argv) {
  if (!Array.isArray(argv) || argv[0] !== "bash" || argv[1] !== "-c" || typeof argv[2] !== "string") return argv;
  const [, , script, ...rest] = argv;
  if (script.endsWith(LOGIN)) return [unix("bash"), "--rcfile", rcfile(), "-i", "-s", "--",
    ...[script.slice(0, -LOGIN.length) + "\n", ...rest].map(encode)];
  return [unix("bash"), "-c", RUN, "director", ...[script, ...rest].map(encode)];
}
const isBash = word => typeof word === "string" && /\/usr\/bin\/bash\.exe$/i.test(word);
export function originalArgv(argv) {
  if (!Array.isArray(argv) || !isBash(argv[0])) return argv;
  if (argv[1] === "--rcfile" && argv[5] === "--") return ["bash", "-c", decode(argv[6]).slice(0, -1) + LOGIN, ...argv.slice(7).map(decode)];
  if (argv[1] === "-c" && argv[2] === RUN) return ["bash", "-c", ...argv.slice(4).map(decode)];
  return argv;
}
export function terminal(raw) {
  const t = tidy(raw);
  if (!t || !Array.isArray(t.argv)) return t;
  const argv = originalArgv(t.argv);
  if (argv === t.argv) return t;
  const out = { ...t, argv }, interactive = t.argv[1] === "--rcfile";
  // Our launcher in the foreground means: a waiting prompt, or the feed's own loop between two commands.
  if (t.foreground && (t.foreground.pid === t.pid || !interactive))
    out.foreground = { ...t.foreground, pid: t.pid, argv: interactive ? ["bash", "-i"] : argv };
  return out;
}
const terminalMemo = new WeakMap();
const mapped = raw => {
  if (!raw || typeof raw !== "object") return raw;
  if (!terminalMemo.has(raw)) terminalMemo.set(raw, terminal(raw));
  return terminalMemo.get(raw);
};

// ── Commands ──
// These also go through py.py, which quotes their arguments the way Git Bash reads them.
const UNIX_TOOLS = ["bash", "sh", "test", "mkdir", "mktemp", "ln", "rm", "grep"];
export function commandLine(command, args) {
  if (command === "env") {
    const env = [];
    let i = 0;
    for (; i < args.length; i++) {
      if (args[i] === "-u") env.push("-u", args[++i]);
      else if (/^[A-Za-z_]\w*=/.test(args[i])) env.push(args[i]);
      else break;
    }
    const [program, ...rest] = args.slice(i);
    if (program === "git" && env.every(e => e.startsWith("LC_ALL="))) return ["git", rest];
    if (program === "python3" && !env.includes("-u")) return [config.python, [...python().slice(1), ...env.flatMap(e => ["--env", e]), "--literal", ...rest]];
    return [config.python, [...python().slice(1), "--exec", "env", ...env, program, ...rest]];
  }
  if (command === "python3") return [config.python, [...python().slice(1), "--literal", ...args]];
  if (UNIX_TOOLS.includes(command)) return [config.python, [...python().slice(1), "--exec", command, ...args]];
  return [command, args];
}

export async function exec(command, args = [], options) {
  if (!isWindows) return herdr.exec(command, args, options);
  await load();
  const [program, words] = commandLine(command, args);
  const result = await herdr.exec(program, words, options);
  if (command === "hc" && result.code === 0 && ["get", "ls"].includes(args[0]) && result.stdout.trimStart().startsWith("{")) {
    const data = JSON.parse(result.stdout);
    return { ...result, stdout: JSON.stringify(Array.isArray(data.terminals) ? { ...data, terminals: data.terminals.map(terminal) } : terminal(data)) };
  }
  return result;
}

const pass = name => (isWindows ? (...args) => tidy(herdr[name](...args)) : herdr[name]);
export const hc = herdr.hc;
export const home = pass("home");
export const appHome = pass("appHome");
export const props = pass("props");
export const spaces = pass("spaces");
export const panes = pass("panes");
export const focused = pass("focused");
export const watchFolder = herdr.watchFolder;
export const terminals = isWindows ? () => herdr.terminals().map(mapped) : herdr.terminals;
export const run = isWindows
  ? (name, args) => herdr.run(name, args?.argv ? { ...args, argv: shellArgv(args.argv) } : args) : herdr.run;
export const readTextFile = isWindows ? (path, ...rest) => herdr.readTextFile(tmpPath(path), ...rest) : herdr.readTextFile;
export const writeTextFile = isWindows ? (path, ...rest) => herdr.writeTextFile(tmpPath(path), ...rest) : herdr.writeTextFile;

// ── Hooks for the lines win/apply.mjs changes in the original files ──
// A Windows command line holds 32,767 characters, less than the lead playbook. Claude reads it from a file.
async function savePrompt(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  const path = `${root()}/prompts/lead-${(hash >>> 0).toString(16)}.md`;
  const saved = await herdr.readTextFile(path);
  if (saved === text) return path;
  await exec("mkdir", ["-p", root() + "/prompts"]);
  await herdr.writeTextFile(path, text, saved).catch(async error => {
    if (await herdr.readTextFile(path) !== text) throw error; // another space can save the same text first
  });
  return path;
}
if (isWindows) globalThis.directorWin = {
  get python() { return python().map(quote).join(" "); },
  // Git Bash rewrites arguments that look like POSIX paths, which would corrupt prompts. py.py --exec takes them as they are.
  env: prefix => ["MSYS2_ARG_CONV_EXCL='*'", ...python().map(quote), "--exec", "env", ...prefix.slice(1).map(quote)],
  binPath: bin => `${posix(root())}/bin:${posix(bin)}`,
  savePrompt,
};
