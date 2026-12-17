function pin(value) {
  if (!value || !Number.isSafeInteger(value.id) || value.id < 1 ||
      typeof value.name !== "string" || !value.name || typeof value.path !== "string" ||
      !value.path || value.path.includes("\0") || typeof value.exists !== "boolean") return null;
  const { id, name, path, exists } = value;
  return { id, name, path, exists, kind: value.kind === "folder" ? "folder" : "file" };
}

export function parsePinsCache(raw) {
  try {
    const values = JSON.parse(raw ?? "[]");
    if (!Array.isArray(values)) return [];
    const ids = new Set();
    return values.map(pin).filter(value => {
      if (!value || ids.has(value.id)) return false;
      ids.add(value.id);
      return true;
    });
  } catch { return []; }
}

export function serializePinsCache(pins) {
  return JSON.stringify(pins.map(pin).filter(Boolean));
}

function windows(path) {
  return path.replace(/\//g, "\\");
}

function parentParts(path) {
  const full = windows(path);
  const root = full.match(/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+\\|\\)/i)?.[0] ?? "";
  const parts = full.slice(root.length).split("\\").filter(Boolean);
  parts.pop();
  return { root, parts };
}

export function computePinRows(pins, homeDir = "") {
  const home = windows(homeDir).replace(/\\+$/, "").toLowerCase();
  const rows = pins.map(value => {
    const { root, parts } = parentParts(value.path);
    const parent = root + parts.join("\\");
    const hints = home && parent.replace(/\\+$/, "").toLowerCase() === home ? ["~"] : [];
    for (let depth = 1; depth <= parts.length; depth++) hints.push(parts.slice(-depth).join("\\"));
    if (root || !hints.length) hints.push(parent || ".");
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
