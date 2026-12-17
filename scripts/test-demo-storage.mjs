import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { runInNewContext } from "node:vm"

const script = readFileSync(new URL("../docs/storage.js", import.meta.url), "utf8")
const samples = () => ({ folder: "Global", boards: { Global: [] } })
const makeStorage = () => {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
}
const makeLocks = () => {
  let queue = Promise.resolve()
  return {
    request: (_key, write) => {
      const result = queue.then(write)
      queue = result.catch(() => {})
      return result
    },
  }
}
function tab(localStorage, locks, sessionStorage = makeStorage()) {
  const window = {}
  runInNewContext(script, { window, localStorage, sessionStorage, navigator: { locks } })
  return window.shellspaceStorage
}

test("imports legacy notes, preserves safe sizes, and persists on restart", async () => {
  const local = makeStorage()
  const session = makeStorage()
  const locks = makeLocks()
  session.setItem("shellspace:demo:v1", JSON.stringify({
    folder: "Studio",
    boards: {
      Global: [],
      Studio: [
        { body: "Keep me", color: "Pink", size: { width: 450, height: 99999 } },
      ],
    },
  }))
  const first = tab(local, locks, session)
  const state = first.load(samples)
  assert.equal(state.boards.Studio[0].size.width, 450)
  assert.equal(state.boards.Studio[0].size.height, undefined)
  await locks.request(first.key, () => {})
  const restarted = tab(local, locks)
  assert.equal(restarted.load(samples).boards.Studio[0].body, "Keep me")
  assert.ok(session.getItem("shellspace:demo:v1"))
})

test("a stale tab cannot overwrite the other tab, then can explicitly reload", async () => {
  const local = makeStorage()
  const locks = makeLocks()
  const left = tab(local, locks)
  const right = tab(local, locks)
  const first = left.load(samples)
  const second = right.load(samples)
  first.boards.Global.push({ body: "First", color: "Butter" })
  second.boards.Global.push({ body: "Second", color: "Lilac" })
  const results = await Promise.all([left.save(first), right.save(second)])
  assert.deepEqual(results, ["saved", "conflict"])
  assert.equal(second.boards.Global[0].body, "Second")
  assert.equal(right.hasChanged(), true)
  const updated = right.load(samples)
  assert.equal(updated.boards.Global[0].body, "First")
  assert.equal(right.hasChanged(), false)
  updated.boards.Global.push(second.boards.Global[0])
  assert.equal(await right.save(updated), "saved")
  assert.equal(left.load(samples).boards.Global.length, 2)
})

test("a queued write snapshots state immediately and can be invalidated by reload", async () => {
  const local = makeStorage()
  const app = tab(local, makeLocks())
  const draft = app.load(samples)
  draft.boards.Global.push({ body: "First", color: "Mint" })
  const queued = app.save(draft)
  draft.boards.Global[0].body = "Second"
  assert.equal(await queued, "saved")
  assert.equal(app.load(samples).boards.Global[0].body, "First")
  const stale = app.save(draft)
  app.load(samples)
  assert.equal(await stale, "conflict")
})

test("reserved object keys stay ordinary folder names through save and reload", async () => {
  const app = tab(makeStorage())
  const state = app.load(samples)
  state.boards.__proto__ = []
  state.boards.constructor = []
  state.folder = "__proto__"
  assert.equal(await app.save(state), "saved")
  const loaded = app.load(samples)
  assert.equal(Object.getPrototypeOf(loaded.boards), null)
  assert.ok(Array.isArray(loaded.boards.__proto__))
  assert.ok(Array.isArray(loaded.boards.constructor))
  assert.equal(loaded.folder, "__proto__")
})

test("invalid shared data and unavailable writes are left intact", async () => {
  const local = makeStorage()
  const app = tab(local)
  local.setItem(app.key, "{invalid")
  assert.equal(await app.save(app.load(samples)), "unavailable")
  assert.equal(local.getItem(app.key), "{invalid")
  assert.equal(await app.save(samples(), { reset: true }), "saved")
  assert.deepEqual(JSON.parse(local.getItem(app.key)), samples())
  assert.equal(await app.save(samples()), "saved")
  const readonly = tab({
    getItem: () => null,
    setItem: () => { throw new Error("Storage quota") },
  })
  assert.equal(await readonly.save(readonly.load(samples)), "unavailable")
})

test("a denied persistent store keeps existing per-tab notes readable", async () => {
  const session = makeStorage()
  const data = samples()
  data.boards.Global.push({ body: "Still available", color: "Mint" })
  session.setItem("shellspace:demo:v1", JSON.stringify(data))
  const app = tab({
    getItem: () => { throw new Error("Access denied") },
  }, undefined, session)
  const state = app.load(samples)
  assert.equal(state.boards.Global[0].body, "Still available")
  assert.equal(await app.save(state), "unavailable")
})
