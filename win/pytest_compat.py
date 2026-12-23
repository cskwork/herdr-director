"""pytest plugin for the upstream tests on Windows: py.py -m pytest -p pytest_compat (with this folder on PYTHONPATH).

Creating file symlinks needs a privilege. Tests that link a program into a private PATH get a launcher script instead.
"""
import os

_symlink = os.symlink


def symlink(src, dst, *args, **kwargs):
    try:
        _symlink(src, dst, *args, **kwargs)
    except OSError as exc:
        if exc.winerror != 1314 or not str(src).lower().endswith(".exe"):
            raise
        with open(dst, "x", encoding="utf-8") as stream:
            stream.write(f"#!/bin/sh\nexec '{os.fspath(src)}' \"$@\"\n")


os.symlink = symlink
