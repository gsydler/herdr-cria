// cria-files-extended: Herdr's Files panel (its `files` 0.1.20) with a right-click menu.
// A file opens in cria-file-preview when that mod is installed, in a new tab or a split
// (block prop `open`: "tab", "split-right", "split-down"), else in Herdr's own
// read-only preview inside the panel. Block prop `icon_colors: false` paints every
// row icon in the theme's muted color; `bare: true` drops the border, corners and
// background, as for Herdr's panel.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Popup, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, run, notify, shared, setShared, appHome } from "herdr";
import * as fs from "fs/promises";
import { openCommand, shownIn, previewId, OPEN, MOVED } from "./open-file.js";
import { openInEditor } from "./editor.js";
import { menuItems } from "./menu.js";
import { nameError, caseOnly, freeName, pasteProblem } from "./names.js";
import { baseName, caseBlind, parentOf, relativeTo } from "./paths.js";
import { recordPreviews } from "./previews.js";
import { iconFor } from "./icons.js";
import { commands, labels, toolProbe, toolsFrom, win } from "./platform.js";
import { systemOf } from "./system.js";
import { listCommand, parseListing, byKind, PER_FOLDER, TOTAL, EXPAND_LIMIT, TRUSTED, repoKey, answers, isTrusted, statusArgs, gitMarks } from "./listing.js";
import { repoCommand, parseRepo } from "./git-repo.js";

// Herdr's repoStatus, with our own key and git command (statusArgs, pinned to the trusted
// repository and blind to submodules), so never shared with Herdr's own panels. Every pane
// of this panel shares these scans; a reload starts them afresh.
const scans = new Map();

async function repoStatus(repo, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const key = repoKey(on, repo), now = Date.now();
  for (const [k, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(k);
  }
  while (current()) {
    let scan = scans.get(key);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = answers(scan, { after, urgent }, Date.now());
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", statusArgs(repo), { cwd: repo.top, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(key) === next) scans.delete(key);
        }
      });
      scans.set(key, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
// exec's longest wait: a big copy or delete takes longer than its default 30 seconds.
const LONG = 600000;
// Renders a new preview gets to show up in panes() before the panel stops waiting for it.
const PREVIEW_RENDERS = 30;
const failed = (what) => (e) => notify({ title: `Couldn't ${what}`, body: String(e?.message ?? e), level: "error" });

async function directory(path, on) {
  const list = async (system) => {
    const [program, args] = listCommand(path, system), r = await exec(program, args, { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    return parseListing(r.stdout, system);
  };
  try { return await list(systemOf(window()?.platform, on, settings()?.wsl)); }
  catch (e) {
    // Another machine with no sh is a Windows one, as Herdr's own panel assumes.
    if (on && String(e).includes("cannot start sh: program not found")) return list("windows");
    throw e;
  }
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.menuFocus = cx.focus_handle();
    this.last = null; this.unfolds = 0; this.pendingPreviews = new Map();
    this.tools = new Set();
    // Optional programs some menu actions need; Windows has its own (platform.js).
    const probe = toolProbe(systemOf(window()?.platform, null, settings()?.wsl));
    if (probe) cx.spawn(async cx => {
      const r = await exec(...probe).catch(() => null);
      this.tools = toolsFrom(r?.stdout ?? "");
      cx.notify();
    });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  location() {
    const space = spaces().find(s => s.active), f = focused(), last = this.last;
    const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
    // A mod's pane (a Cria file preview) has no folder: keep showing the tree it was opened from.
    if (pane?.mod && last?.space === space?.id) return last;
    const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
    return (this.last = { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id });
  }

  key() { return JSON.stringify(this.location()); }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && this.key() === context.key;
  }

  // Entries in the tree, leaving out folder `except`'s.
  entryCount(except) {
    return [...this.entries].reduce((n, [p, e]) => (p === except ? n : n + e.length), 0);
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = this.entryCount(path);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort(byKind));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = this.location(), next = this.key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.top = null; this.untrusted = null; this.menu?.form?.input.release(); this.menu = null; this.show(null); this.error = null; this.limited = false;
      this.loading = false; this.expandCapped = false; this.pendingPreviews.clear(); this.unfolds++;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    // A change made by the menu or Trust during a refresh: refresh again once it ends.
    if (this.loading) { context.catchUp = true; return; }
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          if (path && !this.folders.has(path)) continue;
          try { await this.loadFolder(path, context); }
          catch (e) {
            // A folder gone or unreadable stops being unfolded; the tree's own folder failing is an error.
            if (!path) throw e;
            this.forget(path);
          }
        }
        const found = await exec(...repoCommand(this.system(), cwd), { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const repo = found?.code === 0 ? parseRepo(found.stdout) : null, key = repo && repoKey(on, repo);
        const trusted = Boolean(key) && isTrusted(shared(TRUSTED), key);
        let marks = {}, covered = dirtyAtListing;
        if (trusted) {
          const scan = await repoStatus(repo, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) marks = gitMarks(status.stdout, repo.top, TOTAL);
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.top = repo?.top ?? null; this.untrusted = repo && !trusted ? key : null;
        this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  // Trusts the repository the bar asked about, not whatever the folder holds by now.
  trust(cx) {
    const key = this.untrusted, list = shared(TRUSTED);
    if (!key) return;
    setShared(TRUSTED, [...(Array.isArray(list) ? list : []), key]);
    this.untrusted = null;
    if (this.context) this.context.catchUp = true;
    this.refresh(cx);
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      this.forget(path);
      this.unfolds++;
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // Unfolds a folder and every folder under it, breadth first, up to the tree's entry limit
  // and EXPAND_LIMIT folders. A fold or Collapse all meanwhile stops it.
  expandAll(path, cx) {
    const context = this.context, unfolds = this.unfolds;
    cx.spawn(async cx => {
      const queue = [path];
      let opened = 0;
      while (queue.length && this.current(context) && this.unfolds === unfolds && this.entryCount() < TOTAL) {
        if (opened++ >= EXPAND_LIMIT) { this.expandCapped = true; break; }
        const folder = queue.shift();
        this.folders.add(folder);
        if (!this.entries.has(folder)) {
          try { await this.loadFolder(folder, context); } catch { this.folders.delete(folder); continue; }
        }
        for (const e of this.entries.get(folder) ?? []) if (e.dir) queue.push(`${folder}/${e.name}`);
        cx.notify();
      }
      cx.notify();
    });
  }

  collapseAll(cx) {
    for (const folder of this.folders) this.entries.delete(folder);
    this.folders.clear();
    this.unfolds++;
    this.expandCapped = false;
    cx.notify();
  }

  // Herdr's own preview, used when cria-file-preview isn't installed.
  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // Looked for at each click, not once: the panel can load before the mod is copied in.
  open(path, cx) {
    const context = this.context, file = `${this.root}/${path}`, on = this.on;
    cx.spawn(async cx => {
      const installed = await fs.exists(`${appHome().split("\\").join("/")}/mods/cria-file-preview/main.js`).catch(() => false);
      if (!this.current(context)) return;
      if (installed) this.preview(file, on); else this.show(path, cx);
      cx.notify();
    });
  }

  // A file already open in a preview is shown there; otherwise a new preview opens and,
  // once it appears in panes(), it is recorded for next time.
  preview(file, on) {
    const previews = new Set(panes().filter((p) => p.mod === "cria-file-preview").map((p) => p.pane));
    const pane = shownIn(shared(OPEN), shared(MOVED), file, on, previews);
    const id = previewId(file, on), [command, args] = pane ? ["pane.focus", { pane }] : openCommand({ file, on, mode: props()?.open });
    if (!pane) this.pendingPreviews.set(id, { before: previews, renders: 0 });
    try { run(command, args); } catch (e) { this.pendingPreviews.delete(id); failed("open the file")(e); }
  }

  recordNewPreviews() {
    for (const [id, p] of this.pendingPreviews) if (++p.renders > PREVIEW_RENDERS) this.pendingPreviews.delete(id);
    const previews = panes().filter((p) => p.mod === "cria-file-preview").map((p) => p.pane);
    const made = recordPreviews([...this.pendingPreviews].map(([id, p]) => [id, p.before]), previews, shared(OPEN), shared(MOVED));
    if (!made) return;
    for (const id of made.done) this.pendingPreviews.delete(id);
    setShared(OPEN, made.open);
    setShared(MOVED, made.moved);
  }

  // A right press on a row names the target; the panel's own handler, after it, opens
  // the menu where the press was. A press beside the rows opens nothing.
  openMenu(e, cx) {
    if (this.file || !this.pressed) return;
    this.closeMenu(cx);
    this.menu = { target: this.pressed, x: e.local_position?.x ?? 0, y: e.local_position?.y ?? 0, at: -1 };
    this.pressed = null;
    this.focusMenu(cx);
    cx.notify();
  }

  // The menu's keys reach the panel's root, which tracks menuFocus. The click that opened
  // the menu can move the keyboard back after this handler, so the focus is asked again.
  focusMenu(cx) {
    this.menuFocus.focus();
    cx.timer.after(100, () => { if (this.menu && !this.menu.form) this.menuFocus.focus(); });
  }

  menuKey(e, cx) {
    const menu = this.menu;
    if (!menu || menu.form) return;
    if (menu.confirm) {
      // A held Enter, left from the menu's own Enter on Delete…, confirms nothing.
      if (e.key === "enter" && !e.is_held) this.deleteNow(cx);
      else if (e.key === "escape") this.closeMenu(cx);
      return;
    }
    const rows = this.menuRows().filter((it) => it !== "-" && it.enabled), at = menu.at;
    if (e.key === "down") menu.at = (at + 1) % rows.length;
    else if (e.key === "up") menu.at = at < 0 ? rows.length - 1 : (at + rows.length - 1) % rows.length;
    else if (e.key === "enter" && !e.is_held && at >= 0) return this.act(rows[at].id, cx);
    else if (e.key === "escape") return this.closeMenu(cx);
    else return;
    cx.notify();
  }

  closeMenu(cx) {
    this.menu?.form?.input.release();
    this.menu = null;
    cx.notify();
  }

  abs(path) { return path ? `${this.root}/${path}` : this.root; }

  // Where a new or pasted item goes: into the target folder, or beside the target file.
  folderOf({ path, dir }) { return dir ? path : parentOf(path); }

  act(id, cx) {
    const { path, dir } = this.menu.target, on = this.on, file = this.abs(path);
    if (id === "delete") { this.menu.confirm = true; this.focusMenu(cx); return cx.notify(); }
    if (id === "new-file" || id === "new-folder" || id === "rename") return this.ask(id, cx);
    this.closeMenu(cx);
    const system = this.system(), cmd = this.commands(file), names = labels(system);
    const desktop = (command, what) => this.exec(command).catch(failed(what));
    const copy = (text, what) => { cx.write_to_clipboard(text); notify({ title: `${what} copied to the clipboard`, body: text, level: "success", timeout: 2500 }); };
    switch (id) {
      case "editor": return openInEditor(file, on, system).catch(failed("open the editor"));
      case "default": return desktop(cmd.open(file), "open the file");
      case "reveal": return desktop(cmd.reveal(file), names.reveal.toLowerCase());
      case "terminal":
        try { return run("terminal.open", { folder: dir ? file : parentOf(file) || "/", place: "tab" }); }
        catch (e) { return failed("open a terminal")(e); }
      case "cut": case "copy": this.clipboard = { file, dir, on, cut: id === "cut" }; return;
      case "paste": return this.paste(this.folderOf({ path, dir }), this.clipboard, cx);
      case "duplicate": return this.paste(this.folderOf({ path, dir: false }), { file, dir, on, cut: false }, cx);
      case "name": return copy(baseName(file), "Name");
      case "path": return copy(system === "windows" ? win(file) : file, "Path");
      case "relative": return copy(relativeTo(file, this.top, this.root, system), "Relative path");
      case "expand": return this.expandAll(path, cx);
      case "fold": return this.toggle(path, cx);
      case "fold-parent": return this.toggle(parentOf(path), cx);
      case "collapse": return this.collapseAll(cx);
      case "trash": return this.removeWith(cmd.trash, path, names.trash, cx);
    }
  }

  // Delete's confirmation, accepted.
  deleteNow(cx) {
    const { path } = this.menu.target;
    this.closeMenu(cx);
    this.removeWith(this.commands().remove, path, "Deleted", cx, "delete it");
  }

  // Trash or Delete `path`, with a toast titled `title`.
  removeWith(command, path, title, cx, what = title.toLowerCase()) {
    const file = this.abs(path);
    this.change(what, cx, async () => {
      await this.exec(command(file));
      this.forget(path);
      notify({ title: `${title}: ${baseName(file)}`, level: "success", timeout: 2500 });
    });
  }

  system() { return systemOf(window()?.platform, this.on, settings()?.wsl); }
  commands(file) { return commands(this.system(), this.tools, file); }

  async exec([program, args]) {
    const r = await exec(program, args, { on: this.on, timeout: LONG });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${program} exited with ${r.code}`);
  }

  // Folders gone from disk (or moved away) stop being unfolded.
  forget(path) {
    for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) { this.folders.delete(folder); this.entries.delete(folder); }
  }

  // A change on disk; then the folder it returns is shown unfolded and the tree reloads.
  change(what, cx, work) {
    const context = this.context;
    cx.spawn(async cx => {
      try {
        const folder = await work();
        if (this.context !== context) return;
        if (folder && !this.folders.has(folder)) this.toggle(folder, cx);
        // A fresh git status, even after a slow one: the person just changed a file.
        context.catchUp = true;
        this.refresh(cx);
      } catch (e) { failed(what)(e); }
      finally { cx.notify(); }
    });
  }

  // Copies (or, after Cut, moves) `item` into `folder`; a name already there gets " copy".
  paste(folder, item, cx) {
    if (!item || item.on !== this.on) return;
    const dest = this.abs(folder), name = baseName(item.file), system = this.system();
    const problem = pasteProblem(item, dest, system);
    if (problem === "inside") return failed("paste")(new Error("A folder can't go inside itself"));
    if (problem === "here") return;
    this.change(item.cut ? "move it" : "paste it", cx, async () => {
      const taken = new Set((await directory(dest, this.on)).map((e) => e.name));
      await this.exec(this.commands()[item.cut ? "move" : "copy"](item.file, `${dest}/${freeName(name, taken, item.dir, caseBlind(system))}`));
      if (item.cut && this.clipboard === item) this.clipboard = null;
      if (item.cut && item.file.startsWith(this.root + "/")) this.forget(item.file.slice(this.root.length + 1));
      return folder;
    });
  }

  // New file, New folder and Rename ask for a name in place of the menu.
  ask(kind, cx) {
    const name = baseName(this.menu.target.path);
    const input = InputState.new({ placeholder: kind === "new-folder" ? "Folder name" : "File name", value: kind === "rename" ? name : "" });
    input.on("submit", (_e, cx) => this.submit(cx));
    this.menu.form = { kind, input, error: null };
    input.focus();
    cx.notify();
  }

  submit(cx) {
    const form = this.menu?.form;
    if (!form) return;
    const { path } = this.menu.target, name = form.input.value().trim(), rename = form.kind === "rename";
    const folder = rename ? parentOf(path) : this.folderOf(this.menu.target), oldName = rename ? baseName(path) : null;
    const old = this.abs(path), target = `${this.abs(folder)}/${name}`;
    const taken = new Set((this.entries.get(folder) ?? []).map((e) => e.name));
    form.error = nameError(name, { old: oldName, taken, system: this.system() });
    if (form.error) return cx.notify();
    this.closeMenu(cx);
    if (rename) {
      if (name === oldName) return;
      return this.change("rename it", cx, async () => {
        await this.exec(this.commands().rename(old, target, caseOnly(oldName, name)));
        this.forget(path);
      });
    }
    this.change(form.kind === "new-file" ? "create the file" : "create the folder", cx, async () => {
      await this.exec(this.commands()[form.kind === "new-file" ? "newFile" : "newFolder"](target));
      return folder;
    });
  }

  surface(id, width, t) {
    return v_flex().id(id).w(width).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(12.8)
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx));
  }

  button(id, label, bg, fg, run) {
    return h_flex().id(id).h(28).px(12).items_center().rounded(7).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => run(cx)).child(label);
  }

  // Delete asks first, in place of the menu: Enter deletes, Esc cancels.
  confirmView(t) {
    const { path, dir } = this.menu.target;
    return this.surface("files-confirm", 260, t).p(14).gap(10)
      .child(div().font_semibold().truncate().child(`Delete ${baseName(path)}?`))
      .child(div().text_color(t.muted).child(dir ? "The folder and everything in it are deleted for good, not moved to the Trash." : "The file is deleted for good, not moved to the Trash."))
      .child(h_flex().justify_end().gap(8)
        .child(this.button("files-confirm-no", "Cancel", t.raised, t.foreground, (cx) => this.closeMenu(cx)))
        .child(this.button("files-confirm-yes", "Delete", t.ansi1, t.background, (cx) => this.deleteNow(cx))));
  }

  formView(t) {
    const { kind, input, error } = this.menu.form, { path } = this.menu.target, rename = kind === "rename";
    const folder = this.folderOf(this.menu.target);
    return this.surface("files-form", 260, t).p(12).gap(8)
      .on_key_down((e, cx) => { if (e.key === "escape") this.closeMenu(cx); })
      .child(div().font_semibold().truncate().child(rename ? `Rename ${baseName(path)}` : kind === "new-file" ? "New file" : "New folder"))
      .when(!rename, (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(`in ${folder || baseName(this.root)}/`)))
      .child(Input.new(input).text_size(12.8))
      .when(Boolean(error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(error)))
      .child(h_flex().justify_end().gap(8)
        .child(this.button("files-form-no", "Cancel", t.raised, t.foreground, (cx) => this.closeMenu(cx)))
        .child(this.button("files-form-yes", rename ? "Rename" : "Create", t.solid, t.solid_foreground, (cx) => this.submit(cx))));
  }

  menuRows() {
    return menuItems(this.menu.target, { can: this.commands(this.abs(this.menu.target.path)), labels: labels(this.system()), open: (p) => this.folders.has(p), anyOpen: this.folders.size > 0, canPaste: this.clipboard?.on === this.on });
  }

  menuView(t) {
    if (this.menu.confirm) return this.confirmView(t);
    if (this.menu.form) return this.formView(t);
    const list = this.menuRows(), rows = list.filter((it) => it !== "-" && it.enabled);
    return this.surface("files-menu", 220, t).p(5)
      .children(list.map((it) => it === "-"
        ? div().mx(7).my(4).h(1).bg(t.border)
        : h_flex().id(`files-menu-${it.id}`).h(31).px(8).rounded(7).items_center().text_color(it.enabled ? t.foreground : t.dim)
          .when(it.enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.act(it.id, cx)))
          .when(it.enabled && rows[this.menu.at] === it, (el) => el.bg(t.selected))
          .child(it.label)));
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      const target = this.menu?.target.path === path, icon = iconFor(entry.name, entry.dir, open);
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(target, el => el.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.open(path, cx))
        .on_mouse_down("right", () => { this.pressed = { path, dir: entry.dir }; })
        .child(entry.dir ? svg(`mods/cria-files-extended/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/cria-files-extended/icons/${icon.icon}.svg`).size(14).flex_none().text_color(props()?.icon_colors === false ? t.muted : t[icon.color] ?? t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    if (this.pendingPreviews.size) this.recordNewPreviews();
    const t = theme(), menu = this.menu;
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    return v_flex().id("files").relative().size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.menuFocus).on_key_down((e, cx) => this.menuKey(e, cx))
      .on_mouse_down("right", (e, cx) => this.openMenu(e, cx))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(this.file ?? (this.root ? baseName(this.root) : ""))))
      .when(!this.file && Boolean(this.untrusted), el => el.child(h_flex().h(30).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .bg(t.surface).text_size(12).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child("Trust this repository for git tracking?"))
        .child(div().id("files-trust").cursor_pointer().text_color(t.accent).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => this.trust(cx)).child("Trust"))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))
        .when(this.expandCapped, el => el.child(div().p(8).text_size(11).text_color(t.dim).child(`Expand all stopped at ${EXPAND_LIMIT} folders`)))))
      .when(Boolean(this.file), el => el.child(this.code ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0) : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")))
      .when(Boolean(menu), el => el.child(Popup.new("files-menu-anchor", div().size(0)).absolute().left(menu.x).top(menu.y).anchor("top_left").content(this.menuView(t))));
  }
}
