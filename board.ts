import {
  BoxRenderable,
  TextAttributes,
  TextRenderable,
  type MouseEvent,
  type RenderContext,
} from "@opentui/core";

export type BoardState = {
  folders: { id: number; name: string; path: string }[];
  notes: { id: number; body: string; color: number; width?: number | null; height?: number | null }[];
  folderId: number | null;
  noteId: number | null;
  focus: "folders" | "notes";
  message: string;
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
const paper = [
  "#eedb9b",
  "#bce4ce",
  "#f1becd",
  "#d9c7f2",
];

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
const folderActions = [["O Launch PowerShell", "o"], ["E Edit", "e"], ["R Remove", "r"]];
const noteActions = [["M Edit note", "m"], ["D Delete", "d"]];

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
  act: (action: string, id?: number, width?: number, height?: number) => void,
): BoxRenderable {
  const { width, height } = ctx;
  let resizing = false;
  const root = new BoxRenderable(ctx, {
    width, height, backgroundColor: palette.canvas, overflow: "hidden",
    onMouseScroll(event) {
      if (resizing) return;
      const direction = event.scroll?.direction;
      if (direction === "up" || direction === "down") act(direction);
    },
  });

  function label(
    parent: BoxRenderable, content: string, x: number, y: number, w: number,
    fg = palette.text, options: { height?: number; bold?: boolean; wrap?: boolean; bg?: string } = {},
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
    if (primary) {
      label(control, title, padding, 0, title.length, fg);
    } else {
      const keyWidth = title.indexOf(" ");
      label(control, title.slice(0, keyWidth), 0, 0, keyWidth,
        enabled ? palette.text : "#969696", { bold: true });
      label(control, title.slice(keyWidth + 1), keyWidth + 1, 0, title.length - keyWidth - 1, fg);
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
    label(root, "Resize terminal to at least 60 × 20", 1, 2, width - 2, palette.muted);
    return root;
  }
  const geometry = boardGeometry(state, width, height);
  const { split, boardX, boardWidth, footerRows, footerY, footerGap, pagerInFooter, folder, status, statusRows,
    bodyEnd, boardTitle, titleRows, gridY, available } = geometry;
  const hasNote = state.notes.some(({ id }) => id === state.noteId);
  const folderFocus = state.focus === "folders";
  const enter = folderFocus ? folder && "Enter Launch" : hasNote && "Enter Edit note";
  const navigation = "Tab Switch pane  Arrows Move";
  const actionWidth = "Enter Edit note".length;
  const actionX = width - actionWidth - 1;
  label(root, navigation, actionX - navigation.length - 2, 0, navigation.length, palette.muted);
  if (enter) label(root, enter, actionX, 0, actionWidth, palette.muted);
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

  function folderRow(name: string, id: number, y: number, rows: number, selected: boolean) {
    const active = selected && folderFocus;
    const row = new BoxRenderable(ctx, {
      position: "absolute", left: 1, top: y, width: split - 2, height: rows,
      overflow: "hidden",
      backgroundColor: selected ? (active ? palette.selected : "#171717") : palette.canvas,
      onMouseDown: click("folder", id),
    });
    label(row, active ? "›" : selected ? "·" : " ", 0, 0, 1, palette.text);
    label(row, name, 2, 0, split - 5, active ? palette.text : palette.muted, { height: rows });
    root.add(row);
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
      folderRow(item.name, item.id, y, item.rows, end === selected);
      y += item.rows;
      end++;
    }
    if (overflow) label(root, `${start + 1}–${end} / ${items.length}`, 3, bodyEnd - 1, split - 5, palette.muted);
  }

  if (!state.notes.length) {
    label(root, "No notes yet", boardX, gridY + 1, boardWidth);
    label(root, "Press N to add a note.", boardX, gridY + 2, boardWidth, palette.muted);
  } else {
    const mounted = new Map<number, ReturnType<typeof mountCard>>();
    const pager = label(root, "", boardX, bodyEnd - 1, boardWidth, palette.muted)!;

    function updateGrid(preview?: Size & { id: number }) {
      const { rows, capacity, overflow } = cardRows(state.notes, geometry, preview);
      const { cards, first } = visibleCards(rows, capacity, preview?.id ?? state.noteId);
      const visible = new Set(cards.map(({ note }) => note.id));
      for (const [id, entry] of mounted) {
        if (visible.has(id)) continue;
        entry.card.destroyRecursively();
        mounted.delete(id);
      }
      for (const placement of cards) {
        const id = placement.note.id;
        const entry = mounted.get(id);
        if (entry) entry.move(placement);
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
      const color = paper[note.color] ?? paper[0];
      const select = click("note", note.id);
      let drag: (Size & { x: number; y: number }) | undefined;
      const card = new BoxRenderable(ctx, {
        position: "absolute", overflow: "hidden", backgroundColor: color,
        onMouseOver: hover,
        onMouseOut: hover,
        onMouseDown(event) {
          if (event.button !== 0 || resizing) return;
          if (event.x < card.x + card.width - 2 || event.y !== card.y + card.height - 1) {
            select(event);
            return;
          }
          event.stopPropagation();
          event.preventDefault();
          // OpenTUI captures the pressed renderable on the first drag event.
          drag = { x: event.x, y: event.y, width: card.width, height: card.height };
          resizing = true;
          hover(event);
        },
        onMouseDrag(event) {
          if (!drag || event.button !== 0) return;
          event.stopPropagation();
          updateGrid({ id: note.id, ...dragSize(drag, event) });
        },
        onMouseUp(event) {
          if (!drag || event.button !== 0) return;
          event.stopPropagation();
          const start = drag;
          const size = dragSize(start, event);
          // Reflow may add a pager and temporarily hide one row on a horizontal drag.
          if (size.height !== start.height) {
            size.height = Math.min(size.height, cardRows(state.notes, geometry, { id: note.id, ...size }).capacity);
          }
          drag = undefined;
          resizing = false;
          hover(event);
          if (size.width === start.width && size.height === start.height) {
            updateGrid();
            return;
          }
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

      const marker = note.id === state.noteId && !folderFocus
        ? label(card, " * ", 0, 0, 3, palette.text, { bold: true, bg: "#211d22" }) : undefined;
      const body = label(card, note.body, 2, 1, 1, "#211d22", { wrap: true })!;
      const continuation = label(card, "", 2, 0, 1, "#5c5045")!;
      body.onLifecyclePass = () => {
        const cue = body.virtualLineCount > body.height ? "…" : "";
        if (continuation.plainText !== cue) continuation.content = cue;
      };
      const grip = label(card, "", 0, 0, 1, "#211d22")!;

      function hover(event: MouseEvent) {
        const inside = event.x >= card.x && event.x < card.x + card.width
          && event.y >= card.y && event.y < card.y + card.height;
        grip.content = drag || (inside && !resizing) ? "┘" : "";
      }

      function move({ left, top, width, height }: Card) {
        card.left = boardX + left;
        card.top = gridY + top;
        card.width = width;
        card.height = height;
        if (marker) {
          const badge = width >= selectedBadge.length + 2 ? selectedBadge : " * ";
          marker.left = width - badge.length - 1;
          marker.width = badge.length;
          if (marker.plainText !== badge) marker.content = badge;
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
      return { card, move };
    }

    updateGrid();
  }

  let x = 1;
  for (const [title, action] of folderActions) {
    x += button(title, x, footerY, action, !!folder) + footerGap;
  }
  if (footerRows === 2) x = 1;
  else x++;
  for (const [title, action] of noteActions) {
    x += button(title, x, height - 1, action, hasNote) + footerGap;
  }
  button("F5 Refresh", x + 1, height - 1, "f5");
  button("Q Quit", width - 7, height - 1, "q");
  return root;
}
