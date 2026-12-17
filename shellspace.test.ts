import {test, expect} from "bun:test"
import {mkdtempSync, rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {createTestRenderer} from "@opentui/core/testing"
import {request} from "./backend"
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
    expect(t.captureCharFrame()).toContain("Edit note")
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
      const line = t.captureSpans().lines[row+2]
      const fills = line.spans.map(span =>
        (span.bg.toInts()[0] > 150 ? "#" : " ").repeat(span.width)
      ).join("")
      const edges = [...fills.matchAll(/#+/g)]
      expect(edges.length).toBe(w>=120 ? 3 : w===80 ? 2 : 1)
      expect(new Set(edges.map(m=>m[0].length)).size).toBe(1)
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
