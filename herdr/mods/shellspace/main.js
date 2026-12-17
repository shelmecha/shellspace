import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, home, layout, pickFiles, pickFolder, props, run, shared, theme, watchFolder, window } from "herdr";
import { computePinRows, parsePinsCache, serializePinsCache } from "./pins.js";

const cacheKey = "shellspace.pins.v1";
const icon = (name) => svg("mods/shellspace/" + name + ".svg");
const stop = (_e, cx) => cx.stop_propagation();
const actionFlags = { list: "--pins-list", add: "--pins-add", remove: "--pins-remove", reveal: "--reveal" };

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const match = findNode(child, id);
    if (match) return match;
  }
  return null;
}

function button(id, label) {
  return h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(5)
    .accessibility_label(label).tooltip(label).on_mouse_down("left", stop);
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
  copiedId = null;
  copySequence = 0;
  useBridge = false;

  init() {
    if (checking() || props()?.part === "top") return;
    try { this.pins = parsePinsCache(localStorage.getItem(cacheKey)); } catch { /* Storage is optional. */ }
  }

  close() {
    this.stopWatch();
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

  pickAndPin(cx, directory = false) {
    if (checking() || this.picking) return;
    this.picking = true;
    const seq = this.mutationSeq;
    cx.spawn(async (cx) => {
      try {
        const folder = directory ? await pickFolder({ prompt: "Pin Folder to Shellspace" }) : null;
        const paths = directory ? (folder ? [folder] : []) : await pickFiles({ prompt: "Pin to Shellspace", multiple: true });
        if (paths?.length) this.mutate(cx, async (mutation) => {
          const payload = await this.command("add", paths);
          if (this.mutationSeq === mutation) this.accept(payload);
        });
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
    try {
      cx.write_to_clipboard(row.path);
    } catch (e) {
      this.actionError = e instanceof Error ? e.message : String(e);
      cx.notify();
      return;
    }
    this.actionError = "";
    this.copiedId = row.id;
    const sequence = ++this.copySequence;
    cx.notify();
    cx.timer.after(1400, (cx) => {
      if (sequence !== this.copySequence) return;
      this.copiedId = null;
      cx.notify();
    });
  }

  row(row, t) {
    const copied = this.copiedId === row.id;
    const hover = (s) => s.bg(t.raised).text_color(t.foreground);
    return h_flex().id("pin-row-" + row.id).w_full().min_w(0).pl(8).pr(2).py(6).gap(8).rounded(6)
      .items_center().hover((s) => s.bg(t.hover)).tooltip(row.path)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.copy(row, cx); })
      .child(icon(row.kind === "folder" ? "folder" : "file").size(14).flex_none().text_color(row.exists ? t.muted : t.dim))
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
        .child(button("pin-copy-" + row.id, copied ? "Copied path" : "Copy path")
          .text_color(copied ? (t.working ?? t.accent) : t.muted).cursor_pointer()
          .when(!copied, (el) => el.hover(hover)).on_click((_e, cx) => this.copy(row, cx))
          .child(icon(copied ? "check" : "copy").size(13)))
        .child(button("pin-reveal-" + row.id, row.kind === "folder" ? "Open folder in File Explorer" : "Open in File Explorer")
          .text_color(row.exists ? t.muted : t.dim)
          .when(row.exists, (el) => el.cursor_pointer().hover(hover).on_click((_e, cx) => this.reveal(row, cx)))
          .when(!row.exists, (el) => el.opacity(0.4)).child(icon("folder-open").size(13)))
        .child(button("pin-remove-" + row.id, "Unpin").cursor_pointer().text_color(t.dim).hover(hover)
          .on_click((_e, cx) => this.mutate(cx, async (seq) => {
            const payload = await this.command("remove", [String(row.id)]);
            if (this.mutationSeq === seq) this.accept(payload);
          }))
          .child(icon("close").size(12))));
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
    const pick = (_e, cx) => this.pickAndPin(cx);
    const closeAction = dockId
      ? () => run("layout.hide", { id: dockId })
      : (!bare && overlay ? () => closeOverlay(overlay) : null);
    const compactHeader = this.width < (closeAction ? 265 : 245);
    const error = this.actionError || this.listError;
    return v_flex().id("shellspace").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change(({ width }, cx) => {
        if (width > 0 && width !== this.width) {
          this.width = width;
          cx.notify();
        }
      })
      .when(!bare, (el) => el.rounded(10).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 40).flex_none().pl(14).pr(closeAction ? 8 : 6).gap(compactHeader ? 4 : 6).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .child(icon("sticky-note").size(14).flex_none().text_color(t.muted))
        .child((bare ? div().font_medium() : div().font_semibold()).flex_none().child("Shellspace"))
        .when(rows.length > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(rows.length))))
        .child(div().flex_1())
        .child(button("shellspace-pin-folder", "Pin folder").text_color(t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.pickAndPin(cx, true)).child(icon("folder-plus").size(13)))
        .child(compactHeader
          ? button("shellspace-pin-add", "Pin file").text_color(t.muted).cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(pick).child(icon("plus").size(13))
          : h_flex().id("shellspace-pin-add").h(24).px(8).gap(4).rounded(5).cursor_pointer()
            .accessibility_label("Pin file").tooltip("Pin file")
            .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop).on_click(pick).child(icon("plus").size(13).flex_none()).child("Pin"))
        .when(Boolean(closeAction), (el) => el.child(button("shellspace-close", dockId ? "Hide Shellspace" : "Close Shellspace")
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer().on_click(closeAction).child(icon("close").size(12)))))
      .child(div().h(1).w_full().flex_none().bg(t.border))
      .when(Boolean(error), (el) => el.child(div().px(14).py(6).text_size(11.5)
        .text_color(t.blocked ?? t.dim).child(error)))
      .child(rows.length
        ? v_flex().id("shellspace-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
          .px(6).pt(12).pb(10).gap(2).children(rows.map((row) => this.row(row, t)))
        : v_flex().flex_1().px(14).pt(24).pb(16).gap(8).items_start()
          .child(icon("sticky-note").size(18).text_color(t.dim))
          .child(div().text_size(13).font_medium().text_color(t.foreground).child("No pins yet"))
          .child(div().text_size(12).text_color(t.dim)
            .child("Pin files or folders to open them or copy their paths."))
          .child(h_flex().id("shellspace-empty-pin").h(28).px(10).gap(6).mt(4).rounded(6)
            .items_center().cursor_pointer().bg(t.raised).text_size(12).text_color(t.foreground)
            .hover((s) => s.bg(t.hover)).on_mouse_down("left", stop).on_click(pick)
            .child(icon("plus").size(13)).child("Pin file")));
  }
}
