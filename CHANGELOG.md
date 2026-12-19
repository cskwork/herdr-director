# Changelog

Every push to main bumps the patch version; entries come from commit subjects.

## [0.1.7] - 2026-12-19

- Send lead commands and ticket notes as no terminal (de1e558)

## [0.1.6] - 2026-12-19

- ci: use actions/checkout@v5 in the release workflow (a96cfbe)

## [0.1.5] - 2026-12-19

- Show available Claudex updates in the bar and add a Changelog tab to Settings (0fd1978)
- ci: release main pushes with GitHub Actions (572b429)

## [0.1.4] - 2026-12-19

- Keep usage limits visible in narrow lead and dev banners (ff45070)

## [0.1.3] - 2026-12-19

- feat: check and apply Claudex updates and list release notes (2e076a3)

## [0.1.2] - 2026-12-19

- Follow the verified lead's Git project and require consent outside Git (dcebfbc)
- Cancel stale lead restarts and start directly from a verified shell (4975143)

## [0.1.1] - 2026-12-19

- feat: bump the version and generate release notes on main pushes (0bd6a42)

## [0.1.0] - 2026-12-19

- test: make lead_launch tests pass on macOS (4612ba4)
- fix: build the Claudex tab opened from the New tab "+" menu (a7c4f42)
- fix: recognise Claudex panes after a herdr-core restart (f87b523)
- docs: mention the in-review card in the first session (4eecadb)
- Adopt empty Herdr JSON files left by older uninstallers while preserving symlinks (48aaed9)
- Keep finished devs visible in review and open their branch in Files (1c8024b)
- Reapply Claudex pane sizes after large window resizes (21172a7)
- Resolve Claude header effort from the session and per-model settings (2c0b4cd)
- docs: explain Claude Code’s folder trust prompt on first lead launch (fde848e)
- Target the installed Herdr window, clarify engine setup and clean up empty installer-created JSON files (060b7ee)
- Show why Claudex setup is waiting for a hidden window (de41193)
- Initial commit (bbca822)
