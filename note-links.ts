// Links in the note editor and on the cards. The note text keeps every full
// address. The editor holds the short text, and each short name is an OpenTUI
// mark that carries the text it stands for.
import { measureEditText, TextareaRenderable, type Extmark, type MouseEvent, type TextRenderable } from "@opentui/core";
import { linksToFold, noteLinks, shortNote } from "./herdr/mods/shellspace/links.js";

type Range = { start: number; end: number };
/** A place in the shown text and the note text behind it. */
type Fold = Range & { raw: string; url: string };
export type ShownLink = Range & { url: string };

function linkMarks(editor: TextareaRenderable): Extmark[] {
  return editor.extmarks.getVirtual().sort((a, b) => a.start - b.start);
}

function folds(editor: TextareaRenderable): Fold[] {
  const buffer = editor.editBuffer;
  return linkMarks(editor).map(({ start, end, data }) => ({
    ...data, start: buffer.cellOffsetToStringIndex(start), end: buffer.cellOffsetToStringIndex(end),
  }));
}

/** Moves a position over text whose `from` ranges became `to` ranges. A position inside one goes to its nearer edge. */
function moved(at: number, pairs: { from: Range; to: Range }[]): number {
  let shift = 0;
  for (const { from, to } of pairs) {
    if (at <= from.start) break;
    if (at < from.end) return at - from.start < from.end - at ? to.start : to.end;
    shift = to.end - from.end;
  }
  return at + shift;
}

function readNote(editor: TextareaRenderable) {
  const shown = editor.plainText;
  let raw = "";
  let from = 0;
  const pairs = folds(editor).map(fold => {
    raw += shown.slice(from, fold.start);
    const start = raw.length;
    raw += fold.raw;
    from = fold.end;
    return { fold, from: fold as Range, to: { start, end: raw.length } };
  });
  raw += shown.slice(from);
  const back = pairs.map(({ from, to }) => ({ from: to, to: from }));
  return {
    raw, shown, pairs,
    toRaw: (at: number) => moved(at, pairs),
    toShown: (at: number) => moved(at, back),
  };
}

/** The full note text behind the short text in the editor. */
export function noteText(editor: TextareaRenderable): string {
  return readNote(editor).raw;
}

/** The caret as a string position in the full note text. */
export function noteCaret(editor: TextareaRenderable): number {
  return readNote(editor).toRaw(editor.editBuffer.cellOffsetToStringIndex(editor.cursorOffset));
}

export function setNoteCaret(editor: TextareaRenderable, caret: number): void {
  editor.cursorOffset = editor.editBuffer.stringIndexToCellOffset(readNote(editor).toShown(caret));
}

/** A range in cells, with every short link it touches taken whole. */
function wholeLinks(editor: TextareaRenderable, range: Range): Range {
  const touched = linkMarks(editor).filter(mark => mark.start < range.end && mark.end > range.start);
  if (range.start === range.end || !touched.length) return range;
  return { start: Math.min(range.start, touched[0].start), end: Math.max(range.end, touched.at(-1)!.end) };
}

/** A selection in cells as string positions in the full note text. */
export function noteRange(editor: TextareaRenderable, selection: Range): Range {
  const { toRaw } = readNote(editor);
  const { start, end } = wholeLinks(editor, selection);
  const position = (cell: number) => toRaw(editor.editBuffer.cellOffsetToStringIndex(cell));
  return { start: position(start), end: position(end) };
}

/** The selected note text, with full addresses. */
export function selectedNote(editor: TextareaRenderable): string {
  const selection = editor.getSelection();
  if (!selection || !linkMarks(editor).length) return editor.getSelectedText();
  const { start, end } = noteRange(editor, selection);
  return noteText(editor).slice(start, end);
}

function markLinks(editor: TextareaRenderable, raw: string, links: ReturnType<typeof shortNote>["links"]): void {
  const buffer = editor.editBuffer;
  for (const { start, end, link } of links) {
    editor.extmarks.create({
      start: buffer.stringIndexToCellOffset(start), end: buffer.stringIndexToCellOffset(end),
      virtual: true, data: { raw: raw.slice(link.start, link.end), url: link.url },
    });
  }
}

/** Replaces the note as one undo step. The caret or selection is a place in the new full text. */
export function setNote(
  editor: TextareaRenderable, raw: string, place: number | Range, links: Parameters<typeof shortNote>[1] = noteLinks(raw),
): void {
  const buffer = editor.editBuffer;
  const short = shortNote(raw, links);
  const cell = (at: number) => buffer.stringIndexToCellOffset(
    moved(at, short.links.map(({ start, end, link }) => ({ from: link, to: { start, end } }))));
  editor.clearSelection();
  editor.replaceText(short.text);
  markLinks(editor, raw, short.links);
  // Some characters join a short name on screen. The full text is always right.
  if (short.links.length && noteText(editor) !== raw) return setNote(editor, raw, place, []);
  if (typeof place === "number") editor.cursorOffset = cell(place);
  else editor.setSelection(cell(place.start), cell(place.end));
}

/** The links as they are shown now, also those still being typed. */
export function editorLinks(editor: TextareaRenderable): ShownLink[] {
  const { raw, pairs, toShown } = readNote(editor);
  const found = noteLinks(raw).map(({ start, end, url }) => ({ start: toShown(start), end: toShown(end), url }));
  // A short name stays a link while text is typed against it.
  const others = pairs.map(({ fold }) => fold)
    .filter(fold => !found.some(link => link.start < fold.end && link.end > fold.start));
  return [...found, ...others].sort((a, b) => a.start - b.start);
}

/** Shortens the links in the editor now and after each insert. Call the result on every content change. */
export function bindNoteLinks(editor: TextareaRenderable): () => void {
  let before = editor.plainText;
  let was: Range[] = [];
  const links = noteLinks(before);
  if (links.length) {
    const short = shortNote(before, links);
    editor.setText(short.text);
    markLinks(editor, before, short.links);
    if (noteText(editor) !== before) editor.setText(before);
  }

  const buffer = editor.editBuffer;
  const remember = () => {
    const { raw, pairs } = readNote(editor);
    before = raw;
    was = pairs.map(({ to }) => to);
  };
  remember();
  const fold = () => {
    const { raw, shown, pairs, toRaw } = readNote(editor);
    const folded = pairs.map(({ fold, to }) => ({
      ...to, url: fold.url, label: shown.slice(fold.start, fold.end),
    }));
    const fresh = linksToFold(before, raw, folded, was);
    before = raw;
    was = folded;
    if (!fresh.length) return;
    const kept = folded.filter(link => !fresh.some(({ start, end }) => link.start < end && link.end > start));
    setNote(editor, raw, toRaw(buffer.cellOffsetToStringIndex(editor.cursorOffset)),
      [...kept, ...fresh].sort((a, b) => a.start - b.start));
    remember();
  };

  // A link is one piece: an edit that touches part of it takes all of it.
  const selectWholeLinks = () => {
    const selection = editor.getSelection();
    if (!selection) return;
    const { start, end } = wholeLinks(editor, selection);
    if (start !== selection.start || end !== selection.end) editor.setSelection(start, end);
  };
  for (const name of ["insertText", "insertChar"] as const) {
    const insert = editor[name].bind(editor);
    // The change event comes later and joins fast keys into one edit, which looks like a paste.
    editor[name] = text => { fold(); selectWholeLinks(); insert(text); fold(); };
  }
  // The text that Undo or Redo brings back is not new. Shortening it would end the redo history.
  for (const name of ["undo", "redo"] as const) {
    const step = editor[name].bind(editor);
    editor[name] = () => {
      const done = step();
      remember();
      return done;
    };
  }
  // Every delete command uses this method for a selection. OpenTUI declares it private.
  const internal = editor as unknown as { deleteSelectedText(): void };
  const deleteSelectedText = internal.deleteSelectedText.bind(editor);
  internal.deleteSelectedText = () => { selectWholeLinks(); deleteSelectedText(); };
  const deleteRange = buffer.deleteRange.bind(buffer);
  buffer.deleteRange = (startRow, startCol, endRow, endCol) => {
    const { start, end } = wholeLinks(editor, {
      start: buffer.positionToOffset(startRow, startCol), end: buffer.positionToOffset(endRow, endCol),
    });
    const from = buffer.offsetToPosition(start);
    const to = buffer.offsetToPosition(end);
    if (from && to) deleteRange(from.row, from.col, to.row, to.col);
  };

  return fold;
}

/** Opens a link in `view` on Ctrl+click. Other clicks keep their meaning. */
export function followLinks(
  view: TextRenderable | TextareaRenderable, links: () => ShownLink[], open: (url: string) => void,
): void {
  function linkAt(event: MouseEvent): string | undefined {
    const { lineStartCols, lineWidthCols } = view.lineInfo;
    const row = event.y - view.y + view.scrollY;
    const column = event.x - view.x;
    if (event.y < view.y || event.y >= view.y + view.height || !(column >= 0 && column < lineWidthCols[row])) return;
    const cell = lineStartCols[row] + column;
    const text = view.plainText;
    const cells = (at: number) => measureEditText(text.slice(0, at), { widthMethod: view.ctx.widthMethod });
    return links().find(({ start, end }) => cells(start) <= cell && cell < cells(end))?.url;
  }
  let press: { url?: string } | undefined;
  let dragged = false;
  view.onMouse = event => {
    if (event.type === "drag") dragged = true;
    if (event.button !== 0 || (event.type !== "down" && event.type !== "up")) return;
    let url: string | undefined;
    if (event.type === "down") {
      url = event.modifiers.ctrl ? linkAt(event) : undefined;
      press = { url };
    } else {
      // With text selected, OpenTUI keeps the Ctrl press for itself and sends the release only.
      const alone = !press && !dragged && event.modifiers.ctrl && event.isDragging;
      url = alone ? linkAt(event) : press?.url;
      press = undefined;
      if (url !== undefined && linkAt(event) === url) open(url);
    }
    dragged = false;
    if (url === undefined) return;
    event.preventDefault();
    event.stopPropagation();
  };
}
