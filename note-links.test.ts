import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TextareaRenderable, TextAttributes } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { request } from "./backend";
import { bindNoteFormatting, formatNote, styledNote } from "./formatting";
import { toggleBullet } from "./forms";
import { mount } from "./main";
import { rightClickPaste } from "./note-clipboard";
import { editorLinks, followLinks, noteCaret, noteText, selectedNote, setNote, setNoteCaret } from "./note-links";
import { openLink } from "./windows";

const page = "https://github.com/example/claude-code";
const pageName = "github · claude-code";
const ctrl = { modifiers: { ctrl: true } };

async function withEditor(body: string, run: (editor: TextareaRenderable, t: Awaited<ReturnType<typeof createTestRenderer>>) => Promise<void>) {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const editor = new TextareaRenderable(t.renderer, { initialValue: body, width: 50, height: 10, wrapMode: "word" });
    t.renderer.root.add(editor);
    bindNoteFormatting(t.renderer, editor);
    editor.focus();
    await t.flush();
    await run(editor, t);
  } finally { await t.dispose(); }
}

test("a note opens with short links and keeps its full text", () => withEditor(
  `雪 see ${page}\tand [the plan](https://example.com/a(1)).\n**www.example.org**`, async editor => {
    expect(editor.plainText).toBe(`雪 see ${pageName}\tand the plan.\n**example**`);
    expect(noteText(editor)).toBe(`雪 see ${page}\tand [the plan](https://example.com/a(1)).\n**www.example.org**`);
    editor.undo();
    expect(noteText(editor)).toContain(page);
    for (const caret of [0, 6, 6 + page.length, noteText(editor).length]) {
      setNoteCaret(editor, caret);
      expect(noteCaret(editor)).toBe(caret);
    }
  }));

test("a note with invisible or joining characters around a link is never changed", async () => {
  for (const around of ["L\u200b x", "\u200bL", "x\u200eL\ufe0f", "[n](https://a.com)\ufe0f x", "[n](https://a.com)\u0301", "[\u0301n](https://a.com)",
    "[n](https://a.com)👍🏻", "[n](https://a.com)🏻 L", "[🇫](https://a.com)🇷", "[ᄒ](https://a.com)ᅡ L"]) {
    const body = around.replace("L", page);
    await withEditor(body, async editor => {
      expect(noteText(editor)).toBe(body);
      setNote(editor, `${body}\n${body}`, 0);
      expect(noteText(editor)).toBe(`${body}\n${body}`);
    });
  }
});

test("a typed link shortens after the space, a pasted one at once, and Undo shows the address", () => withEditor(
  "", async (editor, t) => {
    await t.mockInput.typeText(`go ${page}`);
    await t.flush();
    expect(editor.plainText).toBe(`go ${page}`);
    await t.mockInput.typeText(" now");
    await t.flush();
    expect(editor.plainText).toBe(`go ${pageName} now`);
    expect(noteText(editor)).toBe(`go ${page} now`);
    await t.mockInput.pasteBracketedText("https://example.com/");
    await t.flush();
    expect(editor.plainText).toBe(`go ${pageName} nowexample`);
    await t.mockInput.typeText(" ");
    await t.mockInput.pasteBracketedText(page);
    await t.flush();
    expect(editor.plainText.endsWith(` ${pageName}`)).toBe(true);
    editor.undo();
    await t.flush();
    expect(editor.plainText.endsWith(` ${page}`)).toBe(true);
    const full = noteText(editor);
    editor.redo();
    await t.flush();
    expect(noteText(editor)).toBe(full);
  }));

test("Redo still works after Undo brings back an address that grew", async () => {
  for (const typed of ["s", "s ok", " ok"]) {
    await withEditor(`see ${page}\nb`, async (editor, t) => {
      editor.cursorOffset = 4 + pageName.length;
      await t.mockInput.typeText(typed);
      await t.flush();
      const full = noteText(editor);
      expect(full).toBe(`see ${page}${typed}\nb`);
      editor.setSelection(0, editor.plainText.length);
      editor.deleteCharBackward();
      await t.flush();
      for (const [key, text] of [["z", full], ["y", ""], ["z", full], ["y", ""]]) {
        t.mockInput.pressKey(key, { ctrl: true });
        await t.flush();
        expect([typed, noteText(editor)]).toEqual([typed, text]);
      }
    });
  }
});

test("every edit takes a short link whole", () => withEditor(`a ${page} b`, async editor => {
  const link = { start: 2, end: 2 + pageName.length };
  const edits: [string, () => void, string][] = [
    ["Backspace", () => { editor.cursorOffset = link.end; editor.deleteCharBackward(); }, "a  b"],
    ["Delete", () => { editor.cursorOffset = link.start; editor.deleteChar(); }, "a  b"],
    ["word back", () => { editor.cursorOffset = link.end; editor.deleteWordBackward(); }, "a  b"],
    ["word forward", () => { editor.cursorOffset = link.start; editor.deleteWordForward(); }, "a  b"],
    ["part, then Backspace", () => { editor.setSelection(0, link.start + 3); editor.deleteCharBackward(); }, " b"],
    ["part, then typing", () => { editor.setSelection(link.end - 2, link.end + 1); editor.insertText("x"); }, "a xb"],
  ];
  for (const [name, edit, expected] of edits) {
    edit();
    expect([name, noteText(editor)]).toEqual([name, expected]);
    editor.undo();
    if (noteText(editor) !== `a ${page} b`) editor.undo();
    expect([name, noteText(editor)]).toEqual([name, `a ${page} b`]);
    expect(editor.plainText).toBe(`a ${pageName} b`);
  }
}));

test("copy and paste over a selection use the full address", () => withEditor(`a ${page} b`, async editor => {
  editor.setSelection(0, 5);
  expect(selectedNote(editor)).toBe(`a ${page}`);
  const event = { button: 2, stopPropagation() {}, preventDefault() {} } as never;
  const clipboard = { options: { copy: true, paste: true }, persist() {}, write() {}, read: () => "https://example.com/docs/setup" };
  rightClickPaste(clipboard, event, editor);
  expect(editor.plainText).toBe("example · setup b");
  expect(noteText(editor)).toBe("https://example.com/docs/setup b");
  editor.undo();
  expect(noteText(editor)).toBe(`a ${page} b`);
}));

test("format marks go around a link and never inside it", () => withEditor(
  `read https://example.com/a_b_c/__init__.py today`, async editor => {
    const body = noteText(editor);
    editor.setSelection(8, 9);
    formatNote(editor, "bold");
    expect(noteText(editor)).toBe("read **https://example.com/a_b_c/__init__.py** today");
    expect(editor.plainText).toBe("read **example · __init__.py** today");
    formatNote(editor, "bold");
    expect(noteText(editor)).toBe(body);
    editor.cursorOffset = 5;
    formatNote(editor, "italic");
    expect(noteText(editor)).toBe("read _https://example.com/a_b_c/__init__.py_ today");
    expect(editor.plainText).toBe("read _example · __init__.py_ today");
  }));

test("Italic turns on and off without changing an address", async () => {
  for (const body of ["see my_file L", "first line\nsecond L", "https://a.com/x_y and L", "L and _this_ and L"]) {
    const full = body.replaceAll("L", page);
    await withEditor(full, async editor => {
      const opened = () => editorLinks(editor).map(link => link.url);
      const urls = opened();
      editor.setSelection(0, editor.plainText.length);
      formatNote(editor, "italic");
      expect(noteText(editor)).not.toBe(full);
      expect(opened()).toEqual(urls);
      formatNote(editor, "italic");
      expect(noteText(editor)).toBe(full.replaceAll("_this_", "this"));
    });
  }
});

test("the bullet button keeps a link whose name starts with a bullet", () => withEditor(
  `[• todo](${page}) rest`, async (editor, t) => {
    toggleBullet(t.renderer, editor);
    expect(noteText(editor)).toBe(`• [• todo](${page}) rest`);
    toggleBullet(t.renderer, editor);
    expect(noteText(editor)).toBe(`[• todo](${page}) rest`);
  }));

test("a card shows each link underlined in its own color", () => {
  const { chunks } = styledNote("see **https://example.com/a_b_c** _x_");
  const link = chunks.find(chunk => chunk.fg);
  expect(chunks.map(chunk => chunk.text).join("")).toBe("see **example · a b c** _x_");
  expect(link?.text).toBe("example · a b c");
  expect(link?.attributes).toBe(TextAttributes.UNDERLINE | TextAttributes.BOLD);
  expect(styledNote("<u>https://example.com</u>").chunks.find(chunk => chunk.fg)?.attributes).toBe(TextAttributes.UNDERLINE);
});

test("only web addresses reach Windows", () => {
  const opened: string[] = [];
  const open = (url: string) => { opened.push(url); return 33; };
  openLink(page, open);
  for (const url of ["C:\\Windows\\notepad.exe", "file:///C:/", "https://", "https://a b", "javascript:https://a.b", "https://a.b\0c"]) {
    expect(() => openLink(url, open)).toThrow("Could not open the link.");
  }
  expect(opened).toEqual([page]);
  expect(() => openLink(page, () => 31)).toThrow("Could not open the link.");
  // The app's own command uses the same check.
  expect(() => request({ op: "open-link", url: "file:///C:/" }, join(tmpdir(), "shellspace-links-unused"))).toThrow("Could not open the link.");
});

test("a link that replaces a short link is short too", async () => {
  const old = "https://example.com/a/very/long/path/that/goes/on/setup-guide";
  for (const next of [page, "https://example.com/a/very", old]) {
    await withEditor(`see ${old} b`, async (editor, t) => {
      editor.setSelection(4, 5);
      await t.mockInput.pasteBracketedText(next);
      await t.flush();
      expect(noteText(editor)).toBe(`see ${next} b`);
      expect(editor.plainText).not.toContain("https:");
    });
  }
});

test("Ctrl+click finds the link on the clicked line after scrolling", () => withEditor(
  Array.from({ length: 30 }, (_, line) => `雪 ${"word ".repeat(11)}\n\thttps://example.com/page-${line} end`).join("\n"), async (editor, t) => {
    const opened: string[] = [];
    followLinks(editor, () => editorLinks(editor), url => opened.push(url));
    const expected: string[] = [];
    for (const place of [0, editor.plainText.length]) {
      editor.cursorOffset = place;
      await t.flush();
      for (const [y, line] of t.captureCharFrame().split("\n").entries()) {
        const name = line.match(/example · (page-\d+)/);
        if (!name) continue;
        expected.push(`https://example.com/${name[1]}`);
        await t.mockMouse.click(line.indexOf(name[0]) + name[0].length - 1, y, 0, ctrl);
        await t.mockMouse.click(line.indexOf(name[0]) + name[0].length, y, 0, ctrl);
      }
    }
    await t.flush();
    expect(expected.length).toBeGreaterThan(4);
    expect(expected).toContain("https://example.com/page-29");
    expect(opened).toEqual(expected);
  }));

test("saving a note edited on the board stores the full address", async () => {
  const root = mkdtempSync(join(tmpdir(), "shellspace-links-"));
  const t = await createTestRenderer({ width: 100, height: 30 });
  try {
    request({ op: "note", folder: null, body: `Head ${page} tail`, color: 0 }, root);
    const app = mount(t.renderer, action => request(action as never, root));
    await t.flush();
    app.act("note", app.state.notes[0].id);
    app.act("m");
    await t.flush();
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable;
    editor.cursorOffset = 0;
    await t.mockInput.typeText("Z");
    app.act("save");
    await t.flush();
    expect(request({ op: "load" }, root).notes.map(note => note.body)).toEqual([`ZHead ${page} tail`]);
  } finally {
    await t.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Ctrl+click opens a link on a card, in the note and in the large editor", async () => {
  const root = mkdtempSync(join(tmpdir(), "shellspace-links-"));
  const t = await createTestRenderer({ width: 100, height: 30, enableMouseMovement: true });
  try {
    const opened: string[] = [];
    let fail = false;
    const body = `Read ${page} first`;
    request({ op: "note", folder: null, body: "Other", color: 1 }, root);
    request({ op: "note", folder: null, body, color: 0 }, root);
    const app = mount(t.renderer, (action: object) => {
      const data = action as { op: string; url: string };
      if (data.op === "open-link") {
        if (fail) throw new Error("Could not open the link.");
        opened.push(data.url);
        return { folders: [], notes: [], pins: [], saved: null };
      }
      return request(action, root);
    });
    await t.flush();
    const click = async (text: string, offset = 0, options = {}) => {
      const lines = t.captureCharFrame().split("\n");
      const y = lines.findIndex(line => line.includes(text));
      expect([text, y >= 0]).toEqual([text, true]);
      await t.mockMouse.click(lines[y].indexOf(text) + offset, y, 0, options);
      await t.flush();
    };
    const editor = () => t.renderer.currentFocusedRenderable as TextareaRenderable;
    const count = async (expected: number) => { await t.flush(); expect(opened).toEqual(Array(expected).fill(page)); };

    expect(t.captureCharFrame()).toContain(`Read ${pageName} first`);
    await click(pageName, 0, ctrl);
    await click(pageName, pageName.length - 1, ctrl);
    await count(2);
    expect(app.state.notes).toHaveLength(2);
    expect(editor()).not.toBeInstanceOf(TextareaRenderable);
    // A failed open says so and changes nothing else.
    fail = true;
    await click(pageName, 1, ctrl);
    expect(t.captureCharFrame()).toContain("Could not open the link.");
    fail = false;

    // The cell after the link opens the note instead.
    await click(pageName, pageName.length, ctrl);
    await count(2);
    expect(editor()).toBeInstanceOf(TextareaRenderable);
    const caret = editor().cursorOffset;
    await click(pageName, 4, ctrl);
    await count(3);
    expect(editor().cursorOffset).toBe(caret);
    await click(pageName, 4);
    await count(3);
    // A click inside the name leaves the caret beside the link, so typing keeps it.
    await t.mockInput.typeText("x");
    expect(noteText(editor())).toBe(`Read x${page} first`);
    editor().deleteCharBackward();
    editor().setSelection(0, 2);
    t.renderer.startSelection(editor(), editor().x, editor().y);
    t.renderer.updateSelection(editor(), editor().x + 2, editor().y, { finishDragging: true });
    await click(pageName, 4, ctrl);
    await count(4);

    app.act("expand");
    await t.flush();
    await click(pageName, 2, ctrl);
    await count(5);
    app.act("save");
    t.mockInput.pressKey("s", { ctrl: true });
    await t.flush();
    expect(request({ op: "load" }, root).notes.map(note => note.body)).toEqual([body, "Other"]);
  } finally {
    await t.dispose();
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);
