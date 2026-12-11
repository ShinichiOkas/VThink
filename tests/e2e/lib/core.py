"""check / step / shot and the output folder: the words every e2e script prints with."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parents[1] / "out"
OUT.mkdir(parents=True, exist_ok=True)


def step(msg):
    print("[step]", msg, flush=True)


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok:", msg, flush=True)


def shot(page, name):
    p = OUT / f"{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)
