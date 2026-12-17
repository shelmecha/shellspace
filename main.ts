import { createCliRenderer, type CliRenderer, type BoxRenderable } from "@opentui/core"
import { board, verticalTarget, type BoardState, type InlineNote } from "./board"
import { form, toggleBullet, type FormData } from "./forms"
import { paper } from "./paper"
import { formatNote } from "./formatting"
import { request, browse, ConflictError, readFavorites } from "./backend"
import { copyBoard } from "./recovery"
import { version } from "./package.json"

export function mount(renderer: CliRenderer, send: (action: object) => Omit<ReturnType<typeof request>, "pins"> = request) {
  let snapshot = send({ op: "load" })
  let view: BoxRenderable | undefined
  let modal: BoxRenderable | undefined
  type Note = (typeof snapshot.notes)[number]
  type Draft = InlineNote & { prior?: Note; conflict?: string; size?: {width:number; height:number} }
  let draft: Draft | undefined
  const unsavedId = -1
  const state: BoardState = {
    folders: [], notes: [], folderId: null, noteId: null, focus: "folders", message: "",
  }

  function draw() {
    state.folders = snapshot.folders
    if (!state.folders.some(f => f.id === state.folderId)) state.folderId = null
    state.notes = snapshot.notes.filter(n => n.folder_id === state.folderId)
    if (draft && !draft.prior) state.notes.unshift({id:unsavedId, body:draft.body, color:draft.color})
    if (draft?.size) {
      const { id, size } = draft
      state.notes = state.notes.map(note => note.id === id ? {...note, ...size} : note)
    }
    if (!state.notes.some(n => n.id === state.noteId)) state.noteId = state.notes[0]?.id ?? null
    // Keep native undo, redo and selection when changing the editor's container.
    const editor = draft?.editor
    if (editor && !editor.isDestroyed) editor.parent?.remove(editor)
    view?.destroyRecursively()
    view = board(renderer, state, act, draft)
    renderer.root.add(view)
  }

  function close() {
    modal?.destroyRecursively()
    modal = undefined
    if (draft) state.message = ""
    draft = undefined
    draw()
  }

  function captureDraft() {
    const editor = draft?.editor
    if (!draft || !editor || editor.isDestroyed) return
    draft.body = editor.plainText
    draft.cursor = editor.cursorOffset
  }

  function beginNote(prior?: Note, x?: number, y?: number, anchor = state.noteId, dragStart?: InlineNote["dragStart"]) {
    const id = prior?.id ?? unsavedId
    draft = {
      id, prior, dragStart, body: prior?.body ?? "", color: prior?.color ?? 0,
      anchor: prior ? anchor : undefined,
      point: x !== undefined && y !== undefined ? {x,y} : undefined,
    }
    state.noteId = id
    state.focus = "notes"
    draw()
  }

  function saveNote(body: string, color: number, prior?: Note, copy = false) {
    snapshot = send({op:"note", body, color, size:draft?.size,
      prior: copy ? undefined : prior, folder: copy ? null : state.folderId})
    if (copy) state.folderId = null
    state.noteId = snapshot.saved
    state.focus = "notes"
  }

  // A failed write must keep the same editor, caret and undo history alive.
  function finishNote(leaving = false, copy = false) {
    if (!draft) return true
    captureDraft()
    const {prior, body, color} = draft
    const unchanged = prior && !draft.size && body === prior.body && color === prior.color
    const emptyNew = !prior && !body.trim()
    if (copy || (!unchanged && !(leaving && emptyNew))) {
      try {
        saveNote(body, color, prior, copy)
      } catch (e) {
        if (e instanceof ConflictError) draft.conflict = "Board changed. Ctrl+G saves a Global copy."
        draft.error = draft.conflict ?? (e as Error).message
        if (draft.editor && !draft.editor.isDestroyed) {
          draft.setError?.(draft.error)
          draft.editor.focus()
        } else {
          draw()
        }
        return false
      }
    }
    draft = undefined
    return true
  }

  function expandNote() {
    if (!draft) return
    captureDraft()
    const {prior, body, color, cursor, conflict} = draft
    edit({kind:"note", title:prior ? "Edit note" : "New note", body, color, cursor, conflict}, "note", prior)
  }

  function edit(data: FormData, op: string, prior?: object) {
    modal = form(renderer, data, (result, saveCopy) => {
      try {
        if (op === "note") {
          saveNote(result.body ?? "", result.color ?? 0, draft?.prior, saveCopy)
        } else {
          snapshot = send({op, prior, folder:state.folderId, path:result.path ?? "", name:result.name ?? ""})
        }
      } catch (e) {
        if (op === "note" && e instanceof ConflictError) {
          return { conflict: "Board changed. Ctrl+G saves this draft as a new Global note." }
        }
        return (e as Error).message
      }
      if (op.endsWith("folder")) {
        state.folderId = snapshot.saved
        state.focus = "folders"
      } else if (op !== "note") {
        state.noteId = snapshot.saved
        state.focus = "notes"
      }
      close()
    }, close, browse, data.kind === "note" ? result => {
      if (!draft) return
      const editor = draft.editor
      if (editor && !editor.isDestroyed) editor.parent?.remove(editor)
      modal?.destroyRecursively()
      modal = undefined
      draft.body = result.body ?? ""
      draft.color = result.color ?? 0
      draft.cursor = result.cursor
      draft.conflict = result.conflict
      draft.error = result.conflict
      draw()
    } : undefined, data.kind === "note" ? draft?.editor : undefined)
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

  function act(key: string, id?: number, width?: number, height?: number, dragStart?: InlineNote["dragStart"]) {
    if (modal || renderer.isDestroyed) return
    if ((renderer.width < 60 || renderer.height < 20) && key !== "q") return
    const pageAnchor = draft?.anchor ?? state.noteId
    if (draft) {
      if (key === "cancel") return close()
      if (key === "expand") return expandNote()
      if (key === "bullet") {
        if (draft.editor) toggleBullet(renderer, draft.editor)
        return
      }
      if (["bold","italic","underline","strike"].includes(key)) {
        const editor = draft.editor
        if (editor && !editor.isDestroyed) {
          const selection = editor.getSelection()
          renderer.clearSelection()
          formatNote(editor, key, selection)
          editor.focus()
        }
        return
      }
      if (key === "color" || key === "tint") {
        const color = key === "color" ? (draft.color + 1) % paper.length : id
        if (color === undefined || !paper[color]) return
        draft.color = color
        draft.setTint?.(color)
        return
      }
      if (key === "copy" && !draft.conflict) return
      if (key === "save" || key === "copy" || key === "blur") {
        if (finishNote(key === "blur", key === "copy")) {
          state.message = ""
          draw()
        }
        return
      }
      if (key === "up" || key === "down") return
      if (key === "inline" && id === draft.id) {
        draft.editor?.focus()
        return
      }
      if (key === "resize" && id === draft.id && width && height) {
        captureDraft()
        draft.size = {width, height}
        return draw()
      }
      if (!finishNote(true)) return
    }
    const folder = state.folders.find(f => f.id === state.folderId)
    const note = snapshot.notes.find(n => n.id === state.noteId && n.folder_id === state.folderId)
    if (key === "return" || key === "enter") key = state.focus === "folders" ? "o" : "m"
    // The status line and page anchor determine the card rectangle under the pointer.
    if (key !== "inline" && key !== "m") state.message = ""
    switch (key) {
      case "q": renderer.destroy(); return
      case "folder":
        state.folderId = id || null
        state.focus = "folders"
        break
      case "inline": {
        const target = snapshot.notes.find(n => n.id === id && n.folder_id === state.folderId)
        if (target) return beginNote(target, width, height, pageAnchor, dragStart)
        break
      }
      case "note":
        state.noteId = id ?? null
        state.focus = "notes"
        break
      case "resize": {
        const prior = snapshot.notes.find(n => n.id === id && n.folder_id === state.folderId)
        if (!prior || !width || !height) break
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
      case "n": return beginNote()
      case "m":
        if (note) return beginNote(note)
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
    if (modal || key.eventType === "release") return
    if (draft) {
      const command = key.name === "escape" ? "cancel"
        : key.ctrl && key.name === "s" ? "save"
        : key.ctrl && key.name === "g" ? "copy"
        : key.ctrl && key.name === "e" ? "expand" : null
      if (!command) return
      key.preventDefault()
      key.stopPropagation()
      return act(command)
    }
    if (key.ctrl || key.meta) return
    key.preventDefault()
    key.stopPropagation()
    act(key.name.toLowerCase())
  })
  renderer.on("resize", () => {
    if (!modal) {
      captureDraft()
      draw()
    }
  })
  draw()
  function refreshFavorites(read: () => BoardState["folders"]) {
    if (modal || draft || renderer.isDestroyed) return
    try {
      const next = read()
      if (JSON.stringify(next) === JSON.stringify(snapshot.folders)) return
      snapshot = send({op:"load"})
      draw()
    } catch { /* Retry after a transient read failure. F5 reports persistent errors. */ }
  }
  return {state, act, refreshFavorites}
}

async function run(args: string[]) {
  let root: string | undefined
  if (args[0] === "--data-root") {
    if (!args[1]?.trim() || args[1].startsWith("--")) throw new Error("Invalid arguments. Run Shellspace --help.")
    root = args[1]
    args = args.slice(2)
  }
  const [command, file] = args
  if (["--pins-list", "--pins-add", "--pins-remove", "--reveal", "--copy-path"].includes(command)) {
    try {
      let result: object
      const send = (action: object) => request(action, root)
      if (command === "--pins-add") {
        const { pins, saved } = send({ op: "pin-files", paths: args.slice(1) })
        result = { pins, saved }
      } else if (command === "--pins-list" && args.length === 1) {
        result = { pins: send({ op: "load" }).pins }
      } else if (command === "--pins-remove" && args.length === 2) {
        const id = Number(file)
        if (!/^\d+$/.test(file) || !Number.isSafeInteger(id) || id < 1) throw new Error("Invalid pin ID.")
        result = { pins: send({ op: "unpin-file", id }).pins }
      } else if ((command === "--reveal" || command === "--copy-path") && args.length === 2 && file) {
        send({ op: command === "--reveal" ? "reveal-file" : "copy-path", path: file })
        result = {}
      } else throw new Error("Invalid arguments. Run Shellspace --help.")
      return console.log(JSON.stringify({ ok: true, ...result }))
    } catch (e) {
      process.exitCode = 1
      return console.log(JSON.stringify({ ok: false, error: (e as Error).message }))
    }
  }
  if (command === "--version") return console.log(version)
  if (command === "--help" || command === "-h") {
    return console.log([
      "Shellspace " + version + "  |  Windows x64",
      "F favorite   N note   Tab switch   Enter open/edit   F5 refresh   Q quit",
      "Click a note to type. Ctrl+E expands it. Ctrl+S saves. Esc cancels.",
      "Shellspace --backup FILE     Save a snapshot to a new file.",
      "Shellspace --restore FILE    Restore into an empty profile. Close Shellspace first.",
    ].join("\n"))
  }
  if ((command === "--backup" || command === "--restore") && args.length === 2 && file.trim()) {
    const result = copyBoard(command, file, root)
    return console.log((command === "--backup" ? "Backup saved to " : "Restored to ") + result)
  }
  if (args.length) throw new Error("Invalid arguments. Run Shellspace --help.")
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Open Shellspace in an interactive terminal.")
  const renderer = await createCliRenderer({useMouse:true, enableMouseMovement:true, consoleMode:"disabled", exitOnCtrlC:false})
  try {
    const app = mount(renderer, action => request(action, root))
    const poll = setInterval(() => app.refreshFavorites(() => readFavorites(root)), 1100)
    try { await renderer.closed }
    finally { clearInterval(poll) }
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
