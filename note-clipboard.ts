import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { stripAnsiSequences, type KeyEvent, type MouseEvent, type TextareaRenderable } from "@opentui/core";
import { databasePath } from "./backend";
import { copyTextToClipboard, readTextFromClipboard } from "./windows";

export type ClipboardOptions = { copy: boolean; paste: boolean };
export type NoteClipboard = {
  options: ClipboardOptions;
  persist(options: ClipboardOptions): void;
  read(): string | null;
  write(value: string): void;
};

export function noteClipboard(root?: string): NoteClipboard {
  const file = join(dirname(databasePath(root)), "note-clipboard.json");
  let options = { copy: false, paste: false };
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      options = { copy: parsed?.copy === true, paste: parsed?.paste === true };
    } catch { /* Recover with clipboard access off. */ }
  }
  return {
    options,
    persist: next => writeFileSync(file, JSON.stringify(next) + "\n"),
    read: readTextFromClipboard,
    write: copyTextToClipboard,
  };
}

// The same editor moves between the board and the expanded form. Send
// pointer and keyboard feedback to the view that currently owns it.
const messages = new WeakMap<TextareaRenderable, (message: string) => void>();

export function bindClipboardFeedback(editor: TextareaRenderable, report: (message: string) => void) {
  messages.set(editor, report);
}

export function copyHighlight(
  clipboard: NoteClipboard | undefined, editor: TextareaRenderable,
) {
  if (!clipboard?.options.copy) return;
  const selected = editor.getSelectedText();
  if (!selected) return;
  try { clipboard.write(selected); messages.get(editor)?.(""); }
  catch { messages.get(editor)?.("Clipboard unavailable. Try selecting again."); }
}

const pendingKeyboardCopy = new WeakSet<TextareaRenderable>();

export function copyKeyboardHighlight(
  clipboard: NoteClipboard | undefined, key: KeyEvent, editor: TextareaRenderable,
) {
  if (!clipboard?.options.copy || key.defaultPrevented || key.eventType === "release") return;
  // OpenTUI also extends selections with Ctrl/Alt+Shift letter bindings.
  // Let the editor resolve the command and only copy an actual range change.
  const movement = key.shift && (key.ctrl || key.meta || /^(left|right|up|down|home|end|pageup|pagedown)$/.test(key.name));
  const selectAll = key.super && !key.ctrl && !key.meta && !key.shift && key.name === "a";
  if ((!movement && !selectAll) || pendingKeyboardCopy.has(editor)) return;
  const before = editor.getSelection();
  const body = editor.plainText;
  pendingKeyboardCopy.add(editor);
  // The editor applies its existing key binding after this callback.
  queueMicrotask(() => {
    pendingKeyboardCopy.delete(editor);
    if (editor.isDestroyed || !editor.focused || editor.plainText !== body) return;
    const after = editor.getSelection();
    if (after && (after.start !== before?.start || after.end !== before?.end)) {
      copyHighlight(clipboard, editor);
    }
  });
}

export function rightClickPaste(
  clipboard: NoteClipboard | undefined, event: MouseEvent, editor: TextareaRenderable,
) {
  if (event.button !== 2 || !clipboard?.options.paste) return;
  event.stopPropagation();
  event.preventDefault();
  try {
    const text = clipboard.read();
    if (!text) return messages.get(editor)?.("Clipboard has no text.");
    // Match OpenTUI's paste filtering, keeping line breaks and tabs.
    const normalized = stripAnsiSequences(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "")
      .replace(/\r\n?/g, "\n");
    if (!normalized) return messages.get(editor)?.("Clipboard has no text.");
    const range = editor.getSelection();
    if (range && range.start !== range.end) {
      const buffer = editor.editBuffer;
      const start = buffer.cellOffsetToStringIndex(range.start);
      const end = buffer.cellOffsetToStringIndex(range.end);
      const body = editor.plainText;
      editor.clearSelection();
      // The editor records delete and insert separately. A text replacement
      // lets one Undo restore both the removed selection and the pasted text.
      editor.replaceText(body.slice(0, start) + normalized + body.slice(end));
      editor.cursorOffset = buffer.stringIndexToCellOffset(start + normalized.length);
    } else {
      editor.insertText(normalized);
    }
    editor.focus();
    messages.get(editor)?.("");
  } catch { messages.get(editor)?.("Clipboard unavailable. Try right-clicking again."); }
}
