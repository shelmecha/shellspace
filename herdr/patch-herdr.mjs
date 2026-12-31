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

  layout.children = layout.children.filter(child => child?.id !== "shellspace-dock");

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

const openDrawer = 'openOverlay({ mod: "shellspace", kind: "window", key: "shellspace-drawer", frame: "none", at: { x: 0, y: 0 }, width: Math.max(336, width) + 364, height: 1, props: { drawer: Math.max(336, width), pane: panes().find(pane => pane.focused && !pane.mod)?.pane } });';

function replace(source, pattern, substitute, label = "sheet-side") {
  if (!pattern.test(source)) throw new Error(`Unsupported ${label} source near ${pattern.source}`);
  return source.replace(pattern, substitute);
}

function dropUnusedSvgImport(source) {
  if (/\bsvg\(/.test(source)) return source;
  return source.replace(/import\s*\{([^}]+)\}\s*from\s*"gpui-kit";/, (match, imports) => {
    const names = imports.split(",").map(s => s.trim()).filter(Boolean).filter(name => name !== "svg");
    return `import { ${names.join(", ")} } from "gpui-kit";`;
  });
}

export function patchSheetSideSource(source) {
  // Retire the earlier sidebar-footer button if present.
  if (source.includes('id("sheet-shellspace")') && source.includes('"shellspace-dock"')) {
    source = replace(source,
      /^[ \t]*const shellspaceDock = findNode\(layout\(\), "shellspace-dock"\);\r?\n[\s\S]*?^[ \t]*\.child\(svg\("mods\/shellspace\/sticky-note\.svg"\)\.size\(15\)\.flex_none\(\)\);\r?\n/m,
      "");
    source = replace(source,
      /\.child\(shellspace \? h_flex\(\)\.gap\(3\)\.flex_none\(\)\.items_center\(\)\.child\(shellspace\)\.child\(settings\) : settings\);/,
      ".child(settings);");
  }

  // Retire the earlier top-bar sticky-note button if present.
  if (source.includes('Button.new("sheet-shellspace")')) {
    source = replace(source,
      /^[ \t]*const shellspace = Button\.new\("sheet-shellspace"\)[\s\S]*?\.child\(svg\("mods\/shellspace\/sticky-note\.svg"\)\.size\(14\)\.flex_none\(\)\);\r?\n\r?\n/m,
      "");
    source = source.replace(/\.child\(shellspace\)\.child\(toggle\);/g, ".child(toggle);");
    source = source.replace(/const search = width < \(optimizer \? \d+ : \d+\)/, "const search = optimizer && width < 220");
    source = source.replace(
      /this\.search\(t, mac, width < \(optimizer \? \d+ : \d+\) \? 0 : width, width < \(optimizer \? \d+ : \d+\)\)/,
      "this.search(t, mac, optimizer && width < 310 ? 0 : width)",
    );
    source = source.replace(
      /\.child\(this\.search\(t, mac, width < \d+ \? 0 : width, width < \d+\)\)\.child\(toggle\);/,
      ".child(this.search(t, mac, width)).child(toggle);",
    );
    source = source.replace(
      /row\.pl\(width < 184 \? 2 : 10\)\.gap\(width < 184 \? 0 : 3\)\.child\(search\)/,
      "row.pl(10).gap(3).child(search)",
    );
    source = source.replace(/search\(t, mac, width, hideLogo = false\) \{/, "search(t, mac, width) {");
    source = source.replace(
      /\.when\(!hideLogo, el => el\.child\((image\("frame\/welcome\/herdr\.png"\)\.size\(16\)\.rounded\(4\)\.flex_none\(\))\)\)/,
      ".child($1)",
    );
  }

  source = dropUnusedSvgImport(source).replace(/import\s*\{([^}]+)\}(\s*from\s*"herdr";)/,
    (line, names, from) => /\bpanes\b/.test(names) ? line : "import { panes, " + names.trimStart() + "}" + from);

  source = source.replace(
    /openOverlay\(\{\s*mod:\s*"sheet-side",/g,
    'openOverlay({ mod: "sheet-side-editor",',
  );

  // Bring the earlier floating window or drawer up to date.
  if (source.includes('"sheet-spaces-shellspace"')) {
    return source.replace(/openOverlay\(\{ mod: "shellspace", kind: "window", key: "shellspace(?:-drawer)?", [^\n]*?\}\);/, openDrawer);
  }

  return replace(
    source,
    /^([ \t]*)\.child\(this\.button\(t, "sheet-new-space", "plus", "New space", \(\) => run\("space\.new"\)\)\)/m,
    (_, indent) => [
      `${indent}.child(this.button(t, "sheet-spaces-shellspace", "plus", "Shellspace", () => {`,
      `${indent}  if (!checking()) ${openDrawer}`,
      `${indent}}))`,
    ].join("\n"),
  );
}

/** Gives the + beside Spaces back its own job: a new space. */
export function unpatchSheetSideSource(source) {
  return source.replace(/\.child\(this\.button\(t, "sheet-spaces-shellspace"[^\n]*\n[^\n]*openOverlay\(\{ mod: "shellspace"[^\n]*\n[ \t]*\}\)\)/m,
    '.child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new")))');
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
  if (!file || !["side", "unpatch-side", "unpatch-tabs", "layout"].includes(kind)) {
    throw new Error("Usage: node patch-herdr.mjs <side|unpatch-side|unpatch-tabs|layout> <file>");
  }
  const source = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const patched = kind === "side"
    ? patchSheetSideSource(source)
    : kind === "unpatch-side"
      ? unpatchSheetSideSource(source)
    : kind === "unpatch-tabs"
      ? unpatchSheetTabsSource(source)
      : JSON.stringify(patchLayoutObject(JSON.parse(source)), null, 2) + "\n";
  if (source !== patched) writeFileSync(file, patched);
}
