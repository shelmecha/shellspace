import {
  BoxRenderable,
  InputRenderable,
  RGBA,
  TextareaRenderable,
  TextAttributes,
  TextRenderable,
  type BoxOptions,
  type KeyEvent,
  type MouseEvent,
  type Renderable,
  type RenderContext,
  type TextOptions,
} from "@opentui/core";
import { folderPaint, paper, paperInk, paperShade } from "./paper";
import { bindNoteFormatting } from "./formatting";
import { editorLinks, followLinks, noteCaret, noteText, setNoteCaret } from "./note-links";
import { bindClipboardFeedback, copyKeyboardHighlight, rightClickPaste, type ClipboardOptions, type NoteClipboard } from "./note-clipboard";

export type FormData = {
  kind: "folder" | "note" | "confirm" | "clipboard";
  title: string;
  path?: string;
  name?: string;
  body?: string;
  color?: number;
  folderColor?: string | null;
  cursor?: number;
  conflict?: string;
  message?: string;
  /** Button names for a question that removes nothing. */
  answers?: [yes: string, no: string];
  clipboardOptions?: ClipboardOptions;
};

const surface = "#161616";
const hairline = "#262626";
const outline = "#737373";
const ink = "#ededed";
const muted = "#9c9c9c";
const mint = "#a7e7cc";
const rose = "#f2b8c9";
const noteMuted = "#534853";

export function toggleBullet(ctx: RenderContext, editor: TextareaRenderable) {
  const marker = "• ";
  const { row, col } = editor.logicalCursor;
  const markWidth = editor.editBuffer.measureText(marker);
  // The full text, because the name of a link can start with the same characters.
  const hasMarker = noteText(editor).split("\n")[row].startsWith(marker);
  // A toolbar action changes the line prefix without replacing selected text.
  ctx.clearSelection();
  editor.clearSelection();
  if (hasMarker) {
    editor.editBuffer.deleteRange(row, 0, row, markWidth);
  } else {
    editor.setCursor(row, 0);
    editor.insertText(marker);
  }
  editor.setCursor(row, hasMarker ? Math.max(0, col - markWidth) : col + markWidth);
  editor.focus();
}

class FormOverlay extends BoxRenderable {
  override destroy(): void {
    for (const child of this.getChildren()) child.destroyRecursively();
    super.destroy();
  }
}

export function form(
  ctx: RenderContext,
  data: FormData,
  save: (result: FormData, saveCopy: boolean) => string | { conflict: string } | void,
  cancel: () => void,
  browse: (path: string) => Promise<string | null>,
  shrink?: (draft: FormData) => void,
  retained?: TextareaRenderable,
  clipboard?: NoteClipboard,
  openLink?: (url: string, report: (message: string) => void) => void,
): BoxRenderable {
  const isNote = data.kind === "note";
  let color = paper[data.color ?? 0] ? (data.color ?? 0) : 0;
  let folderColor = data.folderColor ?? null;
  let conflict = isNote ? data.conflict : undefined;
  const overlay = new FormOverlay(ctx, {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000,
    alignItems: "center", justifyContent: "center", paddingY: 1,
    backgroundColor: RGBA.fromInts(16, 16, 16, 168),
    onMouse: (event) => event.stopPropagation(),
  });
  const panel = new BoxRenderable(ctx, {
    width: "94%", maxWidth: data.kind === "clipboard" ? 52 : 76, maxHeight: "100%",
    height: isNote ? "100%" : "auto",
    ...(isNote ? {} : { border: true, borderColor: outline }),
    backgroundColor: isNote ? paper[color].color : surface,
    paddingX: 2, paddingY: Number(isNote || data.kind === "confirm"),
    flexDirection: "column", overflow: "hidden",
  });
  overlay.add(panel);

  function text(parent: BoxRenderable, content: string, options: TextOptions = {}) {
    const node = new TextRenderable(ctx, {
      content, fg: ink, height: 1, flexShrink: 0, selectable: false, ...options,
    });
    parent.add(node);
    return node;
  }

  const title = text(panel, data.title, {
    attributes: TextAttributes.BOLD, marginBottom: 1, truncate: true, fg: isNote ? paperInk : ink,
  });
  const feedback = new TextRenderable(ctx, {
    content: conflict ?? "", fg: isNote ? "#74152d" : rose, height: 2, flexShrink: 0, wrapMode: "word", selectable: false,
  });
  const controls: Renderable[] = [];
  let path: InputRenderable | undefined;
  let name: InputRenderable | undefined;
  let editor: TextareaRenderable | undefined;
  let picking = false;
  let fitFolder: (() => void) | undefined;

  function readDraft() {
    if (!editor) return { ...data };
    return { ...data, body: noteText(editor), color, cursor: noteCaret(editor), conflict };
  }

  function submit(saveCopy = false) {
    if (picking) return;
    const result = readDraft();
    if (path && name) {
      result.path = cleanPath(path.value);
      result.name = name.value.trim();
      result.folderColor = folderColor;
      if (!result.path) {
        feedback.content = "Enter a folder path or choose Browse.";
        path.focus();
        return;
      }
    }
    const error = save(result, saveCopy);
    if (overlay.isDestroyed) return;
    if (typeof error === "object") {
      conflict = error.conflict;
      feedback.content = conflict;
    } else {
      feedback.content = error || "";
    }
  }

  function keys(key: KeyEvent, activate?: () => void, activateOnSpace = false) {
    const consume = () => {
      key.preventDefault();
      key.stopPropagation();
    };
    if (key.name === "escape") {
      consume();
      cancel();
    } else if (key.ctrl && !key.shift && key.name === "e" && editor && shrink) {
      consume();
      shrink(readDraft());
    } else if (key.ctrl && key.name === "g" && editor && conflict) {
      consume();
      submit(true);
    } else if (key.ctrl && key.name === "s") {
      consume();
      submit();
    } else if (key.name === "tab") {
      consume();
      const step = key.shift ? -1 : 1;
      const open = controls.filter(control => control.visible);
      open[(open.indexOf(ctx.currentFocusedRenderable!) + step + open.length) % open.length]?.focus();
    } else if (activate && !key.ctrl && !key.meta
      && (key.name === "return" || (activateOnSpace && key.name === "space"))) {
      consume();
      activate();
    }
  }

  function button(
    parent: BoxRenderable, label: string, layout: Pick<BoxOptions, "width" | "flexGrow">, action: () => void,
    fill?: string, appearance?: "swatch" | "quiet" | "save",
  ) {
    let hovered = false;
    let pressed = false;
    function inside(event: MouseEvent) {
      return event.x >= box.screenX && event.x < box.screenX + box.width
        && event.y >= box.screenY && event.y < box.screenY + box.height;
    }
    const box = new BoxRenderable(ctx, {
      ...layout, height: 3, flexShrink: 0, focusable: true,
      ...(appearance ? {} : { border: true, borderColor: fill ?? hairline, focusedBorderColor: fill ? surface : mint }),
      backgroundColor: fill ?? hairline, justifyContent: "center",
      onKeyDown: (key) => keys(key, action, true),
      onMouseDown(event) {
        if (event.button !== 0) return;
        if (editor) event.preventDefault();
        pressed = true;
        box.focus();
      },
      onMouseUp(event) {
        if (event.button !== 0) return;
        const activate = pressed && inside(event);
        pressed = false;
        if (activate) {
          action();
          if (appearance === "swatch") editor?.focus();
        }
      },
      onMouseOver() { hovered = true; paint(); },
      onMouseOut(event) {
        // Crossing the caption's edge also fires mouseout inside the button.
        if (inside(event)) return;
        hovered = false;
        pressed = false;
        paint();
      },
    });
    const caption = text(box, label, { fg: fill ? surface : ink, textAlign: "center" });
    function paint() {
      const active = hovered || box.focused;
      if (appearance) {
        box.backgroundColor = appearance === "quiet" ? "transparent"
          : appearance === "swatch" ? paperShade(fill!, active) : active ? "#413740" : paperInk;
        caption.fg = appearance === "save" ? ink : paperInk;
        caption.attributes = (active ? TextAttributes.UNDERLINE : 0)
          | ((appearance === "save" || box.focused) ? TextAttributes.BOLD : 0);
        return;
      }
      box.backgroundColor = fill ?? (active ? "#343434" : hairline);
      box.borderColor = fill ?? (hovered ? muted : hairline);
    }
    box.on("focused", paint);
    box.on("blurred", paint);
    if (appearance) paint();
    parent.add(box);
    controls.push(box);
    return caption;
  }

  function row(options: BoxOptions = {}) {
    const box = new BoxRenderable(ctx, { flexDirection: "row", height: 3, gap: 1, ...options });
    panel.add(box);
    return box;
  }

  const fieldStyle = {
    backgroundColor: "#1c1c1c", textColor: ink, focusedBackgroundColor: "#202522",
    focusedTextColor: ink, placeholderColor: muted, cursorColor: mint,
  };

  function field(parent: BoxRenderable, input: InputRenderable | TextareaRenderable, layout: BoxOptions) {
    const frame = new BoxRenderable(ctx, {
      border: true, borderColor: outline, backgroundColor: fieldStyle.backgroundColor,
      paddingX: 1, ...layout,
    });
    frame.add(input);
    input.on("focused", () => {
      frame.borderColor = mint;
      frame.backgroundColor = fieldStyle.focusedBackgroundColor;
    });
    input.on("blurred", () => {
      frame.borderColor = outline;
      frame.backgroundColor = fieldStyle.backgroundColor;
    });
    input.onMouseDown = (event) => {
      if (event.button === 0) input.focus();
    };
    frame.onMouseDown = (event) => {
      if (event.button === 0) input.focus();
    };
    parent.add(frame);
    controls.push(input);
  }

  function cleanPath(value: string) {
    return value.trim().replace(/^(["'])(.*)\1$/, "$2");
  }

  function colorPicker() {
    const choices = [null, ...Object.keys(folderPaint)];
    const box = new BoxRenderable(ctx, {
      flexDirection: "row", height: 1, flexShrink: 0, focusable: true,
      onKeyDown(key) {
        const step = key.name === "left" ? -1 : key.name === "right" ? 1 : 0;
        if (!step || key.ctrl || key.meta) return keys(key, submit);
        key.preventDefault();
        key.stopPropagation();
        folderColor = choices[(choices.indexOf(folderColor) + step + choices.length) % choices.length];
        paint();
      },
    });
    const label = text(box, "Color ", { width: 6 });
    const swatches = choices.map(choice => text(box, "", {
      width: 3, bg: choice ? folderPaint[choice] : hairline, fg: ink, attributes: TextAttributes.BOLD,
      onMouseDown(event) {
        if (event.button !== 0) return;
        folderColor = choice;
        box.focus();
        paint();
      },
    }));
    const chosen = text(box, "", { flexGrow: 1, flexShrink: 1, minWidth: 0, truncate: true, marginLeft: 1 });
    function paint() {
      // Closing the form blurs the row after its parts are gone.
      if (label.isDestroyed) return;
      const wide = ctx.width >= 48;
      label.fg = chosen.fg = box.focused ? mint : muted;
      swatches.forEach((swatch, i) => {
        swatch.width = wide ? 3 : 2;
        swatch.content = (choices[i] === folderColor ? " ✓" : "  ") + (wide ? " " : "");
      });
      chosen.content = (folderColor ? folderColor[0].toUpperCase() + folderColor.slice(1) : "None")
        + (box.focused && wide ? "  ← →" : "");
    }
    box.on("focused", paint);
    box.on("blurred", paint);
    box.onSizeChange = paint;
    paint();
    panel.add(box);
    controls.push(box);
    return box;
  }

  function folderForm() {
    text(panel, "Folder path", { fg: muted });
    const pathRow = row();
    const pathInput = new InputRenderable(ctx, {
      ...fieldStyle, value: data.path ?? "", placeholder: "Paste a folder path",
      maxLength: 32767, onKeyDown: (key) => keys(key, submit),
    });
    path = pathInput;
    field(pathRow, pathInput, { flexGrow: 1, flexShrink: 1, minWidth: 0 });
    const browseLabel = button(pathRow, "Browse", { width: 12 }, () => { void pickFolder(); });
    const nameLabel = text(panel, "Label (optional)", { fg: muted, marginTop: 1 });
    const nameInput = new InputRenderable(ctx, {
      ...fieldStyle, value: data.name ?? "", maxLength: Number.MAX_SAFE_INTEGER,
      onKeyDown: (key) => keys(key, submit),
    });
    name = nameInput;
    field(panel, nameInput, { height: 3 });
    const colorRow = colorPicker();
    // Give up the gaps before the color row, then the row itself, so Save stays in view.
    fitFolder = () => {
      const rows = ctx.height;
      nameLabel.marginTop = Number(rows >= 21);
      colorRow.marginTop = Number(rows >= 22);
      title.marginBottom = Number(rows >= 20);
      colorRow.visible = rows >= 19;
    };
    fitFolder();

    async function pickFolder() {
      if (picking) return;
      picking = true;
      browseLabel.content = "Opening…";
      feedback.content = "";
      try {
        const selected = await browse(cleanPath(pathInput.value));
        if (!overlay.isDestroyed && selected !== null) {
          pathInput.value = selected;
          nameInput.focus();
        }
      } catch {
        if (!overlay.isDestroyed) feedback.content = "Could not open Browse. Paste the folder path instead.";
      } finally {
        picking = false;
        if (!overlay.isDestroyed) browseLabel.content = "Browse";
      }
    }
  }

  if (data.kind === "clipboard" && data.clipboardOptions) {
    const options = data.clipboardOptions;
    for (const [key, title] of [["copy", "Copy on highlight"], ["paste", "Paste on right-click"]] as const) {
      const label = () => title + (options[key] ? "   On" : "   Off");
      const toggle = button(row(), label(), { flexGrow: 1 }, () => {
        options[key] = !options[key];
        toggle.content = label();
      });
    }
    panel.add(feedback);
  } else if (data.kind === "folder") {
    folderForm();
  } else if (isNote) {
    const slot = new BoxRenderable(ctx, { flexGrow: 1, flexShrink: 1, minHeight: 3 });
    panel.add(slot);
    const noteEditor = retained ?? new TextareaRenderable(ctx, {
      backgroundColor: paper[color].color, focusedBackgroundColor: paper[color].color,
      textColor: paperInk, focusedTextColor: paperInk, placeholderColor: noteMuted, cursorColor: paperInk,
      selectionBg: paperInk, selectionFg: ink,
      initialValue: data.body ?? "", placeholder: "Write a note…",
      position: "absolute", wrapMode: "word",
    });
    editor = noteEditor;
    if (!retained) bindNoteFormatting(ctx, noteEditor);
    noteEditor.parent?.remove(noteEditor);
    noteEditor.left = noteEditor.top = 0;
    noteEditor.width = noteEditor.height = "100%";
    bindClipboardFeedback(noteEditor, message => {
      if (!feedback.plainText || feedback.plainText.startsWith("Clipboard ")) feedback.content = message;
    });
    noteEditor.onKeyDown = key => {
      keys(key);
      copyKeyboardHighlight(clipboard, key, noteEditor);
    };
    noteEditor.onMouseDown = event => {
      if (event.button === 0) noteEditor.focus();
      rightClickPaste(clipboard, event, noteEditor);
    };
    followLinks(noteEditor, () => editorLinks(noteEditor),
      url => openLink?.(url, message => { feedback.content = message; }));
    slot.add(noteEditor);
    controls.push(noteEditor);
    panel.add(feedback);
    const palette = row();
    const captions = paper.map(({ color: tint }, index) => {
      return button(palette, swatchName(index), { width: 0, flexGrow: 1 }, () => {
        color = index;
        panel.backgroundColor = tint;
        noteEditor.backgroundColor = tint;
        noteEditor.focusedBackgroundColor = tint;
        captions.forEach((caption, i) => { caption.content = swatchName(i); });
      }, tint, "swatch");
    });
    function swatchName(index: number) {
      return (index === color ? "✓ " : "") + paper[index].name;
    }
  } else {
    const message = data.message ?? "Remove this item?";
    // Give the consequences their own space regardless of the favorite label's length.
    if (data.name !== undefined) {
      const favorite = data.name.replace(/\r\n|\r|\n/g, " ");
      text(panel, favorite, { truncate: true });
      text(panel, "Notes move to Global.", { fg: muted, marginTop: 1 });
      text(panel, "Files stay on disk.", { fg: muted });
    } else {
      text(panel, message, { fg: muted, height: 4, wrapMode: "word" });
    }
  }

  if (!isNote) panel.add(feedback);
  const actions = row({ justifyContent: "flex-end", alignItems: "center", marginTop: Number(isNote) });
  if (isNote) {
    button(actions, "• Bullet", { width: 8 }, () => { if (editor) toggleBullet(ctx, editor); }, undefined, "quiet");
    if (shrink) button(actions, "Shrink", { width: 9 }, () => shrink(readDraft()), undefined, "quiet");
    actions.add(new BoxRenderable(ctx, { flexGrow: 1 }));
  } else {
    const hint = new BoxRenderable(ctx, {
      flexDirection: "row", height: 1, gap: 1, flexGrow: 1, flexShrink: 1, minWidth: 0, overflow: "hidden",
    });
    actions.add(hint);
    text(hint, "Tab", { attributes: TextAttributes.BOLD });
    text(hint, "to move", { fg: muted });
  }
  button(actions, data.answers?.[1] ?? "Cancel Esc", { width: 14 }, cancel, undefined, isNote ? "quiet" : undefined);
  const removing = data.kind === "confirm" && !data.answers;
  const primaryAction = data.answers?.[0] ?? (removing ? "Remove Ctrl+S" : isNote ? "✓ Save Ctrl+S" : "Save Ctrl+S");
  button(actions, primaryAction, { width: 17 }, submit, removing ? rose : mint, isNote ? "save" : undefined);

  let started = false;
  let previousFocus: Renderable | null = null;
  function focusFirst() {
    if (started || overlay.isDestroyed || !overlay.parent) return;
    started = true;
    previousFocus = ctx.currentFocusedRenderable;
    if (!retained) ctx.clearSelection();
    controls[0].focus();
    if (!retained && editor && data.cursor !== undefined) setNoteCaret(editor, data.cursor);
  }
  // The caller attaches the overlay. The size hook also covers deferred mounting.
  overlay.onSizeChange = () => {
    fitFolder?.();
    queueMicrotask(focusFirst);
  };
  queueMicrotask(focusFirst);
  overlay.on("destroyed", () => queueMicrotask(() => {
    if (!ctx.currentFocusedRenderable && previousFocus?.parent && !previousFocus.isDestroyed) {
      previousFocus.focus();
    }
  }));
  return overlay;
}
