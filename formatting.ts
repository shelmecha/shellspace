import { RGBA, StyledText, SyntaxStyle, TextAttributes, type RenderContext, type TextareaRenderable } from "@opentui/core";
import type { StyleDefinitionInput } from "@opentui/core";
import { noteLinks, shortNote } from "./herdr/mods/shellspace/links.js";
import { bindNoteLinks, editorLinks, noteCaret, noteRange, noteText, setNote } from "./note-links";
import { linkInk } from "./paper";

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
const linkColor = RGBA.fromHex(linkInk);

/** The text with each link as one plain word, so its characters are never format marks. */
function withoutLinks(body: string, links: Range[]): string {
  let text = "";
  for (const { start, end } of links) text += body.slice(text.length, start) + "x".repeat(end - start);
  return text + body.slice(text.length);
}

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
  const body = noteText(editor);
  const plain = withoutLinks(body, noteLinks(body));
  const caret = noteCaret(editor);
  const selected = selection && selection.start !== selection.end;
  const range = selection && selected ? noteRange(editor, selection) : wordAt(plain, caret);
  const spans = marks(plain, format);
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
  const delimitersToRemove = touched.flatMap(mark => [
    { start: mark.outerStart, end: mark.start }, { start: mark.end, end: mark.outerEnd },
  ]).sort((a, b) => b.start - a.start);
  const inner = (source: string) => {
    if (existing) return source.slice(existing.start, existing.end);
    let text = source.slice(startIndex, endIndex);
    for (const mark of delimitersToRemove) {
      text = text.slice(0, mark.start - startIndex) + text.slice(mark.end - startIndex);
    }
    return text;
  };
  const text = inner(body);
  let delimiters: { open: string; close: string } = format;
  if (!existing && format === formats.italic) {
    const italic = (source: string) => source.slice(0, startIndex) + "_" + inner(source) + "_" + source.slice(endIndex);
    const urls = (source: string) => noteLinks(source).map(link => link.url).join("\n");
    // "_" can also be the last character of an address.
    if (urls(italic(body)) !== urls(body) || !underscoreMarks(italic(plain)).some(mark =>
      mark.outerStart === startIndex && mark.outerEnd === startIndex + text.length + 2)) delimiters = italicTag;
  }
  const replacement = existing ? text : delimiters.open + text + delimiters.close;
  const offset = existing
    ? Math.max(0, Math.min(caret - existing.start, text.length))
    : Math.max(0, Math.min(caret - range.start, text.length));
  const innerStart = startIndex + (existing ? 0 : delimiters.open.length);
  setNote(editor, body.slice(0, startIndex) + replacement + body.slice(endIndex),
    selected ? { start: innerStart, end: innerStart + text.length } : innerStart + offset);
  editor.focus();
}

// Not an OpenTUI attribute: it marks a link inside this file only.
const linkFlag = 1 << 30;

function runs(body: string, links: Range[]) {
  const events = new Map<number, number>();
  for (const { start, end } of links) {
    events.set(start, (events.get(start) ?? 0) ^ linkFlag);
    events.set(end, (events.get(end) ?? 0) ^ linkFlag);
  }
  const plain = withoutLinks(body, links);
  for (const format of Object.values(formats)) {
    const ranges: Range[] = [];
    for (const { start, end } of marks(plain, format)) {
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
  const result: (Range & { attributes: number; link: boolean })[] = [];
  let previous = 0;
  let flags = 0;
  const add = (end: number) => {
    const link = Boolean(flags & linkFlag);
    const attributes = link ? flags & ~linkFlag | TextAttributes.UNDERLINE : flags;
    if (end > previous) result.push({ start: previous, end, attributes, link });
    previous = end;
  };
  for (const [index, change] of [...events].sort(([a], [b]) => a - b)) {
    add(index);
    flags ^= change;
  }
  add(body.length);
  return result;
}

export function styledNote(body: string): StyledText {
  const { text, links } = shortNote(body);
  return new StyledText(runs(text, links).map(({ start, end, attributes, link }) => ({
    __isChunk: true, text: text.slice(start, end), attributes, ...(link && { fg: linkColor }),
  })));
}

export function bindNoteFormatting(ctx: RenderContext, editor: TextareaRenderable): void {
  editor.keyBindings = [
    { name: "z", ctrl: true, action: "undo" },
    { name: "y", ctrl: true, action: "redo" },
  ];
  const foldLinks = bindNoteLinks(editor);
  let style: SyntaxStyle | undefined;
  const oldChange = editor.onContentChange;
  const refresh = () => {
    const buffer = editor.editBuffer;
    const styledRuns = runs(editor.plainText, editorLinks(editor)).filter(({ attributes }) => attributes !== 0);
    if (!styledRuns.length && !style) return;
    if (!style) editor.syntaxStyle = style = SyntaxStyle.create(ctx.nativeScene);
    editor.clearAllHighlights();
    for (const { start, end, attributes, link } of styledRuns) {
      const flags: StyleDefinitionInput = {
        bold: Boolean(attributes & TextAttributes.BOLD),
        italic: Boolean(attributes & TextAttributes.ITALIC),
        underline: Boolean(attributes & TextAttributes.UNDERLINE),
        strikethrough: Boolean(attributes & TextAttributes.STRIKETHROUGH),
        ...(link && { fg: linkColor }),
      };
      const name = attributes + (link ? " link" : "");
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
    if (editor.isDestroyed) return;
    foldLinks();
    refresh();
  };
  editor.once("destroyed", () => style?.destroy());
  refresh();
}
