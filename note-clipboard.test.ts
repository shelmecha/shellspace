import { expect, test } from "bun:test";
import { TextareaRenderable } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { mount } from "./main";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noteClipboard } from "./note-clipboard";

test("clipboard preferences round-trip per profile and default off on unreadable settings", () => {
  const root = mkdtempSync(join(tmpdir(), "shellspace-clipboard-"));
  try {
    const profile = join(root, "Shellspace");
    mkdirSync(profile);
    const clipboard = noteClipboard(root);
    expect(clipboard.options).toEqual({ copy: false, paste: false });
    clipboard.persist({ copy: true, paste: false });
    expect(noteClipboard(root).options).toEqual({ copy: true, paste: false });
    expect(noteClipboard(join(root, "other")).options).toEqual({ copy: false, paste: false });
    writeFileSync(join(profile, "note-clipboard.json"), "{broken json");
    expect(noteClipboard(root).options).toEqual({ copy: false, paste: false });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const width of [60, 80, 120]) {
  test(`sticky note clipboard settings and gestures at ${width} columns`, async () => {
    const t = await createTestRenderer({ width, height: 24, enableMouseMovement: true });
    const writes: string[] = [];
    let reads = 0;
    const persisted: unknown[] = [];
    const clipboard = {
      options: { copy: false, paste: false },
      persist(options: unknown) { persisted.push(options); },
      read() { reads++; return "\x1b[31mnew\x1b[0m\r\nline\x07"; },
      write(value: string) { writes.push(value); },
    };
    const snapshot = { notes: [
      { id: 2, folder_id: null, body: "Start here", color: 0 },
      { id: 1, folder_id: null, body: "Sample note", color: 0 },
    ], folders: [], saved: null };
    try {
      const app = mount(t.renderer, () => snapshot, clipboard);
      async function clickText(text: string, button: 0 | 2 = 0) {
        await t.flush();
        const frame = t.captureCharFrame().split("\n");
        const y = frame.findIndex(line => line.includes(text));
        expect(y).toBeGreaterThanOrEqual(0);
        await t.mockMouse.click(frame[y].indexOf(text) + 1, y, button);
      }
      if (width === 80) {
        t.mockInput.pressKey("F6");
        await t.flush();
        t.mockInput.pressKey("RETURN");
        t.mockInput.pressKey("TAB");
        t.mockInput.pressKey("RETURN");
      } else {
        await clickText("F6 Clipboard");
        await clickText("Copy on highlight");
        await clickText("Paste on right-click");
      }
      t.mockInput.pressKey("s", { ctrl: true });
      expect(persisted).toEqual([{ copy: true, paste: true }]);
      await t.flush();
      const board = t.captureCharFrame().split("\n");
      const y = board.findIndex(line => line.includes("Sample note"));
      expect(y).toBeGreaterThanOrEqual(0);
      const x = board[y].indexOf("Sample note");
      await t.mockMouse.click(x, y, 2);
      expect(reads).toBe(0);
      await t.mockMouse.drag(x, y, x + 5, y);
      await t.flush();
      const editor = t.renderer.currentFocusedRenderable;
      expect(editor).toBeInstanceOf(TextareaRenderable);
      if (!(editor instanceof TextareaRenderable)) throw new Error("Missing note editor");
      expect(writes).toEqual(["Sample"]);
      await t.mockMouse.click(editor.screenX + 3, editor.screenY, 2);
      expect(editor.plainText).toBe("new\nline note");
      expect(reads).toBe(1);
      t.mockInput.pressKey("z", { ctrl: true });
      expect(editor.plainText).toBe("Sample note");
      editor.cursorOffset = 0;
      t.mockInput.pressKey("ARROW_LEFT", { shift: true });
      await t.flush();
      expect(writes).toEqual(["Sample"]);
      t.mockInput.pressKey("ARROW_RIGHT", { shift: true });
      await t.flush();
      expect(writes).toEqual(["Sample", "Sa"]);
      t.mockInput.pressKey("ARROW_LEFT", { shift: true });
      await t.flush();
      expect(writes).toEqual(["Sample", "Sa"]);
      app.act("expand");
      await t.flush();
      await t.mockMouse.pressDown(editor.screenX + 7, editor.screenY);
      await t.mockMouse.emitMouseEvent("drag", editor.screenX + 11, editor.screenY);
      expect(writes).toEqual(["Sample", "Sa"]);
      await t.mockMouse.release(editor.screenX + 11, editor.screenY);
      expect(writes).toEqual(["Sample", "Sa", "note"]);
      await t.mockMouse.click(editor.screenX, editor.screenY, 2);
      expect(editor.plainText).toBe("Sample new\nline");
      editor.cursorOffset = 0;
      t.mockInput.pressKey("ARROW_RIGHT", { shift: true });
      await t.flush();
      expect(writes).toEqual(["Sample", "Sa", "note", "Sa"]);
      t.mockInput.pressKey("ARROW_LEFT", { shift: true });
      await t.flush();
      expect(writes).toHaveLength(4);
      clipboard.options = { copy: false, paste: false };
      await t.mockMouse.drag(editor.screenX, editor.screenY, editor.screenX + 5, editor.screenY);
      await t.mockMouse.click(editor.screenX, editor.screenY, 2);
      t.mockInput.pressKey("ARROW_RIGHT", { shift: true });
      await t.flush();
      expect(writes).toHaveLength(4);
      expect(reads).toBe(2);
      editor.clearSelection();
      editor.cursorOffset = 5;
      clipboard.options = { copy: true, paste: false };
      t.renderer.stdin.emit("data", Buffer.from("\x1b[97;6u")); // Ctrl+Shift+A
      await t.flush();
      expect(editor.getSelectedText().length).toBeGreaterThan(0);
      expect(writes.slice(4)).toEqual([editor.getSelectedText()]);
    } finally { await t.dispose(); }
  });
}



test("copy retries clear the error in the active note view", async () => {
  const t = await createTestRenderer({ width: 80, height: 24, enableMouseMovement: true });
  const writes: string[] = [];
  let busy = false;
  const clipboard = {
    options: { copy: true, paste: false }, persist() {}, read: () => null,
    write(value: string) {
      if (busy) throw new Error("busy");
      writes.push(value);
    },
  };
  try {
    const app = mount(t.renderer, () => ({
      notes: [{ id: 1, folder_id: null, body: "Sample note", color: 0 }], folders: [], saved: null,
    }), clipboard);
    app.act("inline", 1);
    for (const expanded of [false, true]) {
      if (expanded) t.mockInput.pressKey("e", { ctrl: true });
      await t.flush();
      await t.renderOnce();
      expect(t.captureCharFrame()).not.toContain("Clipboard unavailable");
      const editor = t.renderer.currentFocusedRenderable;
      if (!(editor instanceof TextareaRenderable)) throw new Error("Missing note editor");
      const { screenX: x, screenY: y } = editor;
      busy = true;
      await t.mockMouse.drag(x, y, x + 4, y);
      await t.flush();
      expect(t.captureCharFrame()).toContain("Clipboard unavailable");
      if (expanded) expect(t.captureCharFrame().split("\n")[0]).not.toContain("Clipboard unavailable");
      busy = false;
      await t.mockMouse.drag(x + 7, y, x + 11, y);
      await t.flush();
      await t.renderOnce();
      expect(writes.at(-1)).toBe("note");
      expect(t.captureCharFrame()).not.toContain("Clipboard unavailable");
      editor.clearSelection();
      editor.cursorOffset = 0;
      t.renderer.stdin.emit("data", Buffer.from("\x1b[101;6u")); // Ctrl+Shift+E
      await t.flush();
      expect(editor.getSelectedText()).toBe("Sample note");
      expect(writes.at(-1)).toBe("Sample note");
      expect(t.captureCharFrame().includes("Shrink")).toBe(expanded);
      if (!expanded) {
        busy = true;
        await t.mockMouse.drag(x, y, x + 4, y);
        await t.flush();
        expect(t.captureCharFrame()).toContain("Clipboard unavailable");
      }
    }
  } finally { await t.dispose(); }
});
