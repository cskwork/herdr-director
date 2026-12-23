"""mods/director/win/compat.py on Windows itself. See win/README.md for the command."""
import json
import os
import shutil
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

if sys.platform != "win32":
    pytest.skip("Windows only", allow_module_level=True)

RUNNER = Path(__file__).resolve().parents[1] / "mods/director/win/py.py"


def tool(code, *args, cwd=None, **env):
    """Run code the way every Director tool runs."""
    return subprocess.run([sys.executable, "-I", "-X", "utf8", str(RUNNER), "-c", textwrap.dedent(code), *map(str, args)],
                          cwd=cwd, env={**os.environ, **env}, capture_output=True, text=True, encoding="utf-8", timeout=30)


def out(code, *args, **options):
    result = tool(code, *args, **options)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


def test_only_one_process_holds_a_lock(tmp_path):
    code = """
        import fcntl, os, subprocess, sys
        fd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit(print("busy"))
        print("held")
        if sys.argv[2:]:
            sys.stdout.flush()
            subprocess.run([sys.executable, "-c", sys.argv[2], sys.argv[1]])
    """
    lock = tmp_path / "x.lock"
    assert out(code, lock, textwrap.dedent(code)).split() == ["held", "busy"]
    assert out(code, lock) == "held"


def test_a_folder_can_be_locked_and_cannot_move_while_open(tmp_path):
    folder = tmp_path / "project"
    folder.mkdir()
    assert out("""
        import fcntl, os, sys
        fd = os.open(sys.argv[1], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        inner = os.open("a.json", os.O_WRONLY | os.O_CREAT, 0o600, dir_fd=fd)
        os.write(inner, b"{}"); os.close(inner)
        try:
            os.rename(sys.argv[1], sys.argv[1] + "-moved")
        except OSError:
            print("pinned")
        os.close(fd)
    """, folder) == "pinned"
    assert (folder / "a.json").read_bytes() == b"{}"


def test_nofollow_refuses_a_junction(tmp_path):
    target, link = tmp_path / "target", tmp_path / "link"
    target.mkdir()
    subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], check=True, capture_output=True)
    assert out("""
        import os, sys
        from pathlib import Path
        try:
            os.open(sys.argv[1], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        except OSError:
            print("refused", Path(sys.argv[1]).is_symlink())
    """, link) == "refused True"


def test_git_bash_paths_and_text_arguments(tmp_path):
    drive, rest = str(tmp_path)[0].lower(), str(tmp_path)[2:].replace("\\", "/")
    new = f"/{drive}{rest}/not-yet/there"
    code = "import sys; print(sys.argv[1:])"
    assert out(code, new, f"--root={new}") == str([f"{drive.upper()}:{rest}/not-yet/there",
                                                    f"--root={drive.upper()}:{rest}/not-yet/there"])
    spaced = [f"/{drive}{rest}/my project/runs/a/report.md", "/tmp/my report.md"]
    assert out(code, "--expect", spaced[0], f"--log={spaced[1]}") == str(
        ["--expect", f"{drive.upper()}:{rest}/my project/runs/a/report.md",
         f"--log={os.environ['TEMP'].replace(chr(92), '/')}/my report.md"])
    text = ["/review the change", "/x", "/nowhere/at/all", "/usr/profile returns 500", "/etc/nginx config", "/tmp/foo is broken",
            "--detail=/bin/sh fails", "--", new]
    assert out(code, *text) == str(text)


def test_the_installer_converts_every_folder(tmp_path):
    shim = Path(__file__).with_name("bin") / "python3"
    skills = "/c/Users/John Doe/.claude/skills"
    done = subprocess.run([shutil.which("git").replace("cmd\\git", "usr\\bin\\bash").replace("mingw64\\bin\\git", "usr\\bin\\bash"),
                           shim.as_posix(), "-", "install", skills], input="import sys; print(sys.argv[1:])", text=True,
                          capture_output=True, env={**os.environ, "DIRECTOR_WIN_PYTHON": sys.executable.replace("\\", "/"),
                                                    "PATH": str(Path(shutil.which("git")).parents[1] / "usr/bin") + ";" + os.environ["PATH"]})
    assert done.stdout.strip() == "['install', 'C:/Users/John Doe/.claude/skills']", done.stderr


def test_paths_compare_with_slashes(tmp_path):
    assert out("""
        import os
        from pathlib import Path
        print(os.getcwd(), Path.cwd(), os.path.join(os.getcwd(), "a"), "\\\\" in str(Path.cwd() / "b"))
    """, cwd=tmp_path) == " ".join([tmp_path.as_posix()] * 2 + [tmp_path.as_posix() + "/a", "False"])


def test_private_files_and_the_users_home(tmp_path):
    assert out("""
        import os, stat, sys
        from pathlib import Path
        p = Path(sys.argv[1]); p.write_text("a\\nb\\n")
        print(oct(stat.S_IMODE(p.stat().st_mode)), oct(stat.S_IMODE(p.parent.stat().st_mode)), len(p.read_bytes()), Path.home())
    """, tmp_path / "f", HOME=str(tmp_path)) == f"0o600 0o700 4 {tmp_path.as_posix()}"


def test_commands_written_for_posix(tmp_path):
    script = tmp_path / "say"
    script.write_bytes(b'#!/bin/sh\nprintf "%s|" "$@" "$X"\n')
    assert out("""
        import subprocess, sys
        def run(*a, **k): return subprocess.run(*a, capture_output=True, text=True, check=True, **k).stdout.strip()
        print(run(["env", "-u", "PATHEXT", "X=1", sys.argv[1], "/a b", "c"]))
        print(run(["python3", "-c", "import sys; print(sys.argv[1])", "/x"]))
        print(run("printf %s 'a  b' | tr a c", shell=True))
    """, script).splitlines() == ["/a b|c|1|", "/x", "c  b"]


def test_ps_names_programs_and_accounts():
    assert out("""
        import os, subprocess
        def ps(*a): return subprocess.run(["ps", *a], capture_output=True, text=True).stdout
        me = str(os.getpid())
        row = next(r for r in ps("-axo", "pid=,ppid=,lstart=,command=").splitlines() if r.split()[0] == me)
        print(row.split()[7])
        print("CLAUDE_CONFIG_DIR=C:/one" in ps("eww", "-p", me))
    """, CLAUDE_CONFIG_DIR="C:\\one").splitlines() == ["python", "True"]


@pytest.mark.parametrize("words", ["['hc', 'send', '--json', 't1', TEXT]", "['env', 'A=1', 'hc', 'send', 't1', TEXT]"])
def test_a_send_that_left_its_text_in_the_prompt_gets_enter(tmp_path, words):
    log = tmp_path / "log"
    (tmp_path / "hc").write_bytes(b"""#!/bin/sh
printf '%s ' "$@" >> "$LOG"; echo >> "$LOG"
case "$1" in
  send) echo '{"started":false,"status":"idle","turn":4}' ;;
  get) if grep -q '^keys' "$LOG"; then s=working; else s=idle; fi; echo "{\\"status\\":{\\"state\\":\\"$s\\"},\\"turn\\":4}" ;;
  read) echo '> Read the file C:/brief.md and follow it' ;;
esac
""")
    assert '"started"' in out(f"""
        import os, subprocess
        TEXT = "Read the file C:/brief.md and follow it"
        words = {words}
        if words[0] == "env":
            os.execvp("env", words)
        print(subprocess.run(words, capture_output=True, text=True, timeout=5).stdout)
    """, PATH=f"{tmp_path};{os.environ['PATH']}", LOG=log.as_posix())
    assert [line.split()[0] for line in log.read_text().splitlines()] == ["send", "get", "read", "keys", "get"]
    assert "keys t1 enter" in log.read_text()


ODD = ["*", "*.txt", "[id].tsx", "it's", "two", "words here", "o'k", "@say", "a\\\\b", "\\", '"', "", "~", "{a,b}", "$HOME", "a\nb", "한글 '\"\\"]


def test_git_bash_programs_get_their_arguments_unchanged(tmp_path):
    script = tmp_path / "say"
    script.write_bytes(b'#!/bin/bash\nprintf "%s\\0" "$@"\n')
    for name in ("a.txt", "b.txt", "i.tsx", "it's.txt"):
        (tmp_path / name).write_text("x\n")
    assert out("""
        import json, subprocess, sys
        odd = json.loads(sys.argv[2])
        for words in ([sys.argv[1]], ["bash", "-c", 'printf "%s\\\\0" "$@"', "x"]):
            got = subprocess.run([*words, *odd], capture_output=True, check=True).stdout.decode().split("\\0")[:-1]
            print(got == odd)
        print(subprocess.run(["grep", "-c", "-H", "", "--", "a.txt", "it's.txt"], capture_output=True, text=True).stdout.split())
    """, script, json.dumps(ODD), cwd=tmp_path).splitlines() == ["True", "True", "['a.txt:1', \"it's.txt:1\"]"]


def test_npm_launchers_never_reach_cmd(tmp_path):
    (tmp_path / "node_modules").mkdir()
    shutil.copy(os.environ["COMSPEC"], tmp_path / "node_modules/tool.exe")
    (tmp_path / "short.cmd").write_text('@"%~dp0node_modules\\tool.exe" %*\n')
    (tmp_path / "npm-exe.cmd").write_text('@ECHO off\n"%dp0%\\node_modules\\tool.exe"   %*\n')
    (tmp_path / "node_modules/x.js").write_text("")
    (tmp_path / "npm-js.cmd").write_text('IF EXIST "%dp0%\\node.exe" (\n)\n"%_prog%"  "%dp0%\\node_modules\\x.js" %*\n')
    (tmp_path / "other.cmd").write_text("@echo %*\n")
    assert out("""
        import subprocess, sys
        import compat_probe as compat
        print([compat.command([n, "a\\nb"], None)[0][-2].rsplit("\\\\", 1)[-1].rsplit("/", 1)[-1] for n in ("npm-exe", "short", "npm-js")])
        for text in ('a" & echo INJECTED', "a&b", "%USERNAME%", "a\\nb"):
            try:
                print(subprocess.run(["other", text], capture_output=True, text=True).stdout)
            except OSError:
                print("refused")
        print(subprocess.run(["other", "a & b"], capture_output=True, text=True).stdout)
    """.replace("import compat_probe as compat", "compat = sys.modules['compat']"),
        PATH=f"{tmp_path};{os.environ['PATH']}").splitlines() == ["['tool.exe', 'tool.exe', 'x.js']", *["refused"] * 4, '"a & b"']


def test_a_reader_waits_while_a_file_is_replaced(tmp_path):
    state = tmp_path / "state.json"
    state.write_text("1")
    writer = subprocess.Popen([sys.executable, "-c", """
import os, sys, time
end = time.time() + 2
while time.time() < end:
    open(sys.argv[1] + ".new", "w").write("1")
    try: os.replace(sys.argv[1] + ".new", sys.argv[1])
    except PermissionError: pass
""", str(state)])
    try:
        assert out("""
            import os, sys, time
            from pathlib import Path
            end = time.time() + 1.5
            while time.time() < end:
                assert Path(sys.argv[1]).read_text() == "1"
                os.close(os.open(sys.argv[1], os.O_RDONLY))
            print("ok")
        """, state) == "ok"
    finally:
        writer.wait()


def test_a_file_that_may_not_be_opened_fails_soon(tmp_path):
    (tmp_path / "ro").write_text("")
    (tmp_path / "ro").chmod(0o400)
    assert float(out("""
        import sys, time
        start = time.time()
        try:
            open(sys.argv[1], "w")
        except PermissionError:
            print(time.time() - start)
    """, tmp_path / "ro")) < 1


def test_links_shares_and_mixed_paths(tmp_path):
    for name in ("one", "two"):
        (tmp_path / name).mkdir()
        (tmp_path / name / name).write_text("")
    assert out("""
        import os, sys
        os.chdir(sys.argv[1])
        os.symlink("one", "link"); os.symlink("two", "new")
        os.replace("new", "link")
        print(os.listdir("link"), os.listdir("one"), os.path.lexists("new"))
        compat = sys.modules["compat"]
        print(compat.path_list(r"/c/app/bin:/c/b:C:\\Windows;D:\\y") == r"C:\\app\\bin;C:\\b;C:\\Windows;D:\\y")
        share = "//localhost/" + sys.argv[1][0] + "$" + sys.argv[1][2:]
        try:
            fd = os.open(share, os.O_RDONLY | os.O_DIRECTORY)
        except OSError:
            print("one no share")
        else:
            print(os.path.basename(compat._at("one", fd)), compat._at("one", fd)[:2] == "\\\\\\\\" or "no share")
    """, tmp_path).splitlines()[:2] == ["['two'] ['one'] False", "True"]
