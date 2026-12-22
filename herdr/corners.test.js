import { expect, test } from "bun:test"
import { herdrRadius } from "./mods/shellspace/corners.js"

const corners = (size) => ({ radii: [size, size, size, size], outside: "chrome" })
const tree = (pane, sheet) => ({
  id: "root",
  options: { pane_gaps: { default: "off", set: { "8": {
    sheet: { corners: null }, main: { content: { pane: { corners: corners(13) } } },
  } } } },
  children: [{ id: "side", radius: 20 }, { id: "sheet", ...sheet, children: [{ id: "main", content: { tab: "active", pane } }] }],
})

test("the drawer uses the corners Herdr's panes show", () => {
  expect(herdrRadius(tree({}, { corners: corners(11) }), {})).toBe(11)
  expect(herdrRadius(tree({}, { corners: corners(11) }), { pane_gaps: "8" })).toBe(13)
  expect(herdrRadius(tree({ radius: 6 }, { corners: corners(11) }))).toBe(6)
  expect(herdrRadius(tree({}, { corners: null }))).toBe(0)
  expect(herdrRadius(null)).toBe(0)
})
