import {
  BoxRenderable,
  InputRenderable,
  RGBA,
  TextareaRenderable,
  TextAttributes,
  TextRenderable,
  type BoxOptions,
  type KeyEvent,
  type Renderable,
  type RenderContext,
  type TextOptions,
} from "@opentui/core";

export type FormData = {
  kind: "folder" | "note" | "confirm";
  title: string;
  path?: string;
  name?: string;
  body?: string;
  color?: number;
  message?: string;
};

const surface = "#161616";
const hairline = "#262626";
const outline = "#737373";
const ink = "#ededed";
const muted = "#9c9c9c";
const mint = "#a7e7cc";
const rose = "#f2b8c9";
const swatches = [
  { name: "Butter", color: "#f3df95" },
  { name: "Mint", color: mint },
  { name: "Pink", color: rose },
  { name: "Lilac", color: "#cabcf0" },
];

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
): BoxRenderable {
  const notePadding = (height: number) => height < 22 ? 0 : 1;
  const overlay = new FormOverlay(ctx, {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000,
    alignItems: "center", justifyContent: "center", paddingY: 1,
    backgroundColor: RGBA.fromInts(16, 16, 16, 168),
    onMouse: (event) => event.stopPropagation(),
  });
  const panel = new BoxRenderable(ctx, {
    width: "94%", maxWidth: 76, maxHeight: "100%",
    height: data.kind === "note" ? "100%" : "auto",
    border: true, borderColor: outline, backgroundColor: surface,
    paddingX: 2, paddingY: data.kind === "note" ? notePadding(ctx.height) : Number(data.kind === "confirm"),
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

  text(panel, data.title, {
    attributes: TextAttributes.BOLD, marginBottom: 1, truncate: true,
  });
  const feedback = new TextRenderable(ctx, {
    content: "", fg: rose, height: 2, flexShrink: 0, wrapMode: "word", selectable: false,
  });
  const controls: Renderable[] = [];
  let path: InputRenderable | undefined;
  let name: InputRenderable | undefined;
  let editor: TextareaRenderable | undefined;
  let color = swatches[data.color ?? 0] ? (data.color ?? 0) : 0;
  let picking = false;
  let conflict = false;

  function submit(saveCopy = false) {
    if (picking) return;
    const result = { ...data };
    if (path && name) {
      result.path = cleanPath(path.value);
      result.name = name.value.trim();
      if (!result.path) {
        feedback.content = "Enter a folder path or choose Browse.";
        path.focus();
        return;
      }
    }
    if (editor) {
      result.body = editor.plainText;
      result.color = color;
    }
    const error = save(result, saveCopy);
    if (overlay.isDestroyed) return;
    if (typeof error === "object") {
      conflict = true;
      feedback.content = error.conflict;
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
    } else if (key.ctrl && key.name === "g" && editor && conflict) {
      consume();
      submit(true);
    } else if (key.ctrl && key.name === "s") {
      consume();
      submit();
    } else if (key.name === "tab") {
      consume();
      const index = controls.indexOf(ctx.currentFocusedRenderable!);
      const step = key.shift ? -1 : 1;
      controls[(index + step + controls.length) % controls.length]?.focus();
    } else if (activate && !key.ctrl && !key.meta
      && (key.name === "return" || (activateOnSpace && key.name === "space"))) {
      consume();
      activate();
    }
  }

  function button(
    parent: BoxRenderable, label: string, layout: Pick<BoxOptions, "width" | "flexGrow">, action: () => void,
    fill?: string,
  ) {
    let hovered = false;
    let pressed = false;
    const box = new BoxRenderable(ctx, {
      ...layout, height: 3, flexShrink: 0, focusable: true, border: true,
      borderColor: fill ?? hairline, focusedBorderColor: fill ? surface : mint,
      backgroundColor: fill ?? hairline, justifyContent: "center",
      onKeyDown: (key) => keys(key, action, true),
      onMouseDown(event) {
        if (event.button !== 0) return;
        pressed = true;
        box.focus();
      },
      onMouseUp(event) {
        if (event.button !== 0) return;
        const activate = pressed && event.x >= box.screenX && event.x < box.screenX + box.width
          && event.y >= box.screenY && event.y < box.screenY + box.height;
        pressed = false;
        if (activate) action();
      },
      onMouseOver() { hovered = true; paint(); },
      onMouseOut() { hovered = false; pressed = false; paint(); },
    });
    const caption = text(box, label, { fg: fill ? surface : ink, textAlign: "center" });
    function paint() {
      box.backgroundColor = fill ?? (hovered || box.focused ? "#343434" : hairline);
      box.borderColor = fill ?? (hovered ? muted : hairline);
    }
    box.on("focused", paint);
    box.on("blurred", paint);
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
    text(panel, "Label (optional)", { fg: muted, marginTop: 1 });
    const nameInput = new InputRenderable(ctx, {
      ...fieldStyle, value: data.name ?? "", maxLength: Number.MAX_SAFE_INTEGER,
      onKeyDown: (key) => keys(key, submit),
    });
    name = nameInput;
    field(panel, nameInput, { height: 3 });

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

  if (data.kind === "folder") {
    folderForm();
  } else if (data.kind === "note") {
    editor = new TextareaRenderable(ctx, {
      ...fieldStyle, initialValue: data.body ?? "", placeholder: "Write a note…",
      flexGrow: 1, wrapMode: "word", onKeyDown: (key) => keys(key),
    });
    field(panel, editor, { flexGrow: 1, flexShrink: 1, minHeight: 3 });
    const palette = row({ marginTop: 1 });
    const captions = swatches.map((swatch, index) => {
      return button(palette, swatchName(index), { width: 0, flexGrow: 1 }, () => {
        color = index;
        captions.forEach((caption, i) => { caption.content = swatchName(i); });
      }, swatch.color);
    });
    function swatchName(index: number) {
      return (index === color ? "* " : "") + swatches[index].name;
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

  panel.add(feedback);
  const actions = row({ justifyContent: "flex-end", alignItems: "center" });
  text(actions, "Tab to move", { fg: muted, flexGrow: 1 });
  button(actions, "Cancel Esc", { width: 14 }, cancel);
  const removing = data.kind === "confirm";
  button(actions, removing ? "Remove Ctrl+S" : "Save Ctrl+S", { width: 17 }, submit, removing ? rose : mint);

  let started = false;
  let previousFocus: Renderable | null = null;
  function focusFirst() {
    if (started || overlay.isDestroyed || !overlay.parent) return;
    started = true;
    previousFocus = ctx.currentFocusedRenderable;
    ctx.clearSelection();
    controls[0].focus();
  }
  // The caller attaches the overlay. The size hook also covers deferred mounting.
  overlay.onSizeChange = () => {
    if (data.kind === "note") panel.paddingY = notePadding(overlay.height);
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
