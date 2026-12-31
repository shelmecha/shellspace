import { createCliRenderer, type CliRenderer, type BoxRenderable } from "@opentui/core"
import { board, verticalTarget, type BoardState, type InlineNote } from "./board"
import { form, toggleBullet, type FormData } from "./forms"
import { paper } from "./paper"
import { formatNote } from "./formatting"
import { noteCaret, noteText } from "./note-links"
import { request, browse, ConflictError, readBoard } from "./backend"
import { boardAction, boardPayload, failure } from "./herdr/mods/shellspace/store.mjs"
import { copyBoard } from "./recovery"
import { version } from "./package.json"
import { updateStep, watchUpdates } from "./update"
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import { resolve } from "node:path"
import { copyHighlight, noteClipboard, type NoteClipboard } from "./note-clipboard"

type Board = { folders: BoardState["folders"], notes: (BoardState["notes"][number] & { folder_id: number | null })[] }
type Snapshot = Board & { saved: number | null }

export function mount(renderer: CliRenderer, send: (action: object) => Snapshot = request,
  clipboard?: NoteClipboard) {
  let snapshot = send({ op: "load" })
  let view: BoxRenderable | undefined
  let modal: BoxRenderable | undefined
  type Note = (typeof snapshot.notes)[number]
  type Draft = InlineNote & { prior?: Note; conflict?: string; size?: {width:number; height:number} }
  let draft: Draft | undefined
  const unsavedId = -1
  const noProjects = "No favorites have notes yet."
  const onlyProject = "Only this favorite has notes."
  const state: BoardState = {
    folders: [], notes: [], folderId: null, noteId: null, focus: "folders", message: "",
  }

  function draw() {
    state.folders = snapshot.folders
    const populated = new Set(snapshot.notes.map(note => note.folder_id))
    state.projectsWithNotes = new Set(state.folders.filter(f => populated.has(f.id)).map(f => f.id))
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
    view = board(renderer, state, act, draft, clipboard, openLink)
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
    draft.body = noteText(editor)
    draft.cursor = noteCaret(editor)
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
    if (draft.error?.startsWith("Clipboard ")) draft.setError?.("")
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
          snapshot = send({op, prior, folder:state.folderId, path:result.path ?? "", name:result.name ?? "", color:result.folderColor})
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
    } : undefined, data.kind === "note" ? draft?.editor : undefined, clipboard, openLink)
    renderer.root.add(modal)
  }

  // Opening a link leaves the note, its draft and the caret as they are.
  function openLink(url: string, report = (message: string) => {
    if (draft) return draft.setError?.(message)
    state.message = message
    draw()
  }) {
    try { send({op:"open-link", url}) }
    catch (e) { report((e as Error).message) }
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

  function change(action: object) {
    try { snapshot = send(action) }
    catch (e) { state.message = (e as Error).message }
  }

  function reorder(key: string) {
    const back = key === "up" || key === "left"
    const folders = state.focus === "folders"
    const list: { id: number, pinned?: number }[] = folders ? state.folders : state.notes
    const id = folders ? state.folderId : state.noteId
    const from = list.findIndex(item => item.id === id)
    if (from < 0) return
    let to = from + (back ? -1 : 1)
    if (!folders && (key === "up" || key === "down")) {
      const target = verticalTarget(state, renderer.width, renderer.height, back ? -1 : 1)
      to = list.findIndex(item => item.id === target)
    }
    // Pinned notes always stay above the others.
    while (list[to] && !list[to].pinned !== !list[from].pinned) to += back ? 1 : -1
    if (!list[to] || to === from) return
    const anchor = list[to].id
    change(folders ? {op:"pin-place", key:"folder:" + id, anchor:"folder:" + anchor, after:!back}
      : {op:"note-place", id, anchor, after:!back})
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
      case "f6": {
        if (!clipboard) return
        modal = form(renderer, {
          kind: "clipboard", title: "Sticky note clipboard", clipboardOptions: { ...clipboard.options },
        }, result => {
          try {
            clipboard.persist(result.clipboardOptions!)
            clipboard.options = result.clipboardOptions!
            close()
          } catch { return "Could not save clipboard settings. Try again." }
        }, close, browse)
        renderer.root.add(modal)
        return
      }
      case "q": renderer.destroy(); return
      case "j": {
        // Follow the visible favorites order, even after a drag or an external reorder.
        if (!state.projectsWithNotes?.size) {
          state.message = noProjects
          break
        }
        if (state.projectsWithNotes.size === 1 && state.folderId !== null && state.projectsWithNotes.has(state.folderId)) {
          state.message = onlyProject
          break
        }
        const start = state.folders.findIndex(f => f.id === state.folderId)
        for (let offset = 1; offset <= state.folders.length; offset++) {
          const next = state.folders[(start + offset) % state.folders.length]
          if (state.projectsWithNotes?.has(next.id)) {
            state.folderId = next.id
            break
          }
        }
        break
      }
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
      case "shift+up": case "shift+down": case "shift+left": case "shift+right":
        reorder(key.slice(6))
        break
      case "p":
        if (note) {
          change({op:"note-pin", id:note.id, pinned:!note.pinned})
          state.focus = "notes"
        }
        break
      // A dropped note passes its anchor and side, or its new folder.
      case "place": case "move":
        change(key === "place" ? {op:"note-place", id, anchor:width, after:!!height}
          : {op:"note-move", id, folder:width || null})
        state.noteId = id ?? null
        state.focus = "notes"
        break
      case "f": return edit({kind:"folder",title:"Add favorite"}, "folder")
      case "e":
        if (folder) return edit({kind:"folder", title:"Edit favorite", name:folder.name, path:folder.path, folderColor:folder.color}, "folder", folder)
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
        change({op:"load"})
        break
      default: return
    }
    draw()
  }

  renderer.on("selection", selection => {
    const editor = draft?.editor
    if (editor && selection.selectedRenderables.includes(editor)) {
      copyHighlight(clipboard, editor)
    }
  })
  renderer.keyInput.on("keypress", key => {
    if (modal || key.eventType === "release") return
    if (draft) {
      const command = key.name === "escape" ? "cancel"
        : key.ctrl && key.name === "s" ? "save"
        : key.ctrl && key.name === "g" ? "copy"
        : key.ctrl && !key.shift && key.name === "e" ? "expand" : null
      if (!command) return
      key.preventDefault()
      key.stopPropagation()
      return act(command)
    }
    if (key.ctrl || key.meta) return
    key.preventDefault()
    key.stopPropagation()
    if (state.busy && key.name === "escape") return draw()
    const name = key.name.toLowerCase()
    act(key.shift && ["up", "down", "left", "right"].includes(name) ? "shift+" + name : name)
  })
  renderer.on("resize", () => {
    if (!modal) {
      captureDraft()
      draw()
    }
  })
  draw()
  function refreshBoard(read: () => Board) {
    if (modal || draft || state.busy || renderer.isDestroyed) return
    try {
      const next = read()
      if (JSON.stringify([next.folders, next.notes]) === JSON.stringify([snapshot.folders, snapshot.notes])) return
      snapshot = { ...next, saved: null }
      if (state.message === noProjects || state.message === onlyProject) state.message = ""
      draw()
    } catch { /* Retry after a transient read failure. F5 reports persistent errors. */ }
  }
  const occupied = () => !!modal || !!draft || !!state.busy || renderer.isDestroyed || renderer.width < 60 || renderer.height < 20
  /** False when someone is in the middle of something. */
  function offerUpdate(next: string, download: () => void, later: () => void) {
    if (occupied()) return false
    modal = form(renderer, {
      kind: "confirm", title: "There's a new version. Download it?",
      message: `Shellspace ${next} is out. You have ${version}. Your notes and folders stay as they are, and you can keep working while it downloads.`,
      answers: ["Download Ctrl+S", "Later Esc"],
    }, () => { close(); download() }, () => { close(); later() }, browse)
    renderer.root.add(modal)
    return true
  }
  function say(message: string) {
    if (occupied()) return false
    state.message = message
    draw()
    return true
  }
  return {state, act, refreshBoard, offerUpdate, say}
}

type Pin = ReturnType<typeof request>["pins"][number]
const describe = (pin: Pin) => [pin.key, pin.name, pin.path, ...(pin.noteCount ? [pin.noteCount + " note" + (pin.noteCount === 1 ? "" : "s")] : []),
  ...(pin.exists ? [] : ["[Missing]"])].join("  ")

function friendly(command: string, args: string[], root?: string) {
  const send = (action: object) => request(action, root)
  if (command === "ls") {
    if (args.length) throw new Error("Invalid arguments. Run Shellspace --help.")
    const { pins } = send({ op: "load" })
    if (!pins.length) return console.log("Nothing pinned. Use: shellspace pin PATH")
    const section = (title: string, kind: string) => {
      const rows = pins.filter(pin => pin.kind === kind)
      if (rows.length) console.log([title, ...rows.map(pin => "  " + describe(pin))].join("\n"))
    }
    section("Folders", "folder")
    section("Files", "file")
    return
  }
  if (!args.length) throw new Error("Invalid arguments. Run Shellspace --help.")
  if (command === "pin") {
    let failed = false
    for (const path of args) {
      try {
        const { pins, savedKey } = send({ op: "pin-files", paths: [path] })
        const pin = pins.find(p => p.key === savedKey)
        console.log("Pinned " + (pin ? pin.kind + " " + describe(pin) : path))
      } catch (e) {
        failed = true
        console.error("Shellspace: " + path + ": " + (e as Error).message)
      }
    }
    if (failed) process.exitCode = 1
    return
  }
  if (args.length !== 1) throw new Error("Invalid arguments. Run Shellspace --help.")
  const target = args[0].trim()
  if (!target) throw new Error("Invalid arguments. Run Shellspace --help.")
  const { pins } = send({ op: "load" })
  let match: Pin[]
  if (/^(folder|file):\d+$/.test(target)) match = pins.filter(pin => pin.key === target)
  else if (/^\d+$/.test(target)) match = pins.filter(pin => String(pin.id) === target)
  else {
    const raw = target.replace(/^["']([\s\S]*)["']$/, "$1").trim()
    if (!raw) throw new Error("Invalid arguments. Run Shellspace --help.")
    const canonical = (value: string) => {
      const resolved = resolve(value.replace(/^~(?=[\\/]|$)/, () => homedir()))
      try { return realpathSync.native(resolved).toLowerCase() } catch { return resolved.toLowerCase() }
    }
    const path = canonical(raw)
    match = pins.filter(pin => canonical(pin.path) === path)
  }
  if (!match.length) throw new Error("Nothing pinned matches " + target + ". Run shellspace ls.")
  if (match.length > 1) throw new Error(target + " is ambiguous: use " + match.map(pin => pin.key).join(" or ") + ".")
  const [pin] = match
  send({ op: "unpin", target: pin.key })
  console.log("Unpinned " + pin.key + "  " + pin.name +
    (pin.noteCount ? ". Its " + pin.noteCount + " sticky note" + (pin.noteCount === 1 ? "" : "s") + " moved to Global." : ""))
}

async function run(args: string[]) {
  let root: string | undefined
  if (args[0] === "--data-root") {
    if (!args[1]?.trim() || args[1].startsWith("--")) throw new Error("Invalid arguments. Run Shellspace --help.")
    root = args[1]
    args = args.slice(2)
  }
  const [command, file] = args
  if (["pin", "ls", "unpin"].includes(command)) return friendly(command, args.slice(1), root)
  if (["--pins-list", "--pins-add", "--pins-remove", "--pins-rename", "--board", "--reveal", "--copy-path", "--update"].includes(command)) {
    try {
      let result: object
      const send = (action: object) => request(action, root)
      if (command === "--pins-add") {
        const { pins, saved, savedKey } = send({ op: "pin-files", paths: args.slice(1) })
        result = { pins, saved, savedKey }
      } else if (command === "--pins-list" && args.length === 1) {
        result = { pins: send({ op: "load" }).pins }
      } else if (command === "--pins-remove" && args.length === 2) {
        result = { pins: send({ op: "unpin", target: file }).pins }
      } else if (command === "--pins-rename" && args.length === 3) {
        result = { pins: send({ op: "rename-pin", target: file, name: args[2] }).pins }
      } else if (command === "--board" && args.length <= 2) {
        result = boardPayload(send(boardAction(file, root) ?? { op: "load" }), root)
      } else if (command === "--update" && args.length === 2) {
        result = await updateStep(file, root)
      } else if ((command === "--reveal" || command === "--copy-path") && args.length === 2 && file) {
        send({ op: command === "--reveal" ? "reveal-file" : "copy-path", path: file })
        result = {}
      } else throw new Error("Invalid arguments. Run Shellspace --help.")
      return console.log(JSON.stringify({ ok: true, ...result }))
    } catch (e) {
      process.exitCode = 1
      return console.log(JSON.stringify(failure(e)))
    }
  }
  if (command === "--version") return console.log(version)
  if (command === "--help" || command === "-h") {
    return console.log([
      "Shellspace " + version + "  |  Windows x64",
      "shellspace pin PATH...      Pin folders (synced with Favorites) and files.",
      "shellspace ls               List pinned folders and files.",
      "shellspace unpin TARGET     Unpin by folder:ID, file:ID, path or ID.",
      "F favorite   N note   P pin note   Tab switch   Enter open/edit   F5 refresh   Q quit",
      "Shift+arrows reorder. Drag a note by its top row to move it or drop it on a folder.",
      "Click a note to type. Ctrl+E expands it. Ctrl+S saves. Esc cancels.",
      "Links in notes show by name. Ctrl+click opens one in your browser.",
      "F6 Clipboard: configure copy on highlight or paste on right-click.",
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
    const app = mount(renderer, action => request(action, root), noteClipboard(root))
    const updates = watchUpdates(app, root)
    const poll = setInterval(() => {
      app.refreshBoard(() => readBoard(root))
      updates.tick()
    }, 1100)
    try { await renderer.closed }
    finally {
      clearInterval(poll)
      updates.stop()
    }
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
