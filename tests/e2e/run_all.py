"""Run every e2e script in tests/e2e, one at a time, each in its own process with a time limit.

    .venv/Scripts/python tests/e2e/run_all.py                    unit tests first, then every e2e script
    .venv/Scripts/python tests/e2e/run_all.py stage s7_sheet     only scripts whose name contains one of the words
    .venv/Scripts/python tests/e2e/run_all.py --no-unit          skip tests/unit/run.js
    .venv/Scripts/python tests/e2e/run_all.py --no-browser       also skip the scripts that start a real browser (BROWSER below)
    .venv/Scripts/python tests/e2e/run_all.py --list             print what would run, run nothing

A script is a file here with `if __name__ == "__main__"`: it passes when its process exits 0. Helper modules
(host.py, lib_ops.py, ...) have no such block and are not run. A new script is picked up as it is.

Each script's whole output goes to tests/e2e/out/run_all/<name>.log. At the end: a table (result, seconds), the last
lines of every failed script's output, the total time. Exit code 1 when anything failed or timed out.

Everything runs serially on purpose: scripts that start servers, browsers and clipboards side by side disturb each
other (free-port races, the shared clipboard). The time limit per script is --timeout (seconds, default 900); a script
past it is killed with its whole process tree (its server and browser) and counted as TIMEOUT.
"""
import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = HERE / "out" / "run_all"

# never run here: name -> why
EXCLUDE = {
    "s7_thumbs": "starts the real Office (Word / Excel / PowerPoint) on this PC",
    "run_all": "this runner",
}
# run unless --no-browser: name -> why
BROWSER = {
    "s7_linknode": "the server starts the real Edge (headless) for link thumbnails",
}

TAIL_LINES = 40


def scripts():
    found = []
    for p in sorted(HERE.glob("*.py")):
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if "__name__ == \"__main__\"" in text or "__name__ == '__main__'" in text:
            found.append(p.stem)
    return found


def kill_tree(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        # the script's own process tree only (its server and browser), never anything else on the machine
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        proc.kill()
    try:
        proc.wait(timeout=60)
    except subprocess.TimeoutExpired:
        pass


def run_one(argv, log_path, timeout):
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONUNBUFFERED"] = "1"
    t0 = time.time()
    with open(log_path, "wb") as logf:
        proc = subprocess.Popen(argv, cwd=str(ROOT), stdin=subprocess.DEVNULL, stdout=logf, stderr=subprocess.STDOUT, env=env)
        try:
            code = proc.wait(timeout=timeout)
            status = "ok" if code == 0 else "FAIL"
        except subprocess.TimeoutExpired:
            kill_tree(proc)
            code = None
            status = "TIMEOUT"
    return status, code, time.time() - t0


def tail(path, n=TAIL_LINES):
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").rstrip().splitlines()
    except OSError:
        return []
    return lines[-n:]


def main(args=None):
    ap = argparse.ArgumentParser(description="run every e2e script serially")
    ap.add_argument("words", nargs="*", help="only scripts whose name contains one of these words")
    ap.add_argument("--no-unit", action="store_true", help="skip tests/unit/run.js")
    ap.add_argument("--no-browser", action="store_true", help="skip scripts that start a real browser: " + ", ".join(BROWSER))
    ap.add_argument("--timeout", type=float, default=900, help="seconds per script (default 900)")
    ap.add_argument("--list", action="store_true", help="print what would run and exit")
    a = ap.parse_args(args)

    todo, skipped = [], []
    for name in scripts():
        if a.words and not any(w in name for w in a.words):
            continue
        if name in EXCLUDE:
            skipped.append((name, EXCLUDE[name]))
        elif a.no_browser and name in BROWSER:
            skipped.append((name, BROWSER[name] + " (--no-browser)"))
        else:
            todo.append(name)

    run_unit = not a.no_unit
    if a.list:
        if run_unit:
            print("unit: tests/unit/run.js")
        for n in todo:
            print("run:", n)
        for n, why in skipped:
            print("skip:", n, "-", why)
        return 0
    if not todo and not run_unit:
        print("nothing to run" + (" matching " + " ".join(a.words) if a.words else ""))
        return 1

    OUT.mkdir(parents=True, exist_ok=True)
    node = ROOT / ".tools" / "node" / "node.exe"
    results = []
    t_all = time.time()
    if run_unit:
        log = OUT / "_unit.log"
        print("[run ] unit (tests/unit/run.js)", flush=True)
        st, code, sec = run_one([str(node), str(ROOT / "tests" / "unit" / "run.js")], log, a.timeout)
        results.append(("(unit)", st, code, sec, log))
        print(f"[{st:<4}] unit  {sec:.0f}s", flush=True)
    for i, name in enumerate(todo, 1):
        log = OUT / f"{name}.log"
        print(f"[run ] {i}/{len(todo)} {name}", flush=True)
        st, code, sec = run_one([sys.executable, str(HERE / f"{name}.py")], log, a.timeout)
        results.append((name, st, code, sec, log))
        print(f"[{st:<4}] {name}  {sec:.0f}s", flush=True)
    total = time.time() - t_all

    bad = [r for r in results if r[1] != "ok"]
    for name, st, code, sec, log in bad:
        print("")
        print(f"===== {name}: {st}" + (f" (exit code {code})" if code is not None else f" (killed after {a.timeout:.0f}s)") + f" -- last lines of {log}")
        for line in tail(log):
            print("    " + line)

    w = max([6] + [len(r[0]) for r in results] + [len(n) for n, _ in skipped])
    print("")
    print("script".ljust(w) + "  result    sec")
    print("-" * w + "  -------  -----")
    for name, st, code, sec, log in results:
        print(name.ljust(w) + "  " + st.ljust(7) + "  " + f"{sec:5.0f}")
    for name, why in skipped:
        print(name.ljust(w) + "  skipped  " + "    -  " + why)
    print("")
    print(f"{len(results) - len(bad)} passed, {len(bad)} failed, {len(skipped)} skipped, total {total / 60:.1f} min")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
