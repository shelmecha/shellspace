import { StyledText, SyntaxStyle, TextAttributes, type RenderContext, type TextareaRenderable } from "@opentui/core";
import type { StyleDefinitionInput } from "@opentui/core";

const formats = {
  bold: { open: "**", close: "**", attribute: TextAttributes.BOLD },
  italic: { open: "_", close: "_", attribute: TextAttributes.ITALIC },
  underline: { open: "<u>", close: "</u>", attribute: TextAttributes.UNDERLINE },
  strike: { open: "~~", close: "~~", attribute: TextAttributes.STRIKETHROUGH },
} as const;

type Format = (typeof formats)[keyof typeof formats];
type Range = { start: number; end: number };
type Mark = Range & { outerStart: number; outerEnd: number };

const italicTag = { ...formats.italic, open: "<i>", close: "</i>" };
const wordCharacter = /[\p{L}\p{M}\p{N}\p{Pc}]/u;
const punctuation = /[\p{P}\p{S}]/u;

function underscoreMarks(body: string): Mark[] {
  const result: Mark[] = [];
  let open: number | undefined;
  for (const match of body.matchAll(/_+/g)) {
    const at = match.index;
    const end = at + match[0].length;
    const before = body.slice(Math.max(0, at - 2), at).match(/.$/su)?.[0] ?? "";
    const after = body.slice(end, end + 2).match(/^./su)?.[0] ?? "";
    const beforeWord = wordCharacter.test(before);
    const afterWord = wordCharacter.test(after);
    if (beforeWord && afterWord) continue;
    if (match[0] === "__" && !beforeWord && !afterWord) {
      result.push({ outerStart: at, start: at + 1, end: at + 1, outerEnd: end });
    } else if (match[0] === "_") {
      const canClose = before && !/\s/u.test(before) && (!afterWord || !punctuation.test(before));
      const canOpen = after && !/\s/u.test(after) && (!beforeWord || !punctuation.test(after));
      if (open !== undefined && canClose) {
        result.push({ outerStart: open, start: open + 1, end: at, outerEnd: end });
        open = undefined;
      } else if (canOpen) {
        open = at;
      }
    }
  }
  return result;
}

function pairedMarks(body: string, { open, close }: { open: string; close: string }): Mark[] {
  const result: Mark[] = [];
  let next = 0;
  for (;;) {
    const outerStart = body.indexOf(open, next);
    if (outerStart < 0) return result;
    const start = outerStart + open.length;
    const end = body.indexOf(close, start);
    if (end < 0) return result;
    next = end + close.length;
    result.push({ start, end, outerStart, outerEnd: next });
  }
}

function marks(body: string, format: Format): Mark[] {
  if (format !== formats.italic) return pairedMarks(body, format);
  return [...underscoreMarks(body), ...pairedMarks(body, italicTag)]
    .sort((a, b) => a.outerStart - b.outerStart || b.outerEnd - a.outerEnd);
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });

function wordAt(body: string, position: number): Range {
  const segments = wordSegmenter.segment(body);
  const right = segments.containing(position);
  const left = segments.containing(position - 1);
  const word = right?.isWordLike ? right : left?.isWordLike ? left : undefined;
  return word ? { start: word.index, end: word.index + word.segment.length } : { start: position, end: position };
}

export function formatNote(editor: TextareaRenderable, command: string, selection = editor.getSelection()): void {
  if (!Object.hasOwn(formats, command)) return;
  const format = formats[command as keyof typeof formats];
  const body = editor.plainText;
  const buffer = editor.editBuffer;
  const caret = buffer.cellOffsetToStringIndex(editor.cursorOffset);
  const selected = selection && selection.start !== selection.end;
  const range = selection && selected
    ? { start: buffer.cellOffsetToStringIndex(selection.start), end: buffer.cellOffsetToStringIndex(selection.end) }
    : wordAt(body, caret);
  const spans = marks(body, format);
  const existing = spans.find(mark =>
    (mark.start <= range.start && range.end <= mark.end)
      || (range.start === mark.outerStart && range.end === mark.outerEnd)
      || (!selected && mark.start <= caret && caret <= mark.end));
  // Merge partially covered spans before wrapping so delimiters stay paired.
  const touched = selected && !existing
    ? spans.filter(mark => mark.outerStart < range.end && mark.outerEnd > range.start)
    : [];
  const startIndex = existing?.outerStart ?? Math.min(range.start, touched[0]?.outerStart ?? range.start);
  const endIndex = existing?.outerEnd ?? touched.reduce((end, mark) => Math.max(end, mark.outerEnd), range.end);
  let text = existing ? body.slice(existing.start, existing.end) : body.slice(startIndex, endIndex);
  const delimitersToRemove = touched.flatMap(mark => [
    { start: mark.outerStart, end: mark.start }, { start: mark.end, end: mark.outerEnd },
  ]).sort((a, b) => b.start - a.start);
  for (const mark of delimitersToRemove) {
    text = text.slice(0, mark.start - startIndex) + text.slice(mark.end - startIndex);
  }
  const before = body.slice(0, startIndex);
  const after = body.slice(endIndex);
  let delimiters: { open: string; close: string } = format;
  if (!existing && format === formats.italic && !underscoreMarks(before + "_" + text + "_" + after)
    .some(mark => mark.outerStart === startIndex && mark.outerEnd === startIndex + text.length + 2)) {
    delimiters = italicTag;
  }
  const replacement = existing ? text : delimiters.open + text + delimiters.close;
  editor.clearSelection();
  // Replacing the selection via insertText records a deletion and insertion separately.
  editor.replaceText(before + replacement + after);

  const offset = existing
    ? Math.max(0, Math.min(caret - existing.start, text.length))
    : Math.max(0, Math.min(caret - range.start, text.length));
  const innerStart = startIndex + (existing ? 0 : delimiters.open.length);
  if (selected) {
    editor.setSelection(buffer.stringIndexToCellOffset(innerStart), buffer.stringIndexToCellOffset(innerStart + text.length));
  } else {
    editor.cursorOffset = buffer.stringIndexToCellOffset(innerStart + offset);
  }
  editor.focus();
}

function runs(body: string) {
  const events = new Map<number, number>();
  for (const format of Object.values(formats)) {
    const ranges: Range[] = [];
    for (const { start, end } of marks(body, format)) {
      if (start === end) continue;
      const previous = ranges.at(-1);
      if (previous && start <= previous.end) previous.end = Math.max(end, previous.end);
      else ranges.push({ start, end });
    }
    for (const { start, end } of ranges) {
      events.set(start, (events.get(start) ?? 0) ^ format.attribute);
      events.set(end, (events.get(end) ?? 0) ^ format.attribute);
    }
  }
  const result: (Range & { attributes: number })[] = [];
  let previous = 0;
  let attributes = 0;
  for (const [index, change] of [...events].sort(([a], [b]) => a - b)) {
    if (index > previous) result.push({ start: previous, end: index, attributes });
    attributes ^= change;
    previous = index;
  }
  if (body.length > previous) result.push({ start: previous, end: body.length, attributes });
  return result;
}

export function styledNote(body: string): StyledText {
  return new StyledText(runs(body).map(({ start, end, attributes }) => ({
    __isChunk: true, text: body.slice(start, end), attributes,
  })));
}

export function bindNoteFormatting(ctx: RenderContext, editor: TextareaRenderable): void {
  editor.keyBindings = [
    { name: "z", ctrl: true, action: "undo" },
    { name: "y", ctrl: true, action: "redo" },
  ];
  let style: SyntaxStyle | undefined;
  const oldChange = editor.onContentChange;
  const refresh = () => {
    if (editor.isDestroyed) return;
    const body = editor.plainText;
    const buffer = editor.editBuffer;
    const styledRuns = runs(body).filter(({ attributes }) => attributes !== 0);
    if (!styledRuns.length && !style) return;
    if (!style) editor.syntaxStyle = style = SyntaxStyle.create(ctx.nativeScene);
    editor.clearAllHighlights();
    for (const { start, end, attributes } of styledRuns) {
      const flags: StyleDefinitionInput = {
        bold: Boolean(attributes & TextAttributes.BOLD),
        italic: Boolean(attributes & TextAttributes.ITALIC),
        underline: Boolean(attributes & TextAttributes.UNDERLINE),
        strikethrough: Boolean(attributes & TextAttributes.STRIKETHROUGH),
      };
      const name = String(attributes);
      const styleId = style.getStyleId(name) ?? style.registerStyle(name, flags);
      const from = buffer.offsetToPosition(buffer.stringIndexToCellOffset(start));
      const to = buffer.offsetToPosition(buffer.stringIndexToCellOffset(end));
      if (!from || !to) continue;
      for (let row = from.row; row <= to.row; row++) {
        const lineStart = row === from.row ? from.col : 0;
        const lineEnd = row === to.row ? to.col : buffer.getLineStartOffset(row + 1) - buffer.getLineStartOffset(row) - 1;
        if (lineEnd > lineStart) editor.addHighlight(row, { start: lineStart, end: lineEnd, styleId });
      }
    }
  };
  editor.onContentChange = event => {
    oldChange?.(event);
    refresh();
  };
  editor.once("destroyed", () => style?.destroy());
  refresh();
}
