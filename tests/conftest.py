"""Shared pytest setup: tests never inherit the calling terminal's Herdr identity."""
import pytest


@pytest.fixture(autouse=True)
def _no_inherited_terminal(monkeypatch):
    # Run from a Claudex lead or dev terminal, these would make the tools label the real terminal through hc.
    # Tests that need an identity set their own.
    for name in ("HC_TERMINAL_ID", "HC_SCOPE"):
        monkeypatch.delenv(name, raising=False)
