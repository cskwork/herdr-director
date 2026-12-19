// UI sandbox harness (scripts/ui-sandbox open …), installed only in the sandbox's HERDR_APP_HOME as mods/cx-uitest.
// Herdr has no command that clicks inside a mod, so this opens Claudex's own views (the real main.js, files.js and
// tickets.js, unchanged) in states that only a click reaches: a ticket form, an agent's detail, the Changelog, and
// the Claudex Board (its own tab in Claudex, shown here in a dialog so no tab is opened).
// scripts/ui-sandbox splits a short-lived opener pane (props {opener: true}); the opener reads
// data/cx-uitest/next.json, opens the dialog it describes, and the script closes the opener pane.
import { div } from "gpui-kit";
import { props, readTextFile, appHome, openOverlay, closeOverlay, exec } from "herdr";
import Claudex from "./claudex-main.js";

const updates = globalThis[Symbol.for("claudex.updates")] ??= {};

export default class UiTest extends Claudex {
  init(p, cx) {
    const P = props() || {};
    if (P.opener) {
      this.opener = true;
      cx.spawn(async () => {
        let next = {};
        try { next = JSON.parse(await readTextFile(`${appHome()}/data/cx-uitest/next.json`)) || {}; } catch {}
        const base = { space: next.space, folder: next.folder, uitest: next };
        if (next.view === "board") {
          openOverlay({ mod: "cx-uitest", kind: "dialog", width: next.width || 0.96, height: next.height || 0.94,
            props: { ...base, part: "board" } });
        } else if (next.view === "files") {
          openOverlay({ mod: "cx-uitest", kind: "dialog", width: next.width || 352, height: next.height || 0.9,
            props: { ...base, part: "files" } });
        } else {
          openOverlay({ mod: "cx-uitest", kind: "dialog", width: 0.9, height: 0.86, props: { ...base, part: "settings" } });
        }
        if (P.overlay) closeOverlay(P.overlay);
      });
      return;
    }
    super.init(p, cx);
    this.uitest = P.uitest || {};
    cx.timer.every(300, (cx) => this.drive(cx));
  }

  drive(cx) {
    const u = this.uitest;
    if (this.part === "settings") {
      if (u.changelog && !this.showChangelog) {
        this.showChangelog = true;
        if (!updates.releases && !this.loadingNotes) {
          this.loadingNotes = true;
          cx.spawn(async (cx) => {
            const r = await exec("python3", [`${appHome()}/mods/claudex/bin/claudex-update`, "changelog"], { timeout: 60000 });
            try { updates.releases = JSON.parse(r.stdout).releases; } catch { updates.releases = []; }
            cx.notify();
          });
        }
        cx.notify();
      }
      if (u.agent && this.engines && !this.agentSet) {
        this.agentSet = true;
        this.selectedAgent = u.agent;
        cx.notify();
      }
    }
    if (this.part === "board") {
      // Claudex polls a Board only while its tab is visible: in a dialog, keep it mounted and polled here.
      this.syncBoard(cx, true);
      const tickets = this.board;
      if (!tickets?.items) return;
      const boardView = u.board == null ? null : u.board ? "board" : "list"; // the Board tab's own Board | List
      if (boardView && tickets.view.boardView !== boardView) tickets.setView({ boardView }, cx);
      if (u.showDone != null && tickets.view.showDone !== u.showDone) tickets.setView({ showDone: u.showDone }, cx);
      if (u.set && !this.viewSet) { this.viewSet = true; tickets.setView(u.set, cx); }
      if (u.form !== undefined && !this.formSet) {
        this.formSet = true;
        tickets.startForm(u.form ? tickets.items.find((item) => item.id === u.form) : null, cx);
      }
      return;
    }
    if (this.part === "files" && this.sub) {
      if (!this.sub.showTickets) this.sub.switchTab(true, cx);
      const tickets = this.sub.tickets;
      if (!tickets?.items) return;
      if (u.board != null && tickets.view.board !== u.board) tickets.setView({ board: u.board }, cx);
      if (u.showDone != null && tickets.view.showDone !== u.showDone) tickets.setView({ showDone: u.showDone }, cx);
      if (u.set && !this.viewSet) { this.viewSet = true; tickets.setView(u.set, cx); }
      if (u.form !== undefined && !this.formSet) {
        this.formSet = true;
        tickets.startForm(u.form ? tickets.items.find((item) => item.id === u.form) : null, cx);
      }
    }
  }

  render(cx) {
    return this.opener ? div() : super.render(cx);
  }
}
