"""Write what is specific to this PC to data/director/win: interpreter paths and director-* launchers.

director-NAME runs in Git Bash (Claude Code), director-NAME.exe in PowerShell and cmd (Codex) and in Herdr's New tab.
"""
import json
import os
import platform
import subprocess
import sys
import zipfile
from io import BytesIO
from pathlib import Path

TOOLS = ("accounts", "dev", "issue", "open", "restart-lead", "status", "statusline", "ticket", "update", "watch")


def launcher():
    """The small console launcher pip puts in front of every installed command."""
    try:
        import pip._vendor.distlib as distlib
    except ImportError:
        sys.exit("Director needs pip in this Python to create its commands: python -m ensurepip")
    name = "t64-arm.exe" if platform.machine() == "ARM64" else "t64.exe"
    return (Path(distlib.__file__).parent / name).read_bytes()


def write(path, data):
    if path.exists() and path.read_bytes() == data:
        return
    staged = path.with_name(path.name + ".new")
    staged.write_bytes(data)
    os.replace(staged, path)


def main(app_home, git_root):
    app, mod = Path(app_home), Path(app_home) / "mods/director"
    python, runner = sys.executable.replace("\\", "/"), (mod / "win/py.py").as_posix()
    target = app / "data/director/win"
    (target / "bin").mkdir(parents=True, exist_ok=True)
    stub = launcher()
    for name in TOOLS:
        tool = (mod / f"bin/director-{name}").as_posix()
        write(target / f"bin/director-{name}",
              f"#!/bin/sh\nexport MSYS2_ARG_CONV_EXCL='*'\nexec '{python}' -I -X utf8 '{runner}' '{tool}' \"$@\"\n".encode())
        archive = BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr(zipfile.ZipInfo("__main__.py"), f"import runpy, sys\nsys.argv[:1] = [{runner!r}, {tool!r}]\n"
                                                       f"runpy.run_path({runner!r}, run_name='__main__')\n")
        write(target / f"bin/director-{name}.exe",
              stub + f'#!"{sys.executable}" -I -X utf8\n'.encode() + archive.getvalue())
    git_root = git_root.rstrip("/")
    tmp = subprocess.run([f"{git_root}/usr/bin/cygpath.exe", "-m", "/tmp"], capture_output=True, text=True, check=True)
    config = {"python": python, "git": git_root, "tmp": tmp.stdout.strip()}
    write(target / "win.json", (json.dumps(config, indent=2, ensure_ascii=False) + "\n").encode())
    print(f"  {target.as_posix()} (Windows launchers)")


if __name__ == "__main__":
    main(*sys.argv[1:])
