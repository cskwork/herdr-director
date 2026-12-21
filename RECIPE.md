# Claudex

A Herdr tab where one coding agent leads and others work for it. The lead (Claude Code or Codex) runs in the left
half and is the only one you talk to: it splits your request, hands each task to a dev (Claude Code, Codex,
Antigravity or another agent Herdr knows, each in its own Git worktree), answers their questions, reviews and
asks before merging by default. The right half lists the project's devs live, with their state and usage, and shows a dev's
own terminal when you click it. A side panel on the far right shows what changed in each worktree, the project's tickets and each
account's plan usage. A thin
bar on top shows the project, notices and controls.

![The Claudex tab on a demo project: the lead's conversation on the left, the Dev Team header and four dev cards in the middle, the side panel with changed files and Plan usage on the right, the bar on top](preview.png)

## What you see

The tab has four regions; every pane is a copy of the `claudex` mod except the two terminals.

1. **Bar** (full width, top, Herdr's minimum height + 46px). The Claudex logo and dim installed version share a
   tooltip with the version, commit, date and install mode. An asterisk marks local changes at installation.
   Beside the version, a quiet **Check for updates** (**↻** in a window under 1200px) runs a fresh check
   (`claudex-update check --max-age 0`) and shows **Checking…**, then **✓ Up to date** or **Check failed** (reason
   on hover) for 5 s. When a release is known, from that click or the hourly check, it becomes **Update to vX** in
   the accent color. Hover for release notes. Settings → Changelog shows the same button.
   **Lead outdated** appears when the lead's playbook is older or unknown. **Lead hasn't read the playbook**
   appears if the first turn ends or runs for two minutes without acknowledgement. Either badge triggers
   one reminder when idle. Hover for details and the last reminder.
   Click for **Tell it to re-read** (again when idle) or **Restart lead**. The badge
   disappears once the lead acknowledges the current playbook.
   The project and any notice follow. The notice shortens first and shows its full text on hover. A bare shell
   offers **Start lead** or **Start anyway**. On the right, **Integration** shows the project's current level
   with a dropdown arrow. **Full auto** uses `ansi3` for the text and border. The menu marks the current level
   with a check, explains each choice on hover and saves a selection immediately without restarting the lead.
   Beside it, **Decisions · None**, **Decisions · N/13** or **Decisions · All** shows how many choices the
   lead can make without asking. Hover for the checked keys. The menu uses up to 288 px and wraps
   the presets, labels, tooltips and footer in narrow windows. It groups the checkboxes under
   **The lead decides alone** and **Sensitive**. Hover over each row for its meaning. The Sensitive heading
   uses `ansi3`, as does the button when any sensitive choice is on. **Everything — 100% autonomous** checks
   all 13 boxes, including sensitive actions. **None** clears them all. Each change saves immediately to
   `projects[<root>].lead.decisions` in `state.json` without restarting the lead. By default only
   **Product choices** follows Integration, on at **Full auto** and off otherwise. All other boxes start
   unchecked. A checkbox or preset overrides its defaults until changed. Choices stay within your request
   and the lead records each one on the Board or in a `Flagged:` ticket comment.
   Next come **I'm away**, **Board** with its open ticket count, **To decide** when needed and **Side panel**
   filled while open. The **⋯** menu holds **Settings**, **⇄ Swap** (hover to see the roles), **Layout** and **Exit**.
   During setup the bar shows a loader with
   `claudex.svg` 40px, "Setting up Claudex…" 15px, a dim 12px phase and a 240×5px progress bar in the theme
   accent. Below 140px high it switches to a row with a 16px icon, "Claudex" 13px, the same phase and a
   120×5px progress bar. The phase reads "Starting…", "Creating panes…", "Sizing panes…" or "Balancing columns…".
   While the window is hidden it reads "Waiting for this window to be on screen to set up Claudex…".
2. **Lead column** (left half). On top, the header pane named `🧑‍💼 Tech Lead Dev` (minimum + 62px), then the
   lead's terminal. The header uses up to 52px, with one or two lines aligned to the top.
   - line 1: engine badge (`Claude` on `#D97757` or `Codex` on `#4E8DEB`, ink `#101722`, 18px high, 11px
     semibold), account pill from 700px wide (always in the badge tooltip), **Lead**, `repo · branch` dim
     (a `worktree` tag in a linked worktree; hover: the path), and a ⚙ gear on the right that opens Settings;
   - line 2: a 7px state dot, the model name, `effort: high` (Claude) or `reasoning: high` (Codex) pill, the
     access pill (`Bypass permissions`, `Full access`… with an `ansi1` border when nothing is asked), a 46×6px
     context meter (`ansi2` up to 60%, `ansi3` to 85%, `ansi1` above) with its percent, the session cost
     (`$1.60`, Claude only), usage bars `5h` and `week` (Claude) or `week` (Codex; Antigravity, which can add `day`): 38×7px tracks showing what is
     left, then the token total (Codex) or a `skill: <name>` pill (Claude). Narrow banners prioritize usage
     and show percentages used instead of bars. Limits stay dim below 70% usage and turn orange to red above.
3. **Devs column** (right half, balanced with the lead in terminal columns). The `🧑‍💻 Dev Team` header
   shows **Devs** and a live count, which never shrink, then one badge per agent allowed for new devs
   (Settings → Devs), the default first with a ring, then Settings order. A badge counts the devs running
   on it (`Codex 2`); an agent that is not installed is dimmed; a dev still running on an agent removed
   from the list keeps its badge. The count highlights waiting devs first, then working devs. Hover for
   both counts. From 320px wide, account pills appear beside the badges if they all fit. Plan usage appears
   only in the badge tooltips. Hovering a badge shows its stats, from data already polled (no process
   per hover): name and default or allowed status, the devs running on it (`Running now: 2 devs (Dev #3,
   Dev #5)`), the account (`default account` when none is set), model and effort defaults, the mode, then
   **Plan usage** with one text bar per window (`5h ▓▓▓░░░░░░░ 31% used · resets 15:40`, then `Day …` and
   `Week ▓▓▓▓▓▓░░░░ 58% used · 31% of the week gone · resets Dec 22 09:00`) and a verdict from the worst window,
   named when several are shown (`Week: …`), by share used and pace (projected use at the reset = used ÷ share of
   the window gone, floored at 5%): **Nearly out** from 90% used, **Burning fast: out around 14:20 at this pace**
   when projected at 100% or more, **Getting high** from 75% used or 85% projected, **Plenty left** under 50% used
   and 60% projected, else **On track**.
   Without figures it says why: `No usage report yet`, `… for this account: it shows after its first
   session`, `Basic agent: no usage data`, or multiple account devs. On two
   lines the badges sit on the second line. Multiple accounts add a red `⚠ MULTI` badge and a `multi user`
   pill after the count and hide account usage.
   - **list** — Live devs appear newest first, with an engine tint and content up to 640px wide. The title
     starts with **Dev #N ·** when a number is known. The terminal number takes precedence over the
     open ticket's number. The next line shows the state, worktree slug and any progress report. **Needs lead**
     marks a blocked dev. Hover over the state for the engine and account. Basic agents show the engine
     and mode, using the configured mode when the agent reports none. Full agents show session figures
     below. Click a live card to watch its terminal unless it already has its own pane.
     Below the live cards, each ticket in review whose dev has exited keeps a compact card while a linked
     worktree has `claudex/<slug>` checked out. It shows a dim **Last Dev #N ·** when saved on the ticket, followed
     by the ticket ID, title, `in review` and branch.
     Click it to open the side panel's **Files** tab on that branch. With no cards, the list shows "No dev running." and a hint
     to ask the lead.
   - **one dev** — The card has a **← Devs** button. The bottom pane shows the dev's live terminal under
     `Claudex · Dev #N · <task>` or `Claudex · <task>` when unnumbered. With the list shown, that pane
     shrinks to its minimum, 12px above the window's bottom edge, and holds a blank, silent shell.
4. **Side panel** (optional, far right, full height under the bar, minimum + 320px, pane `Claudex files`). A
   32px header with two segments, **Files** and **Tickets** followed by a small pill showing the open ticket
   count, and a ⟳ refresh. Under either tab, the **Plan usage** card (see below) keeps a fixed compact height
   at the bottom; the list above takes the rest and scrolls.
   - **Files**: a 26px line `Git <repo> · <branch>` (`Git` in the accent; a `worktree` tag off the main
     checkout), one chip per worktree (main branch first, then each linked branch without its `claudex/`
     prefix). Each dev has a 6px state dot before the branch name, green `#4ade80` while working. Hover over
     the chip for the checkout path, branch and each dev's number, slug, task and open tickets. Hover over
     a dot for one dev's details. Below the chips are `Since <branch>` / `Uncommitted` for a dev worktree,
     `Changed` / `All` and **+** (New file), a total line
     (`12 files · +340 −25`), and the files: name, folder dim, `+n` in `ansi2`, `−n` in `ansi1`, and a status
     letter (M `ansi3`, A `ansi2`, D `ansi1`, R `ansi6`, U conflict in `ansi9`). Outside Git, a plain tree of the folder.
   - **Tickets** shows the open count, **+ New** and **Show done** above a compact list. Each ticket
     shows its `NOW` badge when applicable, ID, title, status pill, owner dot and progress
     or estimate when available. Lead activity and warnings wrap under the title.
     `NOW` comes first, then `blocked`, `review`, `doing`, `todo` and `backlog`,
     newest first in each group. Hover over the title for details, time and comment count.
   - **Plan usage** card, at the bottom (top border, 11px text, at most 4 rows and 190px). One row per account
     with usage data, from the main copy's 4 s poll (the accounts the Dev Team header reads, then the lead's
     own when it is another one), generic over engines: the engine name in its tint, the account label dim
     (`default` when unknown) and the short verdict on the right (dim while ok, `ansi3` for **Getting high** or
     **Burning fast**, `ansi1` for **Nearly out**); below, its first two windows (`5h`, `Day`, then `wk`) with a
     56×4px bar and the percentage, colored `ansi2`, `ansi3` or `ansi1` by that window's verdict level, pace included.
     Hover over a bar for its window, share used and reset time, over a row for the engine,
     who uses the account (Lead, Devs or both), the account and every window. Before the first poll it reads
     "Waiting for the first usage report…"; with no data, "No usage reported yet: it shows after each agent's
     first session". **▾** in its header hides it to a small **Usage ▴** chip, which brings it back; the choice
     is remembered per project. The card steps aside while a ticket is edited in the panel.

The separate **Claudex Board** tab shows **Claudex Board**, the open count, a **Board | List | To decide** switch,
**Filters · N**, **+ New** and **Show done**. Each project remembers its last view.
The **Default | Auto** switch at the right end, captioned **Board layout**, starts on **Auto**.
**Auto** shares the space left by the drawer evenly between the visible columns, with no minimum
and no horizontal scroll (card titles stay on one line, the rest wraps, each column keeps its own
vertical scroll), and lets the list use the full width. **Default** uses the fixed sizes below.
The narrow stacked layout does not change.

- **Board** (default) places 300 px status columns side by side from the left. Scroll horizontally
  when the columns do not fit. Below 700 px of available space, cards stack under collapsible status
  headings. Each card starts with the ID and title. Its footer shows the owner dot, estimate, nonzero
  time spent, comment count and progress when available. Whole hours read `1h`, `2h`, and so on.
- **List** groups compact rows under collapsible status headings with counts, in the same order as
  the columns. The list starts at the left and uses up to 1060 px. Rows show the ID, title, owner,
  estimate, time spent, progress, comment count and pending dependencies. Below 700 px the details
  wrap under the title.
- **To decide** counts open questions and unreviewed lead choices separately, including on closed
  tickets. The bar uses the same counts and opens this view. Text wraps inside each card, including
  linked tickets, costs and long paths. Answer buttons grow vertically to fit their labels.
  Under **Decided by lead**, each card
  shows the question, linked tickets, chosen option, reason and read-only options with costs.
  **OK** acknowledges in one click. **Revert** offers **Confirm revert** and **Cancel**.
  Confirmation creates a linked Dev ticket in `todo` and notifies the lead. **Show all** includes
  acknowledged choices that can still be reverted and reverted choices with their follow-up IDs.

A lead comment starting with `Flagged:` adds a **Flagged** pill in `ansi3` on both Board cards and
List rows. Hover to read the flags. During **I'm away**, new flags on selected tickets appear under
**Flagged for review** in the return summary.

Empty sections start collapsed. **Filters · N** expands the status, owner, **Only NOW**, **Hide paused**
and **Hide waiting** choices. The count tracks changes from the default filters. Filtering hides empty
groups. Both modes share filters and the editor drawer. Switching modes keeps any open draft.

Both ticket views use `ansi1` for `blocked`, `ansi5` for `review` and the accent for `doing`.
The assignee remains the owner. Board, List, side rows and the editor's **Assign to** row show
who is working alongside the owner. Hover for the owner, current activity, last dev, slug and task.

- A working **Dev #N** has a pulsing dot. Claudex checks the local terminal's project and full slug,
  plus the launch instance when known. The live number takes precedence over the saved number.
  Until a live terminal reports its state, the dot is dim, the card has no engine tint and the
  state reads **unknown**. A closed ticket or a ticket without a matching live dev shows its saved
  number in dim text as **Last Dev #N**. Hover for `last: Dev #N · <slug>`. A later launch can reuse the number.
- Otherwise, **Lead · preparing**, **reviewing**, **integrating** or **fixing** appears in the lead
  color for 30 minutes. Then it dims and gains a question mark. Hover to see how many minutes
  ago the lead set the activity.
- **Dev working on a Lead ticket** or **Dev working on a You ticket** flags a different owner.
  **still working** warns when the dev is active despite a pause, block, dependency or decision wait.

Hover over a **CI** badge to see the short commit SHA and how long ago Claudex checked it.
Before the first check the tooltip gives the target and its registration age. In review it also
explains whether the ticket awaits checks, failure verification, a manual check or final confirmation.

A canceled dependency appears in red with
instructions on hover. **Show done** includes done and canceled tickets with struck-through titles.
Board filters also let you select these two statuses separately. The side panel and Claudex Board remember their
settings independently for each project.

**Settings** opens a dialog covering 90% of the window width up to 1100px and 86% of its height. The
header shows the installed version and highlights the active tab in the accent color. **Changelog** lists
releases newest first. Expand **Older releases** for versions before the installed one.

At 1040px wide or more, **Lead** and **Devs** sit side by side. In narrower dialogs Devs comes first.
The lead can use Claude Code or Codex (not Antigravity). Opening Settings refreshes `agents.json` from Herdr's local
`knownAgents()`. Both roles offer **Auto-approve** and **Ask first**. Hover for the engine's own terms.

In **Lead**, **Integration** sits below Account. **Ask** (default) waits for your go before merging a dev's
work. **Merge** lets the lead merge reviewed work locally when checks pass. **Merge + push** (dim `ansi3`)
also pushes the branch after merging. **Full auto** enables recorded product choices by default. Hover for
each description. The selected description appears below the choices. The hint and the **I'm away** dialog
point to **Decisions** for sensitive actions. At Full auto, **Automatic but flagged** covers repo file
deletions, CI workflows, dependency manifests, lockfiles and new dependencies.
**Save** records `ask`, `merge`, `push` or `auto` in `state.json` under
`projects[<root>].lead.integration`. Missing or invalid values mean **Ask**. The lead reads the choice before
each integration without restarting. **⇄ Swap** keeps it with the lead.

In **Devs**, click an agent's name for its project settings. The list scrolls independently on the left
and moves above the detail below 680px. Expand **Not installed** to see unavailable agents. Each row has
an icon and an **Allowed** checkbox. **Use by default** also allows the agent. The **Default** pill marks
the current choice. Choose another default before disallowing it. The first save records the explicit list
of allowed agents and copies the original default's settings to its entry in `dev.agents`.

- **Full support** includes Model, Effort/Reasoning, Permissions/Approvals and Account. Account selectors
  are at most 360px wide. Model and effort choices show the selected account's defaults, for example
  **Default (Opus 5.5)** and **Default (high)**. They read **Default** while loading or when unknown.
  When a saved account is restricted, a note names it and explains the fallback.
  Expand **Multiple account devs** below Account to read the warning. Tick **I have read and understood**
  before enabling the switch.
- **Antigravity** (`agy`, devs only) is a full agent too. Its Model choices are the labels of `agy models`
  (loaded in the background: **Loading agy models…**, then **Models from agy models (refreshed daily).**), Effort
  adds `none`, and hovering **Auto-approve** / **Ask first** shows **Skip permissions** / **Agent mode**. Account is
  a read-only line, the signed-in account and **· one account**, plus a **Sign-in** line (e.g. **Signed in with
  Google**) when Claudex can verify it. No Multiple account devs section. It cannot lead.
- **Basic support** offers Mode and an optional Command. An empty field uses the configured or catalog
  command. The hint shows which flags **Auto-approve** (`yolo`) adds or when to supply your own. **Ask first**
  (`safe`) adds no flags. A basic default disables **⇄ Swap**.
- **Gemini CLI** is not listed: Antigravity replaces it. A saved Gemini default or allowed entry is ignored (the
  default falls back to `roles.dev`, else Codex) unless `config.json`'s `engines` has a `gemini` entry.

The footer explains restart behavior beside **Cancel**, **Save** and **Save and restart lead** (`ansi3`).
The **editor** is a 1100×760 window: the file, a
status bar with `Find  Ctrl+F`, `Line  Ctrl+G`, `Wrap`, the language name, and **Save  Ctrl+S** when edited.

## How it behaves

- **Agent states**, for the lead dot, dev cards and ticket rows: working = the dot in the engine color
  (`#D97757` Claude, `#4E8DEB` Codex) pulsing opacity 0.4 → 1 every 1.2 s; blocked = an `ansi3` dot
  with **Needs lead** on dev cards; idle and done = dim dot, `idle`. Headers refresh every 4 s from `claudex-status`.
- **Model and effort** in the lead header and live dev cards preview the role's settings until the terminal
  reports its own values. The **Start lead** tooltip also previews the selected model. Claudex looks up
  defaults in the background with `claudex-status defaults` and reuses them for three minutes per engine and account.
- **Opening**: palette → **Claudex**, or New tab → **Claudex**. One Claudex tab per space: opening it again
  selects the existing tab. In a remote space it shows "Claudex needs a local space. Remote spaces are not
  supported." The first open builds the layout (one pane action per 150 ms step) and focuses the lead.
- **The lead pane** runs a shell that stays when the agent quits; the agent starts in the space's folder with
  its role and the full playbook in its system prompt (Claude) or the role and playbook path in its first
  message (Codex) and `mods/claudex/bin` first on its PATH.
  **Start lead** types the lead command back into that shell.
- **Dev cards**: click a live one to show its terminal in the bottom-right pane; **← Devs**, picking another, or the
  dev exiting brings the list back. A dev already open in a pane of its own is not clickable.
- **⋯ → ⇄ Swap** changes to `Click again: swap` (`ansi3`) for 4 s. Closing the menu cancels confirmation.
  A second click exchanges the lead and dev roles (engine, account, model, effort, mode) and restarts the lead.
- **⋯ → Exit** opens a confirmation even with no agents running. It lists the lead and live devs
  (number, slug, state) and marks uncommitted and unmerged worktrees under **Worktrees kept**.
  **Cancel** leaves everything running. **Exit Claudex** (`ansi3`) stops this project's devs and lead,
  ends polling and closes its panes. A warning toast lists failures. After reopening the same space
  and folder, **Start lead** tries the saved session with the same engine and account.
- **Settings**: **Save** keeps the lead running; **Save and restart lead** restarts it once it has been idle for
  1.5 s, resuming its conversation (`claude --resume` / `codex resume`) when the engine and account folder are
  unchanged, else starting a new one. Devs take new settings at their next start.
- **Side panel** toggles the right column (remembered per project). Closing its pane by hand also hides it.
  **⋯ → Layout** recreates missing panes and resets the sizes. A large change in window width or height resets
  the sizes automatically once the window settles. Dragging pane borders leaves your adjustments in place.
- **Board** opens the Kanban in its own Herdr tab in the same space. Click again to select that tab.
  It follows the same project as the side panel, waiting for you to save or cancel any open edit before switching.
  Closing Board leaves the Claudex layout intact.
- **Side panel → Files**: click a worktree chip to show that worktree. Files remembers the selection per folder
  and checks it against the next successful Git worktree listing. Click a file to open it in the editor.
  **All** shows the tree immediately. As Git reports ignored files and folders, their names and folder
  arrows dim. Hover for **Ignored by git**. Everything inside an ignored folder also dims. Tracked files
  keep their usual colors even if they match an ignore rule. The tree refreshes these results per folder.
  Click **+** beside **All** and type a relative path, with or without an extension. In **All** the field
  starts in the selected folder. Otherwise it starts at the worktree root. The tooltip names the worktree,
  and both the tooltip and the field warn when a dev is working there. Enter creates missing folders and
  an empty file, selects it in **All** and opens it in the editor. Esc or leaving the field cancels.
  Absolute paths, `..`, `.git`, empty names and trailing slashes are refused. Creation skips symbolic links
  and never overwrites an existing file. **Already exists** offers **Open** for a regular file.
  Git is polled every 10 s and on folder changes, the ticket count every 2 s.
- **Editor**: Ctrl+S saves, Ctrl+F finds (Enter / Shift+Enter, F3 / Shift+F3, `Aa` = match case), Ctrl+G goes
  to `42` or `42:7`, Esc closes the bar. A file changed on disk reloads silently, or shows **Reload (discard my
  changes)** / **Overwrite with my version** when you have edits. Files over 1 MB and binary files are refused.
- **Tickets**. Click a row or card to edit it, or **+ New** to create a ticket. In the side panel, the editor
  replaces the list. In Board, it opens in a drawer about 420 px wide to the right of the cards.
  Save or cancel before opening another ticket. Both forms have a title, detail, estimate in minutes,
  dependencies, a status menu and **Lead / Dev / You** assignment. Each known dependency shows its title
  and status below the field. **+ New** defaults to **Dev** and `backlog` (no lead notification); **▶** on a backlog card moves it to `todo`. Creating a `blocked` or `canceled`
  ticket uses the required detail as its reason. Existing tickets show a counted, scrollable comment
  thread with a **First comment** link when it overflows. **Comment** posts just the comment. **Save**
  includes it with the other edits. Moving to `blocked` or `canceled` requires a fresh comment.
  - Select `done` or `canceled` to close, or an open status to reopen. Closing a ticket with a live dev
    requires **Confirm** after **Save** or Enter in the title. **Cancel** at the prompt restores the status.
  - While editing, untouched fields follow changes on disk. A simultaneous edit to the same field
    keeps your draft and shows **Changed by Lead meanwhile: status**, for example. The author reads
    **someone else** if history cannot identify them. Review the warning and click **Save** a second
    time to overwrite. A further change to that field requires confirmation again. If another
    update lands during **Save**, the editor keeps the draft open and refreshes the other fields.
    Review them before saving again.
  - **Pause** rechecks the dev's address and identity after saving before attempting an interrupt.
    **Resume** asks the lead to continue. **Force now** asks the lead to do the ticket first and is
    hidden on `NOW` tickets.
  - Queued actions reach the lead as one terminal line once it has been idle for 1.5 s. **queued**
    marks a request waiting for the lead. On an unpaused Dev ticket in `doing`, **dev starting**
    blinks for up to two minutes after assigning the slug, until the terminal appears. Comments
    leave the deadline unchanged. **dev stopped** appears at expiry or as soon as a previously
    seen terminal disappears, even with a request still queued. Requests imported with the project files are never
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
  `{…, part: "files"}` the side panel (`files.js`, `tickets.js`, Git parsers in `gitstat.js`);
  `{…, part: "board"}` the Board tab (`tickets.js`);
  `{…, part: "editor", file, root}` the editor window (`editor.js`). `terms.js` holds each engine's words and the plan usage wording.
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
  `leads.json`, `restart.json`, `ticket-queue.json`), the project's `.claudex/` (`tickets.json`, `learned.md`, `runs/`,
  `worktrees/`), project files through the editor, and `~/.claude*` / `~/.codex*` (session status, usage,
  account email; tokens are never read out), `~/.gemini/antigravity-cli/` (read only: `settings.json`'s model and
  its logs' sign-in line), and caches `agy models` / `agy usage` in `~/.cache/claudex/`.
- **Art**: `claudex.svg` (bar, loader, Settings, New tab icon), `gear.svg` (the spinning skill gear).
- **Keys**: the section `"mod:claudex": {"ctrl-s": "claudex.save", "ctrl-f": "claudex.find", "ctrl-g":
  "claudex.goto", "f3": "claudex.find-next", "shift-f3": "claudex.find-prev"}`.

## Watch out

- **Tell the person before adding it**: it runs programs (`exec`, `hc`: Python tools, Git, the agents, typing
  into terminals), reads and writes files outside its folder (the project, `~/.claude*`, `~/.codex*`,
  `data/claudex/`; it only reads `~/.gemini/antigravity-cli/`), and starts agents with no approvals and no sandbox
  by default (Settings can switch each role to the engine's default approvals). It makes no network request of its
  own (the agents do; for Antigravity it runs `agy models` and `agy usage`, which ask Google's servers).
- **Copying `mods/claudex/` is not enough.** The gallery-installing agent must ALSO run `./install.sh` from a
  clone of the repository: it installs the Claude Code skill (`~/.claude/skills/claudex/`), the **New tab >
  Claudex** entry in `programs.json`, the `mod:claudex` keys in `keys.json`, and optional copies of the tools in
  `~/.local/bin` (`--no-bin` skips them). Auto-update Git hooks are opt-in (`--hooks`). Everything it writes is
  listed in `data/claudex/install.json` and removed by `./install.sh --uninstall` if unchanged. A Claude lead
  receives the playbook even without the skill.
- **Requirements**: `git`, `python3` ≥ 3.9, Claude Code and/or the Codex CLI (both roles may use the same engine),
  and `hc` (installed with Herdr). `install.sh` checks Herdr, `hc`, `git` and Python before it changes anything;
  the bar names a missing Claudex tool or a `python3` that cannot run.
- **First Claude lead launch.** When Claude Code asks whether you trust the project folder, Herdr shows
  **Needs you** in the lead terminal’s header. Choose **Yes, I trust this folder** only if you trust the project.
  The default **No, exit** quits the lead. Click **Start lead** to try again.
- **Platforms**: macOS and Linux (`claudex-status` falls back to `ps` on macOS where Linux reads `/proc`).
  Windows only through WSL, untested. **Local spaces only**: remote spaces are refused.
- **The name `claudex` is hard-coded** (`mods/claudex/` paths, `tab.new {mod: "claudex"}`, tool paths,
  `programs.json` icon). If the name is taken, renaming the folder means renaming every one of those.
- **Layout rules learnt the hard way**. One pane action per timer turn. `pane.resize` moves the *nearest* border,
  so sizing moves the bar's bottom edge, the lead and feed terminals' top edges, the side panel's left edge
  and the lead's right edge. Setup splits missing panes off a neighbour and swaps them into place as needed.
  It waits for the active tab and a visible window (`window()?.visible` must not be `false`). Automatic sizing
  also waits for a complete, unzoomed layout and any build to finish. It checks GPUI's window viewport against
  its size when sizing began (the first measurement on a restored tab). A change of at least 120 px on either
  axis triggers another pass after 600 ms without a change. The layout stamp in `localStorage` is `claudex-7`.
  Changing the stamp in the mod reapplies the layout.
- **After a core restart** (reboot, `hc server stop`, crash), Herdr relaunches the lead and feed terminals as
  plain shells and their argv loses Claudex's split marker. Claudex finds them again through the
  `claudex.marker` core label it writes on its own terminals, and starts the lead once in the restarted lead
  shell. Panes made by a version without the label still show "Panes not verified" after a restart. Close them
  or use **⋯ → Layout** to create new ones.
- **Codex needs `--no-daemon` and the inline TUI** (`-c tui.alternate_screen="never"`) inside Herdr: Claudex adds
  both to every Codex it starts.
- **Usage limits**: a Claude session not started by Claudex shows `limits: n/a` until restarted from Claudex.
- **Multiple account devs** are off by default and carry a terms-of-service warning in Settings.

## Done when

- `herdr-app check mods/claudex` passes and `./install.sh` finishes with `data/claudex/install.json` written.
- In a temporary clone with default Git hooks, `./install.sh --link` adds a `commit-msg` check across worktrees.
  Changes under `mods/claudex/` or `skill/`, or to `install.sh`, require a staged `README.md` change or a
  `Docs: <reason>` trailer. Check that `--uninstall` restores any previous hook and a copy install adds none.
- Palette → **Claudex** opens one tab per space; opening it again selects the same tab.
- The bar, both headers, the lead terminal, the Devs list and the side panel appear; the lead pane starts the
  chosen engine and its header fills (model, access, context) within a few seconds.
- `claudex-dev run demo --cwd <worktree> --file brief.md --task Demo` from the lead shows a Demo card with a
  pulsing dot; clicking it shows the dev's terminal; **← Devs** returns to the list.
- **Integration** changes the level in the bar, Settings and **I'm away** without restarting the lead.
- **Decisions** saves individual choices and both presets for this project and updates the bar without restarting the lead.
- **⋯ → ⇄ Swap** clicked twice within 4 s swaps the roles in the headers and restarts the lead.
- Files lists a changed file with `+`/`−` counts; clicking it opens the editor; Ctrl+S saves it.
- **+ New** in Tickets delivers `Claudex: the user added T-n: "…"` to the idle lead.
- `python3 -m pytest -q -n auto tests` and `node --test tests/*.mjs` pass in the repository (run them concurrently).
