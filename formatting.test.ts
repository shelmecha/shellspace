import { expect, test } from "bun:test";
import { TextareaRenderable, TextAttributes } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { bindNoteFormatting, formatNote, styledNote } from "./formatting";

test("formatting selects Unicode without losing characters and toggles nested styles", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: "A 雪🌨️ B" });
    t.renderer.root.add(editor);
    editor.focus();
    const buffer = editor.editBuffer;
    editor.setSelection(2, buffer.stringIndexToCellOffset(editor.plainText.indexOf(" B")));
    formatNote(editor, "bold");
    expect(editor.plainText).toBe("A **雪🌨️** B");
    expect(editor.getSelectedText()).toBe("雪🌨️");
    formatNote(editor, "underline");
    expect(editor.plainText).toBe("A **<u>雪🌨️</u>** B");
    formatNote(editor, "underline");
    formatNote(editor, "bold");
    expect(editor.plainText).toBe("A 雪🌨️ B");
    expect(editor.getSelectedText()).toBe("雪🌨️");
  } finally {
    await t.dispose();
  }
});

test("format toggles the current word and supports typing in an empty marked range", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: "hello world\n" });
    t.renderer.root.add(editor);
    editor.cursorOffset = 3;
    formatNote(editor, "italic");
    expect(editor.plainText).toBe("_hello_ world\n");
    expect(editor.cursorOffset).toBe(4);
    formatNote(editor, "italic");
    expect(editor.plainText).toBe("hello world\n");
    expect(editor.cursorOffset).toBe(3);
    editor.cursorOffset = 12;
    formatNote(editor, "strike");
    editor.insertText("done");
    expect(editor.plainText).toBe("hello world\n~~done~~");
    editor.cursorOffset = 14;
    formatNote(editor, "strike");
    expect(editor.plainText).toBe("hello world\ndone");
  } finally {
    await t.dispose();
  }
});

test("preview and active editor preserve text geometry and apply combined line styles", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  const body = "雪 **<u>word\nline</u>**";
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: body });
    t.renderer.root.add(editor);
    bindNoteFormatting(t.renderer, editor);
    await t.flush();
    const preview = styledNote(body);
    expect(preview.chunks.map(chunk => chunk.text).join("")).toBe(body);
    expect(preview.chunks.find(chunk => chunk.text === "word\nline")?.attributes)
      .toBe(TextAttributes.BOLD | TextAttributes.UNDERLINE);
    expect(editor.getLineHighlights(0)).toContainEqual(expect.objectContaining({ start: 8, end: 12 }));
    expect(editor.getLineHighlights(1)).toContainEqual(expect.objectContaining({ start: 0, end: 4 }));
    const frame = t.captureSpans();
    const bodyText = frame.lines[0].spans.find(span => span.text.includes("word"));
    expect(bodyText?.attributes).toBe(TextAttributes.BOLD | TextAttributes.UNDERLINE);
  } finally {
    await t.dispose();
  }
});

test("extend bold through an existing closing marker without toggling the overlap off", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: "**alpha** beta gamma" });
    t.renderer.root.add(editor);
    bindNoteFormatting(t.renderer, editor);
    editor.focus();
    editor.setSelection(4, 14);
    formatNote(editor, "bold");
    expect(editor.plainText).toBe("**alpha beta** gamma");
    editor.clearSelection();
    editor.cursorOffset = 0;
    await t.mockInput.typeText("x");
    t.mockInput.pressKey("z", { ctrl: true });
    expect(editor.plainText).toBe("**alpha beta** gamma");
    t.mockInput.pressKey("y", { ctrl: true });
    expect(editor.plainText).toBe("x**alpha beta** gamma");
  } finally {
    await t.dispose();
  }
});

test("italic keeps identifier underscores literal and toggles across them", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: "foo_bar_baz" });
    t.renderer.root.add(editor);
    expect(styledNote(editor.plainText).chunks.every(chunk => !chunk.attributes)).toBe(true);
    editor.cursorOffset = 5;
    formatNote(editor, "italic");
    expect(editor.plainText).toBe("_foo_bar_baz_");
    expect(styledNote(editor.plainText).chunks.find(chunk => chunk.text === "foo_bar_baz")?.attributes)
      .toBe(TextAttributes.ITALIC);
    formatNote(editor, "italic");
    expect(editor.plainText).toBe("foo_bar_baz");
    editor.setSelection(4, 7);
    formatNote(editor, "italic");
    expect(styledNote(editor.plainText).chunks.find(chunk => chunk.text === "bar")?.attributes)
      .toBe(TextAttributes.ITALIC);
    formatNote(editor, "italic");
    expect(editor.plainText).toBe("foo_bar_baz");
  } finally {
    await t.dispose();
  }
});

test("formatting selected text forms one native undo and redo step", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: "hello" });
    t.renderer.root.add(editor);
    bindNoteFormatting(t.renderer, editor);
    editor.focus();
    editor.cursorOffset = 5;
    await t.mockInput.typeText("!");
    editor.setSelection(0, 5);
    formatNote(editor, "bold");
    expect(editor.plainText).toBe("**hello**!");
    t.mockInput.pressKey("z", { ctrl: true });
    expect(editor.plainText).toBe("hello!");
    t.mockInput.pressKey("z", { ctrl: true });
    expect(editor.plainText).toBe("hello");
    t.mockInput.pressKey("y", { ctrl: true });
    expect(editor.plainText).toBe("hello!");
    t.mockInput.pressKey("y", { ctrl: true });
    expect(editor.plainText).toBe("**hello**!");
  } finally {
    await t.dispose();
  }
});
