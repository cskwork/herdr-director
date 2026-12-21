"""Shared pytest setup: tests never inherit the calling terminal's Herdr identity."""
import pytest


@pytest.fixture(autouse=True)
def _no_inherited_terminal(monkeypatch):
    # Run from a Claudex lead or dev terminal, these would make the tools label the real terminal through hc.
    # Tests that need an identity set their own.
    for key in ("CLAUDE", "CODEX", "AGY", "BIN", "USER_STATUSLINE", "DEBUG", "NO_AUTO_UPDATE", "UI_SANDBOX"):
        monkeypatch.delenv("DIRECTOR_" + key, raising=False)
        monkeypatch.delenv("CLAUDEX_" + key, raising=False)
    for name in ("HC_TERMINAL_ID", "HC_SCOPE"):
        monkeypatch.delenv(name, raising=False)
