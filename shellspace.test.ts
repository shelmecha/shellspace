import {test, expect} from "bun:test"
import {mkdirSync, mkdtempSync, rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {createTestRenderer} from "@opentui/core/testing"
import {readBoard, request} from "./backend"
import {mount} from "./main"
import {TextareaRenderable} from "@opentui/core"

async function isolated(run: (tmp:string)=>Promise<void>) {
  const tmp = mkdtempSync(join(tmpdir(),"Shellspace test & "))
  try {
    await run(tmp)
  } finally {
    rmSync(tmp, {recursive:true,force:true})
  }
}

test("add a favorite, write and edit a note, reopen and remove the favorite", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const t = await createTestRenderer({width:80,height:24})
  try {
    const { state } = mount(t.renderer,send)
    const key = async (s:string,ctrl=false) => {
      t.mockInput.pressKey(s,{ctrl})
      if (s === "ESCAPE") await Bun.sleep(100)
      await t.flush()
    }
    await t.flush()
    await key("f")
    await t.mockInput.pasteBracketedText(tmp)
    await key("TAB")
    await key("TAB")
    await t.mockInput.typeText("My Studio")
    await key("s",true)
    expect(state.folders[0]?.path).toBe(tmp)
    expect(state.folders[0]?.name).toBe("My Studio")
    const lines = t.captureCharFrame().split("\n")
    const y = lines.findIndex(l=>l.includes("+ Note"))
    await t.mockMouse.click(lines[y].indexOf("+ Note")+1,y)
    await t.flush()
    await t.mockInput.pasteBracketedText("Line one\n雪 and [notes]")
    await key("s",true)
    expect(state.notes[0]?.body).toBe("Line one\n雪 and [notes]")
    await key("m")
    expect(t.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)
    await key("ESCAPE")
    expect(t.captureCharFrame()).not.toContain("Save Ctrl+S")
    expect(state.notes.length).toBe(1)
    await key("r")
    await key("ESCAPE")
    expect(state.folders.length).toBe(1)
    const saved = send({op:"load"})
    expect(saved.notes[0].folder_id).toBe(saved.folders[0].id)
    const moved = send({op:"remove-folder", prior:saved.folders[0]})
    expect(moved.notes[0].folder_id).toBeNull()
    expect(()=>send({op:"remove-note",folder:saved.folders[0].id,prior:saved.notes[0]})).toThrow()
    await key("F5")
    expect(state.folderId).toBeNull()
    expect(state.notes.length).toBe(1)
  } finally { await t.dispose() }
}), 15000)

for (const [width, height] of [[60,20], [80,24], [120,35]]) {
  test(`return to saved project notes without launching a shell at ${width}x${height}`, async () => {
    const folders = Array.from({length:12}, (_, i) => ({
      id:12-i, name:"Studio " + (12-i), path:"C:\\Sample\\" + (12-i),
    }))
    const note = {id:1, folder_id:1, body:"Review proofs Friday", color:1}
    const t = await createTestRenderer({width,height})
    try {
      const calls: object[] = []
      const {state, refreshBoard} = mount(t.renderer, action => {
        calls.push(action)
        return {folders, notes:[note], saved:null}
      })
      await t.flush()
      const lines = t.captureCharFrame().split("\n")
      const y = lines.findIndex(line => line.includes("J Next favorite with notes"))
      expect(y).toBeGreaterThan(0)
      expect(lines.join("\n")).toContain("1 favorite has notes.")
      expect(lines.join("\n")).toContain("Press N to add a note here.")
      if (width === 60) expect(lines.join("\n")).not.toContain("Studio 1 ")
      t.mockInput.pressKey("j")
      await t.flush()
      expect(state.folderId).toBe(1)
      await t.mockMouse.click(4, 5)
      await t.flush()
      expect(state.folderId).toBeNull()
      await t.mockMouse.click(lines[y].indexOf("Next"), y)
      await t.flush()
      expect(state.folderId).toBe(1)
      expect(t.captureCharFrame()).toContain("Review proofs Friday")
      expect(t.captureCharFrame().split("\n").find(line => line.includes("› Studio 1"))).toContain("•")
      t.mockInput.pressKey("j")
      await t.flush()
      expect(state.message).toContain("Only this favorite")
      refreshBoard(() => ({folders, notes:[note, {...note,id:2,folder_id:10}]}))
      t.mockInput.pressKey("TAB")
      t.mockInput.pressKey("j")
      await t.flush()
      expect(state.focus).toBe("notes")
      expect(state.folderId).toBe(10)
      t.mockInput.pressKey("j")
      await t.flush()
      expect(state.folderId).toBe(1)
      expect(calls).toEqual([{op:"load"}])
      t.mockInput.pressKey("m")
      await t.flush()
      t.mockInput.pressKey("j")
      await t.flush()
      expect(state.folderId).toBe(1)
      expect((t.renderer.currentFocusedRenderable as TextareaRenderable).plainText).toContain("j")
    } finally { await t.dispose() }
  })
}

test("jump hints count only current favorites and leave room for long titles", async () => {
  const t = await createTestRenderer({width:60,height:20})
  const folders = [{id:1, name:"Long project name ".repeat(5), path:"C:\\Sample"}]
  const note = {id:1, folder_id:99, body:"Elsewhere", color:0}
  try {
    const {state,refreshBoard} = mount(t.renderer, () => ({folders,notes:[note],saved:null}))
    await t.flush()
    expect(t.captureCharFrame()).not.toContain("Next favorite")
    t.mockInput.pressKey("j")
    await t.flush()
    expect(state.message).toBe("No favorites have notes yet.")
    expect(state.folderId).toBeNull()
    refreshBoard(() => ({folders,notes:[{...note,folder_id:1}]}))
    await t.flush()
    expect(state.message).toBe("")
    const line = t.captureCharFrame().split("\n")[7]
    expect(line).toContain("Long")
    expect(line).toContain("• │")
    expect(t.captureCharFrame()).toContain("1 favorite has notes.")
  } finally { await t.dispose() }
})

test("shows an external folder pin after the active draft closes", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const t = await createTestRenderer({width:80,height:24})
  try {
    const app = mount(t.renderer,send)
    app.act("n")
    await t.flush()
    const draft = t.renderer.currentFocusedRenderable
    send({op:"pin-file",path:tmp,name:"Explorer folder"})
    app.refreshBoard(() => readBoard(tmp))
    expect(app.state.folders).toEqual([])
    expect(t.renderer.currentFocusedRenderable).toBe(draft)
    app.act("cancel")
    app.refreshBoard(() => readBoard(tmp))
    await t.flush()
    expect(app.state.folders[0]?.path).toBe(tmp)
    expect(t.captureCharFrame()).toContain("Explorer folder")
  } finally { await t.dispose() }
}), 15000)

test("one click edits in place, switching saves only the edited card, and Esc cancels", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const folder = send({op:"folder",path:tmp}).saved
  const target = send({op:"note",folder,body:"Second",color:1}).notes[0]
  send({op:"resize",prior:target,width:20,height:5})
  const original = send({op:"note",folder,body:"First",color:0}).notes
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {state,act} = mount(t.renderer,send)
    const lines = () => t.captureCharFrame().split("\n")
    const click = async (label:string, offset=0) => {
      const y = lines().findIndex(line=>line.includes(label))
      expect(y).toBeGreaterThanOrEqual(0)
      await t.mockMouse.click(lines()[y].indexOf(label)+offset,y)
      await t.flush()
    }
    act("folder",folder!)
    await t.flush()
    const start = lines()[6]
    const editor = () => t.renderer.currentFocusedRenderable as TextareaRenderable
    await click("Second",3)
    expect(state.noteId).toBe(target.id)
    expect(lines()[6]).toBe(start)
    expect(editor()).toBeInstanceOf(TextareaRenderable)
    expect([editor().screenX,editor().screenY,editor().width,editor().height]).toEqual([start.indexOf("Second"),6,16,3])
    await t.mockInput.typeText("qdn")
    expect(editor().plainText).toBe("Secqdnond")
    const originalEditor = editor()
    await click("…")
    const swatch = lines()[5].lastIndexOf("✓")
    expect(lines()[6]).toContain("Secqdnond")
    await t.mockMouse.click(swatch+2,5)
    await t.flush()
    expect(editor()).toBe(originalEditor)
    await click("Expand")
    expect(editor().width).toBeGreaterThan(16)
    expect(t.captureCharFrame()).toContain("✓ Pink")
    await click("Shrink")
    expect(editor().width).toBe(16)
    await t.mockInput.typeText("!")
    expect(editor().plainText).toBe("Secqdn!ond")
    expect(send({op:"load"}).notes).toEqual(original)
    await click("X")
    expect(t.renderer.currentFocusedRenderable).not.toBeInstanceOf(TextareaRenderable)
    expect(send({op:"load"}).notes[1].body).toBe("Secqdn!ond")
    await click("First",1)
    expect(editor().plainText).toBe("First")
    await t.mockInput.typeText("test")
    t.mockInput.pressKey("ESCAPE")
    await Bun.sleep(100)
    await t.flush()
    expect(t.renderer.currentFocusedRenderable).not.toBeInstanceOf(TextareaRenderable)
    const saved = send({op:"load"}).notes
    expect(saved).toEqual([original[0], {...original[1],body:"Secqdn!ond",color:2}])
  } finally { await t.dispose() }
}), 15000)

test("the sticky toolbar formats selected text and saves the same note", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const original = send({op:"note",folder:null,body:"Go now",color:0}).notes[0]
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    mount(t.renderer,send)
    await t.flush()
    await t.mockMouse.drag(30,6,33,6)
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    expect(editor.getSelectedText()).toBe("now")
    const bar = t.captureCharFrame().split("\n")[10]
    for (const [key,expected] of [["B","Go **now**"],["I","Go _now_"],["U","Go <u>now</u>"],["S","Go ~~now~~"]]) {
      if (key !== "B") editor.setSelection(3,6)
      await t.mockMouse.click(bar.indexOf(key),10)
      await t.flush()
      expect(editor.plainText).toBe(expected)
      expect(t.renderer.currentFocusedRenderable).toBe(editor)
      await t.mockMouse.click(bar.indexOf(key),10)
      await t.flush()
      expect(editor.plainText).toBe(original.body)
    }
    await t.mockMouse.click(bar.indexOf("≡"),10)
    await t.flush()
    await t.mockMouse.click(bar.indexOf("✓"),10)
    await t.flush()
    expect(send({op:"load"}).notes).toEqual([{...original,body:"• Go now"}])
  } finally { await t.dispose() }
}), 15000)

test("wrapped clicks preserve the board, draft and cursor through a terminal resize", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const text = "Morning meeting with the team and the studio"
  send({op:"note",folder:null,body:text,color:0})
  const t = await createTestRenderer({width:80,height:24})
  try {
    mount(t.renderer,send)
    await t.flush()
    const lines = t.captureCharFrame().split("\n")
    const y = lines.findIndex(line=>line.includes("team"))
    expect(y).toBeGreaterThan(6)
    await t.mockMouse.click(lines[y].indexOf("team")+2,y)
    await t.flush()
    await t.mockInput.typeText("1")
    for (const [width,height] of [[59,19],[60,20],[120,35]]) {
      t.resize(width,height)
      await t.flush()
    }
    await t.mockInput.typeText("2")
    await t.mockMouse.click(3,2)
    await t.flush()
    expect(send({op:"load"}).notes[0].body).toBe(text.replace("team","te12am"))
  } finally {await t.dispose()}
}), 15000)

test("clicking a tall sticky preserves the visible bounds after a resize error", async () => {
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {act} = mount(t.renderer, data => {
      if ("op" in data && data.op === "resize") throw Error("Busy")
      return {folders:[],notes:[{id:1,folder_id:null,body:"Tall",width:25,height:100,color:0}],saved:null}
    })
    act("resize",1,25,100)
    await t.flush()
    const lines = t.captureCharFrame().split("\n")
    const bottom = lines.findIndex(line=>line.includes("Busy"))
    const y = lines.findIndex(line=>line.includes("Tall"))
    await t.mockMouse.click(lines[y].indexOf("Tall"), y)
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    expect(editor.screenY).toBe(y)
    expect(editor.screenY + editor.height + 1).toBe(bottom)
  } finally { await t.dispose() }
})

test("conflicting edit can be kept as a separate Global note, even after Ctrl+C", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const folder = send({op:"folder",path:tmp}).saved
  const prior = send({op:"note",folder,body:"Old text",color:2}).notes[0]
  const t = await createTestRenderer({width:60,height:20,exitOnCtrlC:false})
  try {
    const {act,state} = mount(t.renderer,send)
    act("folder",folder!)
    act("m")
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    editor.selectAll()
    await t.mockInput.pasteBracketedText("My draft 雪")
    t.mockInput.pressKey("g",{ctrl:true})
    await t.flush()
    expect(send({op:"load"}).notes).toHaveLength(1)
    send({op:"note",folder,prior,body:"Their edit",color:1})
    t.mockInput.pressKey("s",{ctrl:true})
    await t.flush()
    expect(t.captureCharFrame()).toContain("Ctrl+G")
    editor.selectAll()
    t.mockInput.pressKey("c",{ctrl:true})
    await t.flush()
    expect(t.renderer.isDestroyed).toBeFalse()
    expect(editor.plainText).toBe("My draft 雪")
    t.mockInput.pressKey("g",{ctrl:true})
    await t.flush()
    expect(state.folderId).toBeNull()
    expect(state.notes[0].body).toBe("My draft 雪")
    const saved = send({op:"load"})
    expect(saved.notes).toHaveLength(2)
    expect(saved.notes[0]).toMatchObject({folder_id:null,body:"My draft 雪",color:2})
    expect(saved.notes[1]).toMatchObject({folder_id:folder,body:"Their edit",color:1})
  } finally { await t.dispose() }
}), 15000)

test("board geometry, paging and keyboard focus survive resize",async()=>{
  const t = await createTestRenderer({width:120,height:35})
  try {
    const snapshot = {
      folders: Array.from({length:24},(_,i)=>({id:i+1,name:"Folder "+i,path:"C:\\Example"})),
      notes: Array.from({length:30},(_,i)=>({id:i+1,folder_id:null,body:"Memo "+i,color:i%4})),
      saved:null,
    }
    const {state,act} = mount(t.renderer,()=>snapshot)
    for(const [w,h] of [[120,35],[80,24],[60,20],[252,30]]) {
      t.resize(w,h)
      await t.flush()
      act("cancel")
      act("folder",24)
      await t.flush()
      expect(t.captureCharFrame()).toContain("Folder 23")
      act("folder",0)
      act("note",30)
      await t.flush()
      const frame = t.captureCharFrame().split("\n")
      expect(frame.some(l=>l.includes("Memo 29"))).toBeTrue()
      const row = frame.findIndex(l=>l.includes("+ Folder"))
      expect(frame[row]).toContain("+ Note")
      expect(frame[row].indexOf("+ Note")).toBeGreaterThan(frame[row].indexOf("│"))
      expect(state.focus).toBe("notes")
      // Measure actual paper backgrounds even when the focus marker splits a span.
      const line = t.captureSpans().lines[row+3]
      const fills = line.spans.map(span =>
        (span.bg.toInts()[0] > 150 ? "#" : " ").repeat(span.width)
      ).join("")
      const edges = [...fills.matchAll(/#+/g)]
      expect(edges.length).toBe(w>=120 ? 3 : w===80 ? 2 : 1)
      expect(new Set(edges.map(m=>m[0].length)).size).toBe(1)
      for (const edge of edges) {
        expect(frame[row+2].slice(edge.index,edge.index!+edge[0].length)).not.toContain("Edit")
      }
      expect(frame[row].indexOf("Global board")).toBe(edges[0].index)
      expect(edges.at(-1)!.index! + edges.at(-1)![0].length).toBe(w-1)
      expect(frame[row+3].indexOf("Memo")).toBe(edges[0].index!+2)
      const paper = frame.slice(row+2,-2).map(l=>l.slice(edges[0].index)).join("")
      expect(paper).not.toMatch(/[|+-]/)
      expect(paper.match(/\*/g)?.length).toBe(1)
      await t.mockMouse.click(edges[0].index!,row+2)
      await t.flush()
      expect(state.noteId).toBe(Number(frame[row+3].match(/Memo (\d+)/)![1])+1)
    }
  } finally {await t.dispose()}
})

test("dialogs keep controls on screen at each supported size", async () => {
  const t = await createTestRenderer({width:60,height:20})
  try {
    const {act} = mount(t.renderer,()=>({folders:[],notes:[],saved:null}))
    for (const [width,height] of [[60,20],[80,24],[120,35]]) {
      t.resize(width,height)
      await t.flush()
      for(const action of ["f","n"]) {
        act(action)
        if (action==="n") {
          await t.flush()
          expect(t.captureCharFrame()).toContain("✓")
          expect(t.captureCharFrame()).not.toContain("Shrink")
          t.mockInput.pressKey("e",{ctrl:true})
        }
        await t.flush()
        const lines = t.captureCharFrame().split("\n")
        const row = lines.findIndex(l=>l.includes("Save Ctrl+S"))
        expect(row).toBeGreaterThan(0)
        expect(row).toBeLessThan(height-1)
        expect(lines[row]).toContain("Cancel Esc")
        if (action==="f") {
          expect(lines.some(l=>l.includes("Browse"))).toBeTrue()
          expect(lines.some(l=>l.includes("Label (optional)"))).toBeTrue()
        } else {
          const colors = lines.find(l=>l.includes("Butter"))!
          for (const name of ["Mint","Pink","Lilac"]) expect(colors).toContain(name)
        }
        t.mockInput.pressKey("ESCAPE")
        await Bun.sleep(100)
        await t.flush()
        expect(t.captureCharFrame()).not.toContain("Save Ctrl+S")
      }
    }
  } finally { await t.dispose() }
})

test("drag one note, reflow its neighbor and persist only the final size", () => isolated(async tmp => {
  const writes:object[] = []
  const send = (data:object) => {
    if ("op" in data && data.op === "resize") writes.push(data)
    return request(data,tmp)
  }
  send({op:"note",folder:null,body:"Second",color:1})
  const initial = send({op:"note",folder:null,body:"First",color:0})
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {state} = mount(t.renderer,send)
    await t.flush()
    const glyph = () => t.captureCharFrame().split("\n")[10][50]
    expect(glyph()).toBe(" ")
    await t.mockMouse.moveTo(50,10)
    await t.flush()
    expect(glyph()).not.toBe(" ")
    await t.mockMouse.moveTo(1,1)
    await t.flush()
    expect(glyph()).toBe(" ")
    await t.mockMouse.drag(50,10,56,12)
    await t.flush()
    expect(writes).toHaveLength(1)
    expect(state.notes[0]).toMatchObject({width:32,height:8,body:"First"})
    expect(state.notes[1]).toMatchObject({width:null,height:null,body:"Second"})
    const frame = t.captureCharFrame().split("\n")
    expect(frame.findIndex(l=>l.includes("Second"))).toBeGreaterThan(12)
    t.mockInput.pressArrow("down")
    await t.flush()
    expect(state.noteId).toBe(initial.notes[1].id)
    const saved = send({op:"load"})
    expect(saved.notes[0]).toMatchObject({width:32,height:8})
    expect(()=>send({op:"resize",prior:initial.notes[0],width:16,height:6})).toThrow()
    const edited = send({op:"note",prior:saved.notes[0],body:"Edited",color:2,folder:null})
    expect(edited.notes[0]).toMatchObject({width:32,height:8,body:"Edited"})
    const after = send({op:"remove-note",prior:edited.notes[0],folder:null})
    expect(after.notes).toHaveLength(1)
    expect(after.notes[0].width).toBeNull()
  } finally { await t.dispose() }
}), 15000)

// Some terminals report no dragging, so the button can be released outside the note.
for (const path of ["drag", "move", "none"] as const) test(`a corner drag never leaves the board stuck (${path})`, () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  send({op:"note",folder:null,body:"First",color:0})
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {state} = mount(t.renderer,send)
    await t.flush()
    await t.mockMouse.emitMouseEvent("down",50,10)
    if (path === "drag") await t.mockMouse.emitMouseEvent("drag",60,14)
    if (path === "move") await t.mockMouse.emitMouseEvent("move",60,14)
    await t.mockMouse.emitMouseEvent("up",60,14)
    await t.flush()
    expect(state.busy).toBe(false)
    expect(state.notes[0]).toMatchObject(path === "drag" ? {width:36,height:10} : {width:null,height:null})
    t.mockInput.pressKey("n")
    await t.flush()
    expect(t.captureCharFrame()).toContain("Editing note")
  } finally { await t.dispose() }
}), 15000)

test("horizontal resize that triggers paging preserves stored height", async () => {
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const snapshot = {
      folders: [], saved:null,
      notes:[26,12,12].map((width,i)=>({
        id:i+1,body:"Test",folder_id:null,color:i,width,height:i ? 3 : 17,
      })),
    }
    const writes: object[] = []
    mount(t.renderer,data=>{
      if ("op" in data && data.op==="resize") writes.push(data)
      return snapshot
    })
    await t.flush()
    await t.mockMouse.drag(50,21,51,21)
    await t.flush()
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({width:27,height:17})
  } finally {await t.dispose()}
})

test("active grip keeps a blank draft open and commits size with text only on save", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {act} = mount(t.renderer,send)
    act("n")
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    await t.mockMouse.drag(50,10,56,12)
    await t.flush()
    expect(t.renderer.currentFocusedRenderable).toBe(editor)
    expect([editor.width,editor.height]).toEqual([28,6])
    expect(send({op:"load"}).notes).toHaveLength(0)
    await t.mockInput.typeText("stay")
    act("save")
    await t.flush()
    const saved = send({op:"load"}).notes
    expect(saved[0]).toMatchObject({width:32,height:8,body:"stay"})
    act("m")
    await t.flush()
    await t.mockInput.typeText("x")
    await t.mockMouse.drag(56,12,50,10)
    await t.flush()
    expect(send({op:"load"}).notes).toEqual(saved)
    act("cancel")
    expect(send({op:"load"}).notes).toEqual(saved)
    expect(()=>send({op:"note",prior:saved[0],folder:null,body:"bad",color:2,size:{width:0,height:5}})).toThrow()
    expect(send({op:"load"}).notes).toEqual(saved)
  } finally { await t.dispose() }
}), 15000)

test("selection and undo follow the draft across both views and terminal sizes", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {act} = mount(t.renderer,send)
    act("n")
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    await t.mockInput.typeText("Hello")
    editor.setSelection(0,5)
    const click = async (title:string) => {
      const lines = t.captureCharFrame().split("\n")
      const y = lines.findIndex(l=>l.includes(title))
      await t.mockMouse.click(lines[y].indexOf(title),y)
      await t.flush()
      expect(t.renderer.currentFocusedRenderable).toBe(editor)
      expect(editor.getSelectedText()).toBe("Hello")
    }
    await click("Expand")
    await click("Shrink")
    for (const [w,h] of [[59,19],[80,24]]) {t.resize(w,h); await t.flush()}
    expect(editor.getSelectedText()).toBe("Hello")
    editor.clearSelection()
    editor.cursorOffset=5
    await t.mockInput.typeText("!")
    const ctrl = async (key:string) => { t.mockInput.pressKey(key,{ctrl:true}); await t.flush() }
    await ctrl("e")
    expect(t.captureCharFrame()).toContain("Shrink")
    await ctrl("z")
    expect(editor.plainText).toBe("Hello")
    await ctrl("e")
    expect(t.captureCharFrame()).toContain("Expand")
    await ctrl("y")
    expect(editor.plainText).toBe("Hello!")
  } finally {await t.dispose()}
}), 15000)

test("a rejected click-away save rolls back the neighbor resize preview", async () => {
  const notes = ["One","Two"].map((body,i)=>({id:i+1,body,color:0,folder_id:null,width:26,height:6}))
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const writes:string[]=[]
    const {act} = mount(t.renderer,(input:any)=>{
      if (input.op !== "load") {
        writes.push(input.op)
        throw Error("Busy")
      }
      return {folders:[],notes,saved:null}
    })
    act("m")
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    await t.mockInput.typeText("x")
    const neighbor = () => t.renderer.root.getChildren()[0].getChildren().find(c=>c.x===53 && c.y===5)!
    expect([neighbor().width,neighbor().height]).toEqual([26,6])
    await t.mockMouse.drag(77,10,74,12)
    await t.flush()
    expect(writes).toEqual(["note"])
    expect([neighbor().width,neighbor().height]).toEqual([26,6])
    expect(t.renderer.currentFocusedRenderable).toBe(editor)
    expect(t.captureCharFrame()).toContain("Busy")
    editor.undo()
    expect(editor.plainText).toBe("One")
  } finally {await t.dispose()}
})

test("a mouse selection survives expansion, recoloring and shrinking", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  send({op:"note",folder:null,body:"foo_bar_baz",color:0})
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const {act} = mount(t.renderer,send)
    act("m")
    await t.flush()
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable
    await t.mockMouse.drag(31,6,34,6)
    await t.flush()
    expect(editor.getSelectedText()).toBe("bar_")
    for (const title of ["Expand","Mint","Shrink"]) {
      const lines = t.captureCharFrame().split("\n")
      const y = lines.findIndex(l=>l.includes(title))
      await t.mockMouse.click(lines[y].indexOf(title),y)
      await t.flush()
      expect([title,editor.getSelectedText()]).toEqual([title,"bar_"])
    }
    act("italic")
    expect(editor.getSelectedText()).toBe("bar_")
    act("save")
    expect(send({op:"load"}).notes[0]).toMatchObject({color:1,body:"foo_<i>bar_</i>baz"})
  } finally {await t.dispose()}
}),15000)

test("external rename and unpin of the selected folder refresh without crashing", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const id = send({op:"pin-files",paths:[tmp]}).saved!
  const t = await createTestRenderer({width:80,height:24})
  try {
    const app = mount(t.renderer,send)
    app.act("folder",id)
    send({op:"rename-pin",target:"folder:" + id,name:"Renamed outside"})
    app.refreshBoard(() => readBoard(tmp))
    await t.flush()
    expect(app.state.folders[0]?.name).toBe("Renamed outside")
    expect(app.state.folderId).toBe(id)
    send({op:"note",folder:id,body:"Kept",color:0})
    send({op:"unpin",target:"folder:" + id})
    app.refreshBoard(() => readBoard(tmp))
    await t.flush()
    expect(app.state.folders).toEqual([])
    expect(app.state.folderId).toBeNull()
    expect(app.state.notes[0]?.body).toBe("Kept")
  } finally { await t.dispose() }
}), 15000)

test("pin, reorder and drag notes with the keyboard and mouse", () => isolated(async tmp => {
  const writes: string[] = []
  const send = (data:object) => {
    const {op} = data as {op:string}
    if (op !== "load") writes.push(op)
    return request(data,tmp)
  }
  const folder = send({op:"pin-files",paths:[tmp]}).saved!
  for (const body of ["Four","Three","Two","One"]) send({op:"note-add",folder:null,body,color:0})
  const t = await createTestRenderer({width:80,height:24,enableMouseMovement:true})
  try {
    const app = mount(t.renderer,send)
    const {state} = app
    const order = () => state.notes.map(n => n.body).join(" ")
    const frame = async () => { await t.flush(); return t.captureCharFrame().split("\n") }
    // The cards start at columns 25 and 53, and rows 5 and 12.
    app.act("note",state.notes[0].id)
    expect((await frame())[23]).toContain("P Pin")
    writes.length = 0

    t.mockInput.pressArrow("right",{shift:true})
    await t.flush()
    expect(order()).toBe("Two One Three Four")
    t.mockInput.pressArrow("down",{shift:true})
    await t.flush()
    expect(order()).toBe("Two Three Four One")
    t.mockInput.pressArrow("down",{shift:true})
    await t.flush()
    expect(writes).toEqual(["note-place","note-place"])

    t.mockInput.pressKey("p")
    let lines = await frame()
    expect(order()).toBe("One Two Three Four")
    expect(lines[5].slice(25,51)).toContain("Pinned")
    expect(lines[23]).toContain("P Unpin")
    // A pinned note cannot leave the top group, and other notes cannot enter it.
    t.mockInput.pressArrow("right",{shift:true})
    t.mockInput.pressArrow("right")
    t.mockInput.pressArrow("left",{shift:true})
    await t.flush()
    expect(state.notes.find(n => n.id === state.noteId)!.body).toBe("Two")
    expect(order()).toBe("One Two Three Four")
    expect(writes).toEqual(["note-place","note-place","note-pin"])

    // Drag "Four" by its top row to the left half of "Two".
    await t.mockMouse.pressDown(60,12)
    await t.mockMouse.moveTo(58,5)
    lines = await frame()
    expect(lines[5][52]).toBe("┃")
    expect(state.busy).toBe(true)
    // A change from Herdr waits until the drag ends.
    request({op:"note-color",id:state.notes[0].id,color:3},tmp)
    app.refreshBoard(() => readBoard(tmp))
    expect(state.notes[0].color).toBe(0)
    await t.mockMouse.release(58,5)
    await t.flush()
    expect(order()).toBe("One Four Two Three")
    expect((await frame())[5]).not.toContain("┃")
    expect(state).toMatchObject({busy:false,focus:"notes",noteId:state.notes[1].id})

    // Escape and a drop outside the notes leave everything in place. A small slip still opens the note.
    writes.length = 0
    await t.mockMouse.pressDown(60,12)
    await t.mockMouse.moveTo(30,14)
    t.mockInput.pressEscape()
    await new Promise(done => setTimeout(done,60))
    await t.mockMouse.release(30,14)
    await t.mockMouse.drag(60,12,60,1)
    await t.flush()
    expect(writes).toEqual([])
    expect(t.renderer.currentFocusedEditor).toBeNull()
    await t.mockMouse.drag(60,12,61,12)
    await t.flush()
    expect(t.renderer.currentFocusedEditor).toBeInstanceOf(TextareaRenderable)
    app.act("cancel")

    // Drop on a favorite. An unsaved edit in another note is saved first.
    app.act("inline",state.notes[1].id,0,0)
    await t.flush()
    await t.mockInput.typeText("Edited ")
    await t.mockMouse.drag(60,12,6,7)
    await t.flush()
    expect(writes).toEqual(["note","note-move"])
    expect(order()).toBe("One Edited Four Two")
    app.act("folder",folder)
    expect(order()).toBe("Three")
    await t.flush()
    await t.mockMouse.drag(30,5,6,5)
    await t.flush()
    expect(order()).toBe("")
    app.act("folder",0)
    expect(order()).toBe("One Edited Four Two Three")

    // The stored order is the same one the Herdr drawer reads.
    expect(readBoard(tmp).notes.map(n => n.body)).toEqual(["One","Edited Four","Two","Three"])
  } finally { await t.dispose() }
}), 20000)

test("folder order and colors match the shared board, and notes from Herdr appear by themselves", () => isolated(async tmp => {
  const send = (data:object) => request(data,tmp)
  const paths = ["one","two","three"].map(name => { mkdirSync(join(tmp,name)); return join(tmp,name) })
  for (const path of paths) send({op:"pin-files",paths:[path]})
  const t = await createTestRenderer({width:80,height:24})
  try {
    const app = mount(t.renderer,send)
    const names = () => app.state.folders.map(f => f.name).join(" ")
    const [first] = app.state.folders
    const before = names()
    app.act("folder",first.id)
    await t.flush()
    t.mockInput.pressArrow("up",{shift:true})
    await t.flush()
    expect(names()).toBe(before)
    t.mockInput.pressArrow("down",{shift:true})
    await t.flush()
    expect(app.state.folders[1].id).toBe(first.id)
    expect(send({op:"load"}).pins[1].key).toBe("folder:" + first.id)

    send({op:"folder-color",key:"folder:" + first.id,color:"blue"})
    send({op:"note-add",folder:first.id,body:"From Herdr",color:1})
    app.refreshBoard(() => readBoard(tmp))
    await t.flush()
    const frame = t.captureCharFrame()
    expect(frame).toContain("From Herdr")
    expect(frame.split("\n")[8]).toStartWith(" ›▌" + first.name)
    // E opens the same color for editing, and the board shows the new one.
    app.act("e")
    await t.flush()
    for (const key of ["TAB","TAB","TAB"]) t.mockInput.pressKey(key)
    t.mockInput.pressArrow("right")
    t.mockInput.pressKey("s",{ctrl:true})
    await t.flush()
    expect(readBoard(tmp).folders[1]).toMatchObject({id:first.id,color:"purple"})
    expect(app.state.folders[1].color).toBe("purple")
    // Global board has no place in the order.
    app.act("folder",0)
    t.mockInput.pressArrow("down",{shift:true})
    await t.flush()
    expect(app.state.folderId).toBeNull()
    expect(app.state.message).toBe("")
  } finally { await t.dispose() }
}), 15000)
