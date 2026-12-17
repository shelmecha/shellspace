(() => {
  const key = "shellspace:demo:v2"
  const legacyKey = "shellspace:demo:v1"
  const colors = new Set(["Butter", "Mint", "Pink", "Lilac"])
  let baseline = null
  let generation = 0
  let canSave = false
  let migration

  function validate(data) {
    if (!data?.boards || !Object.hasOwn(data.boards, "Global")) return null
    const boards = Object.create(null)
    for (const [name, notes] of Object.entries(data.boards)) {
      if (!Array.isArray(notes)) return null
      boards[name] = []
      for (const note of notes) {
        if (typeof note?.body !== "string" || !colors.has(note.color)) return null
        const size = {}
        const { width, height } = note.size ?? {}
        if (Number.isFinite(width) && width >= 1 && width <= 1080) size.width = width
        if (Number.isFinite(height) && height >= 148 && height <= 800) size.height = height
        boards[name].push({ body: note.body, color: note.color, size })
      }
    }
    const folder = typeof data.folder === "string" && Object.hasOwn(boards, data.folder) ? data.folder : "Global"
    return { folder, boards }
  }

  function load(samples) {
    const firstLoad = generation++ === 0
    let stored
    canSave = false
    try {
      baseline = localStorage.getItem(key)
      if (baseline !== null) stored = validate(JSON.parse(baseline))
      canSave = baseline === null || stored !== null
    } catch {
      // A locked or unreadable store must never be overwritten.
    }
    if (firstLoad && baseline === null) {
      try {
        stored = validate(JSON.parse(sessionStorage.getItem(legacyKey)))
        if (stored) migration = save(stored)
      } catch {
        // Unavailable legacy storage does not prevent using the new store.
      }
    }
    return stored ?? validate(samples())
  }

  function hasChanged() {
    try {
      return localStorage.getItem(key) !== baseline
    } catch {
      return false
    }
  }

  async function save(state, { reset = false } = {}) {
    if (!canSave && !reset) return "unavailable"
    const requestedGeneration = generation
    try {
      const snapshot = JSON.stringify(state)
      const write = () => {
        if (generation !== requestedGeneration || localStorage.getItem(key) !== baseline) return "conflict"
        if (reset && !canSave && baseline !== null) {
          localStorage.setItem(key + ":recovery:" + Date.now(), baseline)
        }
        localStorage.setItem(key, snapshot)
        canSave = true
        baseline = snapshot
        return "saved"
      }
      if (navigator.locks) return await navigator.locks.request(key, write)
      return write()
    } catch {
      return "unavailable"
    }
  }

  window.shellspaceStorage = {
    key, load, save, hasChanged,
    get migration() { return migration },
    get writable() { return canSave },
  }
})()
