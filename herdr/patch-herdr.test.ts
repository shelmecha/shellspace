import { expect, test } from "bun:test"
import { patchLayoutObject, patchSheetSideSource, unpatchSheetSideSource, unpatchSheetTabsSource } from "./patch-herdr.mjs"

test("removes the old dock, promotes sheet-side, and migrates legacy #panel-body entries", () => {
  const sidebar = {
    id: "sidebar",
    type: "column",
    children: [
      { id: "sidebar-top", content: { mod: "sheet-side", props: { part: "top" } } },
      { id: "sidebar-footer", content: { mod: "sheet-side", props: { part: "foot" } } },
    ],
  }
  const body = { id: "panel-body", type: "stack", active: "shellspace", children: [{ id: "files" }, { id: "shellspace" }] }
  const layout = { type: "row", children: [sidebar, { id: "shellspace-dock", hidden: false }, { id: "work", children: [{ id: "panel", children: [body] }] }] }
  patchLayoutObject(layout)
  const snapshot = JSON.stringify(layout)
  expect(JSON.stringify(patchLayoutObject(layout))).toBe(snapshot)
  expect(layout.children.map(c => c.id)).toEqual(["sidebar", "work"])
  expect(sidebar.children.map((c: any) => c.content.mod)).toEqual(["sheet-side-editor", "sheet-side-editor"])
  expect(body.children).toEqual([{ id: "files" }])
  expect(body.active).toBe("files")
  expect(() => patchLayoutObject({ type: "row", children: [] })).toThrow("sidebar")
})

const freshSide = `import { View, div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, openOverlay, run } from "herdr";
export default class SheetSide extends View {
  search(t, mac, width) {
    return h_flex().child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none());
  }
  top(t, narrow, mac, width) {
    if (narrow) return rail.child(toggle);
    // The window buttons take this row's left side, so the search field sits under them.
    if (hasLights) return h_flex().child(toggle);
    return h_flex().child(this.search(t, mac, width)).child(toggle);
  }
  footer(t, narrow) {
    const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup" });
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready), el => el.child(div()));
    if (narrow) return h_flex().child(settings.w(22));
    return h_flex().child(machines).child(settings);
  }
  spaceList(t, narrow, mac, width) {
    return v_flex()
      .child(this.heading(t, narrow ? "" : "Spaces")
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))));
  }
}
`

const editorSide = freshSide.replace('import { h_flex }', 'import { Button, h_flex }')
  .replace(`    if (hasLights) return h_flex().child(toggle);
    return h_flex().child(this.search(t, mac, width)).child(toggle);`, `    const row = h_flex();
    if (hasLights) row.justify_end();
    else {
      const search = optimizer && width < 220
        ? h_flex().child(searchIcon)
        : this.search(t, mac, optimizer && width < 310 ? 0 : width);
      row.pl(10).gap(3).child(search);
    }
    return row.child(this.gepaReviewButton()).child(toggle);`)

const legacyFooterSide = editorSide
  .replace('import { View, div, image }', 'import { View, div, image, svg }')
  .replace("    if (narrow) return h_flex().child(settings.w(22));", `    const shellspaceDock = findNode(layout(), "shellspace-dock");
    const shellspaceOn = Boolean(shellspaceDock && !shellspaceDock.hidden);
    const shellspace = shellspaceDock && h_flex().id("sheet-shellspace").size(26).flex_none()
      .when(shellspaceOn, el => el.bg(t.selected).text_color(t.accent ?? t.foreground))
      .on_click(() => run("layout.toggle", { id: shellspaceDock.id }))
      .child(svg("mods/shellspace/sticky-note.svg").size(15).flex_none());
    if (narrow) return h_flex().child(settings.w(22));`)
  .replace(".child(machines).child(settings);", ".child(machines).child(shellspace ? h_flex().gap(3).flex_none().items_center().child(shellspace).child(settings) : settings);")

const legacyTopBarSide = editorSide
  .replace('import { View, div, image }', 'import { View, div, image, svg }')
  .replace('search(t, mac, width) {', 'search(t, mac, width, hideLogo = false) {')
  .replace('.child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())', '.when(!hideLogo, el => el.child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none()))')
  .replace("    // The window buttons", `    const shellspace = Button.new("sheet-shellspace").size(24).flex_none().flex()
      .items_center().justify_center().rounded(5).role("button").accessibility_label("Shellspace")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!checking()) openOverlay({ mod: "shellspace", kind: "window", key: "shellspace", width: 400, height: 440 });
      })
      .child(svg("mods/shellspace/sticky-note.svg").size(14).flex_none());

    // The window buttons`)
  .replace("optimizer && width < 220", "width < (optimizer ? 242 : 215)")
  .replace("optimizer && width < 310 ? 0 : width", "width < (optimizer ? 338 : 308) ? 0 : width, width < (optimizer ? 260 : 230)")
  .replace(".child(this.gepaReviewButton()).child(toggle);", ".child(this.gepaReviewButton()).child(shellspace).child(toggle);")

for (const [name, source] of [["fresh", freshSide], ["editor", editorSide], ["legacy footer", legacyFooterSide], ["legacy top bar", legacyTopBarSide]]) {
  test("wires Spaces + to Shellspace and drops top/footer buttons for " + name + " sidebar", () => {
    const patched = patchSheetSideSource(source.replaceAll("\n", "\r\n"))
    expect(patchSheetSideSource(patched)).toBe(patched)
    expect(patched).toContain('import { View, div, image } from "gpui-kit";')
    expect(patched).toContain('mod: "sheet-side-editor"')
    expect(patched).toContain('"sheet-spaces-shellspace", "plus", "Shellspace"')
    const drawer = 'openOverlay({ mod: "shellspace", kind: "window", key: "shellspace-drawer", frame: "none", at: { x: 0, y: 0 }, width: Math.max(336, width) + 364, height: 1, props: { drawer: Math.max(336, width), pane: panes().find(pane => pane.focused && !pane.mod)?.pane } });'
    expect(patched).toContain(drawer)
    expect(patched).toContain('import { panes, checking, openOverlay, run } from "herdr";')
    expect(patched).not.toContain('key: "shellspace",')
    const floating = patched.replace(drawer, 'openOverlay({ mod: "shellspace", kind: "window", key: "shellspace", width: 400, height: 440 });')
    expect(patchSheetSideSource(floating)).toBe(patched)
    expect(patchSheetSideSource(patched.replace(" + 364", " + 24"))).toBe(patched)
    expect(patchSheetSideSource(patched.replaceAll("336", "320").replace(" + 364", ""))).toBe(patched)
    expect(patched).not.toContain('sheet-new-space')
    expect(patched).not.toContain('sheet-shellspace')
    expect(patched).not.toContain('sticky-note.svg')
    expect(patched).not.toContain('shellspace-dock')
    expect(patched).not.toContain('hideLogo')
    expect(patched).toContain('.child(settings.w(22));')
    expect(patched).toContain('.child(machines).child(settings);')
    if (name !== "fresh") {
      expect(patched).toContain('optimizer && width < 220')
      expect(patched).toContain('optimizer && width < 310 ? 0 : width')
      expect(patched).toContain('.child(this.gepaReviewButton()).child(toggle)')
    }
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

test("preserves the extra Flag turn shortcut when migrating a legacy top-bar install", () => {
  const flagged = legacyTopBarSide
    .replace(".child(this.gepaReviewButton()).child(shellspace)", ".child(this.gepaReviewButton()).child(this.flagTurnButton()).child(shellspace)")
    .replace("row.pl(10).gap(3).child(search)", "row.pl(width < 184 ? 2 : 10).gap(width < 184 ? 0 : 3).child(search)")
  const patched = patchSheetSideSource(flagged)
  expect(patched).toContain(".child(this.gepaReviewButton()).child(this.flagTurnButton()).child(toggle)")
  expect(patched).toContain("row.pl(10).gap(3).child(search)")
  expect(patched).not.toContain("sheet-shellspace")
  expect(patchSheetSideSource(patched)).toBe(patched)
})

test("fails closed on unknown sheet-side source", () => {
  expect(() => patchSheetSideSource("export default class SheetSide {}")).toThrow("Unsupported sheet-side")
})

test("removing Shellspace gives the plus its own job back", () => {
  for (const source of [freshSide, editorSide]) {
    const patched = patchSheetSideSource(source)
    const removed = unpatchSheetSideSource(patched)
    expect(patched).toContain("sheet-spaces-shellspace")
    expect(removed).not.toContain("shellspace")
    expect(removed).toContain('.child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new")))')
    expect(removed.split("\n")).toHaveLength(patched.split("\n").length - 2)
    expect(patchSheetSideSource(removed)).toBe(patched)
    expect(unpatchSheetSideSource(removed)).toBe(removed)
  }
})
