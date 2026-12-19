# Claudex

Claudex adds a tab to [Herdr](https://herdr.dev) where AI coding agents work on your project in parallel.

![Claudex in Herdr with the lead terminal on the left, dev activity on the right and project files alongside](preview.png)

- Talk to one **lead** agent. It divides the work and answers questions.
- Watch each **dev** agent work in its own folder.
- Review changes by task and decide what to merge.
- Use Claude Code, Codex or both.

## Quick start

### What you need

- [Herdr](https://herdr.dev) (`herdr-app` and `hc`), Bash, Git and Python 3.9+ (`python3`).
- [Claude Code](https://claude.com/claude-code) (`claude`) or the [Codex CLI](https://github.com/openai/codex) (`codex`) installed and signed in.
- A Git project in a **local** Herdr space. Linux is tested. macOS and Windows through WSL are untested.

> [!IMPORTANT]
> **By default, agents run commands without approval prompts or a sandbox.** Use a trusted project.
> Claudex reads local account and session files. Agents can edit files and access the network.
> You can [change permissions](#settings) before your first request.

### Install

```bash
git clone https://github.com/leo-kling/herdr-claudex.git && cd herdr-claudex && ./install.sh
```

### Your first session

1. In your project’s Herdr space, choose **New tab → Claudex**.
   Keep the Claudex tab on screen while it sets up.
   If the space opens outside Git, Claudex leaves the lead at a shell prompt. Open a space in the
   project folder, or click **Start anyway** to run the lead in the displayed folder.
2. Claude leads by default. Codex handles dev tasks. **Only have one?** Choose it for both roles in **Settings**
   and click **Save**.
   If Claude Code asks about the folder on first launch, choose **Yes, I trust this folder** only if you trust
   the project. If you chose the default **No, exit** or see a shell prompt in the left pane, click **Start lead**.
3. Type this in the **lead terminal** on the left.

   > Have a dev add a short overview to README.md. Check it against the code and show me the changes before merging.

4. Click the dev’s card on the right to watch it work. Select its branch in **Files** to inspect changes.
   Once the dev has finished, its card shows **in review**: click it to open the branch in **Files**.
5. After the lead reviews the work, ask for revisions or approve the merge in the **lead terminal**.

   > Merge the README change locally. Don’t push.

## How it works

Claudex starts with the space folder. When the lead creates or updates a ticket or starts a dev in
another Git repository, the bar, Tickets, Devs, Files and project settings follow the latest repository.
Changing directories alone leaves the panel in place. Linked worktrees share their main checkout’s
project. Switching projects leaves the running lead alone. Its next launch uses the selected project.
If you’re editing a ticket, save or cancel it to let the Files column switch projects.

The lead opens a **ticket** to track each project change. It can handle tiny edits itself.
For larger requests, it gives each dev an independent task and a separate set of files to edit.

Each dev gets a **Git worktree**, a separate folder with its own branch of the same repository.
Devs can work at the same time without editing your working files. They commit locally.
The lead reviews each change, reruns the checks and asks before merging each task.
By default, it merges into the branch you had checked out in the main project folder when the task started.

Click **← Devs** to return from a dev’s terminal to the list. In **Files**, click a file to open the editor.
Use **Ctrl+F** to find text, **Ctrl+G** to jump to a line and **Ctrl+S** to save.

## Update

Claudex checks for releases after startup and about once an hour. It reuses the result for 24 hours.
When **Update to v…** appears in the bar, hover over it to see what's new. Open **Settings → Changelog**
for the full release history and the same update button.

Commit or stash any tracked changes in your Claudex clone before clicking **Update**. The button pulls
the latest changes and runs the installer with your saved options, including any changes to the installer
or hooks. After the update, click **Restart lead** in the bar to use the new version.

**Versions older than 0.1.3 need one manual update first.** If the button is missing, you can also update
manually from your Claudex clone. Repeat any `--link` or `--no-bin` options you used at install time.

```bash
git pull && ./install.sh
```

<details>
<summary>Install locations, backups and optional automatic updates</summary>

The installer adds the Herdr extension, a **New tab** entry, editor shortcuts and the lead’s instructions.
It also installs the Claude Code skill and copies the command-line tools to `~/.local/bin`.
Use `--no-bin` to skip those copies. Claudex has its own copies in the extension folder.

Herdr’s default data folder for Claudex is `~/.config/herdr-app/data/claudex/`.
The installer records its files in `install.json` there and backs up edited files under `backup/` before replacing them.
If it reports a conflict with files it didn’t install, inspect the paths first.
Run `./install.sh --backup` to move those files into the backup folder and continue.

To reinstall automatically when a Git update changes Claudex, run `./install.sh --hooks` in this clone.
If the installer or hooks themselves change, review the changes and reinstall manually.
Run `./install.sh --no-hooks` to turn automatic updates off.

</details>

## Tickets

Open **Files → Tickets**. Choose **+ New**, enter a title and assign it to **Dev** (the default), **Lead** or **You**.
All worktrees share the project’s `.claudex/tickets.json`.

A ticket normally moves through `todo` → `doing` → `review` → `done`.
A failed dev run can also reach `review`. Check the lead’s report before approving a merge.

| Action | What happens |
| --- | --- |
| **Pause** / **Resume** | Claudex tries to interrupt the working dev. On resume, the lead continues with that dev. |
| **Force now** | Moves the ticket to the front of the queue and resumes it if paused. |
| **Close** / **Reopen** | Stops or restarts work. If you close a ticket with unmerged work, the lead asks what to keep, merge or discard. |

Keep the tab visible so Claudex can deliver requests when the lead is idle.
**dispatching** means the ticket is waiting for the lead or a dev.
**not sent** means a request came with the project files, such as through a pull. Claudex won’t forward it to the lead.

## Settings

Choose Claude Code or Codex as the lead. In **Settings → Devs**, tick the engines the lead may use for
this project and pick a default. The default is always allowed. Claude Code and Codex have **full** support
for accounts, models, effort and permissions. Other installed Herdr agents have **basic** support and run
their own command unchanged. To set flags, use `engines.<key>.command` in
`$HERDR_APP_HOME/data/claudex/config.json`, for example `{"engines":{"gemini":{"command":"gemini --yolo"}}}`
for unattended Gemini runs.

- For the tool’s usual approval rules, select **Default permissions** for Claude or **Default approvals** for Codex.
  The lead handles dev approval prompts.
- **Save** leaves the current lead running. **Save and restart lead** waits for it to be idle, then tries to resume
  the conversation. Changing the engine or account starts a new conversation. Devs use new settings at their next start.
  At a shell prompt, the same button starts the lead immediately. If the lead quits or stays busy for a minute,
  Claudex cancels the queued restart. To apply the saved settings then, quit the lead if needed and click **Start lead**.
- Click **⇄ Swap** twice within four seconds to exchange the role settings and restart the lead.
  This requires a full engine as the dev default.

<details>
<summary>Accounts and custom defaults</summary>

Saving the allowed engines replaces the old **Lead can also be dev** rule. To keep that option, tick the
lead’s engine under **Devs**. When both roles use the same engine, devs use the dev account by default.
**Allow multiple account devs** is off by default. Read the warning in **Settings → Devs** before enabling it.

See [CONTRACT.md](CONTRACT.md) for account discovery, custom commands, model lists and optional `config.json` defaults.

</details>

## FAQ

**Claudex is missing from New tab. How do I open it?**

Search for **Claudex** in Herdr’s command palette. If you installed from the gallery, run `./install.sh`
from a clone of this repository to add the menu entry, editor shortcuts and Claude Code skill.

**The installer says Claude Code or Codex is missing. Can I still use Claudex?**

Yes. If you have one working tool, select it for both roles in **Settings**. With Codex alone, the first Claude
launch may leave you at a shell prompt. Save your selection and click **Start lead**.

**Why does a dev say “waiting for the lead”?**

The dev needs an answer or approval. Click its card to see the prompt. The lead handles technical questions
and brings decisions to you. If a ticket says **dev stopped**, ask the lead to check the run.

**How much usage do I have left?**

The bars in the Lead and Devs headers and on each dev card show remaining usage. In narrow panes,
`5h 13%` and `wk 54%` show the percentage **used** over five hours and one week. Hover over a bar or
percentage to see the exact usage and reset time when available.
If a Claude lead started outside Claudex shows `limits: n/a`, restart it from Claudex.

**How do I uninstall Claudex?**

Run `./install.sh --uninstall` in the Claudex clone. It removes unchanged installed files and menu entries
and disables this clone’s update hooks. You keep your settings, tickets, backups and edited files.

## Develop and test

Use `./install.sh --link` to run Claudex directly from this checkout. Repeat it after edits to reload the tab.
Run these checks from the repository root with pytest and Node.js installed.

```bash
./install.sh --check
python3 -m pytest -q tests
node --test tests/*.mjs
```

See [RECIPE.md](RECIPE.md) for the tab layout and behavior, and [CONTRACT.md](CONTRACT.md) for the command-line tools and file formats.

### UI sandbox

`scripts/ui-sandbox start` opens a separate Herdr window to review the tab without touching your own.
It installs this checkout with `--link --no-bin` into a private `HERDR_APP_HOME` under `/tmp/claudex-ui-sandbox`
and runs its own herdr-core (`HC_SESSION=cxui-sandbox`). It creates a Git project with worktrees and about
25 tickets in every state, and starts a stand-in lead and three stand-in devs. They don't call any model.
Use `scripts/ui-sandbox shot FILE.png` to capture the window and `view list|board` to switch the Tickets view.
Use `open settings|form|tickets` for views that need a click and `size narrow|wide` to change the size.
`scripts/ui-sandbox stop` closes the window, ends its core and deletes the sandbox.
The window must be on screen, so the Mac or desktop must be unlocked. Run `scripts/ui-sandbox --help` for details.

## Versioning

Use `git push` as usual. On each push to `main`, including a merged pull request, the
[Release workflow](.github/workflows/release.yml) bumps the patch version in `VERSION`, adds commit
subjects to [`CHANGELOG.md`](CHANGELOG.md) and tags the release commit with `vX.Y.Z`.
After the workflow finishes, run `git pull` on `main` to get the release commit.

For a minor or major release, set `VERSION` to the new version (for example, `0.2.0`) in your commit
or pull request. The workflow keeps that version.

If you installed the old Claudex hook, check that `.git/hooks/pre-push` still starts with the
`# Installed by scripts/push --install-hook` comment after the shebang. Only then run
`rm .git/hooks/pre-push` from the main checkout.

## License

[MIT](LICENSE)
