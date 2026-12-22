# Upgrading Director

### Upgrading from Claudex

Keep the existing clone of `herdr-claudex`. GitHub redirects it to the new repository.
Save drafts and the lead handoff, finish dev work and exit agents, feeds and waiters.
Quit every Herdr window sharing this home or core. Leave the local core running and stop
other cache writers. Keep your home, cache and account paths. Move any `CLAUDEX_*`
overrides to `DIRECTOR_*`, including an empty statusline override.

From **an external Bash or Zsh shell** in the clean installation clone, run this one line
**before pulling**. It runs the guide from the configured upstream, so use a trusted remote.

```bash
git fetch && python3 -I <(git show '@{u}:migration/guide.py')
```

If an updater already pulled, let it exit and run `./install.sh --upgrade` instead.
Until preparation finishes, linked commands may be unavailable. Avoid staging project metadata
if the pull exposed it. Specify the exact local
`HC_SESSION` of the closed window when prompted. Check the revision, home, session and plan.
Enter **y** to proceed. Enter alone cancels. A busy agent must finish and exit first.
Nothing interrupts a running lead or dev or acknowledges work on their behalf.

Reopen Herdr. Each project moves on first use. If a project is busy, finish its old sessions
and reopen it. Other projects can proceed. Review retained sessions before restarting a lead.
Have it read the current playbook, run `director-dev lead-sync --ack`, then `director-dev context`.
Use current command names even when a historical brief shows an older spelling.

You can start several devs or run ticket commands together. They wait up to three seconds for
the project lock. If the wait times out, retry once the other command or migration finishes.
A new project can already have `director/*` branches. During an upgrade, an existing branch
that would collide with a rename still stops the migration.

<details>
<summary>Manual upgrade and recovery</summary>

With `HC_SESSION` set, review the fetched revision and inspect the plan before continuing.
Stop on any error. A missing ownership manifest requires the verified previous installer.

```bash
git fetch
target=$(git rev-parse '@{upstream}')
helper=$(mktemp -d)
git archive "$target" migration mods/director/bin/director-update | tar -xf - -C "$helper"
python3 -B "$helper/migration/upgrade.py" --plan --target "$target" --session "${HC_SESSION:?}"
python3 -B "$helper/migration/upgrade.py" --resume --target "$target" --session "$HC_SESSION"
./install.sh --migrate --session "$HC_SESSION"
```

Keep `data/.director-migration/`. Repeat the interrupted step or use the recovery commands
printed by the guide. Before the checkout advances, undo preparation with
`python3 -B "$helper/migration/upgrade.py" --rollback --session "$HC_SESSION"`.
After it advances, close Herdr, stop writers and make every migrated project available.
Run `./install.sh --rollback` before another release update. Resolve reported conflicts
before retrying. The checkout stays at its current revision and previous links stay pinned.
Unsaved overlays and live agent memory cannot be restored.

</details>
