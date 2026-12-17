import { expect, test } from "bun:test"
import { patchLayoutObject, patchSheetTabsSource } from "./patch-herdr.mjs"

test("patches the panel and tab mod without changing stack selection", () => {
  const tabs = { id: "tabs", content: { mod: "sheet-tabs", props: { compact: true } } }
  const body = { id: "panel-body", type: "stack", active: "files", children: [{ id: "files" }] }
  const layout = { children: [tabs, { id: "panel", children: [body] }] }
  patchLayoutObject(layout)
  const snapshot = JSON.stringify(layout)
  expect(JSON.stringify(patchLayoutObject(layout))).toBe(snapshot)
  expect(tabs.content).toEqual({ mod: "sheet-tabs-editor", props: { compact: true } })
  expect(body.active).toBe("files")
  expect(body.children).toEqual([{id:"files"}, {id:"shellspace", type:"block", content:{mod:"shellspace",props:{bare:true}}}])
  expect(() => patchLayoutObject({})).toThrow("panel-body")
})

const fresh = `
function render() {
  const enabled = shared("workspace.panels") ?? ["files", "changes"];
  const panelWidths = 64;
  const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;
  const panelButton = () => {};
  return h_flex().child(h_flex()
    .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files")))
    .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes"))));
}
`
const editor = `
function render() {
  const bodyNode = findNode(root, "panel-body");
  const enabled = withLinear.filter(panel => panel !== "grayswan");
  const panelCount = ["files", "changes", "linear"].filter(panel => enabled.includes(panel)).length;
  const toolbarGaps = Math.max(0, panelCount + Number(grayswanOn) - 1) * toolbarGap;
  const panelWidths = 64 + toolbarGaps;
  const iconWidths = panelCount * 32 + toolbarGaps;
  const panelButton = () => {};
  return h_flex()
    .when((panelIcons && panelCount > 0) || grayswanOn, el => el.child(h_flex()
      .when(panelIcons && enabled.includes("linear"), el => el.child(panelButton("linear")))
      .when(grayswanOn, el => el.child(grayswanChip()))));
}
`

for (const [name, source] of [["fresh", fresh], ["editor", editor]]) {
  test("patches " + name + " toolbar once with a fixed sticky-note slot", () => {
    const patched = patchSheetTabsSource(source.replaceAll("\n", "\r\n"))
    expect(() => new Function(patched)).not.toThrow()
    expect(patchSheetTabsSource(patched)).toBe(patched)
    expect(patched).toContain('id("panel-shellspace").size(28)')
    expect(patched).toContain('on ? null : "shellspace"')
    expect(patched).toContain('c.id === "shellspace"')
    expect(patched.match(/\+ shellspaceWidth/g)).toHaveLength(2)
    expect(patched).toContain('panelCount > 0 || enabled.includes("shellspace")')
    if (name === "editor") {
      expect(patched).toContain("panelCount + Number(hasShellspaceChild) + Number(grayswanOn)")
      expect(patched.indexOf('.child(panelButton("linear"))')).toBeLessThan(patched.indexOf(".child(shellspaceButton())"))
      expect(patched.indexOf(".child(shellspaceButton())")).toBeLessThan(patched.indexOf(".child(grayswanChip())"))
    }
  })
}

test("fails closed on unknown sheet-tabs source", () => {
  expect(() => patchSheetTabsSource("export default class Tabs {}")).toThrow("Unsupported sheet-tabs")
})
