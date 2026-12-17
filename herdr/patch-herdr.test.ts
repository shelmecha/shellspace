import { expect, test } from "bun:test"
import { patchLayoutObject, patchSheetSideSource, unpatchSheetTabsSource } from "./patch-herdr.mjs"

test("docks Shellspace beside #sidebar, promotes sheet-side, and migrates legacy #panel-body entries", () => {
  const sidebar = {
    id: "sidebar",
    type: "column",
    children: [
      { id: "sidebar-top", content: { mod: "sheet-side", props: { part: "top" } } },
      { id: "sidebar-footer", content: { mod: "sheet-side", props: { part: "foot" } } },
    ],
  }
  const body = { id: "panel-body", type: "stack", active: "shellspace", children: [{ id: "files" }, { id: "shellspace" }] }
  const layout = { type: "row", children: [sidebar, { id: "work", children: [{ id: "panel", children: [body] }] }] }
  patchLayoutObject(layout)
  const snapshot = JSON.stringify(layout)
  expect(JSON.stringify(patchLayoutObject(layout))).toBe(snapshot)
  expect(layout.children.map((c: any) => c.id)).toEqual(["sidebar", "shellspace-dock", "work"])
  expect(sidebar.children.map((c: any) => c.content.mod)).toEqual(["sheet-side-editor", "sheet-side-editor"])
  const dock = layout.children[1] as any
  expect(dock.hidden).toBe(true)
  expect(dock.size).toEqual({ px: 300 })
  expect(dock.children[1].children[0].content).toEqual({
    mod: "shellspace",
    props: { bare: true, dockId: "shellspace-dock" },
  })
  expect(body.children).toEqual([{ id: "files" }])
  expect(body.active).toBe("files")
  expect(() => patchLayoutObject({ type: "row", children: [] })).toThrow("sidebar")
})

const freshSide = `import { View, div, image } from "gpui-kit";
export default class SheetSide extends View {
  footer(t, narrow) {
    const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup" });
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready), el => el.child(div()));
    if (narrow) return h_flex().child(settings.w(22));
    return h_flex().child(machines).child(settings);
  }
}
`

const editorSide = `import { createGepaReviewButton } from "./gepa-review-sidebar.js";
import { View, div, image } from "gpui-kit";
export default class SheetSide extends View {
  footer(t, narrow) {
    const openMachines = () => openOverlay({ mod: "sheet-side-editor", kind: "popup" });
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready), el => el.child(div()));
    if (narrow) return h_flex().child(settings.w(22));
    return h_flex().child(machines)
      .child(settings);
  }
}
`

for (const [name, source] of [["fresh", freshSide], ["editor", editorSide]]) {
  test("patches " + name + " sidebar footer beside Settings once", () => {
    const patched = patchSheetSideSource(source.replaceAll("\n", "\r\n"))
    expect(patchSheetSideSource(patched)).toBe(patched)
    expect(patched).toContain('import { View, div, image, svg } from "gpui-kit";')
    expect(patched).toContain('mod: "sheet-side-editor"')
    expect(patched).toContain('id("sheet-shellspace").size(26)')
    expect(patched).toContain('findNode(layout(), "shellspace-dock")')
    expect(patched).toContain('run("layout.toggle", { id: shellspaceDock.id })')
    expect(patched).toContain('.child(settings.w(22));')
    expect(patched).toContain('h_flex().gap(3).flex_none().items_center().child(shellspace).child(settings)')
  })
}

test("unpatches legacy top-bar Shellspace button cleanly from sheet-tabs-editor", () => {
  const cleanTabs = `function render() {
    const grayswanOn = inGrayswanCheckout(space, allPanes);
    const enabled = withLinear.filter(panel => panel !== "grayswan");
    const panelCount = ["files", "changes", "linear"].filter(panel => enabled.includes(panel)).length;
    const toolbarGap = 6;
    const toolbarGaps = Math.max(0, panelCount + Number(grayswanOn) - 1) * toolbarGap;
    const panelWidths = 64 + toolbarGaps + linearBadgeWidth;
    const iconWidths = panelCount * 32 + toolbarGaps + linearBadgeWidth;
    const panelButton = () => {};
    return h_flex()
      .when((panelIcons && panelCount > 0) || grayswanOn, el => el.child(h_flex()
        .when(panelIcons && enabled.includes("linear"), el => el.child(panelButton("linear")))
        .when(grayswanOn, el => el.child(grayswanChip()))));
  }`
  const legacyPatchedTabs = `function render() {
    const grayswanOn = inGrayswanCheckout(space, allPanes);
    const hasShellspaceChild = Boolean(bodyNode?.children?.some(c => c.id === "shellspace"));
    const otherPanels = (withLinear.filter(panel => panel !== "grayswan")).filter(panel => panel !== "shellspace");
    const enabled = hasShellspaceChild ? [...otherPanels, "shellspace"] : otherPanels;
    const shellspaceWidth = enabled.includes("shellspace") ? 28 : 0;
    const linearDue = shared("linear.dueToday") ?? 0;
    const panelCount = ["files", "changes", "linear"].filter(panel => enabled.includes(panel)).length;
    const toolbarGap = 6;
    const toolbarGaps = Math.max(0, panelCount + Number(hasShellspaceChild) + Number(grayswanOn) - 1) * toolbarGap;
    const panelWidths = 64 + toolbarGaps + linearBadgeWidth + shellspaceWidth;
    const iconWidths = panelCount * 32 + toolbarGaps + linearBadgeWidth + shellspaceWidth;
    const shellspaceButton = () => {
      const on = panel && !panel.hidden && body?.active === "shellspace";
      return h_flex().id("panel-shellspace").size(28).flex_none().items_center().justify_center().rounded(7)
        .accessibility_label("Shellspace").tooltip("Shellspace")
        .when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(space, on ? null : "shellspace", cx))
        .child(svg("mods/shellspace/sticky-note.svg").size(14));
    };
    const panelButton = () => {};
    return h_flex()
      .when((panelIcons && (panelCount > 0 || enabled.includes("shellspace"))) || grayswanOn, el => el.child(h_flex()
        .when(panelIcons && enabled.includes("linear"), el => el.child(panelButton("linear")))
        .when(panelIcons && enabled.includes("shellspace"), el => el.child(shellspaceButton()))
        .when(grayswanOn, el => el.child(grayswanChip()))));
  }`
  const restored = unpatchSheetTabsSource(legacyPatchedTabs)
  expect(restored).not.toContain("shellspace")
  expect(unpatchSheetTabsSource(cleanTabs)).toBe(cleanTabs)
})

test("fails closed on unknown sheet-side source", () => {
  expect(() => patchSheetSideSource("export default class SheetSide {}")).toThrow("Unsupported sheet-side")
})
