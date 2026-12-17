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

export function patchLayoutObject(layout) {
  const panel = find(layout, "panel");
  const body = find(panel, "panel-body");
  const tabs = find(layout, "tabs");
  if (body?.type !== "stack" || !Array.isArray(body.children) || !tabs?.content)
    throw new Error("Expected #tabs and the #panel-body stack inside #panel.");
  const shellspace = { id: "shellspace", type: "block", content: { mod: "shellspace", props: { bare: true } } };
  const index = body.children.findIndex(child => child.id === "shellspace");
  if (index === -1) body.children.push(shellspace);
  else body.children[index] = shellspace;
  if (tabs.content.mod === "sheet-tabs") tabs.content.mod = "sheet-tabs-editor";
  return layout;
}

function replace(source, pattern, substitute) {
  if (!pattern.test(source)) throw new Error("Unsupported sheet-tabs source near " + pattern.source);
  return source.replace(pattern, substitute);
}

export function patchSheetTabsSource(source) {
  if (source.includes('id("panel-shellspace")') && source.includes("const shellspaceWidth =")) return source;
  const editor = /const toolbarGaps =/.test(source);
  source = replace(source, /^([ \t]*)const enabled = ([^;\r\n]+);/m, (_, indent, enabled) =>
    [
      ...(!editor ? ['const bodyNode = findNode(root, "panel-body");'] : []),
      'const hasShellspaceChild = Boolean(bodyNode?.children?.some(c => c.id === "shellspace"));',
      'const otherPanels = (' + enabled + ').filter(panel => panel !== "shellspace");',
      ...(!editor ? [
        'if (bodyNode?.children?.some(c => c.id === "linear") && !otherPanels.includes("linear")) otherPanels.push("linear");',
      ] : []),
      'const enabled = hasShellspaceChild ? [...otherPanels, "shellspace"] : otherPanels;',
      'const shellspaceWidth = enabled.includes("shellspace") ? 28 : 0;',
      ...(!editor ? [
        'const panelCount = ["files", "changes", "linear"].filter(panel => enabled.includes(panel)).length;',
        'const toolbarGap = 6;',
        'const toolbarGaps = Math.max(0, panelCount + Number(hasShellspaceChild) - 1) * toolbarGap;',
      ] : []),
    ].map(line => indent + line).join("\n"));
  if (editor) {
    source = replace(source, /panelCount \+ Number\(grayswanOn\)/, "panelCount + Number(hasShellspaceChild) + Number(grayswanOn)");
    source = replace(source, /\(panelIcons && panelCount > 0\) \|\| grayswanOn/,
      '(panelIcons && (panelCount > 0 || enabled.includes("shellspace"))) || grayswanOn');
  }
  const control = '.when(panelIcons && enabled.includes("shellspace"), el => el.child(shellspaceButton()))';
  if (editor) {
    source = replace(source, /^([ \t]*)(\.when\(grayswanOn, el => el\.child\(grayswanChip\(\)\)\))/m,
      (_, indent, chip) => indent + control + "\n" + indent + chip);
  } else {
    source = replace(source, /^([ \t]*)(\.when\(panelIcons && enabled\.includes\("files"\)[^\r\n]+\r?\n[ \t]*\.when\(panelIcons && enabled\.includes\("changes"\)[^\r\n]*?\)\)\))/m,
      (_, indent, controls) => indent +
        '.when(panelIcons && (panelCount > 0 || enabled.includes("shellspace")), el => el.child(h_flex().gap(toolbarGap).flex_none().items_center()\n' +
        controls.split(/\r?\n/).map(line => indent + "  " + line.trim()).join("\n") +
        "\n" + indent + '  .when(panelIcons && enabled.includes("linear"), el => el.child(panelButton("linear", "Linear", "mods/linear/linear.svg")))' +
        "\n" + indent + "  " + control + "))");
    source = replace(source, /(const panelWidths = [^;]+);/, '$1 + (enabled.includes("linear") ? 76 : 0);');
    source = replace(source, /const iconWidths = [^;\r\n]+;/, "const iconWidths = panelCount * 32 + toolbarGaps;");
  }
  source = replace(source, /(const panelWidths = [^;]+);/, "$1 + shellspaceWidth" + (editor ? "" : " + toolbarGaps") + ";");
  source = replace(source, /(const iconWidths = [^;]+);/, "$1 + shellspaceWidth;");
  return replace(source, /^([ \t]*)(const panelButton = )/m, (_, indent, start) =>
    [
      'const shellspaceButton = () => {',
      '  const on = panel && !panel.hidden && body?.active === "shellspace";',
      '  return h_flex().id("panel-shellspace").size(28).flex_none().items_center().justify_center().rounded(7)',
      '    .accessibility_label("Shellspace").tooltip("Shellspace")',
      '    .when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)',
      '    .hover(s => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)',
      '    .on_click((_e, cx) => this.choosePanel(space, on ? null : "shellspace", cx))',
      '    .child(svg("mods/shellspace/sticky-note.svg").size(14));',
      '};',
      start,
    ].map(line => indent + line).join("\n"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, file] = process.argv.slice(2);
  if (!file || !["tabs", "layout"].includes(kind)) throw new Error("Usage: node patch-herdr.mjs <tabs|layout> <file>");
  const source = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const patched = kind === "tabs" ? patchSheetTabsSource(source) : JSON.stringify(patchLayoutObject(JSON.parse(source)), null, 2) + "\n";
  if (source !== patched) writeFileSync(file, patched);
}
