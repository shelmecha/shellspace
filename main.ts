import { createCliRenderer, type CliRenderer, type BoxRenderable } from "@opentui/core"
import { board, verticalTarget, type BoardState } from "./board"
import { form, type FormData } from "./forms"
import { request, browse, ConflictError } from "./backend"
import { copyBoard } from "./recovery"
import { version } from "./package.json"

export function mount(renderer: CliRenderer, send = request) {
  let snapshot = send({ op: "load" })
  let view: BoxRenderable | undefined
  let modal: BoxRenderable | undefined
  const state: BoardState = {
    folders: [], notes: [], folderId: null, noteId: null, focus: "folders", message: "",
  }

  function draw() {
    state.folders = snapshot.folders
    if (!state.folders.some(f => f.id === state.folderId)) state.folderId = null
    state.notes = snapshot.notes.filter(n => n.folder_id === state.folderId)
    if (!state.notes.some(n => n.id === state.noteId)) state.noteId = state.notes[0]?.id ?? null
    view?.destroyRecursively()
    view = board(renderer, state, act)
    renderer.root.add(view)
  }

  function close() {
    modal?.destroyRecursively()
    modal = undefined
    draw()
  }

  function edit(data: FormData, op: string, prior?: object) {
    modal = form(renderer, data, (result, saveCopy) => {
      try {
        snapshot = send({
          op, prior: saveCopy ? undefined : prior, folder: saveCopy ? null : state.folderId,
          path: result.path ?? "", name: result.name ?? "",
          body: result.body ?? "", color: result.color ?? 0,
        })
      } catch (e) {
        if (op === "note" && e instanceof ConflictError) {
          return { conflict: "Board changed. Ctrl+G saves this draft as a new Global note." }
        }
        return (e as Error).message
      }
      if (op.endsWith("folder")) {
        state.folderId = snapshot.saved
        state.focus = "folders"
      } else {
        if (saveCopy) state.folderId = null
        state.noteId = snapshot.saved
        state.focus = "notes"
      }
      close()
    }, close, browse)
    renderer.root.add(modal)
  }

  function move(key: string) {
    const delta = key === "up" || key === "left" ? -1 : 1
    if (state.focus === "folders") {
      const ids = [null, ...state.folders.map(f => f.id)]
      const index = ids.indexOf(state.folderId) + delta
      state.folderId = ids[Math.max(0, Math.min(ids.length - 1, index))]
    } else if (state.notes.length) {
      if (key === "up" || key === "down") {
        state.noteId = verticalTarget(state, renderer.width, renderer.height, delta)
        return
      }
      const index = state.notes.findIndex(n => n.id === state.noteId) + delta
      state.noteId = state.notes[Math.max(0, Math.min(state.notes.length - 1, index))].id
    }
  }

  function act(key: string, id?: number, width?: number, height?: number) {
    if (modal || renderer.isDestroyed) return
    if ((renderer.width < 60 || renderer.height < 20) && key !== "q") return
    const folder = state.folders.find(f => f.id === state.folderId)
    const note = state.notes.find(n => n.id === state.noteId)
    state.message = ""
    if (key === "return" || key === "enter") key = state.focus === "folders" ? "o" : "m"
    switch (key) {
      case "q": renderer.destroy(); return
      case "folder":
        state.folderId = id || null
        state.focus = "folders"
        break
      case "note":
        state.noteId = id ?? null
        state.focus = "notes"
        break
      case "resize": {
        const prior = state.notes.find(n => n.id === id)
        if (!prior || !width || !height) return
        try {
          snapshot = send({op: "resize", prior, width, height})
          state.noteId = prior.id
          state.focus = "notes"
        } catch (e) {
          state.message = (e as Error).message
        }
        break
      }
      case "tab":
        state.focus = state.focus === "folders" ? "notes" : "folders"
        break
      case "up": case "down": case "left": case "right":
        move(key)
        break
      case "f": return edit({kind:"folder",title:"Add favorite"}, "folder")
      case "e":
        if (folder) return edit({kind:"folder", title:"Edit favorite", name:folder.name, path:folder.path}, "folder", folder)
        break
      case "r":
        if (folder) return edit({kind:"confirm",title:"Remove favorite?",name:folder.name}, "remove-folder", folder)
        break
      case "n": return edit({kind:"note", title:"New note"}, "note")
      case "m":
        if (note) return edit({kind:"note",title:"Edit note",body:note.body,color:note.color}, "note", note)
        break
      case "d":
        if (note) return edit({kind:"confirm",title:"Delete note?",message:"This permanently removes the selected note."}, "remove-note", note)
        break
      case "o":
        if (folder) {
          try { send({op:"open",path:folder.path}) }
          catch (e) { state.message = (e as Error).message }
        }
        break
      case "f5":
        try { snapshot = send({op:"load"}) }
        catch (e) { state.message = (e as Error).message }
        break
      default: return
    }
    draw()
  }

  renderer.keyInput.on("keypress", key => {
    if (modal || key.ctrl || key.meta || key.eventType === "release") return
    key.preventDefault()
    key.stopPropagation()
    act(key.name.toLowerCase())
  })
  renderer.on("resize", () => { if (!modal) draw() })
  draw()
  return {state, act}
}

async function run(args: string[]) {
  const [command, file] = args
  if (command === "--version") return console.log(version)
  if (command === "--help" || command === "-h") {
    return console.log([
      "Shellspace " + version + "  |  Windows x64",
      "F favorite   N note   Tab switch   Enter open/edit   F5 refresh   Q quit",
      "Ctrl+S saves a form. Esc discards its changes.",
      "Shellspace --backup FILE     Save a snapshot to a new file.",
      "Shellspace --restore FILE    Restore into an empty profile. Close Shellspace first.",
    ].join("\n"))
  }
  if ((command === "--backup" || command === "--restore") && args.length === 2 && file.trim()) {
    const result = copyBoard(command, file)
    return console.log((command === "--backup" ? "Backup saved to " : "Restored to ") + result)
  }
  if (args.length) throw new Error("Invalid arguments. Run Shellspace --help.")
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Open Shellspace in an interactive terminal.")
  const renderer = await createCliRenderer({useMouse:true, enableMouseMovement:true, consoleMode:"disabled", exitOnCtrlC:false})
  try {
    mount(renderer)
    await renderer.closed
  } finally {
    if (!renderer.isDestroyed) renderer.destroy()
  }
}

if (import.meta.main) {
  try { await run(process.argv.slice(2)) }
  catch (e) {
    console.error("Shellspace: " + (e as Error).message)
    process.exitCode = 1
  }
}
