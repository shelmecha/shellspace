(() => {
const $ = (selector, root = document) => root.querySelector(selector)
const papers = { Butter: "#eedb9b", Mint: "#bce4ce", Pink: "#f1becd", Lilac: "#d9c7f2" }
const storage = window.shellspaceStorage
const samples = () => ({
  folder: "Studio",
  boards: {
    Global: [
      { body: "This week\nPick up film on Friday", color: "Butter" },
      { body: "Grocery list\nPears, basil, coffee", color: "Mint" }
    ],
    Studio: [
      { body: "Review final proofs\nFriday", color: "Pink" },
      { body: "Cover artwork\nTry a serif title", color: "Lilac" },
      { body: "Export the cover\nPrint & web sizes", color: "Butter" }
    ],
    "Field guide": [
      { body: "Check trail maps\nMark the river crossing", color: "Mint" },
      { body: "Packing list\n• Compass\n• Sketchbook", color: "Butter" }
    ]
  }
})

const selectionKey = "shellspace:active-folder"
function readBoards() {
  const data = storage.load(samples)
  try {
    const selection = sessionStorage.getItem(selectionKey)
    if (selection !== null && Object.hasOwn(data.boards, selection)) data.folder = selection
  } catch { /* Tab preferences are optional. */ }
  return data
}
let state = readBoards()
let draft, drag
const notes = () => state.boards[state.folder]
const status = $("#status")
const hint = $("#hint")
const dialog = $("#confirm-dialog")
const folderDialog = $("#folder-dialog")
const warning = $("#warning")
let pending = 0
let dirty = false
let revision = 0
const idle = "Click to edit. Drag the bottom-right corner to resize."

function warn(conflict) {
  warning.hidden = false
  $("span", warning).textContent = conflict
    ? "Another tab saved changes. Download your copy, then reload to use the newer notes."
    : "Browser storage unavailable. Save a copy before leaving."
  status.textContent = "Changes may be unsaved."
}

async function store(message = "Saved in this browser.", options) {
  const id = ++revision
  pending++
  const result = await storage.save(state, options)
  pending--
  if (id !== revision) return
  dirty = result !== "saved"
  if (dirty) return warn(result === "conflict")
  warning.hidden = true
  if (!draft) status.textContent = message
}

function refresh() {
  finish(false)
  revision++
  state = readBoards()
  dirty = false
  warning.hidden = true
  status.textContent = "Loaded saved notes."
  render()
  if (!storage.writable) warn(false)
}
function checkStorage() {
  if (!storage.hasChanged()) return
  if (pending || dirty || draft || drag || $("dialog[open]")) warn(true)
  else refresh()
}
window.addEventListener("storage", e => {
  if (e.key === storage.key || e.key === null) checkStorage()
})
window.addEventListener("pageshow", checkStorage)
window.addEventListener("beforeunload", e => {
  if (pending || dirty || (draft && (draft.field.value !== draft.note.body ||
      draft.color !== draft.note.color || draft.size !== draft.note.size))) {
    e.preventDefault()
    e.returnValue = true
  }
})
$("#export").onclick = () => {
  finish()
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], {type:"application/json"}))
  link.download = "shellspace-notes.json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
$("#reload").onclick = () => confirmAction("Reload saved notes?", "Unsaved changes here will be lost.", "Reload", refresh)

function expand(card, open) {
  menu(card, false)
  $("#shade").hidden = !open
  for (const element of document.querySelectorAll("header, #warning, aside, section > .heading, footer, .links, article")) {
    if (element !== card) element.inert = open
  }
  card.classList.toggle("expanded", open)
  const button = $(".expand", card)
  button.textContent = open ? "Shrink" : "Expand"
  button.title = button.textContent + " (Ctrl+E)"
  button.setAttribute("aria-expanded", String(open))
  if (open) $("textarea", card).focus({preventScroll:true})
}

function finish(save = true) {
  drag?.cancel()
  if (!draft) return
  const { card, field, note, color, fresh } = draft
  if (save && (field.value.trim() || !fresh)) {
    const empty = !field.value.trim()
    const body = empty ? note.body : field.value
    const changed = fresh || body !== note.body || color !== note.color || draft.size !== note.size
    if (fresh) notes().unshift(note)
    note.body = body
    note.color = color
    note.size = draft.size
    const message = empty ? "Text restored. Use the menu to delete." : "Saved in this browser."
    if (changed) store(message)
    else status.textContent = empty ? message : "No changes."
  } else status.textContent = "Edit canceled."
  draft = undefined
  expand(card, false)
  card.classList.remove("editing")
  if (field.value !== note.body) field.value = note.body
  showSize(card, note.size)
  card.style.setProperty("--paper", papers[note.color])
  if (fresh && !note.body) {
    card.remove()
    labelNotes()
  }
  if (card.contains(document.activeElement) || document.activeElement === document.body) {
    if (card.isConnected) card.focus({preventScroll:true})
    else $("#add").focus()
  }
  hint.textContent = notes().length ? idle : "Choose + Note to start a new sticky."

}

function menu(card, open) {
  card.classList.toggle("choosing", open)
  $(".menu", card).hidden = !open
  $(".more", card).setAttribute("aria-expanded", String(open))
}

function format(field, mark) {
  let { selectionStart: start, selectionEnd: end, value } = field
  if (!value.trim()) {
    hint.textContent = "Type some text before formatting."
    field.focus()
    return
  }
  let close = mark === "<u>" ? "</u>" : mark
  if (mark === "• ") {
    start = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1
    const remove = value.startsWith(mark, start)
    field.setRangeText(remove ? "" : mark, start, start + (remove ? mark.length : 0), "preserve")
    const caret = Math.max(start, end + (remove ? -mark.length : mark.length))
    field.setSelectionRange(caret, caret)
  } else {
    if (start === end && typeof Intl.Segmenter === "function") {
      const word = new Intl.Segmenter(undefined, { granularity: "word" }).segment(value)
      const match = [word.containing(start), word.containing(start - 1)].find(part => part?.isWordLike)
      if (match) { start = match.index; end = start + match.segment.length }
    }
    const remove = value.slice(0,start).endsWith(mark) && value.startsWith(close,end)
    const text = value.slice(start,end)
    const pos = start + (remove ? -mark.length : mark.length)
    if (remove) field.setRangeText(text, pos, end + close.length)
    else field.setRangeText(mark + text + close, start, end)
    field.setSelectionRange(pos, pos + text.length)
  }
  field.focus()
}

function confirmAction(question, detail, action, accept) {
  $("#question").textContent = question
  $("#detail").textContent = detail
  $("#confirm").textContent = action
  dialog.returnValue = ""
  dialog.addEventListener("close", () => {
    if (dialog.returnValue === "yes") accept()
    else draft?.field.focus()
  }, { once: true })
  dialog.showModal()
}

function labelNotes() {
  document.querySelectorAll("#notes textarea").forEach((field, index) => {
    const name = state.folder + " note " + (index + 1)
    field.setAttribute("aria-label", name)
    field.closest("article").setAttribute("aria-label", name)
  })
}

function showSize(card, size) {
  for (const axis of ["width", "height"]) {
    card.style[axis] = Number.isFinite(size?.[axis]) ? size[axis] + "px" : ""
  }
}

function enableResize(card, note) {
  const grip = $(".grip", card)
  const owner = () => draft?.card === card ? draft : note
  function commit(size) {
    const target = owner()
    target.size = size
    showSize(card, size)
    if (target === note) store("Size saved in this browser.")
    else status.textContent = "Size will save with this edit."
  }

  // Use the original rectangle for every move so wrapping neighbors never
  // change the drag origin. Preserve an untouched axis on narrow screens.
  function startSize() {
    const box = card.getBoundingClientRect()
    const room = card.parentElement.getBoundingClientRect().right - box.left
    const original = owner().size
    return (dx, dy) => {
      const size = { ...original }
      const width = Math.min(room, Math.max(285, box.width + dx))
      const height = Math.min(800, Math.max(148, box.height + dy))
      if (Math.abs(width - box.width) >= 1) size.width = Math.floor(width)
      if (Math.abs(height - box.height) >= 1) size.height = Math.round(height)
      return size
    }
  }

  grip.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary || drag) return
    event.preventDefault()
    const { pointerId, clientX, clientY } = event
    grip.setPointerCapture(pointerId)
    const measure = startSize()
    const preview = e => measure(e.clientX - clientX, e.clientY - clientY)
    const cancel = () => {
      drag = undefined
      if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId)
      showSize(card, owner().size)
    }
    drag = { grip, pointerId, cancel, preview }
  }
  const active = e => drag?.grip === grip && drag.pointerId === e.pointerId
  grip.onpointermove = e => {
    if (active(e)) showSize(card, drag.preview(e))
  }
  grip.onpointerup = e => {
    if (!active(e)) return
    const size = drag.preview(e)
    drag = undefined
    commit(size)
  }
  grip.onpointercancel = grip.onlostpointercapture = e => {
    if (active(e)) drag.cancel()
  }
  grip.onkeydown = e => {
    const steps = { ArrowLeft: [-16,0], ArrowRight: [16,0], ArrowUp: [0,-16], ArrowDown: [0,16] }
    if (drag || (!Object.hasOwn(steps, e.key) && e.key !== "Home")) return
    e.preventDefault()
    commit(e.key === "Home" ? undefined : startSize()(...steps[e.key]))
  }
}
window.addEventListener("blur", () => drag?.cancel())
window.addEventListener("resize", () => drag?.cancel())

function mountNote(note, fresh = false) {
  const card = $("#sticky").content.firstElementChild.cloneNode(true)
  const field = $("textarea", card)
  field.value = note.body
  $(".source", card).textContent = state.folder
  showSize(card, note.size)
  enableResize(card, note)
  card.style.setProperty("--paper", papers[note.color])

  field.addEventListener("focus", () => {
    if (draft?.card === card) return
    finish()
    draft = { card, field, note, size: note.size, color: note.color, fresh: !notes().includes(note) }
    card.classList.add("editing")
    hint.textContent = "Click away to save. Esc cancels."
    status.textContent = "Editing in this browser."
    for (const swatch of card.querySelectorAll(".colors button")) {
      swatch.textContent = swatch.title === draft.color ? "✓" : ""
    }
  })
  card.addEventListener("click", event => {
    if (event.target === card) field.focus()
    if (event.target === field) menu(card, false)
  })
  card.addEventListener("mousedown", event => {
    if (event.target.closest("button")) event.preventDefault()
  })
  card.addEventListener("focusout", () => setTimeout(() => {
    if (draft?.card === card && !dialog.open && !card.contains(document.activeElement)) finish()
  }))
  for (const name of Object.keys(papers)) {
    const button = document.createElement("button")
    button.title = name
    button.setAttribute("aria-label", name)
    button.style.setProperty("--tint", papers[name])
    button.onclick = () => {
      draft.color = name
      card.style.setProperty("--paper", papers[name])
      for (const b of $(".colors", card).children) b.textContent = b === button ? "✓" : ""
      menu(card, false)
      field.focus()
    }
    $(".colors", card).append(button)
  }
  $(".expand", card).onclick = () => {
    expand(card, !card.classList.contains("expanded"))
    field.focus({preventScroll:true})
  }
  $(".more", card).onclick = () => {
    field.focus()
    menu(card, $(".menu", card).hidden)
  }
  for (const button of card.querySelectorAll(".tools button, .close")) {
    button.onclick = () => {
      menu(card, false)
      if (button.matches(".done, .close")) finish()
      else format(field, button.dataset.mark || "• ")
    }
  }
  $(".cancel", card).onclick = () => finish(false)
  $(".delete", card).onclick = () => {
    menu(card, false)
    confirmAction("Delete this note?", "Only this demo note will be removed.", "Delete", () => {
      finish(false)
      const idx = notes().indexOf(note)
      if (idx < 0) {
        $("#add").focus()
        return
      }
      notes().splice(idx, 1)
      store("Note deleted from this browser.")
      render()
      const cards = document.querySelectorAll("article")
      const next = cards[idx] || cards[cards.length - 1] || $("#add")
      next.focus()
    })
  }
  $("#notes")[fresh ? "prepend" : "append"](card)
  if (fresh) {
    labelNotes()
    field.focus()
  }
}

function render() {
  try { sessionStorage.setItem(selectionKey, state.folder) } catch { /* In-memory selection still works. */ }
  $("#title").textContent = state.folder === "Global" ? "Global board" : state.folder
  $("#notes").replaceChildren()
  notes().forEach(note => mountNote(note))
  labelNotes()
  actions(false)
  $("#manage").hidden = state.folder === "Global"
  const nav = $("#folders")
  nav.replaceChildren()
  const names = ["Global", ...Object.keys(state.boards).filter(name => name !== "Global")]
  for (const name of names) {
    const button = document.createElement("button")
    button.textContent = name
    if (name === state.folder) button.setAttribute("aria-current", "page")
    button.onclick = () => {
      finish()
      if (name !== state.folder) {
        state.folder = name
        render()
      }
      $("[aria-current]", nav).focus({preventScroll:true})
    }
    nav.append(button)
  }
  const active = $("[aria-current]", nav)
  if (nav.scrollHeight > nav.clientHeight) nav.scrollTop += active.getBoundingClientRect().top - nav.getBoundingClientRect().top
  hint.textContent = notes().length ? idle : "Choose + Note to start a new sticky."
}
function actions(open) {
  if (!open && $("#actions").contains(document.activeElement)) $("#manage").focus()
  $("#actions").hidden = !open
  $("#manage").setAttribute("aria-expanded", String(open))
}
$("#manage").onclick = () => actions($("#actions").hidden)
function editFolder(rename) {
  if (rename && state.folder === "Global") return
  finish()
  actions(false)
  const input = $("#folder-name")
  const error = $("#folder-error")
  $("#folder-title").textContent = rename ? "Rename folder" : "New folder"
  input.value = rename ? state.folder : ""
  error.textContent = ""
  $("form", folderDialog).onsubmit = e => {
    e.preventDefault()
    const name = input.value.trim().normalize()
    const duplicate = Object.keys(state.boards).some(other =>
      (!rename || other !== state.folder) && other.toLowerCase() === name.toLowerCase())
    if (!name || name.length > 60 || duplicate) {
      error.textContent = duplicate ? "That folder already exists." : "Enter a name of 1 to 60 characters."
      input.focus()
      return
    }
    if (rename) {
      const renamed = Object.create(null)
      for (const [key, list] of Object.entries(state.boards)) renamed[key === state.folder ? name : key] = list
      state.boards = renamed
    } else state.boards[name] = []
    state.folder = name
    folderDialog.close()
    render()
    store(rename ? "Folder renamed." : "Folder added.")
    $("#add").focus()
  }
  folderDialog.showModal()
  input.select()
}
$("#new-folder").onclick = () => editFolder(false)
$("#rename").onclick = () => editFolder(true)
$("#cancel-folder").onclick = () => folderDialog.close()
$("#remove").onclick = () => {
  if (state.folder === "Global") return
  finish()
  actions(false)
  const name = state.folder
  confirmAction("Remove “" + name + "”?", "Its notes will move to Global. Files on disk are unaffected.", "Remove", () => {
    state.boards.Global = state.boards.Global.concat(state.boards[name])
    delete state.boards[name]
    state.folder = "Global"
    render()
    $("#folders [aria-current]").focus()
    store("Folder removed. Notes moved to Global.")
  })
}
$("#keys").onclick = () => $("#shortcuts").showModal()
$("#add").onclick = () => {
  finish()
  mountNote({ body: "", color: "Butter" }, true)
}
$("#reset").onclick = () => confirmAction("Reset the demo?", "This replaces every folder and note saved in this browser with the original examples.", "Reset", () => {
  finish(false)
  state = samples()
  state.boards = Object.assign(Object.create(null), state.boards)
  store("Sample notes restored.", { reset: true })
  render()
})
document.addEventListener("pointerdown", event => {
  if (!event.target.closest("#actions, #manage")) actions(false)
  if (drag) { event.preventDefault(); return }
  if (event.target.id === "shade") { event.preventDefault(); return }
  if (draft && !dialog.open && !draft.card.contains(event.target)) {
    const target = event.target.closest("article")?.querySelector("textarea")
    const shifts = draft.fresh && !draft.field.value.trim()
    finish()
    if (shifts && target) {
      event.preventDefault()
      target.focus()
    }
  }
}, true)
$("#shade").onclick = () => finish()
document.addEventListener("keydown", event => {
  if ($("dialog[open]") || event.isComposing) return
  const key = event.key.toLowerCase()
  if (draft?.card.classList.contains("expanded") && key === "tab") {
    const controls = [...draft.card.querySelectorAll("textarea, button")].filter(el => el.getClientRects().length)
    const edge = event.shiftKey ? controls[0] : controls.at(-1)
    if (event.target === edge) {
      event.preventDefault()
      controls[event.shiftKey ? controls.length - 1 : 0].focus()
    }
    return
  }
  if (!$("#actions").hidden && key === "escape") {
    actions(false)
    $("#manage").focus()
    return
  }
  if (draft && (event.ctrlKey || event.metaKey) && key === "e") {
    event.preventDefault()
    $(".expand", draft.card).click()
    return
  }
  if (drag && event.key === "Escape") {
    event.preventDefault()
    drag.cancel()
    return
  }
  if (draft && event.key === "Escape") {
    event.preventDefault()
    if (!$(".menu",draft.card).hidden) { menu(draft.card,false); draft.field.focus() }
    else finish(false)
  } else if (draft && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault()
    finish()
  } else if (!draft && !event.ctrlKey && !event.altKey && !event.metaKey) {
    const target = event.target
    const card = target.closest("article")
    const selected = card || (target === document.body && key === "m" ? $("article") : null)
    const folder = target.closest("#folders button")
    const arrows = ["arrowleft","arrowup","arrowright","arrowdown"]
    if (arrows.includes(key) && (folder || card) && !target.matches(".grip")) {
      const list = [...document.querySelectorAll(folder ? "#folders button" : "article")]
      const step = arrows.indexOf(key) < 2 ? -1 : 1
      const index = list.indexOf(folder || card)
      const next = list[index + step]
      if (next) next.focus()
    } else if (key === "n") $("#add").click()
    else if (key === "f") editFolder(false)
    else if ((key === "e" || key === "r") && state.folder === "Global") status.textContent = "Global is permanent. Press F to add a folder."
    else if (key === "e") editFolder(true)
    else if (key === "r") $("#remove").click()
    else if (key === "?") $("#keys").click()
    else if (key === "m" || (key === "enter" && target === card)) {
      if (selected) $("textarea", selected).focus()
    } else if (key === "d" && selected && !folder) $(".delete", selected).click()
    else return
    event.preventDefault()
  }
})
render()
if (!storage.writable) warn(false)
if (storage.migration) {
  pending++
  storage.migration.then(result => {
    pending--
    if (revision === 0 && result !== "saved") {
      dirty = true
      warn(result === "conflict")
    }
  })
}

})()
