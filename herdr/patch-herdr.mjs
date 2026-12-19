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

function replace(source, pattern, substitute, label = "sheet-side") {
  if (!pattern.test(source)) throw new Error(`Unsupported ${label} source near ${pattern.source}`);
  return source.replace(pattern, substitute);
}

export function patchSheetSideSource(source) {
  if (source.includes('Button.new("sheet-shellspace")') && source.includes('key: "shellspace"')) return source;

  // The first installer added a footer button to the user's customized sidebar.
  // Remove only that generated block and keep the surrounding settings controls.
  if (source.includes('id("sheet-shellspace")') && source.includes('"shellspace-dock"')) {
    source = replace(source,
      /^[ \t]*const shellspaceDock = findNode\(layout\(\), "shellspace-dock"\);\r?\n[\s\S]*?^[ \t]*\.child\(svg\("mods\/shellspace\/sticky-note\.svg"\)\.size\(15\)\.flex_none\(\)\);\r?\n/m,
      "");
    source = replace(source,
      /\.child\(shellspace \? h_flex\(\)\.gap\(3\)\.flex_none\(\)\.items_center\(\)\.child\(shellspace\)\.child\(settings\) : settings\);/,
      ".child(settings);");
  }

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
    /import\s*\{([^}]+)\}\s*from\s*"gpui-base";/,
    (match, imports) => {
      const names = imports.split(",").map(s => s.trim()).filter(Boolean);
      return names.includes("Button") ? match : `import { ${[...names, "Button"].join(", ")} } from "gpui-base";`;
    },
  );

  source = replace(
    source,
    /^([ \t]*)\/\/ The window buttons take this row's left side,[^\r\n]+/m,
    (comment, indent) => [
      `${indent}const shellspace = Button.new("sheet-shellspace").size(24).flex_none().flex()`,
      `${indent}  .items_center().justify_center().rounded(5).role("button").accessibility_label("Shellspace")`,
      `${indent}  .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()`,
      `${indent}  .focus(s => s.bg(t.selected)).tab_stop(true).tooltip("Shellspace")`,
      `${indent}  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())`,
      `${indent}  .on_click((_e, cx) => {`,
      `${indent}    cx.stop_propagation();`,
      `${indent}    if (!checking()) openOverlay({ mod: "shellspace", kind: "window", key: "shellspace", width: 400, height: 440 });`,
      `${indent}  })`,
      `${indent}  .child(svg("mods/shellspace/sticky-note.svg").size(14).flex_none());`,
      "",
      comment,
    ].join("\n"),
  );

  const customRow = /return row((?:\.child\(this\.(?:gepaReviewButton|flagTurnButton)\(\)\))*)\.child\(toggle\);/;
  const toolbar = source.match(customRow);
  if (toolbar) {
    // Each optional tool occupies 24 px plus the row's 3 px gap.
    const extra = ((toolbar[1].match(/\.child\(/g) ?? []).length - 1) * 27;
    source = replace(source, /const search = optimizer && width < 220/,
      "const search = width < (optimizer ? " + (242 + extra) + " : " + (215 + extra) + ")");
    source = replace(source, /this\.search\(t, mac, optimizer && width < 310 \? 0 : width\)/,
      "this.search(t, mac, width < (optimizer ? " + (338 + extra) + " : " + (308 + extra) +
      ") ? 0 : width, width < (optimizer ? " + (260 + extra) + " : " + (230 + extra) + "))");
    if (extra > 0) {
      source = replace(source, /row\.pl\(10\)\.gap\(3\)\.child\(search\)/,
        "row.pl(width < 184 ? 2 : 10).gap(width < 184 ? 0 : 3).child(search)");
    }
    source = replace(source, customRow, "return row$1.child(shellspace).child(toggle);");
  } else {
    source = replace(source, /(if \(hasLights\) return [^\r\n]+)\.child\(toggle\);/,
      "$1.child(shellspace).child(toggle);");
    source = replace(source, /\.child\(this\.search\(t, mac, width\)\)\.child\(toggle\);/,
      ".child(this.search(t, mac, width < 238 ? 0 : width, width < 202)).child(shellspace).child(toggle);");
  }
  source = replace(source, /search\(t, mac, width\) \{/, "search(t, mac, width, hideLogo = false) {");
  return replace(source, /\.child\(image\("frame\/welcome\/herdr\.png"\)\.size\(16\)\.rounded\(4\)\.flex_none\(\)\)/,
    '.when(!hideLogo, el => el.child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none()))');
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
