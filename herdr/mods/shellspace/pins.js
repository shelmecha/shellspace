import { shortNote } from "./links.js";

function pin(value) {
  if (!value || !Number.isSafeInteger(value.id) || value.id < 1 ||
      typeof value.name !== "string" || !value.name || typeof value.path !== "string" ||
      !value.path || value.path.includes("\0") || typeof value.exists !== "boolean") return null;
  const { id, name, path, exists } = value;
  const kind = value.kind === "folder" ? "folder" : "file";
  const key = `${kind}:${id}`;
  const noteCount = kind === "folder" && Number.isSafeInteger(value.noteCount) && value.noteCount >= 0
    ? value.noteCount
    : 0;
  const color = kind === "folder" && Object.hasOwn(pinColors, value.color) ? value.color : null;
  return { id, key, name, path, exists, kind, noteCount, color };
}

/** What the circled plus offers beside Terminal until someone chooses. Herdr's own keys, names and icons. */
export const defaultStarters = [
  { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, run: null },
  { key: "codex", name: "Codex", icon: "icons/codex.svg", tint: false, run: null },
];

/** Agent keys in the order they were chosen. An empty list is a choice too: only Terminal. */
export function readStarters(value) {
  if (!Array.isArray(value)) return defaultStarters.map(agent => agent.key);
  return [...new Set(value.filter(key => typeof key === "string" && key))];
}

export function pinKey(row) {
  if (typeof row?.key === "string" && row.key) return row.key;
  if (Number.isSafeInteger(row?.id) && row.id >= 1) {
    return `${row.kind === "folder" ? "folder" : "file"}:${row.id}`;
  }
  return "";
}

export function parsePinsCache(raw) {
  try {
    const values = JSON.parse(raw ?? "[]");
    if (!Array.isArray(values)) return [];
    const keys = new Set();
    return values.map(pin).filter(value => {
      if (!value || keys.has(value.key)) return false;
      keys.add(value.key);
      return true;
    });
  } catch { return []; }
}

export function serializePinsCache(pins) {
  return JSON.stringify(pins.map(pin).filter(Boolean));
}

function windows(path) {
  return String(path ?? "").replace(/\//g, "\\");
}

function splitWindowsPath(path) {
  const full = windows(path);
  const root = full.match(/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+\\|\\)/i)?.[0] ?? "";
  const parts = full.slice(root.length).split("\\").filter(Boolean);
  return { root, parts };
}

export function normalizePinPath(path) {
  const raw = typeof path === "string" ? path.trim() : "";
  if (!raw) return "";
  const { root, parts } = splitWindowsPath(raw);
  if (!parts.length) return root.toLowerCase();
  return (root + parts.join("\\")).toLowerCase();
}

export function isFolderPinned(pins, folderPath) {
  const target = normalizePinPath(folderPath);
  if (!target) return false;
  return (pins ?? []).some(value => value?.kind === "folder" && normalizePinPath(value.path) === target);
}

export function resolveActiveSpaceFolder(allSpaces, allPanes) {
  const space = (allSpaces ?? []).find(item => item?.active);
  if (!space) return { available: false, path: "", isRemote: false };
  if (space.machine) return { available: false, path: "", isRemote: true };
  if (typeof space.folder === "string" && space.folder.trim()) {
    return { available: true, path: space.folder.trim(), isRemote: false };
  }
  const paneList = Array.isArray(allPanes) ? allPanes : [];
  const tabs = Array.isArray(space.tabs) ? space.tabs : [];
  const activeTabId = tabs.find(tab => tab?.active)?.id ?? null;
  const spaceTabIds = new Set(tabs.map(tab => tab?.id).filter(Boolean));
  const cwdOf = pane => (typeof pane?.cwd === "string" ? pane.cwd.trim() : "");
  const match =
    (activeTabId && paneList.find(p => p?.tab === activeTabId && p?.focused && cwdOf(p))) ||
    (activeTabId && paneList.find(p => p?.tab === activeTabId && cwdOf(p))) ||
    paneList.find(p => spaceTabIds.has(p?.tab) && p?.focused && cwdOf(p)) ||
    paneList.find(p => spaceTabIds.has(p?.tab) && cwdOf(p)) ||
    null;
  const path = cwdOf(match);
  return path
    ? { available: true, path, isRemote: false }
    : { available: false, path: "", isRemote: false };
}

export function computePinRows(pins, homeDir = "") {
  const home = windows(homeDir).replace(/\\+$/, "").toLowerCase();
  const rows = pins.map(value => {
    const { root, parts } = splitWindowsPath(value.path);
    const base = parts.length ? parts[parts.length - 1] : "";
    const parents = parts.slice(0, -1);
    const parent = root + parents.join("\\");
    const aliasedFolder = value.kind === "folder" && Boolean(base) &&
      value.name.trim().toLowerCase() !== base.toLowerCase();
    const hints = [];
    if (aliasedFolder) {
      hints.push(base);
      if (home && parent.replace(/\\+$/, "").toLowerCase() === home) hints.push(`~\\${base}`);
      for (let depth = 1; depth <= parents.length; depth++) {
        hints.push(`${parents.slice(-depth).join("\\")}\\${base}`);
      }
      const full = root + parts.join("\\");
      if (root && hints[hints.length - 1] !== full) hints.push(full);
    } else {
      if (home && parent.replace(/\\+$/, "").toLowerCase() === home) hints.push("~");
      for (let depth = 1; depth <= parents.length; depth++) hints.push(parents.slice(-depth).join("\\"));
      if (root || !hints.length) hints.push(parent || ".");
    }
    return { value, hints, depth: 0 };
  });
  for (;;) {
    const groups = new Map();
    for (const row of rows) {
      const key = JSON.stringify([row.value.name.toLowerCase(), row.hints[row.depth].toLowerCase()]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    let expanded = false;
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      for (const row of group) {
        if (row.depth + 1 < row.hints.length) {
          row.depth++;
          expanded = true;
        }
      }
    }
    if (!expanded) return rows.map(({ value, hints, depth }) => ({ ...value, hint: hints[depth] }));
  }
}

export const pinColors = {
  red: "#d9534a", orange: "#cc7317", yellow: "#a8860f", green: "#3f9558",
  blue: "#3b7fd1", purple: "#8465d4", pink: "#cc5490",
};

function lookKey(pin) {
  return `${pin.kind === "folder" ? "folder" : "file"}:${normalizePinPath(pin.path)}`;
}

// Match the old path-based preferences only to pins still on the board.
export function importLook(pins, value) {
  const keys = new Map(pins.map(pin => [lookKey(pin), pinKey(pin)]));
  const oldOrder = Array.isArray(value?.order) ? value.order : [];
  const oldColors = Object.entries(value?.colors ?? {});
  if (!oldOrder.length && !oldColors.length) return null;
  const order = [...new Set(oldOrder.map(key => keys.get(key)).filter(Boolean))];
  const colors = Object.fromEntries(oldColors.flatMap(([path, color]) => {
    const key = keys.get(path);
    return key?.startsWith("folder:") && Object.hasOwn(pinColors, color) ? [[key, color]] : [];
  }));
  // The import clears the old values, so they wait until a pin on this board matches.
  if (!order.length && !Object.keys(colors).length) return null;
  return { op: "look-import", order, colors };
}

export function noteFirstLine(body) {
  const plain = shortNote(body).text
    .replace(/\*\*([\s\S]*?)\*\*/g, "$1")
    .replace(/~~([\s\S]*?)~~/g, "$1")
    .replace(/<u>([\s\S]*?)<\/u>/g, "$1")
    .replace(/<i>([\s\S]*?)<\/i>/g, "$1")
    .replace(/(?<![\p{L}\p{M}\p{N}\p{Pc}])__(?![\p{L}\p{M}\p{N}\p{Pc}_])/gu, "")
    .replace(/(?<![\p{L}\p{M}\p{N}\p{Pc}])_(?!\s)([^_]*?[^\s_])_(?![\p{L}\p{M}\p{N}\p{Pc}])/gu, "$1");
  return plain.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? "";
}

// The anchor is evaluated against the current preview so it still works after several trades.
export function tradeRows(rows, start, end) {
  if (start < 0 || end < 0 || start === end) return rows;
  const next = rows.slice();
  next.splice(end, 0, next.splice(start, 1)[0]);
  return next;
}

export function reorderNotes(notes, id, anchor) {
  const start = notes.findIndex(note => note.id === id);
  const end = notes.findIndex(note => note.id === anchor);
  return notes[start]?.pinned === notes[end]?.pinned ? tradeRows(notes, start, end) : notes;
}

// A typed or pasted full path without its quotes, or null when it is not a full path.
export function typedPath(text) {
  const path = text.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  return /^([a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]|~([\\/]|$))/i.test(path) ? path : null;
}

/** A typed path with `~` written out. */
export function fullPath(path, homeDir) {
  return windows(path).replace(/^~(?=\\|$)/, () => windows(homeDir).replace(/\\+$/, ""));
}

/** A row for a folder that is not pinned. */
export function looseFolder(path, homeDir = "") {
  const name = splitWindowsPath(path).parts.at(-1) ?? path;
  return computePinRows([{ name, path, kind: "folder", exists: true }], homeDir)[0];
}
