"""POSIX behaviour the Director tools rely on, for native Windows Python.

Loaded by py.py before a bundled tool runs, never by a project's own scripts. The upstream tools stay unchanged:
this module supplies fcntl, directory descriptors, symlink fallbacks, forward-slash paths and process lookup.
"""
import ctypes
import errno
import functools
import io
import json
import msvcrt
import ntpath
import os
import pathlib
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time
import types
from ctypes import wintypes

HERE = ntpath.dirname(ntpath.abspath(__file__))
RUNNER = ntpath.join(HERE, "py.py").replace("\\", "/")
PYTHON = sys.executable.replace("\\", "/")
DRIVE = re.compile(r"[A-Za-z]:[\\/]")
NO_CONV = "MSYS2_ARG_CONV_EXCL"
k32 = ctypes.WinDLL("kernel32", use_last_error=True)


def fwd(value):
    if isinstance(value, str):
        if value.startswith("\\\\?\\") and DRIVE.match(value[4:]):
            value = value[4:]
        return value.replace("\\", "/")
    return value


# ---------------------------------------------------------------- Git Bash

@functools.lru_cache(maxsize=None)
def git_root():
    """Git for Windows' folder. System32's bash.exe is WSL and must never be picked."""
    found = os.environ.get("DIRECTOR_GIT_ROOT")
    if found and ntpath.isfile(ntpath.join(found, "usr/bin/bash.exe")):
        return fwd(found)
    git = _which("git")
    folder = ntpath.dirname(git) if git else ""
    for _ in range(4):
        if folder and ntpath.isfile(ntpath.join(folder, "usr/bin/bash.exe")):
            return fwd(folder)
        folder = ntpath.dirname(folder)
    default = ntpath.join(os.environ.get("ProgramFiles", "C:\\Program Files"), "Git")
    return fwd(default)


@functools.lru_cache(None)
def msys_temp():
    """The folder Git Bash mounts as /tmp."""
    folder = os.environ.get("TEMP") or os.environ.get("TMP")
    if not folder:
        folder = _run([git_root() + "/usr/bin/cygpath.exe", "-m", "/tmp"], capture_output=True, text=True, check=True).stdout.strip()
    return fwd(folder).rstrip("/")


def from_msys(path):
    """/c/x, /tmp/x and /usr/x as Windows paths. Anything else is returned unchanged."""
    match = re.match(r"/([A-Za-z])(/|$)", path)
    if match:
        return match[1].upper() + ":/" + path[3:]
    if path == "/tmp" or path.startswith("/tmp/"):
        return msys_temp() + path[4:]
    if re.match(r"/(usr|bin|etc|mingw64)(/|$)", path):
        return git_root() + path
    return path


PATH_OPTIONS = ("--expect", "--log", "--file", "--cwd", "--root", "--queue", "--data", "--home", "--report", "--folder")


def path_arguments(args):
    """Arguments that Git Bash passed through literally. Nothing after -- is a path."""
    end = args.index("--") if "--" in args else len(args)
    return [path_argument(value, before) for before, value in zip(["", *args], args[:end])] + args[end:]


def path_argument(value, option=""):
    """The value of a path option always names a file, maybe a new one. Convert any other argument only if it names
    something real: a ticket title or a message can also start with a slash."""
    joined = re.match(r"(--[\w-]+)=(/.*)", value)
    if joined:
        return f"{joined[1]}={path_argument(joined[2], joined[1])}"
    if option in PATH_OPTIONS:
        return from_msys(value)
    if not re.match(r"/([A-Za-z]|tmp)/", value) or "\n" in value or len(value) >= 1024:
        return value
    path = from_msys(value)
    if ntpath.lexists(path):
        return path
    parent = ntpath.dirname(path)
    while not re.search(r"\s", value) and not ntpath.lexists(parent) and len(parent) > 3:
        parent = ntpath.dirname(parent)  # a new folder can be several levels deep
    top = len(parent) <= 3 or parent == msys_temp()
    return path if ntpath.lexists(parent) and not (top and re.search(r"\s", value)) else value


def path_list(value):
    value = re.sub(r"(?<=[^;]{2}):(?=[A-Za-z]:[\\/])", ";", value)  # folders joined with ":" instead of os.pathsep
    folders = []
    for part in value.split(";"):  # Git Bash can join POSIX folders in front of a native list
        if part.startswith("/") and not part.startswith("//"):
            folders += [from_msys(folder).replace("/", "\\") for folder in part.split(":") if folder]
        else:
            folders.append(part)
    return ";".join(folders)


# ---------------------------------------------------------------- paths

def _path_module():
    """A forward-slash os.path. ntpath itself stays pristine: its own functions split on backslashes."""
    module = types.ModuleType("os.path", ntpath.__doc__)
    module.__dict__.update({k: v for k, v in vars(ntpath).items() if k != "__name__"})

    def wrap(function):
        @functools.wraps(function)
        def call(*args, **kwargs):
            result = function(*args, **kwargs)
            return tuple(map(fwd, result)) if isinstance(result, tuple) else fwd(result)
        return call

    for name in ("join", "abspath", "realpath", "normpath", "expanduser", "relpath", "commonpath", "dirname",
                 "split", "splitext"):
        setattr(module, name, wrap(getattr(ntpath, name)))
    module.islink = is_link
    plain = module.expanduser

    def expanduser(path):
        # Like POSIX, HOME wins. ntpath only knows USERPROFILE.
        text, home = os.fspath(path), os.environ.get("HOME")
        if home and isinstance(text, str) and re.match(r"~([\\/]|$)", text):
            return fwd(from_msys(home)).rstrip("/") + fwd(text[1:])
        return plain(path)

    module.expanduser = expanduser
    return module


def is_link(path):
    """Junctions stand in for directory symlinks, which need a privilege on Windows."""
    try:
        info = _lstat(path)
    except (OSError, ValueError):
        return False
    return stat.S_ISLNK(info.st_mode) or getattr(info, "st_reparse_tag", 0) == stat.IO_REPARSE_TAG_MOUNT_POINT


def _patch_pathlib():
    pure = pathlib.PureWindowsPath
    original = pure.__str__
    pure.__str__ = lambda self: original(self).replace("\\", "/")
    pure.__fspath__ = pure.__str__
    match = pure.match

    def simple_match(self, pattern, **kwargs):
        # pathlib's own match splits str(self) on backslashes.
        if "/" not in str(pattern) and "\\" not in str(pattern):
            import fnmatch
            return fnmatch.fnmatch(self.name, str(pattern))
        return match(pathlib.PureWindowsPath(self), pattern, **kwargs)

    pure.match = simple_match
    pathlib.Path.is_symlink = lambda self: is_link(self)
    pathlib.Path.home = classmethod(lambda cls: cls(os.path.expanduser("~")))
    is_socket = pathlib.Path.is_socket
    pathlib.Path.is_socket = lambda self: self.name == "herdr-app.sock" and os.path.lexists(self) or is_socket(self)


# ---------------------------------------------------------------- descriptors

O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK = 0x10000000, 0x20000000, 0x40000000
_open, _close, _fsync, _stat, _lstat, _fstat = os.open, os.close, os.fsync, os.stat, os.lstat, os.fstat
_replace, _rename, _unlink, _mkdir, _link, _readlink = (
    os.replace, os.rename, os.unlink, os.mkdir, os.link, os.readlink)
_symlink, _getcwd = os.symlink, os.getcwd
_dir_locks = {}

k32.CreateFileW.restype = wintypes.HANDLE
k32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                            wintypes.DWORD, wintypes.HANDLE]
k32.GetFinalPathNameByHandleW.argtypes = [wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD]
k32.CloseHandle.argtypes = [wintypes.HANDLE]
INVALID = wintypes.HANDLE(-1).value


def _win_error(path):
    return OSError(None, ctypes.FormatError(ctypes.get_last_error()), str(path), ctypes.get_last_error())


def _at(path, dir_fd):
    if dir_fd is None:
        return path
    name = os.fspath(path)
    if ntpath.isabs(name):
        return name
    buffer = ctypes.create_unicode_buffer(32768)
    if not k32.GetFinalPathNameByHandleW(msvcrt.get_osfhandle(dir_fd), buffer, 32768, 0):
        raise _win_error(path)
    folder = re.sub(r"^\\\\\?\\UNC\\", r"\\\\", buffer.value).removeprefix("\\\\?\\")  # \\?\UNC\ is a network share
    return ntpath.join(folder, name)


def _open_directory(path, nofollow):
    if nofollow and is_link(path):
        raise OSError(errno.ELOOP, os.strerror(errno.ELOOP), str(path))
    if not stat.S_ISDIR(_stat(path).st_mode):
        raise NotADirectoryError(errno.ENOTDIR, os.strerror(errno.ENOTDIR), str(path))
    # Not sharing DELETE pins the folder: neither it nor its parents can be renamed or replaced while it is open,
    # so resolving children by path stays as safe as openat() on POSIX.
    list_directory, share_read_write, open_existing, backup, reparse = 0x100081, 3, 3, 0x02000000, 0x00200000
    deadline = time.monotonic() + 2
    while True:
        handle = k32.CreateFileW(os.fspath(path), list_directory, share_read_write, None, open_existing,
                                 backup | (reparse if nofollow else 0), None)
        if handle != INVALID:
            break
        if ctypes.get_last_error() != 32 or time.monotonic() > deadline:  # briefly held by a rename or an indexer
            raise _win_error(path)
        time.sleep(0.02)
    if nofollow and is_link(path):
        k32.CloseHandle(handle)
        raise OSError(errno.ELOOP, os.strerror(errno.ELOOP), str(path))
    return msvcrt.open_osfhandle(handle, os.O_RDONLY)


def open_(path, flags, mode=0o777, *, dir_fd=None):
    path = _at(path, dir_fd)
    directory, nofollow = flags & O_DIRECTORY, flags & O_NOFOLLOW
    flags &= ~(O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK)
    if directory or (not flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT) and ntpath.isdir(path)):
        return _open_directory(path, nofollow)
    if nofollow and is_link(path):
        raise OSError(errno.ELOOP, os.strerror(errno.ELOOP), str(path))
    fd = _retry(_open, path, flags | os.O_BINARY | os.O_NOINHERIT, mode)
    if nofollow:
        try:
            if is_link(path) or not ntpath.samestat(os.fstat(fd), _lstat(path)):
                raise OSError(errno.ELOOP, os.strerror(errno.ELOOP), str(path))
        except BaseException:
            _close(fd)
            raise
    return fd


def close(fd):
    lock = _dir_locks.pop(fd, None)
    if lock is not None:
        _close(lock)
    _close(fd)


def fsync(fd):
    fd = fd if isinstance(fd, int) else fd.fileno()
    if not stat.S_ISDIR(os.fstat(fd).st_mode):  # NTFS journals directory entries itself
        _fsync(fd)


def _retry(function, *args, **kwargs):
    """Replacing or deleting a file fails on Windows for as long as a reader has it open, and opening one fails while it
    is being replaced. open() reports that without a Windows error number."""
    start = time.monotonic()
    while True:
        try:
            return function(*args, **kwargs)
        except PermissionError as exc:
            limit = 0.3 if exc.winerror is None else 3  # the first can also be a file we may never open
            if exc.winerror not in (5, 32, None) or time.monotonic() - start > limit or _is_dir(args[0]):
                raise
            time.sleep(0.02)


def _is_dir(path):
    try:
        return ntpath.isdir(path)
    except (TypeError, ValueError):
        return False


def _pair(function):
    def call(src, dst, *, src_dir_fd=None, dst_dir_fd=None, **_):
        src, dst = _at(src, src_dir_fd), _at(dst, dst_dir_fd)
        if function is _replace and is_link(src) and is_link(dst):
            _unlink(dst)  # Windows replaces a file link, but not a junction
        return _retry(function, src, dst)
    return call


def unlink(path, *, dir_fd=None):
    path = _at(path, dir_fd)
    try:
        if not _lstat(path).st_mode & stat.S_IWRITE:  # only Windows refuses to delete read-only files
            os.chmod(path, stat.S_IWRITE)
    except OSError:
        pass
    _retry(_unlink, path)


EXTRA_STAT = [name for name in dir(os.stat_result) if name.startswith("st_")]


def owner_only(info):
    """Windows has no group and other bits and reports them all as set. The folder's ACL decides who has access,
    and the profile folder admits only its owner. Report what the tools' own chmod(0o600) or 0o700 would show."""
    extra = {name: getattr(info, name) for name in EXTRA_STAT}
    extra["st_mode"] = mode = info.st_mode & ~0o077
    return os.stat_result((mode, *info[1:]), extra)


def fstat(fd):
    return owner_only(_fstat(fd))


def stat_(path, *, dir_fd=None, follow_symlinks=True):
    return owner_only((_stat if follow_symlinks else _lstat)(path if isinstance(path, int) else _at(path, dir_fd)))


def symlink(src, dst, target_is_directory=False, *, dir_fd=None):
    dst = _at(dst, dir_fd)
    target = os.fspath(src)
    full = target if ntpath.isabs(target) else ntpath.join(ntpath.dirname(ntpath.abspath(dst)), target)
    try:
        _symlink(src, dst, target_is_directory or ntpath.isdir(full))
    except OSError as exc:
        if exc.winerror != 1314 or not ntpath.isdir(full):  # 1314: privilege not held
            raise
        import _winapi
        _winapi.CreateJunction(ntpath.abspath(full), ntpath.abspath(dst))


def _patch_os():
    os.O_DIRECTORY, os.O_NOFOLLOW, os.O_NONBLOCK = O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK
    os.open, os.close, os.fsync, os.stat, os.symlink = open_, close, fsync, stat_, symlink
    os.lstat = lambda path, *, dir_fd=None: owner_only(_lstat(_at(path, dir_fd)))
    os.replace, os.rename, os.link = _pair(_replace), _pair(_rename), _pair(_link)
    os.unlink = os.remove = unlink
    # For mode 0o700 Python replaces the inherited ACL, which locks out the sandbox user Codex runs commands as.
    os.mkdir = lambda path, mode=0o777, *, dir_fd=None: _mkdir(_at(path, dir_fd))
    os.readlink = lambda path, *, dir_fd=None: fwd(_readlink(_at(path, dir_fd)))
    os.getcwd = lambda: fwd(_getcwd())
    # Windows reports every file as owned by uid 0. Access control is the profile folder's ACL.
    os.getuid = os.geteuid = lambda: 0
    os.fstat = fstat
    if not hasattr(os, "fchmod"):
        os.fchmod = lambda fd, mode: None
    os.getppid = _shell_parent
    os.path = _path_module()
    sys.modules["os.path"] = os.path
    os.execvp = os.execv = execvp


# ---------------------------------------------------------------- fcntl

class _Overlapped(ctypes.Structure):
    _fields_ = [("Internal", ctypes.c_void_p), ("InternalHigh", ctypes.c_void_p), ("Offset", wintypes.DWORD),
                ("OffsetHigh", wintypes.DWORD), ("hEvent", wintypes.HANDLE)]


k32.LockFileEx.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
                           ctypes.POINTER(_Overlapped)]
k32.UnlockFileEx.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
                             ctypes.POINTER(_Overlapped)]
LOCK_SH, LOCK_EX, LOCK_NB, LOCK_UN = 1, 2, 4, 8
_handed_over = set()


def _range():
    # Windows locks are mandatory. One byte far past the end never blocks a reader.
    return ctypes.byref(_Overlapped(Offset=0xFFFFFFFE, OffsetHigh=0x7FFFFFFF))


def _lock_target(fd):
    """Windows cannot lock a directory. Use one private file per directory identity instead."""
    info = os.fstat(fd)
    if not stat.S_ISDIR(info.st_mode):
        return fd
    if fd not in _dir_locks:
        folder = ntpath.join(os.environ.get("LOCALAPPDATA") or ntpath.expanduser("~"), "herdr-director", "locks")
        os.makedirs(folder, exist_ok=True)
        _dir_locks[fd] = _open(ntpath.join(folder, f"{info.st_dev:x}-{info.st_ino:x}.lock"),
                               os.O_RDWR | os.O_CREAT | os.O_BINARY | os.O_NOINHERIT, 0o600)
    return _dir_locks[fd]


def flock(fd, operation):
    fd = fd if isinstance(fd, int) else fd.fileno()
    if fd in _handed_over:  # the installer that started us holds it until we exit
        return
    handle = msvcrt.get_osfhandle(_lock_target(fd))
    k32.UnlockFileEx(handle, 0, 1, 0, _range())  # flock() converts a lock this descriptor already holds
    if operation & LOCK_UN:
        return
    flags = 1 | (2 if operation & LOCK_EX else 0)  # fail immediately, exclusive
    while not k32.LockFileEx(handle, flags, 0, 1, 0, _range()):
        code = ctypes.get_last_error()
        if code not in (33, 997):  # lock violation, pending
            raise ctypes.WinError(code)
        if operation & LOCK_NB:
            raise BlockingIOError(errno.EWOULDBLOCK, "Resource temporarily unavailable")
        time.sleep(0.01)  # keeps Ctrl-C working, unlike a blocking LockFileEx


def _inherit_locks():
    """install.sh receives its locks as descriptor numbers, which do not survive Windows process creation."""
    paths = os.environ.get("_DIRECTOR_WIN_LOCKS", "").split("|")
    numbers = [os.environ.get("_DIRECTOR_GATE_FD"), os.environ.get("_DIRECTOR_LOCK_FD")]
    if len(paths) != 2 or None in numbers:
        return
    for path, number in zip(paths, map(int, numbers)):
        fd = _open(path, os.O_RDWR | os.O_BINARY)
        if fd != number:
            os.dup2(fd, number)
            _close(fd)
        try:
            flock(number, LOCK_EX | LOCK_NB)
        except BlockingIOError:
            _handed_over.add(number)


def _lock_paths(env):
    names = []
    for key in ("_DIRECTOR_GATE_FD", "_DIRECTOR_LOCK_FD"):
        if key not in env:
            return {}
        names.append(_at("", int(env[key])).rstrip("\\"))
    return {"_DIRECTOR_WIN_LOCKS": "|".join(names)}


# ---------------------------------------------------------------- processes

class _Entry(ctypes.Structure):
    _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD), ("th32ProcessID", wintypes.DWORD),
                ("th32DefaultHeapID", ctypes.c_void_p), ("th32ModuleID", wintypes.DWORD),
                ("cntThreads", wintypes.DWORD), ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", wintypes.LONG), ("dwFlags", wintypes.DWORD), ("szExeFile", wintypes.WCHAR * 260)]


k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
k32.OpenProcess.restype = wintypes.HANDLE
k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
k32.Process32FirstW.argtypes = k32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_Entry)]
k32.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
k32.ReadProcessMemory.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t,
                                  ctypes.POINTER(ctypes.c_size_t)]
ntdll = ctypes.WinDLL("ntdll")
ntdll.NtQueryInformationProcess.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.ULONG,
                                            ctypes.POINTER(wintypes.ULONG)]
QUERY_LIMITED, QUERY_AND_READ = 0x1000, 0x0410


def processes():
    """{pid: (parent pid, image name)}"""
    snapshot, rows, entry = k32.CreateToolhelp32Snapshot(2, 0), {}, _Entry()
    entry.dwSize = ctypes.sizeof(_Entry)
    more = k32.Process32FirstW(snapshot, ctypes.byref(entry))
    while more:
        rows[entry.th32ProcessID] = (entry.th32ParentProcessID, entry.szExeFile)
        more = k32.Process32NextW(snapshot, ctypes.byref(entry))
    k32.CloseHandle(snapshot)
    return rows


def _started(handle):
    times = [wintypes.FILETIME() for _ in range(4)]
    if not k32.GetProcessTimes(handle, *map(ctypes.byref, times)):
        return None
    return ((times[0].dwHighDateTime << 32) + times[0].dwLowDateTime) / 1e7 - 11644473600


def _command_line(handle):
    size = wintypes.ULONG()
    ntdll.NtQueryInformationProcess(handle, 60, None, 0, ctypes.byref(size))
    if not size.value:
        return []
    buffer = ctypes.create_string_buffer(size.value)
    if ntdll.NtQueryInformationProcess(handle, 60, buffer, size, ctypes.byref(size)):
        return []
    length = int.from_bytes(buffer.raw[:2], "little")
    pointer = ctypes.c_void_p.from_buffer(buffer, 8).value
    text = ctypes.wstring_at(pointer, length // 2) if pointer else ""
    if not text:
        return []
    count, shell32 = ctypes.c_int(), ctypes.windll.shell32
    shell32.CommandLineToArgvW.restype = ctypes.POINTER(wintypes.LPWSTR)
    shell32.CommandLineToArgvW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_int)]
    return shell32.CommandLineToArgvW(text, ctypes.byref(count))[:count.value]


def _environment(pid, names):
    """Read only the requested variables of one of our own 64-bit processes."""
    handle = k32.OpenProcess(QUERY_AND_READ, False, pid)
    if not handle:
        return None

    def read(address, size):
        buffer, done = ctypes.create_string_buffer(size), ctypes.c_size_t()
        if not address or not k32.ReadProcessMemory(handle, address, buffer, size, ctypes.byref(done)):
            raise OSError()
        return buffer.raw

    try:
        info = (ctypes.c_void_p * 6)()
        if ntdll.NtQueryInformationProcess(handle, 0, info, ctypes.sizeof(info), None):
            return None
        parameters = int.from_bytes(read(info[1] + 0x20, 8), "little")
        block = int.from_bytes(read(parameters + 0x80, 8), "little")
        size = int.from_bytes(read(parameters + 0x3F0, 8), "little")
        if not 0 < size < 1 << 20:
            return None
        items = read(block, size).decode("utf-16-le", "replace").split("\0")
        return {k: v for k, _, v in (item.partition("=") for item in items) if k in names}
    except (OSError, OverflowError):
        return None
    finally:
        k32.CloseHandle(handle)


def _ps(argv):
    """The two ps calls director-status makes on macOS."""
    lines = []
    wanted = int(argv[argv.index("-p") + 1]) if "-p" in argv else None
    for pid, (parent, name) in processes().items():
        if wanted is not None and pid != wanted:
            continue
        handle = k32.OpenProcess(QUERY_LIMITED, False, pid)
        if not handle:
            continue
        started, words = _started(handle), _command_line(handle)
        k32.CloseHandle(handle)
        if started is None:
            continue
        # Program names are compared without a folder or .exe. A space in "Program Files" must not split them.
        program = re.sub(r"\.exe$", "", ntpath.basename(words[0]) if words else name, flags=re.I)
        command = " ".join([program, *(re.sub(r"[\r\n]+", " ", fwd(w)) for w in words[1:])])
        if wanted is None:
            clock = time.strftime("%a %b %d %H:%M:%S %Y", time.localtime(started))
            lines.append(f"{pid} {parent} {clock} {command}")
        else:
            values = _environment(pid, ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "USERPROFILE"))
            if values is not None:
                home = values.pop("USERPROFILE", "")  # where Claude and Codex look for their folders on Windows
                if home:
                    values = {"CLAUDE_CONFIG_DIR": home + "/.claude", "CODEX_HOME": home + "/.codex",
                              **{k: v for k, v in values.items() if v}}
                pairs = "".join(f" {k}={fwd(v)}" for k, v in values.items())
                lines.append(f"{pid} ? S 0:00 {command} HOME=/{pairs}")
    return "\n".join(lines) + "\n"


def _shell_parent():
    """The shell that ran this command. Git Bash forks a helper that waits for a native program."""
    rows = processes()
    parent = rows.get(os.getpid(), (0, ""))[0]
    while rows.get(parent, (0, ""))[1].lower().startswith("director-"):  # our .exe launcher
        parent = rows[parent][0]
    above = rows.get(parent, (0, ""))[0]
    both = {rows.get(p, (0, ""))[1].lower() for p in (parent, above)}
    return above if both == {"bash.exe"} else parent


# ---------------------------------------------------------------- commands

_which = shutil.which
NPM = re.compile(r'"%(?:~dp0|dp0%)\\?([^"%]+\.(?:[cm]?js|exe))"\s+%\*', re.I)
UNIX_TOOLS = ("test", "mkdir", "mktemp", "ln", "rm", "grep")  # the ones win.js sends here


def tidy_which(cmd, mode=os.F_OK | os.X_OK, path=None):
    path = os.environ.get("PATH", "") if path is None else os.fspath(path)
    return fwd(_find(from_msys(os.fspath(cmd)), path_list(path)))


def _script(path):
    """Interpreter words for an extensionless script, as its #! line would give on POSIX."""
    try:
        with open(path, "rb") as stream:
            line = stream.readline(200).decode("utf-8", "replace")
    except OSError:
        return None
    if not line.startswith("#!"):
        return None
    if "python" in line:
        return python_words()
    if "node" in line:
        return [_which("node") or "node"]
    return [git_root() + ("/usr/bin/bash.exe" if "bash" in line else "/usr/bin/sh.exe")]


def python_words():
    return [PYTHON, "-I", "-X", "utf8", RUNNER]


def _find(program, path):
    """Look for program like execvp, preferring Windows launchers over npm's shell scripts in the same folder."""
    if "/" in program or "\\" in program:
        folders, name = [ntpath.dirname(program)], ntpath.basename(program)
    else:
        folders, name = [f for f in path.split(";") if f], program
    suffixes = [""] if ntpath.splitext(name)[1].lower() in (".exe", ".cmd", ".bat", ".com") else [".exe", ".cmd", ".bat", ""]
    for folder in folders:
        for suffix in suffixes:
            candidate = ntpath.join(folder, name + suffix)
            if not ntpath.isfile(candidate):
                continue
            if suffix or ntpath.splitext(name)[1]:
                return candidate
            if _script(candidate):
                return candidate
    return None


def _env_words(argv, env):
    """Apply a leading env NAME=VALUE... to env and return the command after it."""
    while argv and ntpath.basename(argv[0]) in ("env", "env.exe"):
        argv = argv[1:]
        while argv:
            word = argv[0]
            if word in ("-u", "--unset"):
                env.pop(argv[1], None)
                argv = argv[2:]
            elif word.startswith("--unset=") or re.match(r"-u.", word):
                env.pop(word.partition("=")[2] or word[2:], None)
                argv = argv[1:]
            elif word == "--":
                argv = argv[1:]
                break
            elif re.match(r"[A-Za-z_][A-Za-z0-9_]*=", word):
                key, _, value = word.partition("=")
                env[key] = path_list(value) if key == "PATH" else value
                argv = argv[1:]
            else:
                break
    return argv


def command(argv, env, cwd=None):
    """(argv, env) that CreateProcess can run for a POSIX command line."""
    env = dict(os.environ if env is None else env)
    argv = _env_words([os.fspath(a) for a in argv], env)
    if not argv:
        raise ValueError("missing command")
    if "PATH" in env:
        env["PATH"] = path_list(env["PATH"])
    program = from_msys(argv[0])
    if program in ("python3", "python") or fwd(program) == PYTHON:
        return python_words() + argv[1:], env
    if program == "./install.sh":
        # Updates come here through director-update. The Windows wrapper sets up python3 for the installer.
        wrapped = ntpath.isfile(ntpath.join(cwd or _getcwd(), "win", "install.sh"))
        argv = ["bash", "win/install.sh" if wrapped else "./install.sh", *argv[1:]]
        program = "bash"
    if ntpath.basename(program) in ("bash", "sh") or fwd(program).lower() == "/bin/sh":
        env["PATH"] = ntpath.join(git_root(), "usr", "bin") + ";" + env.get("PATH", "")
        if any(ntpath.basename(word) == "install.sh" for word in argv[1:2]):
            env["DIRECTOR_WIN_PYTHON"] = PYTHON
            for name in ("HERDR_APP_HOME", "DIRECTOR_BIN", "CLAUDE_SKILLS"):  # the script knows only /c/... as absolute
                if DRIVE.match(env.get(name, "")):
                    env[name] = "/" + env[name][0].lower() + fwd(env[name][2:])
            env["PATH"] = ntpath.normpath(ntpath.join(HERE, "../../../win/bin")) + ";" + env["PATH"]
        return [f"{git_root()}/usr/bin/{ntpath.basename(program)}.exe", *argv[1:]], env
    found = f"{git_root()}/usr/bin/{program}.exe" if program in UNIX_TOOLS else _find(program, env.get("PATH", ""))
    if not found:
        return [program, *argv[1:]], env
    lower = found.lower()
    if lower.endswith((".cmd", ".bat")):
        # cmd.exe cuts arguments at a newline and runs what follows a quote and "&". npm's launchers only start one
        # program or one node script, so do that directly.
        try:
            with open(found, encoding="utf-8", errors="replace") as stream:
                match = NPM.search(stream.read(4096))
        except OSError:
            match = None
        script = match and ntpath.join(ntpath.dirname(found), match[1])
        if script and ntpath.isfile(script):
            if script.lower().endswith(".exe"):
                return [script, *argv[1:]], env
            beside = ntpath.join(ntpath.dirname(found), "node.exe")
            return [beside if ntpath.isfile(beside) else _which("node") or "node", script, *argv[1:]], env
        if any(re.search(r'["%\r\n]', a) or re.search(r"[&|<>^]", a) and not re.search(r"\s", a) for a in argv[1:]):
            raise OSError(errno.EINVAL, "cmd.exe would change an argument. Set this command to the program the launcher "
                                        "starts (.exe or node and its .js)", fwd(found))
    elif not lower.endswith((".exe", ".com")):
        return [*_script(found), found, *argv[1:]], env
    return [found, *argv[1:]], env


def _hc_arguments(argv):
    """hc run starts its program without a shell: give it one that exists here."""
    if len(argv) > 1 and argv[1] == "run" and "--" in argv:
        split = argv.index("--") + 1
        tail = argv[split:]
        if tail and (tail[0] in ("env", "python3") or fwd(tail[0]) == PYTHON):
            return [*argv[:split], *python_words(), *(["--exec", *tail] if tail[0] == "env" else tail[1:])]
    return argv


def _line(argv):
    """Git Bash's programs read their command line by their own rules: outside double quotes they expand * and [ ],
    drop single quotes and replace @file with its contents, inside them every backslash is an escape."""
    if fwd(argv[0]).lower().startswith(git_root().lower() + "/usr/bin/"):
        return " ".join('"' + a.replace("\\", "\\\\").replace('"', '\\"') + '"' for a in [fwd(argv[0]), *argv[1:]])
    return argv


_Popen, _run = subprocess.Popen, subprocess.run


class Popen(_Popen):
    def __init__(self, args, *rest, **kwargs):
        if kwargs.pop("pass_fds", ()):
            kwargs["env"] = {**(kwargs.get("env") or os.environ), **_lock_paths(kwargs.get("env") or {})}
        if kwargs.pop("start_new_session", False):
            kwargs["creationflags"] = kwargs.get("creationflags", 0) | subprocess.CREATE_NEW_PROCESS_GROUP
        if not isinstance(args, (str, bytes)) and not kwargs.get("shell") and not isinstance(args, os.PathLike):
            args = _hc_arguments([os.fspath(a) for a in args])
            args, kwargs["env"] = command(args, kwargs.get("env"), kwargs.get("cwd"))
        elif kwargs.get("shell") and isinstance(args, str):
            # A status line or a check is written for sh, not for cmd.exe.
            kwargs["shell"] = False
            args, kwargs["env"] = command(["bash", "-c", args], kwargs.get("env"))
        elif isinstance(args, os.PathLike):
            args, kwargs["env"] = command([args], kwargs.get("env"), kwargs.get("cwd"))
        super().__init__(_line(args) if isinstance(args, list) else args, *rest, **kwargs)


def _tidy(value):
    if isinstance(value, dict):
        return {k: _tidy(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_tidy(v) for v in value]
    return fwd(value) if isinstance(value, str) and DRIVE.match(value) and "\n" not in value else value


def _hc_output(argv, data):
    """Herdr reports C:\\folders. The tools compare them with their own forward-slash paths."""
    raw = isinstance(data, bytes)
    text = data.decode("utf-8", "replace") if raw else data
    if argv[1:2] == ["read"]:
        text = re.sub(r"(?m)^(\s*)([A-Za-z]:\\\S.*)$", lambda m: m[1] + fwd(m[2]), text)
    elif text.lstrip().startswith("{"):
        try:
            text = json.dumps(_tidy(json.loads(text)), ensure_ascii=False)
        except ValueError:
            return data
    else:
        return data
    return text.encode() if raw else text


def _submit(words, env, answer):
    """Codex drops the Enter that follows a long paste on Windows: hc answers started=false and the text stays in the
    prompt. Press it again, but only while that text is still there and the agent has not moved."""
    try:
        answer = json.loads(answer)
        if answer.get("started") is not False or "--force" in words:
            return
        terminal, text = [w for w in words[2:] if not w.startswith("--")][0], re.sub(r"\s+", "", words[-1])[:24]

        def hc(*args):
            return _run([_find("hc", (env or os.environ).get("PATH", "")) or "hc", *args], env=env,
                        capture_output=True, encoding="utf-8", timeout=5).stdout

        for _ in range(3):
            time.sleep(1)
            info = json.loads(hc("get", terminal, "--json"))
            if (info.get("status") or {}).get("state") not in ("idle", "done") or info.get("turn") != answer.get("turn"):
                return
            tail = re.sub(r"\s+", "", "".join(hc("read", terminal).rstrip().splitlines()[-12:]))
            if not text or text not in tail and "[Pasted" not in tail:
                return
            hc("keys", terminal, "enter")
    except (ValueError, AttributeError, IndexError, OSError, subprocess.SubprocessError):
        pass  # the send itself was answered, and the caller watches the agent


def run(*popenargs, **kwargs):
    argv = popenargs[0] if popenargs else kwargs.get("args")
    words = list(map(os.fspath, argv)) if isinstance(argv, (list, tuple)) else []
    if words[:1] == ["ps"]:
        text = _ps(words)
        return subprocess.CompletedProcess(words, 0, text if kwargs.get("text") else text.encode(), "")
    if kwargs.get("timeout") and (words[:2] == ["hc", "send"] or words[:2] == ["hc", "read"] and "--lines" in words):
        # Both wait for a console screen to settle, which takes 2 to 6 seconds on Windows. A send that is cut off
        # leaves the text in the prompt without Enter.
        kwargs["timeout"] = max(kwargs["timeout"], 20)
    result = _run(*popenargs, **kwargs)
    if words[:2] == ["hc", "send"] and result.returncode == 0 and result.stdout:
        _submit(words, kwargs.get("env"), result.stdout)
    if words and words[0] in ("hc", "herdr-app") and result.stdout:
        result.stdout = _hc_output(words, result.stdout)
    return result


def execvp(file, argv):
    """Windows has no exec: wait for the program and leave with its exit code."""
    argv = [file, *argv[1:]] if argv else [file]
    try:
        extra = _lock_paths(os.environ)
    except OSError:
        extra = {}
    for stream in (sys.stdout, sys.stderr):
        if stream:
            stream.flush()
    signal.signal(signal.SIGINT, lambda *_: None)  # Ctrl-C belongs to the program in the foreground
    env = {**os.environ, **extra}
    words = _env_words(list(argv), env)
    if words[:2] == ["hc", "send"]:
        result = run(words, env=env, stdin=subprocess.DEVNULL, capture_output=True)
        sys.stdout.buffer.write(result.stdout)
        sys.stderr.buffer.write(result.stderr)
        sys.stdout.flush()
        os._exit(result.returncode)
    try:
        child = Popen(words, env=env)
    except FileNotFoundError:
        raise FileNotFoundError(errno.ENOENT, "No such file or directory", file) from None
    code = child.wait()
    os._exit(code & 0xFFFFFFFF if code < 0 else code)


# ---------------------------------------------------------------- the rest

class _AppProbe:
    """Python on Windows has no AF_UNIX. The only probe is "is a Herdr window open", which herdr-app answers."""

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def settimeout(self, _):
        pass

    def connect(self, path):
        env = dict(os.environ, HERDR_APP_HOME=ntpath.dirname(path))
        if _run([_which("herdr-app") or "herdr-app", "ls"], env=env, capture_output=True).returncode:
            raise ConnectionRefusedError(errno.ECONNREFUSED, "no Herdr window")


def _patch_socket():
    original = socket.socket
    socket.AF_UNIX = AF_UNIX = object()

    def create(family=-1, *args, **kwargs):
        return _AppProbe() if family is AF_UNIX else original(family, *args, **kwargs)
    socket.socket = create


def _patch_files():
    original = io.open

    @functools.wraps(original)
    def open_text(file, mode="r", buffering=-1, encoding=None, errors=None, newline=None, closefd=True, opener=None):
        if newline is None and "b" not in mode and set(mode) & set("wax+"):
            newline = "\n"  # state files are shared with Git Bash and compared byte for byte
        call = original if isinstance(file, int) else functools.partial(_retry, original)
        return call(file, mode, buffering, encoding, errors, newline, closefd, opener)
    import builtins
    io.open = builtins.open = open_text


def install():
    if getattr(sys, "_director_compat", False):
        return
    sys._director_compat = True
    _patch_files()
    _patch_os()
    _patch_pathlib()
    _patch_socket()
    fcntl = types.ModuleType("fcntl")
    fcntl.flock, fcntl.LOCK_SH, fcntl.LOCK_EX, fcntl.LOCK_NB, fcntl.LOCK_UN = flock, LOCK_SH, LOCK_EX, LOCK_NB, LOCK_UN
    sys.modules["fcntl"] = fcntl
    shutil.which = tidy_which
    subprocess.Popen, subprocess.run = Popen, run
    cdll = ctypes.CDLL
    # CDLL(None) is the C library elsewhere. Callers look up functions Windows does not have and fall back without them.
    ctypes.CDLL = lambda name, *a, **k: types.SimpleNamespace() if name is None else cdll(name, *a, **k)
    sys.executable = PYTHON
    launchers = ntpath.normpath(ntpath.join(HERE, "../../../data/director/win/bin"))
    if ntpath.isdir(launchers):
        sys._director_bin = fwd(launchers)
    os.environ.pop(NO_CONV, None)
    # Git Bash exports HOME as /c/Users/..., which native programs cannot open.
    if os.environ.get("HOME", "").startswith("/"):
        os.environ["HOME"] = from_msys(os.environ["HOME"])
    for key in ("HERDR_APP_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "DIRECTOR_BIN", "CLAUDE_SKILLS"):
        if os.environ.get(key):
            os.environ[key] = fwd(from_msys(os.environ[key]))
    _inherit_locks()
    for stream in (sys.stdout, sys.stderr):
        if stream and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", newline="\n")
