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
  return { id, key, name, path, exists, kind, noteCount };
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
