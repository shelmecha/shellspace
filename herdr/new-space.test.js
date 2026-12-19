import { expect, mock, test } from "bun:test"

// Capture the handlers wired by the actual row renderer without starting Herdr.
const clicks = new Map()
const run = mock(() => {})
function element() {
  let id
  const node = new Proxy({}, {
    get: (_, method) => (arg, build) => {
      if (method === "when" && arg) build(node)
      if (method === "id") {
        id = arg
        clicks.set(id, null)
      }
      if (method === "on_click") clicks.set(id, arg)
      return node
    },
  })
  return node
}
mock.module("gpui-kit", () => ({ View: class {}, div: element, svg: element }))
mock.module("gpui-base", () => ({
  h_flex: element, v_flex: element, Popover: { new: element }, Input: {}, InputState: {},
}))
mock.module("herdr", () => ({
  run, appHome: null, checking: null, closeOverlay: null, exec: null, home: null, layout: null,
  panes: null, pickFiles: null, pickFolder: null, props: null, shared: null, spaces: null,
  theme: null, watchFolder: null, window: null,
}))
const { default: Shellspace } = await import("./mods/shellspace/main.js")

test("only available folder pins open a local space using the exact path, even with an alias", () => {
  const view = new Shellspace()
  const pin = { id: 1, kind: "folder", name: "Design", path: "D:\\Studio & Design", exists: true }
  view.row(pin, {})
  view.row({ ...pin, id: 2, exists: false }, {})
  view.row({ ...pin, kind: "file", path: "D:\\notes.txt" }, {})

  expect(clicks.get("pin-new-space-folder:2")).toBeNull()
  expect(clicks.has("pin-new-space-file:1")).toBe(false)
  expect(run).not.toHaveBeenCalled()
  clicks.get("pin-new-space-folder:1")()
  expect(run).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith("space.new", { folder: pin.path, machine: "" })
})
