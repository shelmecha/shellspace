import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popover, Textarea, TextareaState } from "gpui-base";
import {
  appHome, checking, closeOverlay, exec, home, knownAgents, layout, layoutOptions, panes,
  pickFiles, pickFolder, props, run, setShared, settings, shared, spaces, theme, watchFolder, window, writeTextFile,
} from "herdr";
import { herdrRadius } from "./corners.js";
import { installed } from "./installed.js";
import { linksToFold, noteLinks, shortNote } from "./links.js";
import {
  computePinRows, defaultStarters, fullPath, importLook, looseFolder, isFolderPinned, noteFirstLine, parsePinsCache, pinColors, pinKey,
  readStarters, reorderNotes, resolveActiveSpaceFolder, serializePinsCache, tradeRows, typedPath,
} from "./pins.js";

// Space around the drawer card, so its corners and shadow show.
const inset = 8;
const cacheKey = "shellspace.pins.v1";
// Shared, because localStorage is separate for every drawer that opens.
const lookStoreKey = "shellspace.look";
// The AI apps shown beside Terminal, and the last list Herdr gave, so their icons are there at once.
const startersKey = "shellspace.starters";
const agentsKey = "shellspace.agents";
// The update that is running or just finished. Shared, because the drawer can close and open meanwhile.
const updateKey = "shellspace.update";
const updateTime = 10 * 60 * 1000;
// The one folder that is open for a new space without a pin.
const looseKey = "loose";
const pathHelp = "Type the full path, such as C:\\folder or ~\\Documents.";
const icon = (name) => svg("mods/shellspace/" + name + ".svg");
const ink = "#211d22";
const linkInk = "#1d4f9e";
const papers = /** @type {const} */ ([["Butter", "#eedb9b"], ["Mint", "#bce4ce"], ["Pink", "#f1becd"], ["Lilac", "#d9c7f2"]]);
const paperEdges = /** @type {const} */ (["#9d8341", "#59836b", "#a15c72", "#8067a8"]);
const stop = (_e, cx) => cx.stop_propagation();
const actionFlags = {
  board: "--board",
  add: "--pins-add",
  remove: "--pins-remove",
  rename: "--pins-rename",
  reveal: "--reveal",
  update: "--update",
};

// Inline tokens draw a link as its name; the note text keeps the full address.
let linkCount = 0;
const linkToken = (body, { start, end, label }) => ({ id: "link-" + ++linkCount, text: body.slice(start, end), label });

function noteContent(body) {
  return { text: body, tokens: noteLinks(body).map((link) => (
    { range: { start: link.start, end: link.end }, token: linkToken(body, link) })) };
}

function foldLinks(edit) {
  const { text, tokens } = edit.state.content();
  const { text: before, tokens: was } = edit.last;
  edit.last = { text, tokens };
  // Undo opens a short link again without a change in the text. Redo comes back to that text,
  // and shortening it there would end the redo history.
  if (text === before) {
    if (tokens.length < was.length) edit.opened.add(text);
    return;
  }
  if (edit.opened.has(text)) return;
  const fresh = linksToFold(before, text, tokens.map(({ range }) => range), was.map(({ range }) => range));
  if (!fresh.length) return;
  const caret = edit.state.selected_range();
  for (const link of fresh) {
    edit.state.replace_range_with_token({ start: link.start, end: link.end }, linkToken(text, link));
  }
  edit.state.set_selected_range(caret);
  edit.last = edit.state.content();
  edit.opened.clear();
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const match = findNode(child, id);
    if (match) return match;
  }
  return null;
}

// Fine frosted grain over the see-through theme color. Herdr cannot blur what is behind a mod.
// The drawer has no shadow: it would show through the glass and turn it grey.
// Herdr clips children to a rectangle, so each quarter starts at its own rounded corner.
function grain(width, radius) {
  const columns = Math.max(1, Math.ceil(width / 512));
  return div().absolute().inset_0().children(["tl", "tr", "bl", "br"].map((corner) => {
    const x = corner[1] === "l" ? "left" : "right";
    const y = corner[0] === "t" ? "top" : "bottom";
    return div().absolute()[x](0)[y](0).w_1_2().h_1_2().overflow_hidden()
      .children(Array.from({ length: columns * 5 }, (_, i) =>
        image("mods/shellspace/acrylic-grain.png").absolute()[x]((i % columns) * 256)[y](Math.floor(i / columns) * 256).size(256)
          .when(i === 0, (el) => el["rounded_" + corner](radius))));
  }));
}

const trigger = (id, label, tip = label) => h_flex().id(id).size(24).flex_none().items_center().justify_center()
  .rounded(5).accessibility_label(label).tooltip(tip);
const button = (id, label, tip) => trigger(id, label, tip).on_mouse_down("left", stop);

function unpinMessage(row) {
  const count = row.noteCount;
  return `Unpin '${row.name}'? Its ${count} sticky ${count === 1 ? "note" : "notes"} will move to Global.`;
}

// The drawer's slide, in milliseconds.
const slideIn = 220;
const slideOut = 160;

export default class Shellspace extends View {
  pins = [];
  notes = [];
  loaded = false;
  editor = null;
  noteDrag = null;
  noteSave = null;
  noteMenu = null;
  confirmNote = null;
  hiding = false;
  pane = null;
  overlayHeight = 0;
  viewWidth = 0;
  pinPlacement = null;
  pinPreview = null;
  queue = Promise.resolve();
  unfinished = [];
  closed = false;
  mutated = Promise.resolve();
  dragging = null;
  dragMoved = false;
  draggedAt = 0;
  colorKey = null;
  colorClosed = { key: null, at: 0 };
  listError = "";
  actionError = "";
  refreshing = false;
  picking = false;
  mutationSeq = 0;
  mutating = 0;
  watch = null;
  watchedDir = null;
  folder = null;
  poll = null;
  lastRefresh = null;
  wasShown = false;
  width = 300;
  drawerIn = false;
  drawerReady = false;
  drawerFocus = null;
  openedAt = 0;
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
  pathOpen = false;
  pathSaving = 0;
  pathSession = 0;
  pathInput = null;
  confirmUnpinKey = null;
  startKey = null;
  startOpenedAt = 0;
  startersOpen = false;
  startersClosedAt = 0;
  loose = null;
  agents = null;
  agentsFailed = false;
  newVersion = null;
  current = installed.version;

  init(_props, cx) {
    if (props()?.part === "top") return;
    if (props()?.drawer) {
      if (!checking()) this.pane = props()?.pane ?? panes().find(pane => pane.focused && !pane.mod)?.pane;
      this.drawerFocus = cx.focus_handle();
      this.drawerFocus.focus();
      this.openedAt = Date.now();
    }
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
    this.pathInput = InputState.new({ placeholder: "C:\\folder" });
    this.pathInput.on("submit", (_event, cx) => this.submitPath(cx));
    if (checking()) return;
    this.checkUpdate(cx);
    try { this.pins = parsePinsCache(localStorage.getItem(cacheKey)); } catch { /* Storage is optional. */ }
    this.poll = cx.timer.every(4000, (cx) => {
      if (this.wasShown && !this.mutating && window()?.visible !== false && Date.now() - (this.lastRefresh ?? 0) >= 3900) this.refresh(cx);
    });
  }

  /** The program answers from memory most times: it looks for a new version once a day. */
  checkUpdate(cx) {
    if (!installed.exe) return;
    cx.spawn(async (cx) => {
      try {
        const { current, version } = await this.command("update", ["check"]);
        this.current = current;
        this.newVersion = version;
      } catch { /* It asks another time. */ }
      cx.notify();
    });
  }

  updateState() {
    const update = shared(updateKey);
    if (!update || update.version === installed.version || Date.now() - update.at > updateTime) return null;
    if (update.version === this.current) return `Version ${update.version} is ready. Reopen Shellspace to use it.`;
    return update.error ?? `Downloading version ${update.version}. You can keep working.`;
  }

  updateLater(cx) {
    this.newVersion = null;
    cx.notify();
    cx.spawn(async () => { try { await this.command("update", ["later"]); } catch { /* It asks again at the next opening. */ } });
  }

  updateNow(cx) {
    const version = this.newVersion;
    if (!version || this.updateState()) return;
    this.newVersion = null;
    setShared(updateKey, { version, at: Date.now() });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.current = (await this.command("update", ["install"])).version;
        setShared(updateKey, { version: this.current, at: Date.now() });
      }
      catch { setShared(updateKey, { version, at: Date.now(), error: "Update failed. Shellspace asks again later." }); }
      cx.notify();
    });
  }

  updateCard(t) {
    const state = this.updateState();
    if (!state && !this.newVersion) return null;
    const action = (id, label, primary, click) => h_flex().id(id).h(24).px(9).items_center().justify_center().rounded(5)
      .cursor_pointer().text_size(11.5).font_medium()
      .when(primary, (el) => el.bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? t.accent_foreground ?? t.background).hover((s) => s.opacity(0.9)))
      .when(!primary, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", stop).on_click(click).child(label);
    return v_flex().id("shellspace-update").mx(6).mt(10).px(8).py(8).gap(8).rounded(6).flex_none()
      .bg(t.raised).border_1().border_color(t.border).on_mouse_down("left", stop)
      .child(div().w_full().text_size(11.5).text_color(t.foreground).child(state ?? "There's a new version. Download it?"))
      .when(!state, (el) => el.child(h_flex().w_full().justify_end().items_center().gap(6)
        .child(action("shellspace-update-later", "Later", false, (_e, cx) => this.updateLater(cx)))
        .child(action("shellspace-update-now", "Download", true, (_e, cx) => this.updateNow(cx)))));
  }

  // The row follows the pointer, so letting go of a drag also lands as a click on it.
  justDragged() {
    return this.dragMoved || Date.now() - this.draggedAt < 300;
  }

  openColors(row, cx) {
    const key = pinKey(row);
    // The press that closed the colors must not open them again.
    if (this.justDragged() || (this.colorClosed.key === key && Date.now() - this.colorClosed.at < 300)) return;
    if (this.renamingKey) this.cancelRename(cx);
    this.contextMenuKey = null;
    this.confirmUnpinKey = null;
    this.pinMenuOpen = false;
    this.colorKey = key;
    cx.notify();
  }

  /** Trades the row's buttons for what a new space can start with. */
  openStart(row, cx) {
    if (this.renamingKey) this.cancelRename(cx);
    this.contextMenuKey = null;
    this.colorKey = null;
    this.confirmUnpinKey = null;
    this.pinMenuOpen = false;
    this.clearStart();
    this.startKey = pinKey(row);
    this.startOpenedAt = Date.now();
    if (this.startKey === looseKey) this.loose = row;
    this.agents ??= shared(agentsKey) ?? null;
    this.loadAgents(cx);
    cx.notify();
  }

  clearStart() {
    this.startKey = this.loose = null;
    this.startersOpen = false;
  }

  closeStart(cx) {
    this.clearStart();
    cx.notify();
  }

  pickAndOpen(cx) {
    this.pinMenuOpen = false;
    cx.notify();
    if (checking() || this.picking) return;
    this.picking = true;
    this.actionError = "";
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({ prompt: "Open Folder" });
        if (folder) this.openStart({ ...looseFolder(folder, home()), key: looseKey }, cx);
      } catch (e) {
        this.actionError = e instanceof Error ? e.message : String(e);
      } finally {
        this.picking = false;
        cx.notify();
      }
    });
  }

  openTyped(cx) {
    const session = this.pathSession;
    if (checking() || !this.pathOpen || this.pathSaving === session || !this.pathInput?.value().trim()) return;
    const typed = typedPath(this.pathInput.value());
    if (!typed) {
      this.actionError = pathHelp;
      cx.notify();
      return;
    }
    const folder = fullPath(typed, home());
    this.pathSaving = session;
    this.actionError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      let found = false;
      // Windows starts nothing in a folder that is not there, and the path is never part of a command.
      try { found = (await exec("cmd.exe", ["/d", "/c", "exit 0"], { cwd: folder })).code === 0; } catch { /* Reported below. */ }
      if (this.pathSaving === session) this.pathSaving = 0;
      if (this.pathOpen && this.pathSession === session) {
        if (found) {
          this.closePath(cx);
          this.openStart({ ...looseFolder(folder, home()), key: looseKey }, cx);
        } else this.actionError = "No folder found at that path. Check the spelling.";
      }
      cx.notify();
    });
  }

  // Herdr itself looks at most once a minute.
  loadAgents(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const agents = (await knownAgents()).filter(agent => agent.installed)
          .map(({ key, name, icon, tint, run }) => ({ key, name, icon, tint, run }));
        this.agentsFailed = false;
        this.agents = agents;
        if (JSON.stringify(agents) !== JSON.stringify(shared(agentsKey))) setShared(agentsKey, agents);
      } catch { this.agentsFailed = true; }
      cx.notify();
    });
  }

  startSpace(row, agent, cx) {
    // The second press of a double-click on the plus lands on whatever took its place.
    if (Date.now() - this.startOpenedAt < 300) return;
    this.closeStart(cx);
    run("space.new", { folder: row.path, machine: "", ...(agent ? { argv: agent.run } : {}) });
  }

  closeStarters() {
    if (this.startersOpen) this.startersClosedAt = Date.now();
    this.startersOpen = false;
  }

  toggleStarter(key, cx) {
    const starters = readStarters(shared(startersKey));
    setShared(startersKey, starters.includes(key) ? starters.filter(item => item !== key) : [...starters, key]);
    cx.notify();
  }

  /** The first Esc puts the row's own buttons back. */
  startEscape(event, cx) {
    if (!this.startKey || (event.key !== "escape" && event.keystroke !== "escape")) return false;
    cx.stop_propagation();
    if (this.startersOpen) {
      this.startersOpen = false;
      cx.notify();
    } else this.closeStart(cx);
    return true;
  }

  setColor(row, color, cx) {
    this.colorKey = null;
    const key = pinKey(row);
    this.pins = this.pins.map(pin => pinKey(pin) === key ? { ...pin, color } : pin);
    this.updateBoard({ op: "folder-color", key, color }, cx);
  }

  dragOver(row, event, cx) {
    if (event.pressed_button !== "left") return;
    if (this.noteDrag) {
      this.moveNoteDrag(event, row.kind === "folder" ? row.id : undefined, cx);
      return;
    }
    if (this.dragging === null) return;
    const anchor = pinKey(row);
    const pins = this.pinPreview ?? this.pins;
    const start = pins.findIndex(pin => pinKey(pin) === this.dragging);
    const end = pins.findIndex(pin => pinKey(pin) === anchor);
    const next = tradeRows(pins, start, end);
    if (next === pins) return;
    this.pinPreview = next;
    this.pinPlacement = { op: "pin-place", key: this.dragging, anchor, after: end > start };
    this.dragMoved = true;
    cx.notify();
  }

  endDrag(cx, cancel = false) {
    if (this.noteDrag) return this.endNoteDrag(cx, cancel);
    if (this.dragging === null) return;
    const placement = this.pinPlacement;
    this.dragging = null;
    if (this.dragMoved) {
      this.draggedAt = Date.now();
      if (!cancel && placement) {
        this.pins = this.pinPreview;
        this.updateBoard(placement, cx);
      }
    }
    this.pinPreview = this.pinPlacement = null;
    this.dragMoved = false;
    cx.notify();
  }

  async close() {
    this.poll?.cancel();
    this.stopWatch();
    this.renameInput?.release();
    this.renameInput = null;
    this.pathInput?.release();
    this.pathInput = null;
    const left = this.leftover();
    this.closed = true;
    this.releaseNote();
    this.drawerFocus?.release();
    // Its own files change only now, because that reloads an open drawer and the note in it.
    if (!checking() && this.current !== installed.version) this.command("update", ["drawer"]).catch(() => {});
    if (checking() || !left.length) return;
    // Herdr stops everything here after 250 ms, but a command that has started keeps running. One command takes it all,
    // and the store keeps it in a file while the board is busy. A command line holds 32,767 characters.
    const action = JSON.stringify({ op: "closed", actions: left });
    try {
      if (JSON.stringify(action).length < 30000) await this.command("board", [action]);
      else {
        await this.textFile("closing", left);
        await this.command("board");
      }
    } catch { /* The next command of either version saves the file. */ }
  }

  /** What a drawer that closes now still has to save, in order. A change that already started can be in it again. */
  leftover() {
    const edit = this.editor;
    const body = edit?.state.value();
    const saving = edit?.saving;
    const left = [];
    for (const { action, send, started } of this.unfinished) {
      if (action) left.push(action);
      else if (!started) send().catch(() => {});
    }
    if (!saving) {
      const action = this.noteSaveAction();
      if (action) left.push(action);
    } else if (body !== saving.body && body.trim()) {
      // More text was typed during the save. A new note has no ID yet.
      if (saving.op === "note-add") left[left.indexOf(saving)] = this.newNoteAction(edit, body);
      else left.push({ ...saving, was: saving.body, body });
    }
    return left;
  }

  stopWatch() {
    const active = this.watch;
    this.watch = null;
    this.watchedDir = null;
    if (active) {
      try { active.cancel(); } catch {}
    }
  }


  ensureWatch(cx, shouldWatch) {
    if (checking() || !shouldWatch) {
      this.stopWatch();
      return;
    }
    const dir = this.folder;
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
          if (Array.isArray(changed) && changed.some(path => /shellspace\.sqlite3/i.test(path)) && !this.mutating) {
            this.refresh(cx);
          }
        } catch {
          this.stopWatch();
          break;
        }
      }
    });
  }

  dataRoot() {
    const custom = props()?.dataRoot ?? (checking() ? null : shared("shellspace.dataRoot"));
    return typeof custom === "string" ? custom.trim() : "";
  }

  async command(action, args = []) {
    const dir = appHome() + "/mods/shellspace/";
    const root = this.dataRoot();
    const prefix = root ? ["--data-root", root] : [];
    let result, payload;
    // The drawer and its program come from the same download, so nothing has to stand in for it.
    if (installed.exe) {
      result = await exec(installed.exe, [...prefix, actionFlags[action], ...args], action === "update" ? { timeout: updateTime } : undefined);
      try { payload = JSON.parse(result.stdout); } catch { /* Reported below. */ }
      return this.answer(result, payload);
    }
    // A binary left in dist by an earlier build may not understand draft revisions.
    // A plain board read can detect its capabilities before sending it a mutation.
    if (action === "board" && args.length && !this.drawerSaveVersion) this.useBridge = true;
    if (!this.useBridge) {
      try { result = await exec(dir + "Shellspace.exe", [...prefix, actionFlags[action], ...args]); }
      catch { this.useBridge = true; }
      if (result) {
        try { payload = JSON.parse(result.stdout); }
        catch { if (action === "board") this.useBridge = true; }
        if (action === "board" && payload?.ok) this.drawerSaveVersion = payload.drawerSaveVersion;
        // An older app does the change but does not know the colors and the order. The bridge can repeat it safely.
        if ((action === "board" && payload?.ok && !this.drawerSaveVersion) ||
          payload?.pins?.some(pin => pin.color === undefined)) {
          this.useBridge = true;
          payload = undefined;
        }
      }
    }
    if (this.useBridge && payload === undefined) {
      result = await exec("node", ["--experimental-sqlite", dir + "bridge.mjs", ...prefix, action, ...args]);
      try { payload = JSON.parse(result.stdout); } catch {}
    }
    return this.answer(result, payload);
  }

  answer(result, payload) {
    if (result?.code !== 0 || payload?.ok !== true) {
      throw Object.assign(new Error(payload?.error || result?.stderr?.trim() || "Shellspace command failed."), { conflict: payload?.conflict === true });
    }
    return payload;
  }

  // A command line is too short for a long note, so note text goes into a file beside the database.
  async textFile(kind, action) {
    // Only the board itself knows its folder: the environment can move it.
    this.folder ??= (await this.command("board")).folder;
    const name = kind + "-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".json";
    await writeTextFile(this.folder + "\\" + name, JSON.stringify(action), null);
    return name;
  }

  async boardCommand(action) {
    if (!action) return this.command("board");
    const text = Object.hasOwn(action, "body") || Object.hasOwn(action, "was");
    return this.command("board", [text ? await this.textFile("draft", action) : JSON.stringify(action)]);
  }

  updateBoard(action, cx, onAccept, onFail) {
    const sent = this.mutate(cx, action, () => this.boardCommand(action), async (sent, seq, cx) => {
      let payload;
      try { payload = await sent; }
      catch (error) {
        const message = onFail?.(error, cx) ?? "Could not update Shellspace. Try again.";
        if (message) throw new Error(message);
        return;
      }
      // A change queued after this one is not in this reply; its own reply has both.
      if (seq === this.mutationSeq) this.accept(payload);
      onAccept?.(cx);
    });
    cx.notify();
    return sent;
  }

  accept(payload) {
    if (Array.isArray(payload.notes)) this.acceptNotes(payload.notes);
    if (payload.folder) this.folder = payload.folder;
    if (!Array.isArray(payload.pins)) throw new Error("Shellspace returned an invalid pin list.");
    const raw = serializePinsCache(payload.pins);
    this.pins = parsePinsCache(raw);
    const liveKeys = new Set(this.pins.map((item) => pinKey(item)));
    if (this.dragging !== null && !liveKeys.has(this.dragging)) {
      this.dragging = null;
      this.dragMoved = false;
      this.pinPreview = this.pinPlacement = null;
    }
    if (this.colorKey && !liveKeys.has(this.colorKey)) this.colorKey = null;
    if (this.contextMenuKey && !liveKeys.has(this.contextMenuKey)) this.contextMenuKey = null;
    if (this.confirmUnpinKey && !liveKeys.has(this.confirmUnpinKey)) this.confirmUnpinKey = null;
    if (this.startKey && !this.loose && !liveKeys.has(this.startKey)) this.clearStart();
    if (this.renamingKey && !liveKeys.has(this.renamingKey)) {
      this.renamingKey = null;
      this.renamingOriginal = "";
      this.renameFocused = false;
      this.renameSubmitting = false;
    }
    this.loaded = true;
    try { localStorage.setItem(cacheKey, raw); } catch { /* The active list remains usable. */ }
  }

  refresh(cx) {
    if (checking() || this.refreshing) return;
    this.refreshing = true;
    const seqAtStart = this.mutationSeq;
    cx.spawn(async (cx) => {
      try {
        let payload = await this.boardCommand();
        if (this.mutationSeq === seqAtStart) {
          const legacy = shared(lookStoreKey);
          const action = importLook(payload.pins, legacy);
          if (action) {
            try {
              payload = await this.boardCommand(action);
              setShared(lookStoreKey, null);
            } catch {
              // Read the board even if a legacy preference could not be imported yet.
            }
          }
        }
        if (this.mutationSeq === seqAtStart) {
          this.accept(payload);
          this.listError = "";
        }
        if (this.wasShown) this.ensureWatch(cx, true);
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

  /** Sends one change after another. `action` is the same change for `close`, which hands over the unfinished ones. */
  enqueue(action, send) {
    const job = { action, send, started: false };
    this.unfinished.push(job);
    const previous = this.queue;
    const sent = (async () => {
      await previous;
      if (this.closed) return new Promise(() => {}); // `close` handed it over, and nobody waits for the answer.
      job.started = true;
      try { return await send(); } finally { this.unfinished = this.unfinished.filter(item => item !== job); }
    })();
    this.queue = sent.then(() => {}, () => {});
    return sent;
  }

  /** `done` gets the promise of `send` and updates the open drawer. */
  mutate(cx, action, send, done) {
    if (checking()) return;
    const seq = ++this.mutationSeq;
    this.mutating++;
    // Cleared by the click and not by the job, so the next job in the queue cannot hide a failure.
    this.actionError = "";
    const sent = this.enqueue(action, send);
    let finish;
    this.mutated = new Promise(resolve => { finish = resolve; });
    cx.spawn(async (cx) => {
      try {
        await done(sent, seq, cx);
      } catch (e) {
        this.actionError = e instanceof Error ? e.message : String(e);
      } finally {
        finish();
        this.mutating--;
        this.lastRefresh = null;
        cx.notify();
      }
    });
    return sent;
  }

  pinPaths(cx, paths) {
    if (!paths?.length) return;
    this.mutate(cx, { op: "pin-files", paths }, () => this.command("add", paths), async (sent, mutation) => {
      const payload = await sent;
      if (this.mutationSeq === mutation) this.accept(payload);
    });
  }

  openPath(cx) {
    if (this.renamingKey) this.cancelRename(cx);
    this.pinMenuOpen = false;
    this.contextMenuKey = null;
    this.colorKey = null;
    this.confirmUnpinKey = null;
    this.actionError = "";
    if (this.editor) {
      this.finishNote(cx, (cx) => this.openPath(cx));
      return;
    }
    if (!this.pathOpen) {
      this.pathInput?.set_value("");
      this.pathSession++;
    }
    this.pathOpen = true;
    cx.notify();
    // The menu takes focus back as it closes.
    cx.timer.after(20, (timerCx) => {
      if (!this.pathOpen) return;
      this.pathInput?.focus();
      timerCx.notify();
    });
  }

  closePath(cx) {
    this.pathOpen = false;
    this.actionError = "";
    this.pathInput?.blur();
    this.drawerFocus?.focus();
    cx.notify();
  }

  submitPath(cx) {
    const session = this.pathSession;
    if (!this.pathOpen || this.pathSaving === session || !this.pathInput) return;
    const text = this.pathInput.value();
    if (!text.trim()) return;
    const path = typedPath(text);
    if (!path) {
      this.actionError = pathHelp;
      cx.notify();
      return;
    }
    this.pathSaving = session;
    cx.notify();
    this.mutate(cx, { op: "pin-files", paths: [path] }, () => this.command("add", [path]), async (sent, seq, cx) => {
      try {
        const payload = await sent;
        if (this.mutationSeq === seq) this.accept(payload);
        // A field opened again during the save belongs to the next path.
        if (this.pathOpen && this.pathSession === session) this.closePath(cx);
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("Choose an existing")) throw new Error("Nothing found at that path. Check the spelling.");
        throw e;
      } finally {
        if (this.pathSaving === session) this.pathSaving = 0;
      }
    });
  }

  pathRow(t) {
    const action = (id, label, iconName, color, onClick) => h_flex().id(id).size(24).flex_none()
      .items_center().justify_center().rounded(5).cursor_pointer().accessibility_label(label).tooltip(label)
      .text_color(color).hover((s) => s.bg(t.raised).text_color(t.foreground)).on_mouse_down("left", stop)
      .on_click(onClick).child(icon(iconName).size(13));
    return h_flex().id("shellspace-path").w_full().min_w(0).mt(4).pl(8).pr(2).py(5).gap(8).rounded(6)
      .items_center().bg(t.hover).on_mouse_down("left", stop)
      .on_key_down((e, cx) => {
        if (e.key === "escape" || e.keystroke === "escape") {
          cx.stop_propagation();
          this.closePath(cx);
        }
      })
      .child(icon("folder-plus").size(14).flex_none().text_color(t.muted))
      .child(h_flex().flex_1().min_w(0).h(24).px(6).items_center().rounded(4)
        .bg(t.input ?? t.background).border_1().border_color(t.accent ?? t.border)
        .child(Input.new(this.pathInput).flex_1().min_w(0).h_full().items_center()
          .text_size(12).text_color(t.foreground).accessibility_label("Folder path")))
      .child(h_flex().flex_none().items_center().gap(2)
        .child(action("shellspace-path-save", "Pin this path", "check", t.working ?? t.accent ?? t.foreground, (_e, cx) => this.submitPath(cx)))
        .child(action("shellspace-path-open", "Open folder", "circle-plus", t.muted, (_e, cx) => this.openTyped(cx)))
        .child(action("shellspace-path-cancel", "Cancel", "close", t.muted, (_e, cx) => this.closePath(cx))));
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
    this.mutate(cx, null, () => this.command("reveal", [row.path]), async (sent, seq) => {
      let error;
      try { await sent; } catch (e) { error = e; }
      try {
        const payload = await this.boardCommand();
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
    this.mutate(cx, { op: "unpin", target }, () => this.command("remove", [target]), async (sent, seq) => {
      const payload = await sent;
      if (this.mutationSeq === seq) this.accept(payload);
    });
  }

  startRename(row, cx) {
    if (row.kind !== "folder" || !this.renameInput) return;
    const key = pinKey(row);
    this.pinMenuOpen = false;
    this.pathOpen = false;
    this.contextMenuKey = null;
    this.colorKey = null;
    this.confirmUnpinKey = null;
    this.actionError = "";
    if (this.editor) {
      this.finishNote(cx, (cx) => this.startRename(row, cx));
      return;
    }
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
    this.drawerFocus?.focus();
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
    this.mutate(cx, { op: "rename-pin", target, name: trimmed }, () => this.command("rename", [target, trimmed]), async (sent, seq) => {
      try {
        const payload = await sent;
        if (this.mutationSeq === seq) this.accept(payload);
        if (this.renameSession === session && this.renamingKey === key) {
          this.renamingKey = null;
          this.renamingOriginal = "";
          this.renameFocused = false;
          this.drawerFocus?.focus();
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
      .child(this.menuItem("shellspace-menu-open", "Open folder…", "circle-plus", t, {
        tip: "New Herdr space in a folder you choose",
        onClick: (_e, cx) => this.pickAndOpen(cx),
      }))
      .child(div().mx(6).my(3).h(1).bg(t.border))
      .child(this.menuItem("shellspace-menu-folder", "Pin folder…", "folder-plus", t, {
        onClick: (_e, cx) => this.pickAndPin(cx, true),
      }))
      .child(this.menuItem("shellspace-menu-path", "Type a path…", "square-pen", t, {
        onClick: (_e, cx) => this.openPath(cx),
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
      .child(this.menuItem("pin-ctx-note-" + key, "New note here", "sticky-note", t, {
        onClick: (e, cx) => { this.contextMenuKey = null; this.openNote(this.newNote(row.id), e, cx); },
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

  colorPicker(row, key, t) {
    const current = row.color ?? null;
    const swatch = (name, label, color) => h_flex().id(`pin-color-${name ?? "none"}-${key}`).size(22).flex_none()
      .items_center().justify_center().rounded(11).cursor_pointer().border_1()
      .border_color(current === name ? t.foreground : "#00000000").hover((s) => s.bg(t.hover))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop)
      .on_click((_e, cx) => this.setColor(row, name, cx))
      .child(color ? div().size(14).rounded(7).bg(color)
        : div().size(14).rounded(7).border_1().border_color(t.muted));
    return h_flex().w(208).px(8).py(7).justify_between().items_center().rounded(9)
      .bg(t.popover ?? t.raised ?? t.surface ?? t.background).border_1().border_color(t.border).shadow_md()
      .child(swatch(null, "No color", null))
      .children(Object.entries(pinColors).map(([name, color]) =>
        swatch(name, name[0].toUpperCase() + name.slice(1), color)));
  }

  agentIcon(agent, size, t) {
    if (!agent.icon) return icon("circle-plus").size(size).flex_none().text_color(t.muted);
    return agent.tint ? svg(agent.icon).size(size).flex_none().text_color(t.foreground) : image(agent.icon).size(size).flex_none();
  }

  startButtons(row, key, t) {
    const hover = (s) => s.bg(t.raised).text_color(t.foreground);
    const starters = readStarters(shared(startersKey));
    // Before Herdr's first answer, the usual two already hold their places.
    const shown = this.agents ? starters.map(id => this.agents.find(agent => agent.key === id)).filter(Boolean)
      : this.agentsFailed ? [] : defaultStarters.filter(agent => starters.includes(agent.key));
    return h_flex().id("pin-start-" + key).flex_none().max_w(Math.max(102, Math.min(154, Math.floor(this.width / 2)))).flex_wrap().justify_end().items_center().gap(2)
      .on_mouse_down_out((_e, cx) => { if (!this.startersOpen) this.closeStart(cx); })
      .child(button("pin-start-terminal-" + key, "Terminal", "New space with a terminal")
        .cursor_pointer().text_color(t.foreground).hover(hover)
        .on_click((_e, cx) => this.startSpace(row, null, cx))
        .child(svg("icons/shell.svg").size(15)))
      .children(shown.map(agent => button(`pin-start-${agent.key}-${key}`, agent.name,
        agent.run ? `New space with ${agent.name}` : `Looking for ${agent.name}…`)
        .when(Boolean(agent.run), (el) => el.cursor_pointer().hover(hover)
          .on_click((_e, cx) => this.startSpace(row, agent, cx)))
        .when(!agent.run, (el) => el.opacity(0.4))
        .child(this.agentIcon(agent, 15, t))))
      .child(button("pin-start-choose-" + key, "Choose AI apps", "Choose which AI apps show here")
        .cursor_pointer().text_color(this.startersOpen ? t.foreground : t.muted)
        .when(this.startersOpen, (el) => el.bg(t.raised)).hover(hover)
        .on_click((_e, cx) => {
          if (Date.now() - this.startOpenedAt < 300 || Date.now() - this.startersClosedAt < 300) return;
          this.startersOpen = true;
          cx.notify();
        })
        .child(icon("pin-outline").size(14)));
  }

  startersPicker(key, t) {
    const starters = readStarters(shared(startersKey));
    const agents = this.agents ?? [];
    const empty = this.agentsFailed ? "Could not check your AI apps. Click the plus again."
      : this.agents ? "Herdr found no AI apps on this PC." : "Looking for your AI apps…";
    return v_flex().id("pin-starters-" + key).w(208).max_h(320).overflow_y_scrollbar().p(4).gap(1).rounded(9)
      .bg(t.popover ?? t.raised ?? t.surface ?? t.background)
      .border_1().border_color(t.border).shadow_md().on_mouse_down("left", stop)
      .child(div().px(8).pt(5).pb(4).text_size(11).text_color(t.muted).child(agents.length ? "Show beside Terminal" : empty))
      .children(agents.map((agent) => {
        const on = starters.includes(agent.key);
        return h_flex().id(`pin-starter-${agent.key}-${key}`).h(28).flex_none().px(8).gap(8).items_center().rounded(5)
          .cursor_pointer().text_color(t.foreground).hover((s) => s.bg(t.hover))
          .accessibility_label(on ? `Hide ${agent.name}` : `Show ${agent.name}`)
          .on_mouse_down("left", stop).on_click((_e, cx) => this.toggleStarter(agent.key, cx))
          .child(this.agentIcon(agent, 14, t))
          .child(div().flex_1().min_w(0).truncate().text_size(12).child(agent.name))
          .when(on, (el) => el.child(icon("check").size(13).flex_none().text_color(t.foreground)));
      }));
  }

  looseRow(row, t) {
    return div().w_full().mt(4).child(Popover.new("shellspace-loose-apps").w_full().mouse_button("right").anchor("top_right")
      .open(this.startersOpen)
      .on_open_change((open, cx) => {
        if (!open) this.closeStarters();
        cx.notify();
      })
      .trigger(h_flex().id("shellspace-loose").w_full().min_w(0).pl(8).pr(2).py(6).gap(8).rounded(6)
        .items_center().bg(t.hover).tooltip(row.path)
        .child(icon("folder").size(14).flex_none().text_color(t.muted))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(row.name))
          .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(row.hint)))
        .child(this.startButtons(row, looseKey, t)))
      .content(this.startersPicker(looseKey, t)));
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
      .child(icon(row.color ? "folder-filled" : "folder").size(14).flex_none().text_color(pinColors[row.color] ?? t.accent ?? t.foreground))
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
        .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(row.hint)))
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
    const colorsOpen = isFolder && this.colorKey === key;
    const confirming = this.confirmUnpinKey === key;
    const starting = isFolder && row.exists && this.startKey === key;
    const choosing = starting && this.startersOpen;
    const place = key;
    const color = isFolder ? pinColors[row.color] : null;
    const dragged = this.dragging === place && this.dragMoved;
    const hover = (s) => s.bg(t.raised).text_color(t.foreground);
    const newSpaceLabel = "New Herdr space in this folder";
    const rowEl = h_flex().id("pin-row-" + key).w_full().min_w(0).pl(8).pr(2).py(6).gap(8).rounded(6)
      .items_center().when(menuOpen || colorsOpen || confirming || dragged || starting || (isFolder && this.noteDrag?.folder === row.id), (el) => el.bg(t.hover))
      .when(!menuOpen && !colorsOpen && !confirming && !dragged && !starting, (el) => el.hover((s) => s.bg(t.hover)))
      .when(!this.noteDrag, (el) => el.tooltip(row.path))
      .when(!isFolder, (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.copy(row, cx); }))
      .child(h_flex().id("pin-icon-" + key).size(24).mx(-5).flex_none().items_center().justify_center().rounded(5)
        .when(isFolder, (el) => el.cursor_pointer().accessibility_label("Folder color").tooltip("Change color")
          .hover((s) => s.bg(t.raised)).on_click((_e, cx) => this.openColors(row, cx)))
        .child(icon(color ? "folder-filled" : isFolder ? "folder" : "file").size(14).flex_none()
          .text_color(color ?? (row.exists ? t.muted : t.dim)).when(Boolean(color) && !row.exists, (el) => el.opacity(0.5))))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().min_w(0).child(div().id("pin-name-" + key).min_w(0).truncate().text_size(12.5).font_medium()
          .text_color(row.exists ? t.foreground : t.muted)
          .when(isFolder, (el) => el.cursor_pointer().when(!this.noteDrag, (name) => name.tooltip("Rename")).hover((s) => s.underline())
            .on_click((_e, cx) => { if (!this.justDragged()) this.startRename(row, cx); }))
          .child(row.name)))
        .child(row.exists
          ? div().min_w(0).truncate().text_size(11).text_color(t.muted).child(row.hint)
          : h_flex().items_center().gap(4).min_w(0).text_size(11)
            .child(div().flex_none().font_medium().text_color(t.blocked ?? t.dim).child("Missing"))
            .child(div().flex_none().text_color(t.muted).child("·"))
            .child(div().min_w(0).truncate().text_color(t.muted).child(row.hint))))
      .child(starting ? this.startButtons(row, key, t) : h_flex().flex_none().items_center().gap(2)
        .when(isFolder, (actions) => actions.child(button("pin-new-space-" + key, newSpaceLabel,
          row.exists ? newSpaceLabel : `${newSpaceLabel} (folder is missing)`)
          .text_color(row.exists ? t.muted : t.dim)
          .when(row.exists, (el) => el.cursor_pointer().hover(hover)
            .on_click((_e, cx) => this.openStart(row, cx)))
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
      ? Popover.new("pin-ctx-" + key).w_full().mouse_button("right").anchor(choosing ? "top_right" : "top_left").open(menuOpen || colorsOpen || choosing)
        .on_open_change((open, cx) => {
          if (open) {
            this.colorKey = null;
            this.clearStart();
            this.contextMenuKey = key;
            this.pinMenuOpen = false;
            if (this.renamingKey) this.cancelRename(cx);
          } else {
            if (this.colorKey === key) {
              this.colorKey = null;
              this.colorClosed = { key, at: Date.now() };
            }
            if (this.contextMenuKey === key) this.contextMenuKey = null;
            if (this.startKey === key) this.closeStarters();
          }
          cx.notify();
        })
        .trigger(rowEl)
        .content(choosing ? this.startersPicker(key, t) : colorsOpen ? this.colorPicker(row, key, t) : this.folderContextMenu(row, key, t))
      : rowEl;

    // Rows trade places while the pointer is held; the buttons inside stop the press, so they never drag.
    const dragRow = div().id("pin-drag-" + key).w_full().when(dragged, (el) => el.cursor_grabbing())
      .on_mouse_down("left", () => { this.dragging = place; this.dragMoved = false; })
      .on_mouse_move((event, cx) => this.dragOver(row, event, cx))
      .on_hover((hovered, cx) => { if (!hovered && isFolder) this.leaveNoteTarget(row.id, cx); })
      .child(node);
    return confirming ? [dragRow, this.unpinConfirmCard(row, key, t)] : [dragRow];
  }

  newNote(folder = null) {
    return { id: null, folder, body: "", color: 0, pinned: false };
  }

  acceptNotes(notes) {
    this.notes = notes;
    if (this.noteDrag && !notes.some(note => note.id === this.noteDrag.id)) {
      if (this.noteDrag.moved) this.draggedAt = Date.now();
      this.noteDrag = null;
    }
    if (this.confirmNote && !notes.some(note => note.id === this.confirmNote.id)) this.confirmNote = null;
    const edit = this.editor;
    if (!edit || edit.note.id === null || this.noteSave) return;
    const live = notes.find(note => note.id === edit.note.id);
    if (edit.state.value() !== edit.was || edit.conflict) return;
    if (!live) this.releaseNote(true);
    else if (live.body !== edit.was) {
      edit.was = live.body;
      edit.last = noteContent(live.body);
      edit.state.set_value(edit.last);
      edit.state.set_selected_range({ start: live.body.length, end: live.body.length });
    }
  }

  currentNote() {
    const note = this.editor?.note;
    return note && (this.notes.find(item => item.id === note.id) ?? note);
  }

  releaseNote(focusDrawer = false) {
    const edit = this.editor;
    if (!edit) return;
    this.editor = null;
    this.noteMenu = null;
    if (this.confirmNote?.id === edit.note.id) this.confirmNote = null;
    edit.state.blur();
    edit.state.release();
    if (focusDrawer) this.drawerFocus?.focus();
  }

  openNote(note, event, cx) {
    if (this.justDragged() || this.noteSave || this.hiding) return;
    const same = this.editor && note.id !== null && this.editor.note.id === note.id;
    this.finishNote(cx, (cx) => {
      if (same) return;
      const live = note.id === null ? note : this.notes.find(item => item.id === note.id);
      if (!live) return;
      const state = TextareaState.new({ placeholder: "Write a note…", rows: 6 });
      const y = event?.bounds?.y ?? event?.position?.y ?? 100;
      const zoom = Number(settings()?.zoom) || 1;
      const edit = this.editor = { note: live, was: live.body, last: noteContent(live.body), opened: new Set(), state, top: y / zoom, entering: true, conflict: false, error: "" };
      state.set_value(edit.last);
      state.on("change", (_event, cx) => {
        edit.error = "";
        foldLinks(edit);
        cx.notify();
      });
      state.set_selected_range({ start: live.body.length, end: live.body.length });
      state.focus();
      cx.timer.after(16, (cx) => {
        if (this.editor !== edit) return;
        edit.entering = false;
        state.focus();
        cx.notify();
      });
    });
  }

  clickLink(edit, { token, range, modifiers }, cx) {
    // Herdr selects a clicked token, so the next key would replace the link.
    edit.state.set_selected_range({ start: range.end, end: range.end });
    if (!modifiers.control) return;
    try {
      cx.open_url(noteLinks(token.text)[0].url);
    } catch {
      edit.error = "Could not open the link.";
      cx.notify();
    }
  }

  // Retries and a close-time edit belong to this draft even when another note has identical text.
  newNoteAction(edit, body) {
    const { folder, color } = this.currentNote();
    edit.draft ??= Date.now() + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
    const was = edit.tried?.body ?? body;
    const revision = (edit.tried?.revision ?? 0) + 1;
    edit.tried = { body, revision };
    return { op: "note-add", folder, body, color, keep: true, draft: edit.draft, revision, was };
  }

  noteSaveAction() {
    const edit = this.editor;
    const body = edit?.state.value();
    if (!edit || edit.deleting || body === edit.was || !body.trim()) return null;
    const { id } = edit.note;
    if (id === null) return this.newNoteAction(edit, body);
    return { op: "note-edit", id, body, was: edit.was };
  }

  // Keeps the card open with a message, ready to type in.
  holdNote(edit, message, cx) {
    edit.error = message;
    if (this.confirmNote?.id === edit.note.id) this.confirmNote = null;
    cx.timer.after(16, (cx) => {
      if (this.editor === edit) edit.state.focus();
      cx.notify();
    });
    cx.notify();
  }

  finishNote(cx, next = (_cx) => {}, { hide = false, copy = false } = {}) {
    if (this.noteSave || this.hiding || (this.editor?.conflict && !copy)) return;
    const edit = this.editor;
    if (edit?.deleting) {
      // The answer decides if there is still a note to keep open.
      const pending = this.noteSave = this.mutated;
      this.hiding = hide;
      cx.spawn(async (cx) => {
        await pending;
        this.noteSave = null;
        this.hiding = false;
        if (this.editor !== edit) this.finishNote(cx, next, { hide });
        cx.notify();
      });
      cx.notify();
      return;
    }
    let action = this.noteSaveAction();
    if (copy) {
      action = this.newNoteAction(edit, edit.state.value());
      if (!action.body.trim()) return;
    }
    if (edit && edit.note.id !== null && !edit.state.value().trim()) {
      this.holdNote(edit, "Write something first. Esc keeps the old text.", cx);
      return;
    }
    if (!action) {
      this.releaseNote(true);
      next(cx);
      cx.notify();
      return;
    }
    this.hiding = hide;
    edit.state.blur();
    this.drawerFocus?.focus();
    const seq = ++this.mutationSeq;
    this.mutating++;
    cx.notify();
    edit.saving = action;
    const pending = this.enqueue(action, async () => {
      try {
        const payload = await this.boardCommand(action);
        // The card can take more text while this runs. That text continues the note that is now saved.
        const { folder, color } = action;
        if (action.op === "note-add") edit.note = { id: payload.saved, folder, body: action.body, color, pinned: false };
        edit.was = action.body;
        edit.conflict = edit.deleted = false;
        return { payload };
      } catch (error) {
        return { error };
      } finally {
        edit.saving = null;
      }
    });
    this.noteSave = pending;
    cx.spawn(async (cx) => {
      const { payload, error } = await pending;
      this.noteSave = null;
      this.hiding = false;
      this.mutating--;
      this.lastRefresh = null;
      if (this.editor !== edit) return;
      if (payload) {
        const done = edit.state.value() === action.body;
        if (done) this.releaseNote(true);
        // A change queued during the save is not in this reply; its own reply has both. Until then only the text is new.
        const saved = payload.notes.find(note => note.id === edit.note.id);
        if (seq === this.mutationSeq || !saved) this.accept(payload);
        else this.acceptNotes(this.notes.some(note => note.id === saved.id)
          ? this.notes.map(note => note.id === saved.id ? { ...note, body: saved.body } : note) : [saved, ...this.notes]);
        if (done) next(cx);
      } else {
        edit.conflict = error?.conflict === true || edit.conflict;
        edit.deleted = error?.message?.includes("deleted") || edit.deleted;
        this.holdNote(edit, error?.conflict ? "" : copy ? "Could not save the copy. Try again."
          : "Could not save this note. Close it again to retry.", cx);
      }
      cx.notify();
    });
  }

  closeDrawer(cx, after = () => {}) {
    const { overlay, dockId, drawer } = props() ?? {};
    const started = Date.now();
    this.finishNote(cx, (cx) => {
      this.pathInput?.blur();
      this.renameInput?.blur();
      if (dockId) run("layout.hide", { id: dockId });
      else if (overlay && drawer) {
        // The drawer already slides out while a note is saved, so only wait for what is left, plus a frame.
        this.hiding = true;
        cx.notify();
        cx.timer.after(Math.max(16, slideOut + 16 - (Date.now() - started)), () => closeOverlay(overlay));
      } else if (overlay) closeOverlay(overlay);
      // Not after the slide: that would undo a click on another pane and lose the first keys.
      if (this.pane) run("pane.focus", { pane: this.pane });
      after();
    }, { hide: Boolean(overlay) });
  }

  noteEscape(event, cx) {
    if (event.key !== "escape" && event.keystroke !== "escape") return false;
    if (this.noteSave) { stop(event, cx); return true; }
    if (this.noteDrag || this.dragging !== null) {
      this.endDrag(cx, true);
    } else if (this.editor) {
      this.releaseNote(true);
    } else {
      return false;
    }
    stop(event, cx);
    cx.notify();
    return true;
  }

  noteFolder(note) {
    return this.pins.find(pin => pin.kind === "folder" && pin.id === note.folder)?.name ?? "Global";
  }

  toggleNotePin(note, cx) {
    this.noteMenu = null;
    if (note.id === null) return;
    const pinned = !note.pinned;
    const changed = { ...note, pinned };
    // An unpinned note goes back to its own place, which only the reply knows.
    this.notes = pinned ? [changed, ...this.notes.filter(item => item.id !== note.id)]
      : this.notes.map(item => item.id === note.id ? changed : item);
    this.updateBoard({ op: "note-pin", id: note.id, pinned }, cx);
  }

  colorNote(note, color, cx) {
    if (note.id === null) {
      if (this.noteSave) return;
      this.editor.note.color = color;
      cx.notify();
      return;
    }
    this.notes = this.notes.map(item => item.id === note.id ? { ...item, color } : item);
    this.updateBoard({ op: "note-color", id: note.id, color }, cx);
  }

  requestDelete(note, cx) {
    this.noteMenu = null;
    if (note.id === this.editor?.note.id && this.editor.conflict) {
      this.holdNote(this.editor, "This note changed. Choose what to keep first.", cx);
      return;
    }
    this.confirmNote = this.confirmNote?.id === note.id ? null : note;
    cx.notify();
  }

  deleteNote(note, cx) {
    const edit = this.editor?.note.id === note.id ? this.editor : null;
    if (this.noteSave || edit?.conflict) return;
    this.confirmNote = null;
    // Unsaved text goes with the note, so closing the card or the drawer now must not save it again.
    if (edit) Object.assign(edit, { deleting: true, note });
    // The row goes at once, so nobody can open a note that is about to disappear.
    this.notes = this.notes.filter(item => item.id !== note.id);
    // The list can hold newer text than the open card. The user chose to delete the text on the card.
    const sent = this.updateBoard({ op: "note-delete", id: note.id, was: edit ? edit.was : note.body }, cx, (cx) => {
      if (this.editor?.note.id === note.id) this.releaseNote(true);
      cx.notify();
    }, (error, cx) => {
      const changed = "This note changed in the other Shellspace. Check it before you delete it.";
      if (edit) edit.deleting = false;
      if (!edit || this.editor !== edit) return error?.conflict ? changed : undefined;
      edit.conflict = error?.conflict === true && edit.state.value() !== edit.was;
      edit.deleted = edit.conflict && error.message.includes("deleted");
      this.holdNote(edit, edit.conflict ? "" : error?.conflict ? changed : "Could not delete this note. Try again.", cx);
      return "";
    });
    sent?.catch(() => { if (edit) edit.deleting = false; });
  }

  moveNoteDrag(event, folder, cx, anchor) {
    const drag = this.noteDrag;
    if (!drag || event.pressed_button !== "left") return;
    if (!drag.moved && Math.hypot(event.position.x - drag.start.x, event.position.y - drag.start.y) < 4) return;
    drag.moved = true;
    const changed = drag.folder !== folder;
    if (folder !== undefined) {
      if (!changed) return;
      drag.folder = folder;
      drag.preview = drag.placement = null;
    } else {
      drag.folder = undefined;
      const notes = drag.preview ?? this.notes;
      const next = reorderNotes(notes, drag.id, anchor);
      if (next === notes && !changed) return;
      if (next !== notes) {
        drag.preview = next;
        drag.placement = { op: "note-place", id: drag.id, anchor,
          after: notes.findIndex(note => note.id === drag.id) < notes.findIndex(note => note.id === anchor) };
      }
    }
    cx.notify();
  }

  leaveNoteTarget(folder, cx) {
    if (!this.noteDrag || this.noteDrag.folder !== folder) return;
    this.noteDrag.folder = undefined;
    cx.notify();
  }

  endNoteDrag(cx, cancel) {
    const drag = this.noteDrag;
    this.noteDrag = null;
    if (drag.moved) this.draggedAt = Date.now();
    if (!cancel && drag.folder !== undefined) {
      this.notes = this.notes.map(note => note.id === drag.id ? { ...note, folder: drag.folder } : note);
      this.updateBoard({ op: "note-move", id: drag.id, folder: drag.folder }, cx);
    } else if (!cancel && drag.placement) {
      this.notes = drag.preview;
      this.updateBoard(drag.placement, cx);
    }
    cx.notify();
  }

  noteAction(id, name, glyph, color, hover, onClick) {
    return button(id, name).cursor_pointer().text_color(color).hover((s) => s.bg(hover))
      .on_click(onClick).child(icon(glyph).size(13));
  }

  paperPicker(note, key, t) {
    return h_flex().w(132).px(8).py(7).justify_between().items_center().rounded(8)
      .bg(t.popover ?? t.raised).border_1().border_color(t.border).shadow_md()
      .children(papers.map(([name, color], index) => button("note-paper-" + key + "-" + index, name)
        .rounded(12).cursor_pointer().border_1()
        .border_color(note.color === index ? t.foreground : "#00000000").hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          this.noteMenu = null;
          this.colorNote(note, index, cx);
        })
        .child(div().size(14).rounded(7).bg(color).border_1().border_color(paperEdges[index]))));
  }

  noteColorButton(note, key, t, ink = false) {
    const menu = "note-colors-" + key;
    // The popover needs the press itself; the wrapper keeps it from the row.
    return div().size(24).on_mouse_down("left", stop)
      .child(Popover.new(menu).anchor("top_left").open(this.noteMenu === menu)
        .on_open_change((open, cx) => this.setNoteMenu(menu, open, cx))
        .trigger(trigger(menu + "-button", "Note color").cursor_pointer()
          .hover((s) => s.bg(ink ? "#211d221a" : t.raised))
          .child(image("mods/shellspace/paper-" + note.color + ".svg").size(15)))
        .content(this.paperPicker(note, key, t)));
  }

  setNoteMenu(menu, open, cx) {
    if (open) this.noteMenu = menu;
    else if (this.noteMenu === menu) this.noteMenu = null;
    cx.notify();
  }

  noteConfirm(note, t) {
    const action = (name, primary, click) => h_flex().id("note-delete-" + name.toLowerCase() + "-" + note.id)
      .h(24).px(8).items_center().rounded(5).cursor_pointer().text_size(11.5)
      .bg(primary ? t.solid ?? t.accent : t.raised)
      .text_color(primary ? t.solid_foreground ?? t.background : t.foreground)
      .hover((s) => s.opacity(0.85)).on_mouse_down("left", stop).on_click(click).child(name);
    return v_flex().w_full().px(8).py(8).gap(8).rounded(6).bg(t.raised)
      .border_1().border_color(t.border).on_mouse_down("left", stop)
      .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child("Delete this note?"))
      .child(h_flex().justify_end().gap(6)
        .child(action("Cancel", false, (_e, cx) => { this.confirmNote = null; cx.notify(); }))
        .child(action("Delete", true, (_e, cx) => this.deleteNote(note, cx))));
  }

  noteRow(note, t, drawer) {
    const key = "note-" + note.id;
    const menu = key + "-menu";
    const active = this.editor?.note.id === note.id;
    const pin = note.pinned ? "Unpin" : "Pin";
    const dragged = this.noteDrag?.id === note.id && this.noteDrag.moved;
    const row = h_flex().id(key + "-row").w_full().min_w(0).pl(8).pr(2).py(6).gap(8).rounded(6)
      .items_center().cursor_pointer()
      .when(active || dragged, (el) => el.bg(t.selected ?? t.hover))
      .when(!active && !dragged, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", (event) => {
        if (!this.noteSave) this.noteDrag = { id: note.id, start: event.position, row: event, moved: false };
        this.notePress = event;
      })
      .on_mouse_down("right", (event) => { this.notePress = event; })
      .on_mouse_move((event, cx) => this.moveNoteDrag(event, undefined, cx, note.id))
      .on_click((event, cx) => this.openNote(note, this.notePress ?? event, cx))
      .child(div().mx(-5).size(24).flex_none().child(this.noteColorButton(note, key, t)))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().min_w(0).truncate().text_size(12.5).font_medium().child(noteFirstLine(note.body)))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(this.noteFolder(note))))
      .child(h_flex().flex_none().items_center().gap(2)
        .child(this.noteAction(key + "-pin", pin, note.pinned ? "pin-filled" : "pin-outline", t.muted, t.raised,
          (_e, cx) => this.toggleNotePin(note, cx)))
        .child(this.noteAction(key + "-delete", "Delete note", "delete-note", t.dim, t.raised,
          (_e, cx) => this.requestDelete(note, cx))));
    const items = v_flex().w(156).p(4).gap(1).rounded(9).bg(t.popover ?? t.raised)
      .border_1().border_color(t.border).shadow_md()
      .child(this.menuItem(key + "-edit", "Edit", "square-pen", t, {
        onClick: (event, cx) => {
          this.noteMenu = null;
          if (active) this.editor.state.focus();
          else this.openNote(note, this.notePress ?? event, cx);
        },
      }))
      .child(this.menuItem(key + "-pin-menu", pin, note.pinned ? "pin-filled" : "pin-outline", t, {
        onClick: (_e, cx) => this.toggleNotePin(note, cx),
      }))
      .child(this.menuItem(key + "-delete-menu", "Delete…", "delete-note", t, {
        onClick: (_e, cx) => this.requestDelete(note, cx),
      }));
    const node = Popover.new(menu).w_full().mouse_button("right").anchor("top_left")
      .open(this.noteMenu === menu).on_open_change((open, cx) => this.setNoteMenu(menu, open, cx))
      .trigger(row).content(items);
    const nodes = [node];
    if (this.confirmNote?.id === note.id && !active) nodes.push(this.noteConfirm(this.confirmNote, t));
    if (active && !drawer) nodes.push(this.noteCard(t));
    return nodes;
  }

  notesSection(t, drawer) {
    const notes = this.noteDrag?.preview ?? this.notes;
    return v_flex().w_full().mt(7).gap(2).flex_none()
      // Edge to edge, like Herdr's line between Spaces and Agents.
      .child(div().h(1).mx(-6).mb(4).flex_none().bg(t.border))
      .child(h_flex().id("shellspace-notes-header").h(30).px(8).gap(6).items_center().rounded(6)
        .when(this.noteDrag?.folder === null, (el) => el.bg(t.selected ?? t.hover))
        .on_mouse_move((event, cx) => this.moveNoteDrag(event, null, cx))
        .on_hover((hovered, cx) => { if (!hovered) this.leaveNoteTarget(null, cx); })
        .child(div().font_semibold().text_size(12.5).child("Notes"))
        .child(div().text_size(11.5).text_color(t.muted).child(this.loaded ? String(notes.length) : ""))
        .child(div().flex_1())
        .child(h_flex().id("shellspace-note-add").h(24).px(7).gap(4).items_center().rounded(5)
          .cursor_pointer().accessibility_label("New note").text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", (event, cx) => { this.addPress = event; stop(event, cx); })
          .on_click((event, cx) => this.openNote(this.newNote(), this.addPress ?? event, cx))
          .child(icon("plus").size(12.5)).child("Note")))
      .when(this.loaded && !notes.length, (el) => el.child(div().px(8).py(6).text_size(12).text_color(t.muted).child("No notes yet")))
      .when(!drawer && this.editor?.note.id === null, (el) => el.child(this.noteCard(t)))
      .children(notes.flatMap(note => this.noteRow(note, t, drawer)));
  }

  noteGeometry(drawer = 0) {
    const edit = this.editor;
    const { text, tokens } = edit.state.content();
    const body = shortNote(text, tokens.map(({ range, token }) => ({ ...range, label: token.label, url: "" }))).text;
    // In a narrow window the card first gets narrower, then overlaps the drawer, but never leaves the screen.
    const room = drawer && this.viewWidth ? this.viewWidth - inset : Infinity;
    const width = Math.max(240, Math.min(300, room - drawer));
    const lines = body.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / (width * 0.12))), 0);
    const desired = Math.max(160, Math.min(420, 63 + 18 * lines + (edit.conflict || edit.error ? 58 : 0)));
    const available = drawer && this.overlayHeight ? this.overlayHeight - inset * 2 : 420;
    const height = Math.min(desired, Math.max(0, available));
    const left = Math.max(inset, Math.min(drawer, room - width));
    return { left, width, height, top: Math.max(inset, Math.min(edit.top, available + inset - height)) };
  }

  noteCard(t, drawer) {
    const edit = this.editor;
    const note = this.currentNote();
    const key = "card-" + (note.id ?? "new");
    const color = papers[note.color][1];
    const { left, top, width, height } = this.noteGeometry(drawer);
    const pin = note.pinned ? "Unpin" : "Pin";
    const action = (name, glyph, click) => this.noteAction(key + "-" + glyph, name, glyph, ink, "#211d221a", click);
    const recovery = (id, label, click) => h_flex().id(id).h(26).px(8).rounded(5).items_center()
      .bg("#211d2214").cursor_pointer().font_medium().hover((s) => s.bg("#211d2226")).on_mouse_down("left", stop)
      .on_click(click).child(label);
    return v_flex().id("shellspace-" + key).relative().flex_none().h(height).p(8).gap(4).rounded(6)
      .bg(color).text_color(ink).text_size(13)
      .opacity(edit.entering ? 0 : 1).transition("opacity", { duration: 120, easing: "ease-out" })
      .when(Boolean(drawer), (el) => el.absolute().left(left).top(top).w(width))
      .when(!drawer, (el) => el.w_full())
      .on_mouse_down("left", stop)
      .on_key_down((event, cx) => this.noteEscape(event, cx))
      .child(h_flex().h(24).flex_none().items_center().gap(2)
        .child(this.noteColorButton(note, key, t, true))
        .child(div().flex_1().min_w(0).px(3).truncate().text_size(11.5).child(this.noteFolder(note)))
        .when(note.id !== null, (el) => el
          .child(action(pin, note.pinned ? "pin-filled" : "pin-outline", (_e, cx) => this.toggleNotePin(note, cx)))
          .child(action("Delete note", "delete-note", (_e, cx) => this.requestDelete(note, cx))))
        .child(action("Close note", "close", (_e, cx) => this.finishNote(cx))))
      .child(v_flex().flex_1().min_h(0).w_full().px(6)
        .child(Textarea.new(edit.state).flex_1().min_h(0).w_full().bg(color).border_color(color)
          .text_color(ink).text_size(13).accessibility_label("Note text")
          .token(({ token, selected, available_width }) => div().max_w(available_width).truncate()
            .underline().text_color(linkInk).when(selected, (el) => el.bg(t.selection)).child(token.label))
          .on_token_click((event, cx) => this.clickLink(edit, event, cx))))
      .when(Boolean(edit.conflict || edit.error), (el) => el.child(v_flex().px(6).pb(4).gap(6).flex_none().text_size(11.5)
        .child(edit.error || (edit.deleted ? "This note was deleted in the other Shellspace."
          : "This note changed in the other Shellspace."))
        .when(edit.conflict, (el) => el.child(h_flex().gap(6)
          .child(recovery(key + "-copy", "Save as a copy", (_e, cx) => this.finishNote(cx, undefined, { copy: true })))
          .child(recovery(key + "-discard", "Discard mine", (_e, cx) => {
            this.releaseNote(true);
            cx.notify();
          }))))))
      .when(this.confirmNote?.id === note.id && note.id !== null, (el) =>
        el.child(div().absolute().left(8).right(8).bottom(8).child(this.noteConfirm(this.confirmNote, t))));
  }

  newSpaceRow(t, overlay) {
    return h_flex().id("shellspace-new-space").h(32).w_full().min_w(0).flex_none().px(8).gap(8)
      .items_center().rounded(6).cursor_pointer().text_color(t.foreground).hover((s) => s.bg(t.hover))
      .accessibility_label("New space").tooltip("New Herdr space in the current terminal's folder, or home")
      .on_mouse_down("left", stop)
      .on_click((_event, cx) => {
        // The drawer opens under the pointer: the second half of a double click on + is not a choice.
        if (Date.now() - this.openedAt < 400) return;
        if (overlay) this.closeDrawer(cx, () => run("space.new"));
        else this.finishNote(cx, () => run("space.new"));
      })
      .child(icon("circle-plus").size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().child("New space"));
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
    const { bare, overlay, part, dockId, drawer } = props() ?? {};
    if (part === "top") return div().id("shellspace-top-drag").size_full();
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    const rows = computePinRows(this.pinPreview ?? this.pins, checking() ? "" : home());
    if (!checking()) {
      if (drawer) this.viewWidth = (globalThis.window?.viewport_size?.().width ?? 0) / (Number(settings()?.zoom) || 1);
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
    const closeAction = dockId || (!bare && overlay) ? (_e, cx) => this.closeDrawer(cx) : null;
    const compactHeader = this.width < 245;
    const error = this.actionError || this.listError;
    const update = checking() ? null : this.updateCard(t);
    const radius = drawer ? herdrRadius(checking() ? null : layout(), checking() ? {} : layoutOptions()) : 0;
    const content = v_flex().id("shellspace").size_full().min_h(0).overflow_hidden().bg(drawer ? /** @type {`#${string}`} */ (t.background.slice(0, 7) + "e6") : t.background).text_color(t.foreground).text_size(13)
      .on_size_change(({ width }, cx) => {
        if (width > 0 && width !== this.width) {
          this.width = width;
          cx.notify();
        }
        if (width > 0 && drawer && !this.drawerIn && !this.drawerReady) {
          // Loading the first frame must not use up the slide, so it starts one frame later.
          this.drawerReady = true;
          cx.timer.after(16, (cx) => {
            this.drawerIn = true;
            cx.notify();
          });
        }
      })
      .when(!bare && !drawer, (el) => el.rounded(10).border_1().border_color(t.border))
      .when(Boolean(drawer), (el) => el.relative().rounded(radius)
        .border_1().border_color(t.border).child(grain(drawer, Math.max(0, radius - 1))))
      .child(h_flex().h(bare ? 32 : 40).flex_none().pl(14).pr(8).gap(compactHeader ? 4 : 6).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .child(icon("sticky-note").size(14).flex_none().text_color(t.muted))
        .child((bare ? div().font_medium() : div().font_semibold()).flex_none().child("Shellspace"))
        .when(rows.length > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(String(rows.length))))
        .child(div().flex_1())
        .child(this.pinMenu(t, compactHeader, Boolean(closeAction)))
        .when(Boolean(closeAction), (el) => el.child(button("shellspace-close", dockId ? "Hide Shellspace" : "Close Shellspace")
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer().on_click(closeAction).child(icon("close").size(12)))))
      .child(div().h(1).w_full().flex_none().bg(t.border))
      .when(Boolean(error), (el) => el.child(div().px(14).pt(10).pb(2).text_size(11.5)
        .text_color(t.blocked ?? t.dim).child(error)))
      .when(Boolean(update), (el) => el.child(update))
      .child(div().flex_none().px(6).pt(12).child(this.newSpaceRow(t, bare || dockId ? null : overlay))
        .when(this.pathOpen && Boolean(this.pathInput), (el) => el.child(this.pathRow(t)))
        .when(Boolean(this.loose), (el) => el.child(this.looseRow(this.loose, t))))
      .child(v_flex().id("shellspace-list")
        .on_window_mouse_up("left", (_e, cx) => this.endDrag(cx))
        .on_window_mouse_move((event, cx) => {
          if (event.pressed_button !== "left") this.endDrag(cx);
          else if (this.noteDrag && !this.noteDrag.moved &&
            Math.hypot(event.position.x - this.noteDrag.start.x, event.position.y - this.noteDrag.start.y) >= 4) {
            this.noteDrag.moved = true;
            cx.notify();
          }
        })
        .flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
        .px(6).pt(12).pb(10).gap(2)
        .children(rows.flatMap((row) => this.row(row, t)))
        .when(!rows.length && this.notes.length > 0, (el) =>
          el.child(div().px(8).py(4).text_size(12).text_color(t.muted).child("No pins yet")))
        .when(this.loaded && !rows.length && !this.notes.length, (el) => el.child(v_flex().px(8).pt(12).pb(2).gap(8).items_start()
          .child(icon("sticky-note").size(18).text_color(t.dim))
          .child(div().text_size(13).font_medium().text_color(t.foreground).child("No pins yet"))
          .child(div().text_size(12).text_color(t.muted)
            .child("Pin folders or files to open them or copy their paths."))
          .child(h_flex().w_full().mt(4).gap(6).flex_wrap().items_center()
            .child(this.emptyAction("shellspace-empty-pin-folder", "Pin folder", "folder-plus", t, (_e, cx) => this.pickAndPin(cx, true)))
            .child(this.emptyAction("shellspace-empty-pin-file", "Pin file", "file", t, (_e, cx) => this.pickAndPin(cx, false)))
            .child(this.emptyAction("shellspace-empty-pin-path", "Type a path", "square-pen", t, (_e, cx) => this.openPath(cx))))))
        .child(this.notesSection(t, drawer)));
    if (!drawer) return content.on_key_down((event, cx) => this.startEscape(event, cx) || this.noteEscape(event, cx));
    // Starts off the left edge and slides in after the first layout. Closing slides it back out.
    const shown = this.drawerIn && !this.hiding;
    return div().id("shellspace-drawer").size_full().overflow_hidden()
      .track_focus(this.drawerFocus)
      .on_size_change(({ height }, cx) => {
        if (height > 0 && this.overlayHeight !== height) {
          this.overlayHeight = height;
          cx.notify();
        }
      })
      .on_key_down((event, cx) => {
        if (!this.startEscape(event, cx) && !this.noteEscape(event, cx) && (event.key === "escape" || event.keystroke === "escape")) this.closeDrawer(cx);
      })
      .child(div().id("shellspace-drawer-card").absolute().top(inset).bottom(inset).w(drawer - inset * 2)
        .left(shown ? inset : -drawer)
        .transition("left", shown ? { duration: slideIn, easing: "ease-out" } : { duration: slideOut, easing: "ease-in" })
        .on_mouse_down("left", stop)
        .on_mouse_down_out((event, cx) => {
          if (Date.now() - this.openedAt < 400) return;
          if (this.editor) {
            const { left, top, width, height } = this.noteGeometry(drawer);
            const zoom = Number(settings()?.zoom) || 1;
            const { x, y } = event.position;
            if (x >= left * zoom && x < (left + width) * zoom && y >= top * zoom && y < (top + height) * zoom) return;
          }
          this.closeDrawer(cx);
        })
        .child(content))
      .when(Boolean(this.editor) && !this.hiding, (el) => el.child(this.noteCard(t, drawer)));
  }
}
