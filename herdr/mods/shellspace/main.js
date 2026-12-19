import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popover } from "gpui-base";
import {
  appHome, checking, closeOverlay, exec, home, layout, panes,
  pickFiles, pickFolder, props, run, shared, spaces, theme, watchFolder, window,
} from "herdr";
import {
  computePinRows, isFolderPinned, parsePinsCache, pinKey,
  resolveActiveSpaceFolder, serializePinsCache,
} from "./pins.js";

const cacheKey = "shellspace.pins.v1";
const icon = (name) => svg("mods/shellspace/" + name + ".svg");
const stop = (_e, cx) => cx.stop_propagation();
const actionFlags = {
  list: "--pins-list",
  add: "--pins-add",
  remove: "--pins-remove",
  rename: "--pins-rename",
  reveal: "--reveal",
};

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const match = findNode(child, id);
    if (match) return match;
  }
  return null;
}

function button(id, label, tip = label) {
  return h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(5)
    .accessibility_label(label).tooltip(tip).on_mouse_down("left", stop);
}

function unpinMessage(row) {
  const count = row.noteCount;
  return `Unpin '${row.name}'? Its ${count} sticky ${count === 1 ? "note" : "notes"} will move to Global.`;
}

export default class Shellspace extends View {
  pins = [];
  listError = "";
  actionError = "";
  refreshing = false;
  picking = false;
  mutationSeq = 0;
  mutating = 0;
  watch = null;
  watchedDir = null;
  lastRefresh = null;
  wasShown = false;
  width = 300;
  copiedKey = null;
  copySequence = 0;
  useBridge = false;
  pinMenuOpen = false;
  contextMenuKey = null;
  renamingKey = null;
  renamingOriginal = "";
  renameSubmitting = false;
  renameFocused = false;
  renameSession = 0;
  renameOpenedAt = 0;
  renameInput = null;
  confirmUnpinKey = null;

  init() {
    if (props()?.part === "top") return;
    this.renameInput = InputState.new({ placeholder: "Folder name" });
    this.renameInput.on("focus", (_e, cx) => {
      this.renameFocused = true;
      cx.notify();
    });
    this.renameInput.on("blur", (_e, cx) => {
      const wasFocused = this.renameFocused;
      this.renameFocused = false;
      if (this.renamingKey && wasFocused && !this.renameSubmitting && Date.now() - this.renameOpenedAt > 120) {
        this.cancelRename(cx);
      }
    });
    this.renameInput.on("submit", (event, cx) => {
      if (!event?.secondary && !event?.shift) this.submitRename(cx);
    });
    if (checking()) return;
    try { this.pins = parsePinsCache(localStorage.getItem(cacheKey)); } catch { /* Storage is optional. */ }
  }

  close() {
    this.stopWatch();
    this.renameInput?.release();
    this.renameInput = null;
  }

  stopWatch() {
    const active = this.watch;
    this.watch = null;
    this.watchedDir = null;
    if (active) {
      try { active.cancel(); } catch {}
    }
  }

  watchDirPath() {
    const custom = props()?.dataRoot ?? (checking() ? null : shared("shellspace.dataRoot"));
    if (typeof custom === "string" && custom.trim()) return custom.trim().replace(/[\\/]+$/, "") + "\\Shellspace";
    const h = checking() ? "" : home();
    return h ? h.replace(/[\\/]+$/, "") + "\\AppData\\Local\\Shellspace" : "";
  }

  ensureWatch(cx, shouldWatch) {
    if (checking() || !shouldWatch) {
      this.stopWatch();
      return;
    }
    const dir = this.watchDirPath();
    if (!dir || (this.watch && this.watchedDir === dir)) return;
    this.stopWatch();
    this.watchedDir = dir;
    cx.spawn(async (cx) => {
      while (this.watchedDir === dir) {
        let handle;
        try {
          handle = watchFolder(dir);
          this.watch = handle;
          const changed = await handle;
          if (this.watch !== handle || this.watchedDir !== dir) break;
          if (Array.isArray(changed) && changed.length > 0 && !this.mutating) {
            this.refresh(cx);
          }
        } catch {
          this.stopWatch();
          break;
        }
      }
    });
  }

  dataPrefix() {
    const custom = props()?.dataRoot ?? (checking() ? null : shared("shellspace.dataRoot"));
    return typeof custom === "string" && custom.trim() ? ["--data-root", custom.trim()] : [];
  }

  async command(action, args = []) {
    const dir = appHome() + "/mods/shellspace/";
    const prefix = this.dataPrefix();
    let result;
    if (!this.useBridge) {
      try { result = await exec(dir + "Shellspace.exe", [...prefix, actionFlags[action], ...args]); }
      catch { this.useBridge = true; }
    }
    result ??= await exec("node", ["--experimental-sqlite", dir + "bridge.mjs", ...prefix, action, ...args]);
    let payload;
    try { payload = JSON.parse(result.stdout); }
    catch { throw new Error(result.stderr.trim() || "Shellspace returned an invalid response."); }
    if (result.code !== 0 || payload?.ok !== true) throw new Error(payload?.error || "Shellspace command failed.");
    return payload;
  }

  accept(payload) {
    if (!Array.isArray(payload.pins)) throw new Error("Shellspace returned an invalid pin list.");
    const raw = serializePinsCache(payload.pins);
    this.pins = parsePinsCache(raw);
    const liveKeys = new Set(this.pins.map((item) => pinKey(item)));
    if (this.contextMenuKey && !liveKeys.has(this.contextMenuKey)) this.contextMenuKey = null;
    if (this.confirmUnpinKey && !liveKeys.has(this.confirmUnpinKey)) this.confirmUnpinKey = null;
    if (this.renamingKey && !liveKeys.has(this.renamingKey)) {
      this.renamingKey = null;
      this.renamingOriginal = "";
      this.renameFocused = false;
      this.renameSubmitting = false;
    }
    try { localStorage.setItem(cacheKey, raw); } catch { /* The active list remains usable. */ }
  }

  refresh(cx) {
    if (checking() || this.refreshing) return;
    this.refreshing = true;
    const seqAtStart = this.mutationSeq;
    cx.spawn(async (cx) => {
      try {
        const payload = await this.command("list");
        if (this.mutationSeq === seqAtStart) {
          this.accept(payload);
          this.listError = "";
        }
        if (this.wasShown && !this.watch) this.ensureWatch(cx, true);
      } catch (e) {
        if (this.mutationSeq === seqAtStart) {
          this.listError = e instanceof Error ? e.message : String(e);
        }
      } finally {
        this.lastRefresh = Date.now();
        this.refreshing = false;
        cx.notify();
      }
    });
  }

  mutate(cx, job) {
    if (checking()) return;
    const seq = ++this.mutationSeq;
    this.mutating++;
    cx.spawn(async (cx) => {
      try {
        this.actionError = "";
        await job(seq);
      } catch (e) {
        if (this.mutationSeq === seq) this.actionError = e instanceof Error ? e.message : String(e);
      } finally {
        this.mutating--;
        this.lastRefresh = null;
        cx.notify();
      }
    });
  }

  pinPaths(cx, paths) {
    if (!paths?.length) return;
    this.mutate(cx, async (mutation) => {
      const payload = await this.command("add", paths);
      if (this.mutationSeq === mutation) this.accept(payload);
    });
  }

  pickAndPin(cx, directory = false) {
    this.pinMenuOpen = false;
    this.contextMenuKey = null;
    if (checking() || this.picking) {
      cx.notify();
      return;
    }
    this.picking = true;
    const seq = this.mutationSeq;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const folder = directory ? await pickFolder({ prompt: "Pin Folder to Shellspace" }) : null;
        const paths = directory
          ? (folder ? [folder] : [])
          : await pickFiles({ prompt: "Pin File to Shellspace", multiple: true });
        if (paths?.length) this.pinPaths(cx, paths);
      } catch (e) {
        if (this.mutationSeq === seq) this.actionError = e instanceof Error ? e.message : String(e);
      } finally {
        this.picking = false;
        cx.notify();
      }
    });
  }

  reveal(row, cx) {
    this.mutate(cx, async (seq) => {
      let error;
      try { await this.command("reveal", [row.path]); } catch (e) { error = e; }
      try {
        const payload = await this.command("list");
        if (this.mutationSeq === seq) this.accept(payload);
      } catch (e) { error ??= e; }
      if (error) throw error;
    });
  }

  copy(row, cx) {
    const key = pinKey(row);
    try {
      cx.write_to_clipboard(row.path);
    } catch (e) {
      this.actionError = e instanceof Error ? e.message : String(e);
      cx.notify();
      return;
    }
    this.actionError = "";
    this.copiedKey = key;
    const sequence = ++this.copySequence;
    cx.notify();
    cx.timer.after(1400, (cx) => {
      if (sequence !== this.copySequence) return;
      this.copiedKey = null;
      cx.notify();
    });
  }

  requestUnpin(row, cx) {
    this.pinMenuOpen = false;
    this.contextMenuKey = null;
    const key = pinKey(row);
    if (row.kind === "folder" && (row.noteCount ?? 0) > 0) {
      if (this.confirmUnpinKey === key) {
        this.confirmUnpinKey = null;
        cx.notify();
        return;
      }
      if (this.renamingKey) this.cancelRename(cx);
      this.confirmUnpinKey = key;
      cx.notify();
      return;
    }
    this.unpinNow(row, cx);
  }

  unpinNow(row, cx) {
    const key = pinKey(row);
    const target = row.key || String(row.id);
    if (this.confirmUnpinKey === key) this.confirmUnpinKey = null;
    if (this.renamingKey === key) {
      this.renamingKey = null;
      this.renamingOriginal = "";
      this.renameFocused = false;
      this.renameSubmitting = false;
    }
    cx.notify();
    this.mutate(cx, async (seq) => {
      const payload = await this.command("remove", [target]);
      if (this.mutationSeq === seq) this.accept(payload);
    });
  }

  startRename(row, cx) {
    if (row.kind !== "folder" || !this.renameInput) return;
    const key = pinKey(row);
    this.pinMenuOpen = false;
    this.contextMenuKey = null;
    this.confirmUnpinKey = null;
    this.actionError = "";
    this.renamingKey = key;
    this.renamingOriginal = row.name;
    this.renameSubmitting = false;
    this.renameFocused = false;
    this.renameOpenedAt = Date.now();
    const session = ++this.renameSession;
    this.renameInput.set_value(row.name);
    this.renameInput.set_selected_range({ start: 0, end: row.name.length });
    this.renameInput.focus();
    cx.notify();
    cx.timer.after(20, (timerCx) => {
      if (this.renameSession !== session || this.renamingKey !== key || !this.renameInput) return;
      this.renameInput.focus();
      this.renameInput.set_selected_range({ start: 0, end: this.renameInput.value().length });
      timerCx.notify();
    });
  }

  cancelRename(cx) {
    if (!this.renamingKey) return;
    this.renameSession++;
    this.renamingKey = null;
    this.renamingOriginal = "";
    this.renameSubmitting = false;
    this.renameFocused = false;
    this.renameInput?.blur();
    cx.notify();
  }

  submitRename(cx) {
    const key = this.renamingKey;
    if (!key || this.renameSubmitting || !this.renameInput) return;
    const trimmed = this.renameInput.value().trim();
    if (!trimmed || trimmed === this.renamingOriginal) {
      this.cancelRename(cx);
      return;
    }
    const row = this.pins.find((item) => pinKey(item) === key);
    const target = row?.key || key;
    this.renameSubmitting = true;
    const session = ++this.renameSession;
    cx.notify();
    this.mutate(cx, async (seq) => {
      try {
        const payload = await this.command("rename", [target, trimmed]);
        if (this.mutationSeq === seq) this.accept(payload);
        if (this.renameSession === session && this.renamingKey === key) {
          this.renamingKey = null;
          this.renamingOriginal = "";
          this.renameFocused = false;
        }
      } finally {
        if (this.renameSession === session) this.renameSubmitting = false;
      }
    });
  }

  menuItem(id, label, iconName, t, opts = {}) {
    const { disabled = false, badge = "", tip = "", onClick = null } = opts;
    return h_flex().id(id).h(28).px(8).gap(8).items_center().rounded(5)
      .when(!disabled, (el) => el.cursor_pointer().text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .when(disabled, (el) => el.text_color(t.dim))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .when(!disabled && Boolean(onClick), (el) => el.on_mouse_down("left", stop).on_click(onClick))
      .child(icon(iconName).size(14).flex_none().text_color(disabled ? t.dim : t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(12).child(label))
      .when(Boolean(badge), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(badge)));
  }

  pinMenu(t, compactHeader, hasClose = false) {
    const spaceFolder = checking()
      ? { available: false, path: "", isRemote: false }
      : resolveActiveSpaceFolder(spaces(), panes());
    const alreadyPinned = spaceFolder.available && isFolderPinned(this.pins, spaceFolder.path);
    const canPinSpace = spaceFolder.available && !alreadyPinned;
    const spaceTip = spaceFolder.available
      ? spaceFolder.path
      : (spaceFolder.isRemote ? "Only local folders can be pinned" : "No active local space folder");
    const spaceBadge = alreadyPinned ? "Pinned" : (spaceFolder.isRemote ? "Remote" : "");

    const menuWidth = Math.min(240, Math.max(168, Math.floor(this.width) - (hasClose ? 44 : 16)));
    const menu = v_flex().w(menuWidth).p(4).gap(1).rounded(9)
      .bg(t.popover ?? t.raised ?? t.surface ?? t.background)
      .border_1().border_color(t.border).shadow_md()
      .child(this.menuItem("shellspace-menu-folder", "Pin folder…", "folder-plus", t, {
        onClick: (_e, cx) => this.pickAndPin(cx, true),
      }))
      .child(this.menuItem("shellspace-menu-file", "Pin file…", "file", t, {
        onClick: (_e, cx) => this.pickAndPin(cx, false),
      }))
      .child(div().mx(6).my(3).h(1).bg(t.border))
      .child(this.menuItem("shellspace-menu-space", "Pin current space folder", "folder", t, {
        disabled: !canPinSpace,
        badge: spaceBadge,
        tip: spaceTip,
        onClick: (_e, cx) => {
          this.pinMenuOpen = false;
          cx.notify();
          this.pinPaths(cx, [spaceFolder.path]);
        },
      }));

    const trigger = compactHeader
      ? h_flex().id("shellspace-pin-add").size(24).flex_none().items_center().justify_center().rounded(5)
        .cursor_pointer().accessibility_label("Pin to Shellspace").tooltip("Pin folder or file")
        .text_color(this.pinMenuOpen ? t.foreground : t.muted)
        .when(this.pinMenuOpen, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .child(icon("plus").size(13).flex_none())
      : h_flex().id("shellspace-pin-add").h(24).pl(7).pr(6).gap(4).flex_none().items_center().rounded(5)
        .cursor_pointer().accessibility_label("Pin to Shellspace").tooltip("Pin folder or file")
        .text_size(12).text_color(this.pinMenuOpen ? t.foreground : t.muted)
        .when(this.pinMenuOpen, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .child(icon("plus").size(12.5).flex_none())
        .child("Pin")
        .child(icon("chevron-down").size(11).flex_none().opacity(0.75));

    return Popover.new("shellspace-pin-menu").anchor("top_right").open(this.pinMenuOpen)
      .on_open_change((open, cx) => {
        this.pinMenuOpen = open;
        if (open) {
          this.contextMenuKey = null;
          if (this.renamingKey) this.cancelRename(cx);
        }
        cx.notify();
      })
      .trigger(trigger)
      .content(menu);
  }

  folderContextMenu(row, key, t) {
    return v_flex().w(208).p(4).gap(1).rounded(9)
      .bg(t.popover ?? t.raised ?? t.surface ?? t.background)
      .border_1().border_color(t.border).shadow_md()
      .child(this.menuItem("pin-ctx-rename-" + key, "Rename folder…", "square-pen", t, {
        onClick: (_e, cx) => this.startRename(row, cx),
      }))
      .child(this.menuItem("pin-ctx-copy-" + key, "Copy path", "copy", t, {
        onClick: (_e, cx) => {
          this.contextMenuKey = null;
          this.copy(row, cx);
        },
      }))
      .child(this.menuItem("pin-ctx-reveal-" + key, "Open in File Explorer", "folder-open", t, {
        disabled: !row.exists,
        onClick: (_e, cx) => {
          this.contextMenuKey = null;
          cx.notify();
          this.reveal(row, cx);
        },
      }))
      .child(div().mx(6).my(3).h(1).bg(t.border))
      .child(this.menuItem("pin-ctx-unpin-" + key, "Unpin", "close", t, {
        onClick: (_e, cx) => this.requestUnpin(row, cx),
      }));
  }

  unpinConfirmCard(row, key, t) {
    return v_flex().id("pin-unpin-confirm-" + key).w_full().px(8).py(8).gap(8).rounded(6)
      .bg(t.raised).border_1().border_color(t.border)
      .on_mouse_down("left", stop)
      .child(div().w_full().text_size(11.5).text_color(t.foreground).child(unpinMessage(row)))
      .child(h_flex().w_full().justify_end().items_center().gap(6)
        .child(h_flex().id("pin-unpin-cancel-" + key).h(24).px(8).items_center().justify_center().rounded(5)
          .cursor_pointer().text_size(11.5).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            this.confirmUnpinKey = null;
            cx.notify();
          })
          .child("Cancel"))
        .child(h_flex().id("pin-unpin-commit-" + key).h(24).px(9).items_center().justify_center().rounded(5)
          .cursor_pointer().text_size(11.5).font_medium()
          .bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? t.accent_foreground ?? t.background)
          .hover((s) => s.opacity(0.9))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.unpinNow(row, cx))
          .child("Unpin")));
  }

  renamingRow(row, key, t) {
    const hover = (s) => s.bg(t.raised).text_color(t.foreground);
    return h_flex().id("pin-row-" + key).w_full().min_w(0).pl(8).pr(2).py(5).gap(8).rounded(6)
      .items_center().bg(t.hover).on_mouse_down("left", stop)
      .child(icon("folder").size(14).flex_none().text_color(t.accent ?? t.foreground))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .on_key_down((e, cx) => {
          if (e.key === "escape" || e.keystroke === "escape") {
            cx.stop_propagation();
            this.cancelRename(cx);
          }
        })
        .child(h_flex().id("pin-rename-field-" + key).w_full().min_w(0).h(22).px(5).items_center()
          .rounded(4).bg(t.input ?? t.background).border_1().border_color(t.accent ?? t.border)
          .child(Input.new(this.renameInput).flex_1().min_w(0).h_full().items_center()
            .text_size(12).text_color(t.foreground).accessibility_label("Rename folder")))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(row.hint)))
      .child(h_flex().flex_none().items_center().gap(2)
        .child(h_flex().id("pin-rename-save-" + key).size(24).flex_none().items_center().justify_center().rounded(5)
          .accessibility_label("Save name").tooltip("Save name").cursor_pointer()
          .text_color(t.working ?? t.accent ?? t.foreground).hover(hover)
          .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.submitRename(cx); })
          .child(icon("check").size(13)))
        .child(h_flex().id("pin-rename-cancel-" + key).size(24).flex_none().items_center().justify_center().rounded(5)
          .accessibility_label("Cancel rename").tooltip("Cancel rename").cursor_pointer()
          .text_color(t.dim).hover(hover)
          .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.cancelRename(cx); })
          .child(icon("close").size(12))));
  }

  row(row, t) {
    const key = pinKey(row);
    if (this.renamingKey === key && this.renameInput) {
      return [this.renamingRow(row, key, t)];
    }
    const copied = this.copiedKey === key;
    const isFolder = row.kind === "folder";
    const menuOpen = isFolder && this.contextMenuKey === key;
    const confirming = this.confirmUnpinKey === key;
    const hover = (s) => s.bg(t.raised).text_color(t.foreground);
    const newSpaceLabel = "New Herdr space in this folder";
    const rowEl = h_flex().id("pin-row-" + key).w_full().min_w(0).pl(8).pr(2).py(6).gap(8).rounded(6)
      .items_center().when(menuOpen || confirming, (el) => el.bg(t.hover))
      .when(!menuOpen && !confirming, (el) => el.hover((s) => s.bg(t.hover)))
      .tooltip(row.path)
      .when(!isFolder, (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.copy(row, cx); }))
      .child(icon(isFolder ? "folder" : "file").size(14).flex_none().text_color(row.exists ? t.muted : t.dim))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().min_w(0).truncate().text_size(12.5).font_medium()
          .text_color(row.exists ? t.foreground : t.muted).child(row.name))
        .child(row.exists
          ? div().min_w(0).truncate().text_size(11).text_color(t.dim).child(row.hint)
          : h_flex().items_center().gap(4).min_w(0).text_size(11)
            .child(div().flex_none().font_medium().text_color(t.blocked ?? t.dim).child("Missing"))
            .child(div().flex_none().text_color(t.dim).child("·"))
            .child(div().min_w(0).truncate().text_color(t.dim).child(row.hint))))
      .child(h_flex().flex_none().items_center().gap(2)
        .when(isFolder, (actions) => actions.child(button("pin-new-space-" + key, newSpaceLabel,
          row.exists ? newSpaceLabel : `${newSpaceLabel} (folder is missing)`)
          .text_color(row.exists ? t.muted : t.dim)
          .when(row.exists, (el) => el.cursor_pointer().hover(hover)
            .on_click(() => run("space.new", { folder: row.path, machine: "" })))
          .when(!row.exists, (el) => el.opacity(0.4))
          .child(icon("circle-plus").size(15))))
        .child(button("pin-copy-" + key, copied ? "Copied path" : "Copy path")
          .text_color(copied ? (t.working ?? t.accent) : t.muted).cursor_pointer()
          .when(!copied, (el) => el.hover(hover)).on_click((_e, cx) => this.copy(row, cx))
          .child(icon(copied ? "check" : "copy").size(13)))
        .child(button("pin-reveal-" + key, isFolder ? "Open folder in File Explorer" : "Open in File Explorer")
          .text_color(row.exists ? t.muted : t.dim)
          .when(row.exists, (el) => el.cursor_pointer().hover(hover).on_click((_e, cx) => this.reveal(row, cx)))
          .when(!row.exists, (el) => el.opacity(0.4)).child(icon("folder-open").size(13)))
        .child(button("pin-remove-" + key, "Unpin").cursor_pointer().text_color(t.dim).hover(hover)
          .on_click((_e, cx) => this.requestUnpin(row, cx))
          .child(icon("close").size(12))));

    const node = isFolder
      ? Popover.new("pin-ctx-" + key).w_full().mouse_button("right").anchor("top_left").open(menuOpen)
        .on_open_change((open, cx) => {
          if (open) {
            this.contextMenuKey = key;
            this.pinMenuOpen = false;
            if (this.renamingKey) this.cancelRename(cx);
          } else if (this.contextMenuKey === key) {
            this.contextMenuKey = null;
          }
          cx.notify();
        })
        .trigger(rowEl)
        .content(this.folderContextMenu(row, key, t))
      : rowEl;

    return confirming ? [node, this.unpinConfirmCard(row, key, t)] : [node];
  }

  emptyAction(id, label, iconName, t, onClick) {
    return h_flex().id(id).h(28).px(9).gap(5).rounded(6).flex_none()
      .items_center().cursor_pointer().bg(t.raised).border_1().border_color(t.border)
      .text_size(12).font_medium().text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .accessibility_label(label)
      .on_mouse_down("left", stop)
      .on_click(onClick)
      .child(icon(iconName).size(13).flex_none().text_color(t.muted))
      .child(label);
  }

  render(cx) {
    const { bare, overlay, part, dockId } = props() ?? {};
    if (part === "top") return div().id("shellspace-top-drag").size_full();
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    const rows = computePinRows(this.pins, checking() ? "" : home());
    if (!checking()) {
      const root = (bare || dockId) ? layout() : null;
      const dock = dockId && root ? findNode(root, dockId) : null;
      const panel = !dock && bare && root ? findNode(root, "panel") : null;
      const body = panel ? findNode(panel, "panel-body") : null;
      const shown = dock ? !dock.hidden : (!bare || !panel || (!panel.hidden && body?.active === "shellspace"));
      const justOpened = shown && !this.wasShown;
      this.wasShown = shown;
      const now = Date.now();
      const visible = window()?.visible !== false;
      if (shown && !this.mutating && (justOpened || this.lastRefresh === null || (visible && now - this.lastRefresh >= 4000))) {
        this.refresh(cx);
      }
      this.ensureWatch(cx, shown);
    }
    const closeAction = dockId
      ? () => run("layout.hide", { id: dockId })
      : (!bare && overlay ? () => closeOverlay(overlay) : null);
    const compactHeader = this.width < 245;
    const error = this.actionError || this.listError;
    return v_flex().id("shellspace").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change(({ width }, cx) => {
        if (width > 0 && width !== this.width) {
          this.width = width;
          cx.notify();
        }
      })
      .when(!bare, (el) => el.rounded(10).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 40).flex_none().pl(14).pr(8).gap(compactHeader ? 4 : 6).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .child(icon("sticky-note").size(14).flex_none().text_color(t.muted))
        .child((bare ? div().font_medium() : div().font_semibold()).flex_none().child("Shellspace"))
        .when(rows.length > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(rows.length))))
        .child(div().flex_1())
        .child(this.pinMenu(t, compactHeader, Boolean(closeAction)))
        .when(Boolean(closeAction), (el) => el.child(button("shellspace-close", dockId ? "Hide Shellspace" : "Close Shellspace")
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer().on_click(closeAction).child(icon("close").size(12)))))
      .child(div().h(1).w_full().flex_none().bg(t.border))
      .when(Boolean(error), (el) => el.child(div().px(14).pt(10).pb(2).text_size(11.5)
        .text_color(t.blocked ?? t.dim).child(error)))
      .child(rows.length
        ? v_flex().id("shellspace-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
          .px(6).pt(12).pb(10).gap(2).children(rows.flatMap((row) => this.row(row, t)))
        : v_flex().flex_1().px(14).pt(24).pb(16).gap(8).items_start()
          .child(icon("sticky-note").size(18).text_color(t.dim))
          .child(div().text_size(13).font_medium().text_color(t.foreground).child("No pins yet"))
          .child(div().text_size(12).text_color(t.dim)
            .child("Pin folders or files to open them or copy their paths."))
          .child(h_flex().w_full().mt(4).gap(6).flex_wrap().items_center()
            .child(this.emptyAction("shellspace-empty-pin-folder", "Pin folder", "folder-plus", t, (_e, cx) => this.pickAndPin(cx, true)))
            .child(this.emptyAction("shellspace-empty-pin-file", "Pin file", "file", t, (_e, cx) => this.pickAndPin(cx, false)))));
  }
}
