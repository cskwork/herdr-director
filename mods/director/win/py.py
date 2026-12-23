"""Run a bundled Director tool on Windows: python -I -X utf8 py.py [-I] [-B] (-c CODE | -m MODULE | - | FILE) [ARG...]

Options before it: --env NAME=VALUE, --literal to leave /c/... arguments alone, --paths to convert every one of them
(the installer passes nothing else), or --exec COMMAND [ARG...] to run any other command.
"""
import os
import runpy
import sys

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
import compat  # noqa: E402

sys.path[:] = [p for p in sys.path if os.path.abspath(p or ".") != here]  # never shadow a tool's own imports


def main():
    args = sys.argv[1:]
    while args[:1] == ["--env"]:
        name, _, value = args[1].partition("=")
        os.environ[name] = value
        args = args[2:]
    convert = compat.path_arguments
    if args[:1] == ["--literal"]:
        convert, args = list, args[1:]
    elif args[:1] == ["--paths"]:
        convert, args = lambda rest: [*map(compat.from_msys, rest)], args[1:]
    compat.install()
    if args[:1] == ["--exec"]:
        try:
            compat.execvp(args[1], args[1:])
        except (OSError, ValueError) as exc:
            print(f"{args[1]}: {exc}", file=sys.stderr)
            sys.exit(127)
    isolated = False
    while args and args[0] in ("-I", "-B", "-u", "-E", "-s"):
        isolated |= args.pop(0) == "-I"
        sys.dont_write_bytecode = True
    if not args:
        sys.exit("py.py: missing script")
    kind, rest = args[0], convert(args[1:])
    if kind == "-V":
        print("Python " + sys.version.split()[0])
    elif kind == "-c":
        sys.argv = ["-c", *rest[1:]]
        scope(compile(args[1], "<string>", "exec"))
    elif kind == "-":
        sys.argv = ["-", *rest]
        scope(compile(sys.stdin.buffer.read(), "<stdin>", "exec"))
    elif kind == "-m":
        sys.argv = rest
        if not isolated:
            sys.path.insert(0, os.getcwd())
        runpy.run_module(rest[0], run_name="__main__", alter_sys=True)
    else:
        path = compat.fwd(compat.from_msys(kind))
        sys.argv = [path, *rest]
        if not isolated:
            sys.path.insert(0, os.path.dirname(os.path.realpath(path)))
        runpy.run_path(path, run_name="__main__")


def scope(code):
    import types
    module = types.ModuleType("__main__")
    sys.modules["__main__"] = module
    exec(code, module.__dict__)


if __name__ == "__main__":
    main()
