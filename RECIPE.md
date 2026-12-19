# Claudex

A Herdr tab where one coding agent leads and others work for it. The lead (Claude Code or Codex) runs in the
left half and is the only one you talk to: it splits your request, hands each task to a dev (Claude Code or Codex,
each in its own Git worktree), answers their questions, reviews and integrates on your go. The right half lists
the project's devs live, with their state and usage, and shows a dev's own terminal when you click it. A Files
column on the far right shows what changed in each worktree and the project's tickets. A thin bar on top holds the
roles, the dev counts and the controls.

![Claudex](preview.png)

## What you see

The tab has four regions; every pane is a copy of the `claudex` mod except the two terminals.

1. **Bar** (full width, top; Herdr's minimum height + 46px). Left to right: `claudex.svg` at 16px, **Claudex**
   13.5px semibold, `v0.1.0 · <commit>` 10.5px dim (`*` after the commit when the install had local changes;
   hover: commit date and copy or link install), the project folder name 12px dim, `· Claude leads · Codex devs`
   11.5px dim. Then a spacer, a notice when there is one (11.5px, max 380px, `ansi3` for information, `ansi1` for an
   error; click to dismiss), `N devs · W working · B waiting` 11.5px dim, and buttons 24px high, 6px radius,
   12px text: **Start lead** (only while the lead pane holds a bare shell), **⇄ Swap**, **Settings**, **Files**
   (accent border while the column is shown), **Layout**. During setup the bar shows a loader with
   `claudex.svg` 40px, "Setting up Claudex…" 15px, a dim 12px phase and a 240×5px progress bar in the theme
   accent. Below 140px high it switches to a row with a 16px icon, "Claudex" 13px, the same phase and a
   120×5px progress bar. The phase reads "Starting…", "Creating panes…", "Sizing panes…" or "Balancing columns…".
   While the window is hidden it reads "Waiting for this window to be on screen to set up Claudex…".
2. **Lead column** (left half). On top, the header pane named `🧑‍💼 Tech Lead Dev` (minimum + 72px), then the
   lead's terminal. The header has one or two lines, 11.5px:
   - line 1: engine badge (`Claude` on `#D97757` or `Codex` on `#4E8DEB`, ink `#101722`, 18px high, 11px
     semibold), account pill (accent border; the account's email or folder name), **Lead**, `repo · branch` dim
     (a `worktree` tag in a linked worktree; hover: the path), and a ⚙ gear on the right that opens Settings;
   - line 2: a 7px state dot, the model name, `effort: high` (Claude) or `reasoning: high` (Codex) pill, the
     access pill (`Bypass permissions`, `Full access`… with an `ansi1` border when nothing is asked), a 46×6px
     context meter (`ansi2` up to 60%, `ansi3` to 85%, `ansi1` above) with its percent, the session cost
     (`$1.60`, Claude only), usage bars `5h` and `week` (Claude) or `week` (Codex): 38×7px tracks showing what is
     left, colored on a green→red sweep, then the token total (Codex) or a `skill: <name>` pill (Claude, `ansi5`
     tint, a spinning gear while working). Narrow headers drop the skill and tokens first, then the second
     usage bar, then cost and usage, then effort.
3. **Devs column** (right half, same width as the lead's, balanced in terminal columns). On top, the header pane
   named `🧑‍💻 Dev Team`: a banner laid out like the lead's, for the dev role as Settings will start it (engine,
   account, **Devs**, `N · W working · B waiting`, access, the account's last known week usage), with a red
   `⚠ MULTI` badge and a `multi user` pill instead of the engine when multiple account devs are on. Below it,
   either the dev list or one dev:
   - **list**: one card per live dev of the project, newest first, as tall as the lead header, tinted with its
     engine color at alpha `0x14`: a `DEV` badge (engine color, rounded), the task title (semibold), the state
     (`working`, `waiting for the lead` in `ansi3`, or `idle`), the terminal name, `repo · branch`, the engine
     badge and account. Click a live card to watch its terminal unless it already has its own pane.
     Below the live cards, each ticket in review whose dev has exited keeps a compact card while a linked
     worktree has `claudex/<slug>` checked out. It shows the ticket ID and title, `in review` in `ansi3`, the
     dev slug and branch. Click it to open **Files** on that branch. Only live devs count in the banner and
     bar. With no cards, the list shows "No dev running." and a hint to ask the lead.
   - **one dev**: its card with a **← Devs** button, then the bottom pane (named `Claudex · <task>`) shows that
     dev's live terminal. With the list shown, that bottom pane is shrunk to its minimum, 12px above the
     window's bottom edge, and holds a blank, silent shell.
4. **Files column** (optional, far right, full height under the bar, minimum + 320px, pane `Claudex files`). A
   32px header with two segments, **Files** and **Tickets** followed by a small pill showing the open ticket
   count, and a ⟳ refresh.
   - **Files**: a 26px line `Git <repo> · <branch>` (`Git` in the accent; a `worktree` tag off the main
     checkout), one chip per worktree (main branch first, then each linked branch without its `claudex/`
     prefix). Each dev has a 6px state dot before the branch name, green `#4ade80` while working. Hover over
     the chip for the checkout path, branch, devs, tasks and open tickets. Below the chips are
     `Since <branch>` / `Uncommitted` for a dev worktree, `Changed` / `All`, a total line
     (`12 files · +340 −25`), and the files: name, folder dim, `+n` in `ansi2`, `−n` in `ansi1`, and a status
     letter (M `ansi3`, A `ansi2`, D `ansi1`, R `ansi6`, U conflict in `ansi9`). Outside Git, a plain tree of the folder.
   - **Tickets** shows the open count, **List**, **Board** and **+ New**. Both views use `ansi1` for
     `blocked`, `ansi5` for `review` and the accent for `doing`. Hover over the owner dot for the assignee
     and any named dev's activity. A canceled dependency appears in red with instructions on hover.
     - **List** fits each ticket on one line with its `NOW` badge when applicable, ID, title, status pill,
       owner dot and progress or estimate when available. `NOW` comes first, then `blocked`, `review`,
       `doing`, `todo` and `backlog`, newest first in each group. **Show done** includes done and canceled
       tickets. Closed titles are struck through. Hover over the title for details, time and comment count.
     - **Board** stacks full-width cards under collapsible status headings below 700 px. Empty sections
       start collapsed. Wider panels use flexible columns at least 210 px wide. **Filters · N** expands
       the status, owner, **Only NOW**, **Hide paused** and **Hide waiting** choices. The count tracks
       changes from the default filters. Filtering hides empty groups. Each card starts with the ID and
       title. Its footer shows the owner dot, estimate, nonzero time spent, comment count and progress
       when available. Whole hours read `1h`, `2h`, and so on.

**Settings** opens a dialog covering 90% of the window width and 86% of its height. At 1040px wide or more
the dialog shows **Lead** and **Devs** side by side. In narrower dialogs Devs comes first. The lead can use
Claude Code or Codex. Opening Settings refreshes `agents.json` from Herdr's local `knownAgents()`.

In **Devs**, click an agent's name to see its settings for this project. The list scrolls independently
on the left and moves above the detail below 680px. Each row has an icon, an **Allowed** checkbox and
markers for **Default** and **basic** where applicable. Unavailable agents are dimmed and marked **not
installed**. **Use by default** also allows the agent. To disallow it, choose another default first.
The first save records the explicit list of allowed agents and copies the original default's settings
to its entry in `dev.agents`.

- **Full** agents have their own Model, Effort/Reasoning, Permissions/Approvals and Account. Hover over a
  disabled account choice for help. The **Allow multiple account devs** switch requires ticking
  **I have read and understood** below the red warning.
- **Basic** agents have a Mode and an optional Command. An empty field uses the configured or catalog
  command. The hint shows which flags **yolo** adds or tells you when to supply your own. **safe** adds
  no flags. A basic default disables **⇄ Swap**.

The footer offers **Cancel**, **Save** and **Save and restart lead** (`ansi3`).
The **editor** is a 1100×760 window: the file, a
status bar with `Find  Ctrl+F`, `Line  Ctrl+G`, `Wrap`, the language name, and **Save  Ctrl+S** when edited.

## How it behaves

- **Agent states**, for the lead dot and dev cards: working = the dot in the engine color
  (`#D97757` Claude, `#4E8DEB` Codex) pulsing opacity 0.4 → 1 every 1.2 s; blocked = `waiting for the lead`
  in `ansi3` (dot `ansi3`); idle and done = dim dot, `idle`. Headers refresh every 4 s from `claudex-status`.
- **Opening**: palette → **Claudex**, or New tab → **Claudex**. One Claudex tab per space: opening it again
  selects the existing tab. In a remote space it shows "Claudex needs a local space. Remote spaces are not
  supported." The first open builds the layout (one pane action per 150 ms step) and focuses the lead.
- **The lead pane** runs a shell that stays when the agent quits; the agent starts in the space's folder with
  the playbook as its system prompt (Claude) or first message (Codex) and `mods/claudex/bin` first on its PATH.
  **Start lead** types the lead command back into that shell.
- **Dev cards**: click a live one to show its terminal in the bottom-right pane; **← Devs**, picking another, or the
  dev exiting brings the list back. A dev already open in a pane of its own is not clickable.
- **⇄ Swap**: first click turns it into `Click again: swap` (`ansi3`) for 4 s; the second click exchanges the
  lead and dev roles (engine, account, model, effort, mode) and restarts the lead.
- **Settings**: **Save** keeps the lead running; **Save and restart lead** restarts it once it has been idle for
  1.5 s, resuming its conversation (`claude --resume` / `codex resume`) when the engine and account folder are
  unchanged, else starting a new one. Devs take new settings at their next start.
- **Files** toggles the column (remembered per project). Closing the Files pane by hand also hides it.
  **Layout** recreates missing panes and resets the sizes. A large change in window width or height resets
  the sizes automatically once the window settles. Dragging pane borders leaves your adjustments in place.
- **Files column**: click a worktree chip to show that worktree. Files remembers the selection per folder
  and checks it against the next successful Git worktree listing. Click a file to open it in the editor.
  Git is polled every 10 s and on folder changes, the ticket count every 2 s.
- **Editor**: Ctrl+S saves, Ctrl+F finds (Enter / Shift+Enter, F3 / Shift+F3, `Aa` = match case), Ctrl+G goes
  to `42` or `42:7`, Esc closes the bar. A file changed on disk reloads silently, or shows **Reload (discard my
  changes)** / **Overwrite with my version** when you have edits. Files over 1 MB and binary files are refused.
- **Tickets**. Click a row or card to edit it. Both forms have a title, detail, estimate in minutes,
  dependencies, a status menu and **Lead / Dev / You** assignment. Each known dependency shows its title
  and status below the field. **+ New** defaults to **Dev** and `todo`. Creating a `blocked` or `canceled`
  ticket uses the required detail as its reason. Existing tickets show a counted, scrollable comment
  thread with a **First comment** link when it overflows. **Comment** posts just the comment. **Save**
  includes it with the other edits. Moving to `blocked` or `canceled` requires a fresh comment.
  - Select `done` or `canceled` to close, or an open status to reopen. Closing a ticket with a live dev
    requires **Confirm** after **Save** or Enter in the title. **Cancel** at the prompt restores the status.
  - **Pause** interrupts the working dev on save. **Resume** asks the lead to continue. **Force now** asks
    the lead to do the ticket first and is hidden on `NOW` tickets. A working dev's owner dot pulses.
  - Queued actions reach the lead as one terminal line once it has been idle for 1.5 s. `dispatching`
    blinks while waiting for pickup or dev startup. Requests imported with the project files are never
    delivered. Only Lead and Dev tickets show `not sent` for these requests.

## Built from

The mod folder is `mods/claudex/` and is self-contained for the mod itself: its tools in `mods/claudex/bin/` are
Python scripts called by absolute path (`python3 <appHome>/mods/claudex/bin/<tool>`), the lead gets that `bin/`
first on its PATH, and the lead playbook is `mods/claudex/lead/` (`LEAD.md`, `claude-lead-prompt.md`,
`codex-lead-prompt.md`). A full install also needs `./install.sh` from the repository (see Watch out).

- **No layout file**: the mod builds its own tab with `pane.split` / `pane.swap` / `pane.resize` / `pane.rename`
  from the bar pane, and recognises its panes by name (`🧑‍💼 Tech Lead Dev`, `🧑‍💻 Dev Team`, `Claudex files`)
  or, for the two terminals, by a unique marker passed as `bash -c`'s `$0`.
- **Mod copies**, told apart by `props`: `{}` launcher (palette / New tab, opens or selects the real tab then
  closes itself); `{space, folder}` main (the bar, the layout, the 4 s status poll, ticket delivery);
  `{…, part: "head", slot: "lead" | "feed"}` the two headers; `{…, part: "settings"}` the dialog;
  `{…, part: "files"}` the Files column (`files.js`, `tickets.js`, Git parsers in `gitstat.js`);
  `{…, part: "editor", file, root}` the editor window (`editor.js`). `terms.js` holds each engine's words.
- **`mod.json`**: `place: "none"`, one palette entry → `tab.new {mod: "claudex", name: "Claudex"}`.
- **herdr functions**: `exec`, `hc`, `run`, `panes`, `spaces`, `terminals`, `focused`, `props`, `theme`,
  `readTextFile`, `writeTextFile` (expected-text guarded), `watchFolder`, `shared` / `setShared`,
  `openOverlay` / `closeOverlay`, `nextCommand`, `localStorage`.
- **Commands**: `tab.new`, `tab.select`, `tab.close`, `pane.split`, `pane.swap`, `pane.resize`, `pane.rename`,
  `pane.focus`, `pane.zoom`, `pane.close`, `terminal.show`.
- **Programs it runs**: `python3` (its tools: `claudex-status` for the headers, `claudex-accounts` for the
  Account lists, `claudex-statusline` as Claude Code's status line, `claudex-ticket` for the Tickets view),
  `git` (read-only), `sh`, `grep`, `test`, `mkdir`, `mktemp`, `bash`, `hc send` / `hc keys` / `hc interrupt` /
  `hc get`, and `claude` or `codex` in the lead pane. The lead itself runs `claudex-dev` (starts devs as
  herdr-core terminals without a pane, labelled `claudex.role=dev`, `claudex.task`, `claudex.engine`,
  `claudex.lead`, `claudex.project`), `claudex-ticket` and `claudex-restart-lead`.
- **Files it reads and writes**: `<appHome>/data/claudex/` (`config.json`, `state.json`, `install.json`,
  `restart.json`, `ticket-queue.json`), the project's `.claudex/` (`tickets.json`, `learned.md`, `runs/`,
  `worktrees/`), project files through the editor, and `~/.claude*` / `~/.codex*` (session status, usage,
  account email; tokens are never read out).
- **Art**: `claudex.svg` (bar, loader, Settings, New tab icon), `gear.svg` (the spinning skill gear).
- **Keys**: the section `"mod:claudex": {"ctrl-s": "claudex.save", "ctrl-f": "claudex.find", "ctrl-g":
  "claudex.goto", "f3": "claudex.find-next", "shift-f3": "claudex.find-prev"}`.

## Watch out

- **Tell the person before adding it**: it runs programs (`exec`, `hc`: Python tools, Git, the agents, typing
  into terminals), reads and writes files outside its folder (the project, `~/.claude*`, `~/.codex*`,
  `data/claudex/`), and starts agents with no approvals and no sandbox by default (Settings can switch each role
  to the engine's default approvals). It makes no network request of its own (the agents do).
- **Copying `mods/claudex/` is not enough.** The gallery-installing agent must ALSO run `./install.sh` from a
  clone of the repository: it installs the Claude Code skill (`~/.claude/skills/claudex/`), the **New tab >
  Claudex** entry in `programs.json`, the `mod:claudex` keys in `keys.json`, and optional copies of the tools in
  `~/.local/bin` (`--no-bin` skips them). Auto-update Git hooks are opt-in (`--hooks`). Everything it writes is
  listed in `data/claudex/install.json`; `./install.sh --uninstall` removes it. Without the skill a Claude lead
  falls back to reading `mods/claudex/lead/LEAD.md`.
- **Requirements**: `git`, `python3` ≥ 3.9, Claude Code and/or the Codex CLI (both roles may use the same engine),
  and `hc` (installed with Herdr). `install.sh` checks Herdr, `hc`, `git` and Python before it changes anything;
  the bar names a missing Claudex tool or a `python3` that cannot run.
- **First Claude lead launch.** When Claude Code asks whether you trust the project folder, Herdr shows
  **Needs you** in the lead terminal’s header. Choose **Yes, I trust this folder** only if you trust the project.
  The default **No, exit** quits the lead. Click **Start lead** to try again.
- **Platforms**: Linux tested. macOS should work but is untested (`claudex-status` falls back to `ps` where
  Linux reads `/proc`). Windows only through WSL, untested. **Local spaces only**: remote spaces are refused.
- **The name `claudex` is hard-coded** (`mods/claudex/` paths, `tab.new {mod: "claudex"}`, tool paths,
  `programs.json` icon). If the name is taken, renaming the folder means renaming every one of those.
- **Layout rules learnt the hard way**. One pane action per timer turn. `pane.resize` moves the *nearest* border,
  so sizing moves the bar's bottom edge, the lead and feed terminals' top edges, the Files column's left edge
  and the lead's right edge. Setup splits missing panes off a neighbour and swaps them into place as needed.
  It waits for the active tab and a visible window (`window()?.visible` must not be `false`). Automatic sizing
  also waits for a complete, unzoomed layout and any build to finish. It checks GPUI's window viewport against
  its size when sizing began (the first measurement on a restored tab). A change of at least 120 px on either
  axis triggers another pass after 600 ms without a change. The layout stamp in `localStorage` is `claudex-6`.
  Changing the stamp in the mod reapplies the layout.
- **After a core restart** (reboot, `hc server stop`, crash), Herdr relaunches the lead and feed terminals as
  plain shells and their argv loses Claudex's split marker. Claudex finds them again through the
  `claudex.marker` core label it writes on its own terminals, and starts the lead once in the restarted lead
  shell. Panes made by a version without the label still show "Unverified panes" after a restart; close them,
  or use **Layout** to create new ones.
- **Codex needs `--no-daemon` and the inline TUI** (`-c tui.alternate_screen="never"`) inside Herdr: Claudex adds
  both to every Codex it starts.
- **Usage limits**: a Claude session not started by Claudex shows `limits: n/a` until restarted from Claudex.
- **Multiple account devs** are off by default and carry a terms-of-service warning in Settings.

## Done when

- `herdr-app check mods/claudex` passes and `./install.sh` finishes with `data/claudex/install.json` written.
- Palette → **Claudex** opens one tab per space; opening it again selects the same tab.
- The bar, both headers, the lead terminal, the Devs list and the Files column appear; the lead pane starts the
  chosen engine and its header fills (model, access, context) within a few seconds.
- `claudex-dev run demo --cwd <worktree> --file brief.md --task Demo` from the lead shows a Demo card with a
  pulsing dot; clicking it shows the dev's terminal; **← Devs** returns to the list.
- **⇄ Swap** clicked twice within 4 s swaps the engines in the bar and restarts the lead.
- Files lists a changed file with `+`/`−` counts; clicking it opens the editor; Ctrl+S saves it.
- **+ New** in Tickets delivers `Claudex: the user added T-n: "…"` to the idle lead.
- `python3 -m pytest -q tests` and `node --test tests/*.mjs` pass in the repository.
