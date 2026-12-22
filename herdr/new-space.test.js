import { expect, mock, test } from "bun:test"

// Capture the handlers wired by the actual row renderer without starting Herdr.
const clicks = new Map()
const calls = []
let mounted = {}
const run = mock((...args) => { calls.push(["run", ...args]) })
const closeOverlay = mock((id) => { calls.push(["close", id]) })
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
mock.module("gpui-kit", () => ({ View: class {}, div: element, image: element, svg: element }))
mock.module("gpui-base", () => ({
  h_flex: element, v_flex: element, Popover: { new: element }, Input: {}, InputState: {},
}))
mock.module("herdr", () => ({
  run, appHome: null, checking: () => true, closeOverlay, exec: null, home: null, layout: null, layoutOptions: null,
  panes: null, pickFiles: null, pickFolder: null, props: () => mounted, setShared: null, shared: null, spaces: null,
  theme: () => ({ background: "#101010" }), watchFolder: null, window: null,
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

test("New space opens a blank space and closes just its own overlay", () => {
  const click = (props) => {
    mounted = props
    calls.length = 0
    clicks.clear()
    new Shellspace().render({ notify() {} })
    expect(calls).toEqual([])
    clicks.get("shellspace-new-space")()
    return [...calls]
  }
  expect(click({ overlay: "shellspace" })).toEqual([["close", "shellspace"], ["run", "space.new"]])
  expect(click({ overlay: "drawer-1", drawer: 320 })).toEqual([["close", "drawer-1"], ["run", "space.new"]])
  expect(click({ dockId: "dock", overlay: "panel" })).toEqual([["run", "space.new"]])
  expect(click({ bare: true, overlay: "panel" })).toEqual([["run", "space.new"]])
})

test("a finished save leaves a path field that was opened again alone", async () => {
  const view = new Shellspace()
  const cx = { notify() {}, timer: { after() {} } }
  let text = ""
  let pending
  const saves = []
  view.pathInput = { value: () => text, set_value: (value) => { text = value }, focus() {}, blur() {} }
  view.mutate = (_cx, job) => { pending = job(++view.mutationSeq, cx) }
  view.accept = () => {}
  view.command = (_name, [path]) => new Promise((done) => saves.push({ path, done }))

  view.openPath(cx)
  text = "C:\\first"
  view.submitPath(cx)
  view.submitPath(cx)
  const first = pending
  view.closePath(cx)
  view.openPath(cx)
  text = "C:\\second"
  saves[0].done({})
  await first
  expect(view.pathOpen).toBe(true)
  expect(text).toBe("C:\\second")

  view.submitPath(cx)
  expect(saves.map((save) => save.path)).toEqual(["C:\\first", "C:\\second"])
  saves[1].done({})
  await pending
  expect(view.pathOpen).toBe(false)
})
