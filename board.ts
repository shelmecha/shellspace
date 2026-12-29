import {
  BoxRenderable,
  TextareaRenderable,
  TextAttributes,
  TextRenderable,
  type RGBA,
  type MouseEvent,
  type RenderContext,
} from "@opentui/core";
import { folderPaint, paper, paperInk, paperShade } from "./paper";
import { bindNoteFormatting, styledNote } from "./formatting";
import { shortNote } from "./herdr/mods/shellspace/links.js";
import { editorLinks, followLinks, setNoteCaret } from "./note-links";
import { bindClipboardFeedback, copyHighlight, copyKeyboardHighlight, rightClickPaste, type NoteClipboard } from "./note-clipboard";

export type BoardState = {
  folders: { id: number; name: string; path: string; color?: string | null }[];
  projectsWithNotes?: ReadonlySet<number>;
  notes: { id: number; body: string; color: number; pinned?: number; width?: number | null; height?: number | null }[];
  folderId: number | null;
  noteId: number | null;
  focus: "folders" | "notes";
  message: string;
  /** A mouse drag is running. A redraw ends it. */
  busy?: boolean;
};

export type InlineNote = {
  id: number;
  body: string;
  color: number;
  cursor?: number;
  point?: { x: number; y: number };
  dragStart?: { x: number; y: number };
  anchor?: number | null;
  error?: string;
  editor?: TextareaRenderable;
  setError?: (message: string) => void;
  setTint?: (index: number) => void;
};

const palette = {
  canvas: "#0a0a0a",
  text: "#ededed",
  muted: "#9c9c9c",
  focus: "#a7e7cc",
  feedback: "#f2b8c9",
  line: "#262626",
  button: "#202020",
  selected: "#252525",
};

function divider(width: number): number {
  return Math.min(30, Math.max(23, Math.floor(width / 4)));
}

/** The width is the full terminal width, including the folder pane. */
export function columns(width: number): number {
  const available = width - divider(width) - 3;
  return Math.max(1, Math.min(3, Math.floor((available + 2) / 25)));
}

type Note = BoardState["notes"][number];
type Size = { width: number; height: number };
type Card = Size & { note: Note; left: number; top: number };
type Row = { cards: Card[]; height: number };

const minCardWidth = 6;
const minCardHeight = 3;
const selectedBadge = " * Selected ";
const pinnedBadge = "Pinned";
const folderActions = [["O Launch PowerShell", "o"], ["E Edit", "e"], ["R Remove", "r"]];

function boardGeometry(state: BoardState, width: number, height: number) {
  const count = columns(width);
  // Put spare cells in the sidebar so the default cards have equal widths.
  const spare = (width - divider(width) - 3 - 2 * (count - 1)) % count;
  const split = divider(width) + spare;
  const boardX = split + 2;
  const boardWidth = width - boardX - 1;
  const footerRows = width < 78 ? 2 : 1;
  const footerY = height - footerRows;
  const footerGap = footerRows === 2 ? 2 : 1 + Math.min(3, Math.floor((width - 78) / 5));
  const folderActionsEnd = 1 + folderActions.reduce((length, [title]) => length + title.length, 0)
    + (folderActions.length - 1) * footerGap;
  const total = state.notes.length;
  const pagerInFooter = footerRows === 2 && `${total}–${total} / ${total}`.length <= width - folderActionsEnd - 3;
  const folder = state.folders.find(({ id }) => id === state.folderId);
  const status = state.message || folder?.path || "";
  const statusRows = status ? Math.min(2, lineCount(status)) : 0;
  const bodyEnd = footerY - 1 - statusRows;
  const boardTitle = folder?.name ?? "Global board";
  const titleRows = Math.min(2, lineCount(boardTitle));
  const gridY = 4 + titleRows;
  return { split, boardX, boardWidth, footerRows, footerY, footerGap, pagerInFooter, folder, status, statusRows,
    bodyEnd, boardTitle, titleRows, gridY, available: bodyEnd - gridY,
    defaultWidth: (boardWidth - 2 * (count - 1)) / count,
    defaultHeight: height < 24 ? 5 : 6 };
}

function lineCount(text: string): number {
  return text.split(/\r\n|\r|\n/).length;
}

function clampSize(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cardRows(notes: Note[], geometry: ReturnType<typeof boardGeometry>, preview?: Size & { id: number }) {
  const { boardWidth, defaultWidth, defaultHeight, available } = geometry;
  const rows: Row[] = [];
  let row: Row = { cards: [], height: 0 };
  let nextX = 0;
  for (const note of notes) {
    const size = preview?.id === note.id ? preview : note;
    const width = clampSize(size.width ?? defaultWidth, minCardWidth, boardWidth);
    const height = clampSize(size.height ?? defaultHeight, minCardHeight, available);
    if (nextX + width > boardWidth) {
      rows.push(row);
      row = { cards: [], height: 0 };
      nextX = 0;
    }
    row.cards.push({ note, left: nextX, top: 0, width, height });
    row.height = Math.max(row.height, height);
    nextX += width + 2;
  }
  if (row.cards.length) rows.push(row);

  const overflow = rows.reduce((total, row) => total + row.height + 1, -1) > available;
  const capacity = available - Number(overflow && !geometry.pagerInFooter);
  // Leave the paging indicator visible even when one card fills the viewport.
  for (const row of rows) {
    row.height = Math.min(row.height, capacity);
    for (const card of row.cards) card.height = Math.min(card.height, capacity);
  }
  return { rows, overflow, capacity };
}

export function verticalTarget(state: BoardState, width: number, height: number, direction: number): number | null {
  if (!state.notes.length) return null;
  if (width < 60 || height < 20) return state.noteId ?? state.notes[0].id;
  const { rows } = cardRows(state.notes, boardGeometry(state, width, height));
  const index = rows.findIndex(row => row.cards.some(card => card.note.id === state.noteId));
  if (index < 0) return state.notes[0].id;
  const row = rows[index];
  const current = row.cards.find(card => card.note.id === state.noteId)!;
  const adjacent = rows[index + Math.sign(direction)];
  if (!adjacent) return direction < 0 ? state.notes[0].id : state.notes.at(-1)!.id;
  const center = current.left + current.width / 2;
  const distance = (card: Card) => Math.abs(card.left + card.width / 2 - center);
  return adjacent.cards.reduce((best, card) => distance(card) < distance(best) ? card : best).note.id;
}

function visibleCards(rows: Row[], capacity: number, selectedId: number | null) {
  const selectedRow = rows.findIndex(row => row.cards.some(card => card.note.id === selectedId));
  let firstRow = 0;
  let used = 0;
  for (let i = 0; i <= selectedRow; i++) {
    used += rows[i].height + 1;
    while (used > capacity + 1) used -= rows[firstRow++].height + 1;
  }
  const cards: Card[] = [];
  let top = 0;
  for (let i = firstRow; i < rows.length && top + rows[i].height <= capacity; i++) {
    cards.push(...rows[i].cards.map(card => ({ ...card, top })));
    top += rows[i].height + 1;
  }
  const first = rows.slice(0, firstRow).reduce((total, row) => total + row.cards.length, 0);
  return { cards, first };
}

export function board(
  ctx: RenderContext,
  state: BoardState,
  act: (action: string, id?: number, width?: number, height?: number, dragStart?: InlineNote["dragStart"]) => void,
  inline?: InlineNote,
  clipboard?: NoteClipboard,
  openLink?: (url: string) => void,
): BoxRenderable {
  const { width, height } = ctx;
  state.busy = false;
  let inlineWidth = 0;
  const root = new BoxRenderable(ctx, {
    width, height, backgroundColor: palette.canvas, overflow: "hidden",
    onMouseDown(event) {
      if (inline && event.button === 0 && !state.busy) act("blur");
    },
    onMouseScroll(event) {
      if (state.busy) return;
      const direction = event.scroll?.direction;
      if (direction === "up" || direction === "down") act(direction);
    },
  });

  function label(
    parent: BoxRenderable, content: string, x: number, y: number, w: number,
    fg = palette.text, options: { height?: number; bold?: boolean; wrap?: boolean; bg?: string | RGBA } = {},
  ) {
    if (w < 1) return;
    const text = new TextRenderable(ctx, {
      content, position: "absolute", left: x, top: y, width: w,
      height: options.height ?? 1, overflow: "hidden", fg, bg: options.bg,
      attributes: options.bold ? TextAttributes.BOLD : 0,
      selectable: false, wrapMode: options.wrap ? "word" : "none",
      truncate: !options.wrap,
    });
    parent.add(text);
    return text;
  }

  /** The key stands out from the action after it. */
  function hint(parent: BoxRenderable, title: string, x: number, y: number, key = palette.text, fg = palette.muted) {
    const keyWidth = title.indexOf(" ");
    label(parent, title.slice(0, keyWidth), x, y, keyWidth, key, { bold: true });
    label(parent, title.slice(keyWidth + 1), x + keyWidth + 1, y, title.length - keyWidth - 1, fg);
  }

  function click(action: string, id?: number) {
    return (event: MouseEvent) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      if (id === undefined) act(action);
      else act(action, id);
    };
  }

  function button(
    title: string, x: number, y: number, action: string, enabled = true, primary = false,
  ) {
    const padding = primary ? 1 : 0;
    const w = title.length + 2 * padding;
    const control = new BoxRenderable(ctx, {
      position: "absolute", left: x, top: y, width: w, height: 1,
      backgroundColor: primary ? palette.button : palette.canvas,
      onMouseDown: enabled ? click(action) : undefined,
    });
    const fg = enabled ? (primary ? palette.text : palette.muted) : "#646464";
    if (primary || !title.includes(" ")) {
      label(control, title, padding, 0, title.length, fg);
    } else {
      hint(control, title, 0, 0, enabled ? palette.text : "#969696", fg);
    }
    root.add(control);
    return w;
  }

  function rule(x: number, y: number, w: number, h: number) {
    root.add(new BoxRenderable(ctx, {
      position: "absolute", left: x, top: y, width: w, height: h,
      border: w === 1 ? ["left"] : ["top"], borderColor: palette.line,
      shouldFill: false,
    }));
  }

  label(root, "Shellspace", 1, 0, width - 2, palette.text, { bold: true });
  if (width < 60 || height < 20) {
    if (inline?.editor && !inline.editor.isDestroyed) {
      inline.editor.blur();
      inline.editor.visible = false;
      root.add(inline.editor);
    }
    label(root, "Resize terminal to at least 60 × 20", 1, 2, width - 2, palette.muted);
    return root;
  }
  const geometry = boardGeometry(state, width, height);
  const { split, boardX, boardWidth, footerRows, footerY, footerGap, pagerInFooter, folder, status, statusRows,
    bodyEnd, boardTitle, titleRows, gridY, available } = geometry;
  const hasNote = state.notes.some(({ id }) => id === state.noteId);
  const folderFocus = state.focus === "folders";
  const enter = folderFocus ? folder && "Enter Launch" : hasNote && "Enter Edit note";
  // Words, because small key symbols are hard to read or missing in many fonts.
  const navigation = ["Tab Switch pane", "Arrows Move", ...(width < 80 ? [] : ["Shift+Arrows Reorder"])];
  const actionWidth = "Enter Edit note".length;
  const actionX = width - actionWidth - 1;
  if (inline) {
    const editing = label(root, inline.error || "Editing note", 13, 0, width - 14,
      inline.error ? palette.feedback : palette.muted)!;
    inline.setError = message => {
      inline.error = message;
      editing.content = message || "Editing note";
      editing.fg = message ? palette.feedback : palette.muted;
    };
  } else {
    let x = actionX - navigation.join("  ").length - 2;
    for (const title of navigation) {
      hint(root, title, x, 0);
      x += title.length + 2;
    }
    if (enter) hint(root, enter, actionX, 0);
  }
  rule(1, 1, width - 2, 1);
  rule(split, 2, 1, bodyEnd - 2);
  rule(1, footerY - 1, width - 2, 1);
  if (statusRows) {
    label(root, status, 1, bodyEnd, width - 2, state.message ? palette.feedback : palette.muted,
      { height: statusRows });
  }

  label(root, "Favorites", 1, 3, 9,
    folderFocus ? palette.focus : palette.muted, { bold: folderFocus });
  const folderButton = split < 24 ? "+ Folder" : "+ Folder F";
  button(folderButton, split - folderButton.length - 3, 3, "f", true, true);
  label(root, boardTitle, boardX, 3, boardWidth - 13,
    folderFocus ? palette.muted : palette.focus,
    { height: titleRows, bold: !folderFocus });
  button("+ Note  N", width - 12, 3, "n", true, true);
  if (clipboard && !inline) button("F6 Clipboard", width - 13, 2, "f6");

  const folderRows: { id: number; row: BoxRenderable; target(on: boolean): void }[] = [];
  function folderRow(name: string, id: number, y: number, rows: number, selected: boolean, color?: string | null) {
    const active = selected && folderFocus;
    const fill = selected ? (active ? palette.selected : "#171717") : palette.canvas;
    const ink = active ? palette.text : palette.muted;
    const row = new BoxRenderable(ctx, {
      position: "absolute", left: 1, top: y, width: split - 2, height: rows,
      overflow: "hidden",
      backgroundColor: fill,
      onMouseDown: click("folder", id),
    });
    label(row, active ? "›" : selected ? "·" : " ", 0, 0, 1, palette.text);
    const paint = color && folderPaint[color];
    if (paint) label(row, Array(rows).fill("▌").join("\n"), 1, 0, 1, paint, { height: rows });
    const title = label(row, name, 2, 0, split - 5, ink, { height: rows })!;
    if (state.projectsWithNotes?.has(id)) label(row, "•", split - 3, 0, 1, palette.focus);
    root.add(row);
    folderRows.push({ id, row, target(on) {
      row.backgroundColor = on ? palette.selected : fill;
      title.fg = on ? palette.focus : ink;
    } });
  }

  folderRow("Global board", 0, 5, 1, state.folderId === null);
  if (!state.folders.length) {
    label(root, "No favorites yet", 3, 7, split - 5, palette.muted);
    label(root, "F to add a folder", 3, 8, split - 5, palette.muted);
  } else {
    const items = state.folders.map(item => ({
      ...item, rows: Math.min(2, item.name.split(/\r\n|\r|\n/).length),
    }));
    const selected = items.findIndex(({ id }) => id === state.folderId);
    const firstY = 7;
    const available = bodyEnd - firstY;
    const overflow = items.reduce((total, item) => total + item.rows, 0) > available;
    const capacity = available - Number(overflow);
    let start = 0;
    let used = 0;
    for (let i = 0; i <= selected; i++) {
      used += items[i].rows;
      while (used > capacity) used -= items[start++].rows;
    }
    let y = firstY;
    let end = start;
    while (end < items.length && y + items[end].rows <= firstY + capacity) {
      const item = items[end];
      folderRow(item.name, item.id, y, item.rows, end === selected, item.color);
      y += item.rows;
      end++;
    }
    if (overflow) label(root, `${start + 1}–${end} / ${items.length}`, 3, bodyEnd - 1, split - 5, palette.muted);
  }

  if (!state.notes.length && state.projectsWithNotes?.size) {
    const count = state.projectsWithNotes.size;
    label(root, folder ? "No notes in this folder." : "No notes on Global.", boardX, gridY + 1, boardWidth);
    label(root, count === 1 ? "• 1 favorite has notes." : `• ${count} favorites have notes.`,
      boardX, gridY + 2, boardWidth, palette.muted);
    button("J Next favorite with notes", boardX, gridY + 4, "j", true, true);
    label(root, "Press N to add a note here.", boardX, gridY + 6, boardWidth, palette.muted);
  } else if (!state.notes.length) {
    label(root, "No notes yet", boardX, gridY + 1, boardWidth);
    label(root, "Press N to add a note.", boardX, gridY + 2, boardWidth, palette.muted);
  } else {
    const mounted = new Map<number, ReturnType<typeof mountCard>>();
    const pager = label(root, "", boardX, bodyEnd - 1, boardWidth, palette.muted)!;
    const dropBar = new BoxRenderable(ctx, {
      position: "absolute", width: 1, visible: false, shouldFill: false,
      border: ["left"], borderStyle: "heavy", borderColor: palette.text,
    });
    root.add(dropBar);

    // A dragged note goes into another folder, or beside a visible note of its own group.
    function dropAt(note: Note, x: number, y: number) {
      const inside = ({ row }: (typeof folderRows)[number]) =>
        x >= row.x && x < row.x + row.width && y >= row.y && y < row.y + row.height;
      const folder = folderRows.find(inside);
      if (folder) return folder.id === (state.folderId ?? 0) ? undefined : { folder };
      if (x <= split || y < gridY || y >= bodyEnd) return;
      const group = [...mounted.values()].filter(entry =>
        entry.card.visible && entry.note.id > 0 && !entry.note.pinned === !note.pinned);
      const tops = group.map(({ card }) => card.y);
      const top = Math.max(...tops.filter(value => value <= y), Math.min(...tops));
      const center = (card: BoxRenderable) => card.x + card.width / 2;
      const { card, note: anchor } = group.filter(({ card }) => card.y === top).reduce((best, entry) =>
        Math.abs(center(entry.card) - x) < Math.abs(center(best.card) - x) ? entry : best);
      const after = x >= center(card);
      const order = state.notes.map(({ id }) => id);
      const gap = order.indexOf(anchor.id) + Number(after) - order.indexOf(note.id);
      return gap === 0 || gap === 1 ? undefined : { card, anchor: anchor.id, after };
    }

    function showDrop(drop?: ReturnType<typeof dropAt>) {
      for (const entry of folderRows) entry.target(entry === drop?.folder);
      dropBar.visible = !!drop?.card;
      if (!drop?.card) return;
      dropBar.left = drop.after ? drop.card.x + drop.card.width : drop.card.x - 1;
      dropBar.top = drop.card.y;
      dropBar.height = drop.card.height;
    }

    function updateGrid(preview?: Size & { id: number }) {
      const { rows, capacity, overflow } = cardRows(state.notes, geometry, preview);
      let page = visibleCards(rows, capacity, preview?.id ?? state.noteId);
      if (!preview && inline?.anchor !== undefined) {
        const anchored = visibleCards(rows, capacity, inline.anchor);
        if (anchored.cards.some(({ note }) => note.id === inline.id)) page = anchored;
      }
      const { cards, first } = page;
      const visible = new Set(cards.map(({ note }) => note.id));
      for (const [id, entry] of mounted) {
        if (visible.has(id)) continue;
        // A neighbor's resize preview can temporarily page the draft out.
        if (inline?.id === id) {
          entry.card.visible = false;
          continue;
        }
        entry.card.destroyRecursively();
        mounted.delete(id);
      }
      for (const placement of cards) {
        const id = placement.note.id;
        const entry = mounted.get(id);
        if (entry) {
          entry.card.visible = true;
          entry.move(placement);
        }
        else mounted.set(id, mountCard(placement));
      }
      const range = overflow ? `${first + 1}–${first + cards.length} / ${state.notes.length}` : "";
      pager.left = pagerInFooter ? width - 1 - range.length : boardX;
      pager.top = pagerInFooter ? footerY : bodyEnd - 1;
      pager.width = pagerInFooter ? Math.max(1, range.length) : boardWidth;
      pager.content = range;
    }

    function mountCard(placement: Card) {
      const { note } = placement;
      const draft = inline?.id === note.id ? inline : undefined;
      let { color } = paper[draft?.color ?? note.color] ?? paper[0];
      const repaint: (() => void)[] = [];
      let pressed: InlineNote["dragStart"];
      let drag: (Size & { x: number; y: number }) | undefined;
      let moving = false;
      const card = new BoxRenderable(ctx, {
        position: "absolute", overflow: "hidden", backgroundColor: color,
        onMouseOver: hover,
        onMouseOut: hover,
        onMouseDown(event) {
          if (event.button !== 0 || state.busy) return;
          event.stopPropagation();
          event.preventDefault();
          drag = undefined;
          if (!atGrip(event)) {
            pressed = { x: event.x - card.x - 2, y: event.y - card.y - 1 };
            return;
          }
          // OpenTUI captures the pressed renderable on the first drag event. Until then the
          // release can land elsewhere, so the board must not wait for it.
          drag = { x: event.x, y: event.y, width: card.width, height: card.height };
          hover(event);
        },
        onMouseDrag(event) {
          if (event.button !== 0 || card.isDestroyed) return;
          // The top row moves the note. A one-cell slip there is still a click.
          if (pressed?.y === -1 && !draft && !state.busy) {
            const slip = Math.abs(event.x - card.x - 2 - pressed.x);
            if (event.y === card.y && slip < 2) return;
            pressed = undefined;
            moving = state.busy = true;
            card.opacity = 0.6;
            for (const entry of mounted.values()) entry.hover(event);
          }
          if (moving) {
            event.stopPropagation();
            showDrop(dropAt(note, event.x, event.y));
            return;
          }
          if (!drag) return;
          event.stopPropagation();
          state.busy = true;
          updateGrid({ id: note.id, ...dragSize(drag, event) });
        },
        onMouseUp(event) {
          if (event.button !== 0 || card.isDestroyed) return;
          if (moving) {
            event.stopPropagation();
            const drop = dropAt(note, event.x, event.y);
            moving = state.busy = false;
            card.opacity = 1;
            showDrop();
            hover(event);
            if (drop?.folder) act("move", note.id, drop.folder.id);
            else if (drop) act("place", note.id, drop.anchor, Number(drop.after));
            return;
          }
          if (pressed) {
            event.stopPropagation();
            const start = pressed;
            pressed = undefined;
            if (!draft && contains(event) && !atGrip(event))
              act("inline", note.id, event.x - card.x - 2, event.y - card.y - 1, start);
            return;
          }
          if (!drag) return;
          event.stopPropagation();
          const start = drag;
          const size = dragSize(start, event);
          // Reflow may add a pager and temporarily hide one row on a horizontal drag.
          if (size.height !== start.height) {
            size.height = Math.min(size.height, cardRows(state.notes, geometry, { id: note.id, ...size }).capacity);
          }
          drag = undefined;
          state.busy = false;
          hover(event);
          if (size.width === start.width && size.height === start.height) {
            updateGrid();
            return;
          }
          // A failed click-away save must leave no speculative layout behind.
          if (inline && !draft) updateGrid();
          // Keep an untouched stored axis when its display size was clamped.
          act("resize", note.id, size.width === start.width ? note.width ?? size.width : size.width,
            size.height === start.height ? note.height ?? size.height : size.height);
        },
      });

      function dragSize(start: NonNullable<typeof drag>, event: MouseEvent): Size {
        return {
          width: clampSize(start.width + event.x - start.x, minCardWidth, boardWidth),
          height: clampSize(start.height + event.y - start.y, minCardHeight, available),
        };
      }

      const marker = !draft && note.id === state.noteId && !folderFocus
        ? label(card, "*", 0, 0, 1, palette.text, { bold: true, bg: paperInk }) : undefined;
      const pin = !draft && note.pinned ? label(card, "", 0, 0, 1, paperInk) : undefined;
      const handle = draft ? undefined : label(card, "", 0, 0, 3, paperInk);
      function cardButton(parent: BoxRenderable, title: string, activate: () => void,
        options: {attributes?: number; fill?: string; tint?: number; top?: number} = {}) {
        let held = false;
        let selection: {start: number; end: number} | null | undefined;
        const inside = (event: MouseEvent) =>
          event.y === control.y && event.x >= control.x && event.x < control.x + control.width;
        const control = new BoxRenderable(ctx, {
          position: "absolute", top: options.top ?? 0, width: Bun.stringWidth(title), height: 1,
          backgroundColor: options.fill ?? paperShade(color),
          onMouseOver() { control.backgroundColor = paperShade(options.fill ?? color, true); },
          onMouseOut(event) {
            if (inside(event)) return;
            held = false;
            control.backgroundColor = options.fill ?? paperShade(color);
          },
          onMouseDown(event) {
            if (event.button !== 0 || state.busy) return;
            event.stopPropagation();
            event.preventDefault();
            held = true;
            selection = draft?.editor?.getSelection();
          },
          onMouseUp(event) {
            if (event.button !== 0 || !held) return;
            held = false;
            if (!inside(event)) return;
            event.stopPropagation();
            event.preventDefault();
            if (selection && draft?.editor && !draft.editor.getSelection()) {
              draft.editor.setSelection(selection.start, selection.end);
            }
            activate();
          },
        });
        const caption = label(control, title, 0, 0, Bun.stringWidth(title), paperInk)!;
        caption.attributes = options.attributes ?? TextAttributes.BOLD;
        repaint.push(() => {
          if (options.fill) caption.content = options.tint === draft?.color ? "✓" : "·";
          else control.backgroundColor = paperShade(color);
        });
        parent.add(control);
        return (left: number, top: number, width: number, visible = true) => {
          control.left = left;
          control.top = top;
          control.width = width;
          control.visible = visible;
          caption.left = Math.floor((width - Bun.stringWidth(title)) / 2);
        };
      }
      const source = draft && label(card, "", 1, 0, 1, paperInk, {bold: true, bg: paperShade(color)});
      const colorMenu = draft && new BoxRenderable(ctx, {
        position: "absolute", left: 1, top: 0, height: 1, zIndex: 2, visible: false,
        onMouseDown(event) { event.stopPropagation(); event.preventDefault(); },
        onMouseUp(event) { event.stopPropagation(); },
      });
      if (colorMenu) card.add(colorMenu);
      const swatches = colorMenu && paper.map(({color: fill}, index) =>
        cardButton(colorMenu, index === draft?.color ? "✓" : "·", () => act("tint", index), {fill, tint:index}));
      let showSource = false;
      function menu(open: boolean) {
        if (colorMenu) colorMenu.visible = open;
        if (source) source.visible = showSource && !open;
      }
      const overflowButton = draft && cardButton(card, "…", () => {
        menu(!colorMenu?.visible);
      });
      const closeNote = draft && cardButton(card, "X", () => act("blur"));
      const done = draft && cardButton(card, "✓", () => act("save"));
      const tools = draft && [
        ["B", "bold", TextAttributes.BOLD],
        ["I", "italic", TextAttributes.ITALIC],
        ["U", "underline", TextAttributes.UNDERLINE],
        ["S", "strike", TextAttributes.STRIKETHROUGH],
        ["≡", "bullet", TextAttributes.BOLD],
      ] as const;
      const toolbar = tools && tools.map(([title, action, attributes]) =>
        cardButton(card, title, () => act(action), {attributes}));
      let body: TextRenderable | TextareaRenderable;
      if (draft) {
        const retained = draft.editor && !draft.editor.isDestroyed ? draft.editor : undefined;
        const editor = retained ?? new TextareaRenderable(ctx, {
          position: "absolute", left: 2, top: 1, width: 1, height: 1,
          initialValue: draft.body, wrapMode: "word", scrollMargin: 0,
          placeholder: placement.width >= 30 ? "Type anything to remember" : "Write a note…",
          placeholderColor: "#534853",
          backgroundColor: color, focusedBackgroundColor: color,
          textColor: paperInk, focusedTextColor: paperInk, cursorColor: paperInk,
          selectionBg: paperInk, selectionFg: palette.text,
        });
        if (!retained) bindNoteFormatting(ctx, editor);
        editor.visible = true;
        editor.left = 2;
        editor.top = 1;
        bindClipboardFeedback(editor, message => {
          if (!draft.error || draft.error.startsWith("Clipboard ")) draft.setError?.(message);
        });
        editor.onKeyDown = key => copyKeyboardHighlight(clipboard, key, editor);
        editor.onMouseDown = event => {
          if (event.button === 0) editor.focus();
          rightClickPaste(clipboard, event, editor);
          menu(false);
          event.stopPropagation();
        };
        editor.onMouseUp = event => event.stopPropagation();
        editor.onMouseScroll = event => event.stopPropagation();
        followLinks(editor, () => editorLinks(editor), url => openLink?.(url));
        body = draft.editor = editor;
        draft.setTint = index => {
          color = paper[index].color;
          card.backgroundColor = editor.backgroundColor = editor.focusedBackgroundColor = color;
          if (source) source.bg = paperShade(color);
          repaint.forEach(update => update());
          menu(false);
          editor.focus();
        };
        card.add(editor);
        editor.onLifecyclePass = () => {
          if (!root.parent) return;
          editor.onLifecyclePass = undefined;
          editor.focus();
          const point = draft.point;
          if (point) {
            editor.cursorOffset = 0;
            editor.editorView.setViewport(0, 0, editor.width, editor.height);
            const x = Math.max(0, Math.min(editor.width, point.x));
            const y = Math.max(0, Math.min(editor.height - 1, point.y));
            const start = draft.dragStart;
            const ax = Math.max(0, Math.min(editor.width, start?.x ?? x));
            const ay = Math.max(0, Math.min(editor.height - 1, start?.y ?? y));
            editor.editorView.setLocalSelection(ax, ay, x, y, editor.selectionBg, editor.selectionFg, true);
            if (ax === x && ay === y) {
              editor.editorView.resetLocalSelection();
              // Setting the caret moves it out of a short link.
              editor.cursorOffset = editor.cursorOffset;
            } else copyHighlight(clipboard, editor);
            draft.dragStart = undefined;
            draft.point = undefined;
          } else if (!retained && draft.cursor !== undefined) {
            setNoteCaret(editor, draft.cursor);
          }
        };
      } else {
        body = label(card, "", 2, 1, 1, paperInk, { wrap: true })!;
        body.content = styledNote(note.body);
        followLinks(body, () => shortNote(note.body).links.map(({ start, end, link }) => ({ start, end, url: link.url })),
          url => openLink?.(url));
      }
      const continuation = label(card, "", 2, 0, 1, "#5c5045")!;
      if (body instanceof TextRenderable) {
        const textBody = body;
        textBody.onLifecyclePass = () => {
          const cue = textBody.virtualLineCount > textBody.height ? "…" : "";
          if (continuation.plainText !== cue) continuation.content = cue;
        };
      }
      const grip = label(card, "", 0, 0, 1, paperInk)!;

      function contains(event: MouseEvent) {
        return event.x >= card.x && event.x < card.x + card.width
          && event.y >= card.y && event.y < card.y + card.height;
      }

      function atGrip(event: MouseEvent) {
        return event.x >= card.x + card.width - 2 && event.y === card.y + card.height - 1;
      }

      function hover(event: MouseEvent) {
        const inside = contains(event);
        // A fast drag from the top row can leave the card before its first drag event.
        if (!inside && pressed?.y !== -1) pressed = undefined;
        grip.content = drag || (inside && !state.busy) ? "┘" : "";
        if (handle) handle.content = moving || (inside && !state.busy) ? "═══" : "";
      }

      function move({ left: x, top: y, width, height }: Card) {
        card.left = boardX + x;
        card.top = gridY + y;
        card.width = width;
        card.height = height;
        if (done && closeNote && overflowButton && source && colorMenu && swatches && toolbar) {
          inlineWidth = width;
          // The header and toolbar use the existing margins around the text.
          const controls = width >= 18 ? 3 : 2;
          const inset = width >= 18 ? 2 : 1;
          const sourceWidth = width - controls * 2 - inset - 2;
          showSource = sourceWidth >= 3;
          menu(width >= 10 && colorMenu.visible);
          const sourceText = ` ${folder?.name.replace(/\s+/g, " ") ?? "Global"} `;
          source.content = sourceText;
          source.width = Math.max(1, Math.min(Bun.stringWidth(sourceText), sourceWidth));
          closeNote(width - controls - inset, 0, controls);
          overflowButton(width - controls * 2 - inset, 0, controls, width >= 10);
          const stride = width >= 22 ? 3 : width >= 16 ? 2 : 1;
          const saveWidth = width >= 14 ? 3 : 1;
          done(width - 2 - saveWidth, height - 1, saveWidth);
          toolbar.forEach((place, index) => {
            const left = 1 + index * stride;
            place(left, height - 1, stride, left + stride <= width - 2 - saveWidth);
          });
          const swatchWidth = Math.max(1, Math.min(4, Math.floor((sourceWidth + 1) / swatches.length)));
          colorMenu.width = swatchWidth * swatches.length;
          swatches.forEach((place, index) => place(index * swatchWidth, 0, swatchWidth));
        }
        let left = 1;
        let right = width - 1;
        if (marker) {
          const badge = width >= selectedBadge.length + 2 + 2 * Number(!!pin) ? selectedBadge : "*";
          marker.left = Number(width > minCardWidth);
          marker.width = badge.length;
          if (marker.plainText !== badge) marker.content = badge;
          left = marker.left + badge.length;
        }
        if (pin) {
          const badge = right - left - 1 - pinnedBadge.length >= 0 ? pinnedBadge : "↑";
          pin.left = right -= badge.length;
          pin.width = badge.length;
          if (pin.plainText !== badge) pin.content = badge;
        }
        if (handle) {
          handle.visible = right - left >= 5;
          handle.left = left + Math.floor((right - left - 3) / 2);
        }
        body.width = width - 4;
        body.height = height - 2;
        continuation.left = width - 2;
        continuation.top = height - 2;
        grip.left = width - 1;
        grip.top = height - 1;
      }

      move(placement);
      root.add(card);
      return { card, note, move, hover };
    }

    updateGrid();
  }

  if (inline) {
    const editorActions = [
      ...(inlineWidth < 9 ? [["B","bold"], ["I","italic"], ["U","underline"], ["S","strike"], ["≡","bullet"]] : []),
      ...(inlineWidth < 10 ? [["Color", "color"]] : []),
      ["Ctrl+E Expand", "expand"], ["Esc Cancel", "cancel"], ["Ctrl+S Save", "save"],
    ];
    let left = 1;
    for (const [title, action] of editorActions)
      left += button(title, left, height - 1, action) + (inlineWidth < 9 ? 1 : 2);
    return root;
  }

  let x = 1;
  for (const [title, action] of folderActions) {
    x += button(title, x, footerY, action, !!folder) + footerGap;
  }
  if (footerRows === 2) x = 1;
  else x++;
  const pinTitle = state.notes.find(({ id }) => id === state.noteId)?.pinned ? "P Unpin" : "P Pin";
  for (const [title, action] of [["M Edit note", "m"], ["D Delete", "d"], [pinTitle, "p"]]) {
    x += button(title, x, height - 1, action, hasNote) + footerGap;
  }
  button("Q Quit", width - 7, height - 1, "q");
  return root;
}
