import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function find(node, id) {
  if (!node || typeof node !== "object") return undefined;
  if (node.id === id) return node;
  for (const value of Object.values(node)) {
    const found = find(value, id);
    if (found) return found;
  }
}

function promoteSideMod(node) {
  if (!node || typeof node !== "object") return;
  if (node.content?.mod === "sheet-side") node.content.mod = "sheet-side-editor";
  if (Array.isArray(node.children)) {
    for (const child of node.children) promoteSideMod(child);
  }
}

export function patchLayoutObject(layout) {
  if (!layout || typeof layout !== "object" || !Array.isArray(layout.children)) {
    throw new Error("Expected root layout children array containing #sidebar.");
  }
  const sidebarIndex = layout.children.findIndex(child => child?.id === "sidebar");
  if (sidebarIndex === -1) {
    throw new Error("Expected #sidebar in root layout children.");
  }
  promoteSideMod(layout);

  const existingIndex = layout.children.findIndex(child => child?.id === "shellspace-dock");
  const existing = existingIndex >= 0 ? layout.children[existingIndex] : null;
  const dock = {
    id: "shellspace-dock",
    type: "column",
    children: [
      {
        id: "shellspace-top",
        type: "block",
        content: { mod: "shellspace", props: { part: "top", dockId: "shellspace-dock" } },
        size: { px: 46 },
        window_drag: true,
      },
      {
        id: "shellspace-body",
        type: "row",
        children: [
          {
            id: "shellspace",
            type: "block",
            content: { mod: "shellspace", props: { bare: true, dockId: "shellspace-dock" } },
            border: { width: 1, color: "border" },
            radius: 11,
          },
          { id: "shellspace-right", type: "column", children: [], size: { px: 8 } },
        ],
        resizable: false,
      },
      { id: "shellspace-bottom", type: "row", children: [], size: { px: 8 } },
    ],
    size: existing?.size ?? { px: 300 },
    min: existing?.min ?? 220,
    hidden: existing?.hidden ?? true,
    resizable: existing?.resizable ?? false,
  };
  if (existingIndex === -1) layout.children.splice(sidebarIndex + 1, 0, dock);
  else layout.children[existingIndex] = dock;

  // Migrate away any earlier right-hand #panel-body shellspace stack entry.
  const panel = find(layout, "panel");
  const body = find(panel, "panel-body");
  if (body?.type === "stack" && Array.isArray(body.children)) {
    body.children = body.children.filter(child => child?.id !== "shellspace");
    if (body.active === "shellspace") {
      body.active = body.children[0]?.id ?? "files";
    }
  }
  return layout;
}

function replace(source, pattern, substitute, label = "sheet-side") {
  if (!pattern.test(source)) throw new Error(`Unsupported ${label} source near ${pattern.source}`);
  return source.replace(pattern, substitute);
}

export function patchSheetSideSource(source) {
  if (source.includes('id("sheet-shellspace")') && source.includes('"shellspace-dock"')) return source;

  source = replace(source, /import\s*\{([^}]+)\}\s*from\s*"gpui-kit";/, (match, imports) => {
    const names = imports.split(",").map(s => s.trim()).filter(Boolean);
    if (names.includes("svg")) return match;
    return `import { ${[...names, "svg"].join(", ")} } from "gpui-kit";`;
  });

  source = source.replace(
    /openOverlay\(\{\s*mod:\s*"sheet-side",/g,
    'openOverlay({ mod: "sheet-side-editor",',
  );

  source = replace(
    source,
    /^([ \t]*)(const settings = this\.button\(t, "sheet-settings",[^\r\n]+(?:\r?\n[ \t]*\.relative\(\)[^\r\n]+)?);/m,
    (_, indent, settingsDecl) => [
      `${indent}${settingsDecl};`,
      `${indent}const shellspaceDock = findNode(layout(), "shellspace-dock");`,
      `${indent}const shellspaceOn = Boolean(shellspaceDock && !shellspaceDock.hidden);`,
      `${indent}const shellspace = shellspaceDock && h_flex().id("sheet-shellspace").size(26).flex_none()`,
      `${indent}  .items_center().justify_center().rounded(7).role("button").accessibility_label("Shellspace")`,
      `${indent}  .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Shellspace")`,
      `${indent}  .when(shellspaceOn, el => el.bg(t.selected).text_color(t.accent ?? t.foreground))`,
      `${indent}  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())`,
      `${indent}  .on_click(() => run("layout.toggle", { id: shellspaceDock.id }))`,
      `${indent}  .child(svg("mods/shellspace/sticky-note.svg").size(15).flex_none());`,
    ].join("\n"),
  );

  return replace(
    source,
    /\.child\(settings\);/,
    ".child(shellspace ? h_flex().gap(3).flex_none().items_center().child(shellspace).child(settings) : settings);",
  );
}

export function unpatchSheetTabsSource(source) {
  if (!source.includes('id("panel-shellspace")') && !source.includes("shellspaceWidth")) return source;
  let out = source;
  out = out.replace(
    /^([ \t]*)const hasShellspaceChild = [^\r\n]+\r?\n[ \t]*const otherPanels = \(([^)\r\n]+(?:\([^)\r\n]*\)[^)\r\n]*)*)\)\.filter\(panel => panel !== "shellspace"\);\r?\n(?:[ \t]*if \(bodyNode\?\.children\?\.some\(c => c\.id === "linear"\)[^\r\n]+\r?\n)?[ \t]*const enabled = hasShellspaceChild \? \[\.\.\.otherPanels, "shellspace"\] : otherPanels;\r?\n[ \t]*const shellspaceWidth = enabled\.includes\("shellspace"\) \? 28 : 0;\r?\n/m,
    "$1const enabled = $2;\n",
  );
  out = out.replace("panelCount + Number(hasShellspaceChild) + Number(grayswanOn)", "panelCount + Number(grayswanOn)");
  out = out.replace('(panelIcons && (panelCount > 0 || enabled.includes("shellspace"))) || grayswanOn', "(panelIcons && panelCount > 0) || grayswanOn");
  out = out.replace(/ \+ shellspaceWidth/g, "");
  out = out.replace(/^[ \t]*const shellspaceButton = \(\) => \{\r?\n(?:[ \t]*[^\r\n]*\r?\n){7}[ \t]*\};\r?\n/m, "");
  out = out.replace(/^[ \t]*\.when\(panelIcons && enabled\.includes\("shellspace"\), el => el\.child\(shellspaceButton\(\)\)\)\r?\n/m, "");
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, file] = process.argv.slice(2);
  if (!file || !["side", "unpatch-tabs", "layout"].includes(kind)) {
    throw new Error("Usage: node patch-herdr.mjs <side|unpatch-tabs|layout> <file>");
  }
  const source = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const patched = kind === "side"
    ? patchSheetSideSource(source)
    : kind === "unpatch-tabs"
      ? unpatchSheetTabsSource(source)
      : JSON.stringify(patchLayoutObject(JSON.parse(source)), null, 2) + "\n";
  if (source !== patched) writeFileSync(file, patched);
}
