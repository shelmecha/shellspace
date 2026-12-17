(() => {
const $ = (selector, root = document) => root.querySelector(selector)
const papers = { Butter: "#eedb9b", Mint: "#bce4ce", Pink: "#f1becd", Lilac: "#d9c7f2" }
const folders = ["Global", "Studio", "Field guide"]
const key = "shellspace:demo:v1"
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

function load() {
  try {
    const data = JSON.parse(sessionStorage.getItem(key))
    if (folders.includes(data?.folder) && folders.every(name =>
      Array.isArray(data.boards[name]) && data.boards[name].every(n =>
        typeof n.body === "string" && Object.hasOwn(papers, n.color)))) {
      for (const folder of folders) {
        for (const note of data.boards[folder]) {
          const { width, height } = note.size ?? {}
          note.size = {}
          if (Number.isFinite(width) && width >= 285 && width <= 1080) note.size.width = width
          if (Number.isFinite(height) && height >= 148 && height <= 800) note.size.height = height
        }
      }
      return data
    }
  } catch { /* Private modes can disable browser storage. */ }
  return samples()
}

let state = load()
let draft, drag
const notes = () => state.boards[state.folder]
const status = $("#status")
const hint = $("#hint")
const dialog = $("dialog")
const idle = "Click to edit. Drag the bottom-right corner to resize."

function store(message = "Saved in this tab.") {
  try {
    sessionStorage.setItem(key, JSON.stringify(state))
    status.textContent = message
  } catch {
    status.textContent = "Storage unavailable. Changes last until reload."
  }
}

function finish(save = true) {
  drag?.cancel()
  if (!draft) return
  const { card, field, note, color, fresh } = draft
  if (save && field.value.trim()) {
    if (fresh) notes().unshift(note)
    note.body = field.value
    note.color = color
    note.size = draft.size
    store()
  } else status.textContent = save && !fresh ? "Empty edit discarded. Use the menu to delete." : "Edit canceled."
  draft = undefined
  menu(card, false)
  card.classList.remove("editing")
  field.value = note.body
  showSize(card, note.size)
  card.style.setProperty("--paper", papers[note.color])
  if (fresh && !note.body) {
    card.remove()
    labelNotes()
  }
  if (card.contains(document.activeElement)) document.activeElement.blur()
  hint.textContent = notes().length ? idle : "Choose + Note to start a new sticky."

}

function menu(card, open) {
  card.classList.toggle("choosing", open)
  $(".menu", card).hidden = !open
  $(".more", card).setAttribute("aria-expanded", String(open))
}

function format(field, mark) {
  let { selectionStart: start, selectionEnd: end, value } = field
  let close = mark === "<u>" ? "</u>" : mark
  if (mark === "• ") {
    start = value.lastIndexOf("\n", start - 1) + 1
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
    field.setAttribute("aria-label", state.folder + " note " + (index + 1))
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
    if (target === note) store("Size saved in this tab.")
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
    status.textContent = "Editing in this tab."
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
      if (idx >= 0) notes().splice(idx, 1)
      store("Note deleted from this tab.")
      render()
    })
  }
  $("#notes")[fresh ? "prepend" : "append"](card)
  if (fresh) {
    labelNotes()
    field.focus()
  }
}

function render() {
  $("#title").textContent = state.folder === "Global" ? "Global board" : state.folder
  $("#notes").replaceChildren()
  notes().forEach(note => mountNote(note))
  labelNotes()
  for (const button of $("#folders").children) {
    if (button.textContent === state.folder) button.setAttribute("aria-current", "page")
    else button.removeAttribute("aria-current")
  }
  hint.textContent = notes().length ? idle : "Choose + Note to start a new sticky."
}
for (const name of folders) {
  const button = document.createElement("button")
  button.textContent = name
  button.onclick = () => {
    finish()
    state.folder = name
    store("Sample folders · Edits stay in this tab.")
    render()
  }
  $("#folders").append(button)
}
$("#add").onclick = () => {
  finish()
  mountNote({ body: "", color: "Butter" }, true)
}
$("#reset").onclick = () => confirmAction("Reset the demo?", "This replaces all notes in this tab with the original examples.", "Reset", () => {
  finish(false)
  state = samples()
  store("Sample notes restored.")
  render()
})
document.addEventListener("pointerdown", event => {
  if (drag) { event.preventDefault(); return }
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
document.addEventListener("keydown", event => {
  if (dialog.open || event.isComposing) return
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
  } else if (!draft && !event.ctrlKey && !event.altKey && !event.metaKey && event.key === "n") {
    event.preventDefault()
    $("#add").click()
  }
})
render()

})()
