import { Database } from "bun:sqlite"
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { databasePath, request } from "../backend"
import { boardAction, boardPayload, failure } from "./mods/shellspace/store.mjs"

// Capture the handlers wired by the actual row renderer without starting Herdr.
const clicks = new Map()
const calls = []
let mounted = {}
let live = false
let exec = null
let saved = {}
let knownAgents = async () => []
let pickFolder = async () => null
const writeTextFile = mock(async (path, text) => writeFileSync(path, text, { flag: "wx" }))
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
function textState({ value = "" } = {}) {
  const on = {}
  let tokens = []
  let selected = { start: 0, end: 0 }
  return {
    value: () => value, on: (name, run) => { on[name] = run },
    set_value(next) { value = next.text ?? next; tokens = next.tokens ?? [] },
    content: () => ({ text: value, tokens }),
    replace_range_with_token(range, token) { tokens = [...tokens, { range, token }] },
    // Keeps the tokens in front of the change, which is all these tests need.
    type(next, cx) {
      tokens = tokens.filter(({ range, token }) => next.slice(range.start, range.end) === token.text)
      value = next
      selected = { start: next.length, end: next.length }
      on.change?.({}, cx)
    },
    selected_range: () => selected, set_selected_range(range) { selected = range }, focus() {}, blur() {}, release() {},
  }
}
mock.module("gpui-kit", () => ({ View: class {}, div: element, image: element, svg: element }))
mock.module("gpui-base", () => ({
  h_flex: element, v_flex: element, Popover: { new: element }, Input: { new: element }, InputState: { new: textState },
  Textarea: { new: element }, TextareaState: { new: textState },
}))
mock.module("herdr", () => ({
  run, appHome: () => "app", checking: () => !live, closeOverlay, exec: (...args) => exec(...args), home: () => "C:\\Users\\me", knownAgents: () => knownAgents(),
  layout: () => null, layoutOptions: () => ({}), panes: () => [], pickFiles: null, pickFolder: () => pickFolder(), props: () => mounted,
  setShared: (key, value) => { saved[key] = value }, settings: () => ({}), shared: (key) => saved[key] ?? null, spaces: () => [], theme: () => ({ background: "#101010" }),
  watchFolder: () => { throw new Error("Not watched here") }, window: () => null, writeTextFile,
}))
const { default: Shellspace } = await import("./mods/shellspace/main.js")
const { installed } = await import("./mods/shellspace/installed.js")

describe("a new version", () => {
  const program = "C:\\Apps\\Shellspace.exe"
  let view, jobs, cx, sent, answers
  const settle = async () => { while (jobs.length) await jobs.shift() }
  const draw = () => { clicks.clear(); return Boolean(view.updateCard({})) }
  const open = async () => {
    view = new Shellspace()
    view.checkUpdate(cx)
    await settle()
  }

  beforeEach(() => {
    live = true
    saved = {}
    jobs = []
    sent = []
    answers = { check: { current: "1.0.0", version: "1.1.0" }, later: {}, install: { version: "1.1.0" }, drawer: {} }
    Object.assign(installed, { exe: program, version: "1.0.0" })
    cx = { notify() {}, stop_propagation() {}, spawn: (job) => { jobs.push(job(cx)) } }
    exec = async (file, [flag, step], options) => {
      expect([file, flag]).toEqual([program, "--update"])
      sent.push(step)
      if (step === "install") expect(options.timeout).toBe(600000)
      const reply = answers[step]
      return reply ? { code: 0, stdout: JSON.stringify({ ok: true, ...reply }) } : { code: 1, stdout: JSON.stringify({ ok: false, error: "No" }) }
    }
  })
  afterEach(() => { live = false; saved = {}; exec = null; Object.assign(installed, { exe: "", version: "" }) })

  test("a checkout never asks", async () => {
    installed.exe = ""
    await open()
    expect(sent).toEqual([])
    expect(draw()).toBe(false)
  })

  test("one press downloads it, and the drawer's own files wait until it closes", async () => {
    await open()
    expect(draw()).toBe(true)
    clicks.get("shellspace-update-now")(null, cx)
    expect(view.updateState()).toBe("Downloading version 1.1.0. You can keep working.")
    draw()
    expect(clicks.has("shellspace-update-now")).toBe(false)
    await settle()
    expect(view.updateState()).toBe("Version 1.1.0 is ready. Reopen Shellspace to use it.")
    expect(sent).toEqual(["check", "install"])
    await view.close()
    expect(sent).toEqual(["check", "install", "drawer"])
    installed.version = "1.1.0"
    answers.check = { current: "1.1.0", version: null }
    await open()
    expect(draw()).toBe(false)
    await view.close()
    expect(sent.filter(step => step === "drawer")).toHaveLength(1)
  })

  test("Later puts the question away", async () => {
    await open()
    draw()
    clicks.get("shellspace-update-later")(null, cx)
    await settle()
    expect(sent).toEqual(["check", "later"])
    expect(draw()).toBe(false)
    await view.close()
    expect(sent).toEqual(["check", "later"])
  })

  test("a failed update says so and changes nothing", async () => {
    answers.install = null
    await open()
    draw()
    clicks.get("shellspace-update-now")(null, cx)
    await settle()
    expect(view.updateState()).toContain("Update failed")
    await view.close()
    expect(sent).toEqual(["check", "install"])
  })

  test("an update from the Windows app reaches the drawer when it closes", async () => {
    answers.check = { current: "1.1.0", version: null }
    await open()
    expect(draw()).toBe(false)
    await view.close()
    expect(sent).toEqual(["check", "drawer"])
  })
})

describe("starting a space in a folder", () => {
  const pin = { id: 1, kind: "folder", name: "Design", path: "D:\\Studio & Design", exists: true }
  const found = (key, installed = true) => ({ key, name: key, icon: `icons/${key}.svg`, tint: true, installed, run: ["start", key] })
  let view, jobs, cx
  const settle = async () => { while (jobs.length) await jobs.shift() }
  const draw = (row = pin) => { clicks.clear(); view.row(row, {}) }
  const click = (id) => { expect(clicks.get(id)).toBeFunction(); clicks.get(id)(null, cx) }
  const open = async () => {
    draw()
    click("pin-new-space-folder:1")
    await settle()
    view.startOpenedAt = 0
    draw()
  }
  const offered = () => [...clicks.keys()].filter(id => /^pin-start-.+-folder:1$/.test(id)).map(id => id.slice(10, -9))

  beforeEach(() => {
    live = true
    saved = {}
    jobs = []
    run.mockClear()
    view = new Shellspace()
    cx = { notify() {}, stop_propagation() {}, spawn: (job) => { jobs.push(job(cx)) } }
    knownAgents = async () => [found("gemini"), found("codex"), found("claude"), found("pi", false)]
  })
  afterEach(() => { live = false; saved = {} })

  test("only available folders offer it", () => {
    draw({ ...pin, exists: false })
    expect(clicks.get("pin-new-space-folder:1")).toBeNull()
    draw({ ...pin, kind: "file" })
    expect(clicks.has("pin-new-space-file:1")).toBe(false)
  })

  test("the plus trades the row's buttons for Terminal, Claude Code, Codex and the chooser", async () => {
    await open()
    expect(run).not.toHaveBeenCalled()
    expect(offered()).toEqual(["terminal", "claude", "codex", "choose"])
    expect(clicks.has("pin-copy-folder:1")).toBe(false)
    click("pin-start-terminal-folder:1")
    expect(run.mock.calls).toEqual([["space.new", { folder: pin.path, machine: "" }]])
    draw()
    expect(clicks.has("pin-copy-folder:1")).toBe(true)
  })

  test("an AI app starts in the exact folder with Herdr's own command", async () => {
    await open()
    click("pin-start-codex-folder:1")
    expect(run.mock.calls).toEqual([["space.new", { folder: pin.path, machine: "", argv: ["start", "codex"] }]])
  })

  test("a double-click on the plus starts nothing", () => {
    draw()
    click("pin-new-space-folder:1")
    draw()
    click("pin-start-terminal-folder:1")
    expect(run).not.toHaveBeenCalled()
    expect(view.startKey).toBe("folder:1")
  })

  test("chosen apps are remembered, and an app that is gone is left out", async () => {
    await open()
    click("pin-start-choose-folder:1")
    draw()
    expect(clicks.has("pin-starter-pi-folder:1")).toBe(false)
    click("pin-starter-gemini-folder:1")
    click("pin-starter-claude-folder:1")
    draw()
    expect(offered()).toEqual(["terminal", "codex", "gemini", "choose"])
    expect(saved["shellspace.starters"]).toEqual(["codex", "gemini"])

    knownAgents = async () => [found("gemini")]
    view = new Shellspace()
    await open()
    expect(offered()).toEqual(["terminal", "gemini", "choose"])
    saved["shellspace.starters"] = []
    draw()
    expect(offered()).toEqual(["terminal", "choose"])
  })

  test("Terminal works while Herdr looks for apps and when it cannot", async () => {
    knownAgents = async () => { throw new Error("No shell") }
    draw()
    click("pin-new-space-folder:1")
    draw()
    expect(offered()).toEqual(["terminal", "claude", "codex", "choose"])
    expect(clicks.get("pin-start-claude-folder:1")).toBeNull()
    await settle()
    view.startOpenedAt = 0
    draw()
    expect(offered()).toEqual(["terminal", "choose"])
    click("pin-start-terminal-folder:1")
    expect(run).toHaveBeenCalledTimes(1)
  })

  test("a folder can be opened without pinning it, from the picker or a typed path", async () => {
    view.mutate = () => { throw new Error("This must not change the pins") }
    pickFolder = async () => "D:\\Client work\\Harbor"
    view.pickAndOpen(cx)
    await settle()
    expect(view.loose).toMatchObject({ name: "Harbor", path: "D:\\Client work\\Harbor", hint: "Client work" })
    view.accept({ pins: [] })
    view.startOpenedAt = 0
    clicks.clear()
    view.looseRow(view.loose, {})
    click("pin-start-claude-loose")
    expect(run.mock.calls).toEqual([["space.new", { folder: "D:\\Client work\\Harbor", machine: "", argv: ["start", "claude"] }]])
    expect(view.loose).toBeNull()

    const looked = []
    exec = async (_exe, args, { cwd }) => {
      looked.push([args.join(" "), cwd])
      if (cwd.endsWith("gone")) throw new Error("No such folder")
      return { code: 0 }
    }
    let text = "~/Desk & 100%"
    view.pathInput = { value: () => text, set_value() {}, focus() {}, blur() {} }
    Object.assign(view, { pathOpen: true, pathSession: 1 })
    view.openTyped(cx)
    await settle()
    expect(looked).toEqual([["/d /c exit 0", "C:\\Users\\me\\Desk & 100%"]])
    expect([view.pathOpen, view.loose.path]).toEqual([false, "C:\\Users\\me\\Desk & 100%"])

    view.closeStart(cx)
    text = "D:\\gone"
    Object.assign(view, { pathOpen: true, pathSession: 1 })
    view.openTyped(cx)
    await settle()
    expect([view.pathOpen, view.loose, view.actionError]).toEqual([true, null, "No folder found at that path. Check the spelling."])
    pickFolder = async () => null
  })

  test("Esc closes the chooser, then the choices, before the drawer", async () => {
    await open()
    click("pin-start-choose-folder:1")
    const esc = () => view.startEscape({ key: "escape" }, cx)
    expect([esc(), view.startersOpen, view.startKey]).toEqual([true, false, "folder:1"])
    expect([esc(), view.startKey]).toEqual([true, null])
    expect(esc()).toBe(false)
  })
})

test("the card gets narrower before it covers the drawer, and always stays on the screen", () => {
  const view = new Shellspace()
  view.editor = { top: 300, state: textState({ value: "word ".repeat(40) }) }
  const at = (width, drawer = 336) => {
    view.viewWidth = width
    return view.noteGeometry(drawer)
  }
  expect(at(1280)).toMatchObject({ left: 336, width: 300 })
  expect(at(620)).toMatchObject({ left: 336, width: 276 })
  expect(at(620).height).toBeGreaterThanOrEqual(at(1280).height)
  expect(at(500)).toMatchObject({ left: 252, width: 240 })
  expect(at(200).left).toBe(8)
  expect(at(0)).toMatchObject({ left: 336, width: 300 })
  view.viewWidth = 620
  expect(view.noteGeometry()).toMatchObject({ width: 300, height: at(1280).height })
})

test("a note shows its links by name, keeps the full text and opens a link only on Ctrl+click", () => {
  const page = "https://github.com/anthropics/claude-code"
  const view = new Shellspace()
  const opened = []
  const cx = { notify() {}, timer: { after() {} }, open_url: (url) => { opened.push(url) } }
  view.notes = [{ id: 1, body: `See ${page} now`, color: 0, pinned: false, folder: null }]
  view.openNote(view.notes[0], null, cx)
  const edit = view.editor
  const names = () => edit.state.content().tokens.map(({ token }) => token.label)
  expect(edit.state.value()).toBe(edit.was)
  expect(names()).toEqual(["github · claude-code"])

  const typed = `${edit.was} www.b.com `
  for (let end = edit.was.length + 1; end < typed.length; end++) edit.state.type(typed.slice(0, end), cx)
  expect(names()).toHaveLength(1)
  edit.state.type(typed, cx)
  expect(names()).toEqual(["github · claude-code", "b.com"])
  expect(edit.state.value()).toBe(typed)
  expect(edit.state.selected_range()).toEqual({ start: typed.length, end: typed.length })

  const [first, second] = edit.state.content().tokens
  view.clickLink(edit, { ...first, modifiers: { control: false } }, cx)
  expect(opened).toEqual([])
  expect(edit.state.selected_range()).toEqual({ start: first.range.end, end: first.range.end })
  view.clickLink(edit, { ...first, modifiers: { control: true } }, cx)
  view.clickLink(edit, { ...second, modifiers: { control: true } }, cx)
  expect(opened).toEqual([page, "https://www.b.com"])
  view.clickLink(edit, { ...first, modifiers: { control: true } }, { ...cx, open_url() { throw new Error("no browser") } })
  expect(edit.error).toBe("Could not open the link.")

  // Undo opens the last link again. A link that replaces a longer one is short too.
  edit.state.set_value({ text: typed, tokens: [first] })
  edit.state.type(typed, cx)
  expect(names()).toEqual(["github · claude-code"])
  // Redo comes back to the open link, then shortens it itself.
  edit.state.type(edit.was, cx)
  edit.state.type(typed, cx)
  expect(names()).toEqual(["github · claude-code"])
  edit.state.type("See https://github.com/anthropics now", cx)
  expect(names()).toEqual(["github · anthropics"])
})

test("a note card is as tall as its short text, not its hidden addresses", () => {
  const view = new Shellspace()
  const cx = { notify() {}, timer: { after() {} } }
  const height = (body) => {
    view.editor = null
    view.notes = [{ id: 1, body, color: 0, pinned: false, folder: null }]
    view.openNote(view.notes[0], null, cx)
    return view.noteGeometry(336).height
  }
  const lines = (line) => Array(8).fill(line).join("\n")
  expect(height(lines(`[a.com](https://a.com/${"long-".repeat(40)})`))).toBe(height(lines("a.com")))
})

test("New space opens a blank space and closes just its own overlay", () => {
  const click = (props) => {
    mounted = props
    calls.length = 0
    clicks.clear()
    new Shellspace().render({ notify() {} })
    expect(calls).toEqual([])
    clicks.get("shellspace-new-space")(null, { notify() {}, timer: { after: (_ms, run) => run() } })
    return [...calls]
  }
  expect(click({ overlay: "shellspace" })).toEqual([["close", "shellspace"], ["run", "space.new"]])
  expect(click({ overlay: "drawer-1", drawer: 320 })).toEqual([["close", "drawer-1"], ["run", "space.new"]])
  expect(click({ dockId: "dock", overlay: "panel" })).toEqual([["run", "space.new"]])
  expect(click({ bare: true, overlay: "panel" })).toEqual([["run", "space.new"]])
})

test("the drawer slides out before it closes, once", () => {
  mounted = { overlay: "drawer-1", drawer: 336 }
  calls.length = 0
  const view = new Shellspace()
  view.pane = "p1"
  const timers = []
  const cx = { notify() {}, timer: { after: (ms, run) => timers.push([ms, run]) } }
  view.closeDrawer(cx, () => run("space.new"))
  view.closeDrawer(cx, () => run("space.new"))
  expect(view.hiding).toBeTrue()
  const before = [["run", "pane.focus", { pane: "p1" }], ["run", "space.new"]]
  expect(calls).toEqual(before)
  expect(timers).toHaveLength(1)
  expect(timers[0][0]).toBeWithin(16, 177)
  timers[0][1]()
  expect(calls).toEqual([...before, ["close", "drawer-1"]])
})

test("a finished save leaves a path field that was opened again alone", async () => {
  const view = new Shellspace()
  const cx = { notify() {}, timer: { after() {} } }
  let text = ""
  let pending
  const saves = []
  view.pathInput = { value: () => text, set_value: (value) => { text = value }, focus() {}, blur() {} }
  view.mutate = (_cx, _action, send, done) => { pending = done(send(), ++view.mutationSeq, cx) }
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

// The drawer runs against the real store, so these cover the path from a click to the database.
describe("notes", () => {
  let root, sent, jobs, cx, folder
  const store = (action) => request(action, root)
  const notes = () => store({ op: "load" }).notes.map(({ body, folder_id }) => [body, folder_id])
  const add = (body, to = null) => store({ op: "note-add", folder: to, body, color: 0 }).saved
  const settle = async () => { while (jobs.length) await jobs.shift() }
  const draw = (view) => { clicks.clear(); view.render(cx) }
  const click = (id) => {
    expect(clicks.has(id)).toBeTrue()
    clicks.get(id)({ position: { x: 0, y: 100 } }, cx)
  }
  const open = async (dataRoot = root) => {
    mounted = { overlay: "drawer-1", drawer: 320, dataRoot }
    const view = new Shellspace()
    view.init({}, cx)
    view.refresh(cx)
    await settle()
    return view
  }
  const busy = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Board busy. Try again shortly." }) })
  // Herdr stops a closed drawer after 250 ms. Commands that already started finish, but nobody gets their answer.
  const shut = async (view, answers = exec) => {
    const running = []
    exec = (...args) => { const answer = answers(...args); running.push(answer); return answer }
    await Promise.race([view.close(), Bun.sleep(250)])
    exec = () => { throw new Error("Herdr stopped this drawer") }
    jobs.length = 0
    await Promise.allSettled(running)
  }
  const show = async (view, body) => {
    view.openNote(view.notes.find(note => note.body === body) ?? view.newNote(), null, cx)
    await settle()
    return view.editor
  }

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "shellspace-drawer-")))
    folder = store({ op: "folder", path: root, name: "Work" }).folders[0].id
    live = true
    sent = []
    jobs = []
    calls.length = 0
    globalThis.localStorage = { getItem: () => null, setItem() {} }
    cx = {
      notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {}, release() {} }),
      spawn: (job) => { jobs.push(job(cx)) },
      timer: { after: (_ms, run) => run(cx), every: () => ({ cancel() {} }) },
    }
    exec = async (_exe, args) => {
      const [flag, input] = args.slice(args.indexOf("--board"))
      expect(flag).toBe("--board")
      if (JSON.stringify(input ?? "").length > 32000) throw new Error("Windows does not start a command this long")
      let out
      try {
        const action = boardAction(input, root)
        if (action) sent.push(action.op)
        out = { ok: true, ...boardPayload(store(action ?? { op: "load" }), root) }
      } catch (error) { out = failure(error) }
      return { code: out.ok ? 0 : 1, stdout: JSON.stringify(out) }
    }
  })
  afterEach(() => {
    live = false
    delete globalThis.localStorage
    rmSync(root, { recursive: true, force: true })
  })

  test("opening another note saves the first, and unchanged text writes nothing", async () => {
    add("one")
    add("two")
    const view = await open()
    const first = await show(view, "one")
    first.state.type("one, longer", cx)
    expect((await show(view, "two")).was).toBe("two")
    expect(notes()).toEqual([["two", null], ["one, longer", null]])
    view.finishNote(cx)
    await settle()
    expect(view.editor).toBeNull()
    expect(sent).toEqual(["note-edit"])
  })

  test("a new note keeps its folder, an empty one leaves nothing and Esc drops the change", async () => {
    const view = await open()
    view.openNote(view.newNote(folder), null, cx)
    view.editor.state.type("in work", cx)
    view.colorNote(view.currentNote(), 2, cx)
    view.finishNote(cx)
    await settle()
    expect(store({ op: "load" }).notes[0]).toMatchObject({ body: "in work", color: 2, folder_id: folder })

    await show(view, "")
    view.finishNote(cx)
    expect(view.editor).toBeNull()

    ;(await show(view, "in work")).state.type("changed", cx)
    expect(view.noteEscape({ key: "escape" }, cx)).toBeTrue()
    await settle()
    expect(view.editor).toBeNull()
    expect(notes()).toEqual([["in work", folder]])
  })

  test("an emptied note stays open with a message, and closing the drawer waits for it", async () => {
    add("kept")
    const view = await open()
    const edit = await show(view, "kept")
    edit.state.type("  ", cx)
    view.closeDrawer(cx)
    await settle()
    expect(view.editor).toBe(edit)
    expect(edit.error).toStartWith("Write something first.")
    expect(calls).toEqual([])
    edit.state.type("kept on", cx)
    expect(edit.error).toBe("")
    view.closeDrawer(cx)
    await settle()
    expect(calls).toEqual([["close", "drawer-1"]])
    expect(notes()).toEqual([["kept on", null]])
  })

  test("a note that changed elsewhere asks first, and a copy keeps both texts", async () => {
    const id = add("shared", folder)
    const view = await open()
    const edit = await show(view, "shared")
    edit.state.type("mine", cx)
    store({ op: "note-edit", id, body: "theirs", was: "shared" })
    view.finishNote(cx)
    await settle()
    expect(view.editor).toBe(edit)
    expect(edit.conflict).toBeTrue()
    expect(notes()).toEqual([["theirs", folder]])
    draw(view)
    store({ op: "unpin", target: "folder:" + folder })
    click("card-" + id + "-copy")
    await settle()
    expect(view.editor).toBeNull()
    expect(notes()).toEqual([["mine", null], ["theirs", null]])
  })

  test("a failed save keeps the card and its text, and closing it again retries", async () => {
    const view = await open()
    const edit = await show(view, "")
    edit.state.type("later", cx)
    const works = exec
    exec = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Board busy. Try again shortly." }) })
    view.finishNote(cx)
    await settle()
    expect([view.editor === edit, edit.conflict, edit.state.value()]).toEqual([true, false, "later"])
    expect(edit.error).toStartWith("Could not save this note.")
    exec = works
    view.finishNote(cx)
    await settle()
    expect(notes()).toEqual([["later", null]])
  })

  test("changes and text survive when the drawer goes away while the board is busy", async () => {
    const other = add("other")
    add("first", folder)
    const works = exec
    const home = dirname(databasePath(root))
    const waiting = () => readdirSync(home).filter(name => name.startsWith("closing-"))
    const lock = new Database(databasePath(root))
    try {
      for (const text of ["unsaved", "long \"text\" " .repeat(4000)]) {
        const view = await open()
        view.toggleNotePin(view.notes.find(note => note.id === other), cx)
        ;(await show(view, view.notes.find(note => note.id !== other).body)).state.type(text, cx)
        view.updateBoard({ op: "folder-color", key: "folder:" + folder, color: text === "unsaved" ? "blue" : "pink" }, cx)
        lock.exec("BEGIN IMMEDIATE")
        await shut(view)
        expect(waiting()).toHaveLength(1)
        lock.exec("ROLLBACK")
        exec = works
        const next = await open()
        expect(next.notes.map(note => note.body)).toContain(text)
        expect(next.pins[0].color).toBe(text === "unsaved" ? "blue" : "pink")
        expect(waiting()).toEqual([])
      }
    } finally { lock.close() }
    expect(store({ op: "load" }).notes).toHaveLength(2)
  }, 20000)

  test("text typed while a save runs stays in the card and continues the same note", async () => {
    const id = add("a")
    add("other")
    const view = await open()
    const edit = await show(view, "a")
    edit.state.type("a1", cx)
    view.openNote(view.notes.find(note => note.body === "other"), null, cx)
    edit.state.type("a1 plus more", cx)
    await settle()
    expect([view.editor === edit, edit.state.value()]).toEqual([true, "a1 plus more"])
    expect(notes()).toEqual([["other", null], ["a1", null]])
    view.finishNote(cx)
    await settle()
    expect(view.editor).toBeNull()

    const fresh = await show(view, "")
    fresh.state.type("n1", cx)
    view.finishNote(cx)
    fresh.state.type("n1 more", cx)
    await settle()
    expect(view.editor).toBe(fresh)
    view.finishNote(cx)
    fresh.state.type("n1 more still", cx)
    await shut(view)
    expect(notes()).toEqual([["n1 more still", null], ["other", null], ["a1 plus more", null]])
    expect(store({ op: "load" }).notes[2].id).toBe(id)
  })

  test("a new note that is still being saved when the drawer goes away is one note", async () => {
    const works = exec
    const saved = []
    for (const [typed, more] of [["n1", "n1 more"], ["n2", "n2"]]) {
      for (const late of [false, true]) {
        const body = more + late
        const view = await open()
        const edit = await show(view, "")
        edit.state.type(late || typed !== more ? typed : body, cx)
        // The first command can finish long after the drawer.
        if (late) exec = async (...args) => {
          const answer = works(...args)
          await Bun.sleep(400)
          return answer
        }
        view.finishNote(cx)
        if (late) await Bun.sleep(100)
        edit.state.type(body, cx)
        exec = works
        await shut(view)
        exec = works
        saved.unshift([body, null])
        expect(notes()).toEqual(saved)
      }
    }
  })

  test("a second try after a lost answer does not make a second note", async () => {
    const view = await open()
    const edit = await show(view, "")
    edit.state.type("once", cx)
    const works = exec
    exec = async (...args) => {
      await works(...args)
      exec = works
      return { code: 1, stdout: JSON.stringify({ ok: false, error: "Stopped" }) }
    }
    view.finishNote(cx)
    await settle()
    expect(view.editor).toBe(edit)
    edit.state.type("once more", cx)
    view.finishNote(cx)
    await settle()
    expect(view.editor).toBeNull()
    expect(notes()).toEqual([["once more", null]])
  })

  test("a copy that could not be saved says so and keeps the text", async () => {
    const id = add("shared")
    const view = await open()
    const edit = await show(view, "shared")
    edit.state.type("mine", cx)
    store({ op: "note-edit", id, body: "theirs", was: "shared" })
    view.finishNote(cx)
    await settle()
    const works = exec
    exec = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Board busy. Try again shortly." }) })
    view.finishNote(cx, undefined, { copy: true })
    await settle()
    expect([edit.conflict, edit.error, edit.state.value()]).toEqual([true, "Could not save the copy. Try again.", "mine"])
    exec = works
    view.finishNote(cx, undefined, { copy: true })
    await settle()
    expect(view.editor).toBeNull()
    expect(notes()).toEqual([["mine", null], ["theirs", null]])
  })

  test("closing right after Delete closes the drawer and does not bring the note back", async () => {
    const works = exec
    const ids = [add("a"), add("b"), add("c")]
    const start = async (body) => {
      const view = await open()
      const edit = await show(view, body)
      edit.state.type(body + " typed", cx)
      view.deleteNote(view.currentNote(), cx)
      return { view, edit }
    }
    const { view } = await start("a")
    view.closeDrawer(cx)
    await settle()
    expect(calls).toEqual([["close", "drawer-1"]])
    expect(notes()).toEqual([["c", null], ["b", null]])

    await shut((await start("b")).view, works)
    exec = works
    expect(notes()).toEqual([["c", null]])

    const last = await start("c")
    exec = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Board busy. Try again shortly." }) })
    await settle()
    exec = works
    expect(last.view.editor).toBe(last.edit)
    last.view.finishNote(cx)
    await settle()
    expect(store({ op: "load" }).notes).toMatchObject([{ id: ids[2], body: "c typed" }])
  })

  test("Delete on an open card never removes newer text from the other version", async () => {
    const id = add("old")
    const view = await open()
    const edit = await show(view, "old")
    edit.state.type("mine", cx)
    store({ op: "note-edit", id, body: "theirs", was: "old" })
    view.refresh(cx)
    await settle()
    view.requestDelete(view.currentNote(), cx)
    view.deleteNote(view.confirmNote, cx)
    await settle()
    expect(notes()).toEqual([["theirs", null]])
    expect([view.editor === edit, edit.conflict, edit.state.value(), view.actionError]).toEqual([true, true, "mine", ""])

    view.requestDelete(view.currentNote(), cx)
    expect(view.confirmNote).toBeNull()
    expect(edit.error).toContain("Choose what to keep")
    view.finishNote(cx, undefined, { copy: true })
    await settle()
    expect(notes()).toEqual([["mine", null], ["theirs", null]])

    // Unchanged text has nothing to keep, so the card only shows the new text.
    const plain = await show(view, "theirs")
    store({ op: "note-edit", id, body: "newer", was: "theirs" })
    view.deleteNote(view.currentNote(), cx)
    await settle()
    expect([plain.conflict, plain.error]).toEqual([false, expect.stringContaining("Check it before you delete it")])
    view.refresh(cx)
    await settle()
    expect(plain.state.value()).toBe("newer")
    view.deleteNote(view.currentNote(), cx)
    await settle()
    expect(view.editor).toBeNull()
    expect(notes()).toEqual([["mine", null]])
  })

  test("a note that is being deleted cannot be opened and typed in", async () => {
    const [id] = [add("victim"), add("keep")]
    const view = await open()
    const victim = view.notes.find(note => note.id === id)
    view.deleteNote(victim, cx)
    draw(view)
    expect(clicks.has("note-" + id + "-delete")).toBeFalse()
    view.openNote(victim, null, cx)
    expect(view.editor).toBeFalsy()
    await settle()
    expect(notes()).toEqual([["keep", null]])

    // Esc closes the card while its delete still runs.
    const last = view.notes[0]
    await show(view, "keep")
    view.deleteNote(view.currentNote(), cx)
    view.noteEscape({ key: "escape" }, cx)
    view.openNote(last, null, cx)
    expect(view.editor).toBeFalsy()
    await settle()
    expect(notes()).toEqual([])
  })

  test("renaming a folder or typing a path saves the open note first", async () => {
    add("a")
    const view = await open()
    ;(await show(view, "a")).state.type("a1", cx)
    view.startRename(view.pins[0], cx)
    expect(view.renamingKey).toBeNull()
    await settle()
    expect([view.editor, view.renamingKey]).toEqual([null, "folder:" + folder])
    expect(notes()).toEqual([["a1", null]])
    view.cancelRename(cx)

    ;(await show(view, "a1")).state.type("a2", cx)
    view.openPath(cx)
    await settle()
    expect([view.editor, view.pathOpen]).toEqual([null, true])
    expect(notes()).toEqual([["a2", null]])
  })

  test("a save that ends after a newer color choice keeps the new color on screen", async () => {
    add("a")
    const view = await open()
    ;(await show(view, "a")).state.type("a1", cx)
    view.finishNote(cx)
    const works = exec
    const colors = []
    exec = async (...args) => { colors.push(view.pins[0].color); return works(...args) }
    const [pin] = view.pins
    view.pins = [{ ...pin, color: "blue" }]
    view.updateBoard({ op: "folder-color", key: "folder:" + folder, color: "blue" }, cx)
    await settle()
    expect(colors.at(-1)).toBe("blue")
    expect([view.pins[0].color, view.notes[0].body]).toEqual(["blue", "a1"])
  })

  test("a helper that cannot start shows its own message", async () => {
    const view = await open()
    exec = async () => ({ code: 9, stdout: "", stderr: "node: bad option: --experimental-sqlite\n" })
    await expect(view.command("board")).rejects.toThrow("node: bad option: --experimental-sqlite")
  })

  test("changes that wait in line are saved after the drawer closes", async () => {
    const [first, second] = [add("first"), add("second")]
    const works = exec
    const slow = async (...args) => {
      await Bun.sleep(400)
      return works(...args)
    }
    let view = await open()
    const colors = view.pins[0]
    exec = slow
    view.toggleNotePin(view.notes[0], cx)
    view.toggleNotePin(view.notes[1], cx)
    view.updateBoard({ op: "folder-color", key: colors.key, color: "blue" }, cx)
    view.updateBoard({ op: "folder-color", key: colors.key, color: "pink" }, cx)
    view.mutate(cx, { op: "rename-pin", target: colors.key, name: "Renamed" }, () => view.command("rename", [colors.key, "Renamed"]), () => {})
    let shown = 0
    view.mutate(cx, null, async () => { shown++ }, () => {})
    await shut(view)
    exec = works
    expect(shown).toBe(1)
    expect(store({ op: "load" }).notes.map(note => [note.id, note.pinned > 0])).toEqual([[first, true], [second, true]])
    expect(store({ op: "load" }).folders).toMatchObject([{ color: "pink", name: "Renamed" }])

    // The same with text on an open card.
    view = await open()
    ;(await show(view, "second")).state.type("second, longer", cx)
    exec = slow
    view.toggleNotePin(view.notes[1], cx)
    view.toggleNotePin(view.notes[1], cx)
    await shut(view)
    exec = works
    expect(notes().map(([body]) => body)).toEqual(["second, longer", "first"])

    // A drawer with nothing to save starts no command.
    view = await open()
    await show(view, "first")
    const commands = mock(works)
    await shut(view, commands)
    exec = works
    expect(commands).not.toHaveBeenCalled()
    expect(notes().map(([body]) => body)).toEqual(["second, longer", "first"])
  })

  test("another note can get a pin and a color while a note is saved", async () => {
    const [a, b] = [add("a"), add("b")]
    const view = await open()
    const seen = []
    ;(await show(view, "a")).state.type("a1", cx)
    view.finishNote(cx)
    view.toggleNotePin(view.notes.find(note => note.id === b), cx)
    view.colorNote(view.notes.find(note => note.id === b), 3, cx)
    const works = exec
    exec = async (...args) => {
      seen.push(view.notes.map(note => [note.body, note.color, note.pinned]))
      return works(...args)
    }
    await settle()
    expect(seen.at(-1)).toEqual([["b", 3, true], ["a1", 0, false]])
    expect(view.notes.map(note => [note.id, note.body, note.color, note.pinned])).toEqual([[b, "b", 3, true], [a, "a1", 0, false]])
  })

  test("a failed delete keeps the card and its text, also while the drawer closes", async () => {
    add("old")
    const view = await open()
    const edit = await show(view, "old")
    edit.state.type("typed", cx)
    const works = exec
    exec = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Board busy. Try again shortly." }) })
    view.deleteNote(view.currentNote(), cx)
    view.closeDrawer(cx)
    await settle()
    expect(calls).toEqual([])
    expect([view.editor === edit, view.hiding, edit.state.value(), edit.error])
      .toEqual([true, false, "typed", "Could not delete this note. Try again."])

    // The user chose to delete it, so a delete that is still running finishes after the drawer.
    exec = works
    view.deleteNote(view.currentNote(), cx)
    await shut(view)
    exec = works
    expect(notes()).toEqual([])
  })

  test("a failed change stays visible when the next one works", async () => {
    const [a, b] = [add("a"), add("b")]
    const view = await open()
    const works = exec
    let busy = true
    exec = async (...args) => {
      if (!busy) return works(...args)
      busy = false
      return { code: 1, stdout: JSON.stringify({ ok: false, error: "Board busy. Try again shortly." }) }
    }
    const note = (id) => view.notes.find(item => item.id === id)
    view.toggleNotePin(note(a), cx)
    view.toggleNotePin(note(b), cx)
    await settle()
    expect(view.notes.map(({ body, pinned }) => [body, pinned])).toEqual([["b", true], ["a", false]])
    expect(view.actionError).toBe("Could not update Shellspace. Try again.")
    view.toggleNotePin(note(a), cx)
    await settle()
    expect(view.actionError).toBe("")
  })

  test("text goes to the folder that the board names, also before the first answer", async () => {
    const view = await open("")
    ;(await show(view, "")).state.type("somewhere else", cx)
    view.folder = null
    view.finishNote(cx)
    await settle()
    expect(dirname(writeTextFile.mock.lastCall[0])).toBe(dirname(databasePath(root)))
    expect(notes()).toEqual([["somewhere else", null]])
  })

  test("the row buttons pin, delete and open the note", async () => {
    const [a, b] = [add("a"), add("b")]
    const view = await open()
    const order = () => view.notes.map(note => note.body + (note.pinned ? "*" : "")).join(" ")
    draw(view)
    click("note-" + b + "-pin")
    click("note-" + a + "-pin")
    expect(order()).toBe("a* b*")
    await settle()
    expect(order()).toBe("a* b*")
    draw(view)
    click("note-" + a + "-pin")
    // Its own place is known only after the answer, so the row does not jump twice.
    expect(order()).toBe("a b*")
    await settle()
    expect(order()).toBe("b* a")

    click("note-" + a + "-delete")
    expect(notes()).toHaveLength(2)
    draw(view)
    click("note-delete-delete-" + a)
    await settle()
    expect(notes()).toEqual([["b", null]])
    draw(view)
    click("note-" + b + "-row")
    await settle()
    expect(view.editor.was).toBe("b")
  })

  test("a drag reorders notes or moves one to a folder, and Esc cancels it", async () => {
    const [a, b] = [add("a"), add("b")]
    const view = await open()
    const press = (id) => { view.noteDrag = { id, start: { x: 0, y: 0 }, moved: false } }
    const at = { pressed_button: "left", position: { x: 0, y: 50 } }
    const order = () => notes().map(([body]) => body).join("")
    press(a)
    view.moveNoteDrag(at, undefined, cx, b)
    view.noteEscape({ key: "escape" }, cx)
    press(a)
    view.dragOver(view.pins[0], at, cx)
    view.noteEscape({ key: "escape" }, cx)
    await settle()
    expect(notes()).toEqual([["b", null], ["a", null]])
    press(a)
    view.moveNoteDrag(at, undefined, cx, b)
    view.endDrag(cx)
    await settle()
    expect(order()).toBe("ab")
    press(b)
    view.dragOver(view.pins[0], at, cx)
    view.endDrag(cx)
    await settle()
    expect(notes()).toEqual([["a", null], ["b", folder]])
    expect(sent).toEqual(["note-place", "note-move"])
  })
})

test("an older app cannot hide the colors: the bridge answers instead", async () => {
  live = true
  mounted = {}
  const asked = []
  exec = async (file, args) => {
    asked.push(file)
    const pin = { key: "folder:1", ...(file === "node" ? { color: "blue" } : {}) }
    return { code: 0, stdout: JSON.stringify({ ok: true, pins: [pin] }) }
  }
  try {
    expect((await new Shellspace().command("add", ["C:\\A"])).pins[0].color).toBe("blue")
    expect(asked).toEqual(["app/mods/shellspace/Shellspace.exe", "node"])
  } finally { live = false }
})
