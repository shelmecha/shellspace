import { expect, test } from "bun:test";
import { InputRenderable, RGBA, TextareaRenderable, TextAttributes } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { board, type BoardState } from "./board";
import { form } from "./forms";

const sizes = [[60, 20], [80, 24], [81, 24], [120, 35]] as const;

function cellAt(line: ReturnType<Awaited<ReturnType<typeof createTestRenderer>>["captureSpans"]>["lines"][number], x: number) {
  let end = 0;
  return line.spans.find(span => (end += span.width) > x)!;
}

for (const [width, height] of [...sizes, [78, 24]] as const) {
  test(`launcher shows next actions and pane focus at ${width}x${height}`, async () => {
    const t = await createTestRenderer({ width, height });
    try {
      const state: BoardState = {
        folders: [], notes: [], folderId: null, noteId: null, focus: "folders", message: "",
      };
      const actions: string[] = [];
      async function draw() {
        for (const child of t.renderer.root.getChildren()) child.destroyRecursively();
        t.renderer.root.add(board(t.renderer, state, action => actions.push(action)));
        await t.flush();
        return t.captureCharFrame().split("\n");
      }

      function headerCell(x: number) {
        return cellAt(t.captureSpans().lines[3], x);
      }

      function expectHeading(x: number, active: boolean) {
        const { fg, attributes } = headerCell(x);
        expect(fg.toInts()).toEqual(RGBA.fromHex(active ? "#a7e7cc" : "#9c9c9c").toInts());
        expect(attributes & TextAttributes.BOLD).toBe(active ? TextAttributes.BOLD : 0);
      }

      let lines = await draw();
      const railX = lines[3].indexOf("│");
      const folderTitle = width <= 80 ? "+ Folder" : "+ Folder F";
      const folderButtonX = lines[3].indexOf(folderTitle) - 1;
      const folderButtonEnd = folderButtonX + folderTitle.length + 1;
      expect(lines[3]).toStartWith(" Favorites");
      expect(lines[3]).not.toContain("›");
      expect(lines[5]).toStartWith(" › Global board");
      expectHeading(1, true);
      expectHeading(railX + 2, false);
      expect(folderButtonX).toBeGreaterThanOrEqual(11);
      expect(lines[3].slice(folderButtonX, railX)).toBe(` ${folderTitle}  `);
      const noteButtonX = lines[3].indexOf("+ Note") - 1;
      for (const x of [folderButtonX, folderButtonEnd, noteButtonX, width - 2]) {
        expect(lines[3][x]).toBe(" ");
        expect(headerCell(x).bg.toInts()).toEqual(RGBA.fromHex("#202020").toInts());
      }
      await t.mockMouse.click(folderButtonX - 1, 3);
      await t.mockMouse.click(railX - 1, 3);
      expect(actions).toEqual([]);
      await t.mockMouse.click(folderButtonX, 3);
      await t.mockMouse.click(folderButtonEnd, 3);
      expect(actions.splice(0)).toEqual(["f", "f"]);
      expect(lines.join("\n")).toContain("No favorites yet");
      expect(lines.join("\n")).toContain("F to add a folder");
      const navigation = "Tab Switch pane  Arrows Move" + (width < 80 ? "" : "  Shift+Arrows Reorder");
      const navigationX = lines[0].indexOf(navigation);
      expect(lines[0]).toStartWith(" Shellspace ");
      expect(navigationX).toBeGreaterThan(0);
      // The key is brighter than its action.
      const header = t.captureSpans().lines[0];
      expect(cellAt(header, navigationX).attributes & TextAttributes.BOLD).toBeTruthy();
      expect(cellAt(header, navigationX).fg.toInts()).not.toEqual(cellAt(header, navigationX + 4).fg.toInts());
      expect(lines[0]).not.toContain("Enter Launch");
      expect(lines[height - 1]).toContain("P Pin");
      const launchRow = lines.findIndex(line => line.includes("O Launch PowerShell"));
      expect(launchRow).toBeGreaterThan(0);
      const launchX = lines[launchRow].indexOf("O Launch PowerShell");
      await t.mockMouse.click(launchX, launchRow);
      expect(actions).toEqual([]);

      state.folders = [{ id: 1, name: "Projects", path: "C:\\Fixture" }];
      state.folderId = 1;
      lines = await draw();
      expect(lines[0]).toContain("Enter Launch");
      expect(lines[0].indexOf(navigation)).toBe(navigationX);
      await t.mockMouse.click(launchX, launchRow);
      expect(actions).toEqual(["o"]);

      state.focus = "notes";
      state.notes = [{ id: 2, body: "Fixture memo", color: 0 }];
      state.noteId = 2;
      state.message = "PowerShell could not open this folder.";
      lines = await draw();
      expect(lines[3].slice(railX + 1)).toStartWith(" Projects");
      expect(lines[3]).not.toContain("›");
      expectHeading(1, false);
      expectHeading(railX + 2, true);
      expect(lines[0]).toContain("Enter Edit note");
      expect(lines.join("\n")).toContain(state.message);
      const frame = t.captureSpans();
      const actionRows = [
        { y: launchRow, titles: ["O Launch PowerShell", "E Edit", "R Remove"] },
        { y: height - 1, titles: ["M Edit note", "D Delete", "P Pin", "Q Quit"] },
      ];
      let end = 0;
      for (const { y, titles } of actionRows) {
        if (y === height - 1 && launchRow !== y) end = 0;
        for (const title of titles) {
          const x = lines[y].indexOf(title);
          expect(x - end).toBeGreaterThanOrEqual(width === 120 && end > 0 ? 4 : 1);
          end = x + title.length;
          expect(end).toBeLessThan(width);
          const key = title.split(" ")[0];
          const keyCell = cellAt(frame.lines[y], x + key.length - 1);
          const labelCell = cellAt(frame.lines[y], end - 1);
          expect(keyCell.fg.toInts()).toEqual(RGBA.fromHex("#ededed").toInts());
          expect(keyCell.attributes & TextAttributes.BOLD).toBe(TextAttributes.BOLD);
          expect(labelCell.fg.toInts()).toEqual(RGBA.fromHex("#9c9c9c").toInts());
          expect(labelCell.attributes & TextAttributes.BOLD).toBe(0);
          await t.mockMouse.click(end - 1, y);
        }
      }
      expect(actions).toEqual(["o", "o", "e", "r", "m", "d", "p", "q"]);
    } finally {
      await t.dispose();
    }
  });
}

for (const [width, height] of sizes) {
  test(`removal effects and the safe default stay visible at ${width}x${height}`, async () => {
    const t = await createTestRenderer({ width, height });
    try {
      const saves: unknown[] = [];
      let canceled = false;
      const name = "Very long favorite " + "界".repeat(width) + "\nSecond line";
      const overlay = form(t.renderer, {
        kind: "confirm", title: "Remove favorite?",
        name,
      }, result => { saves.push(result); }, () => { canceled = true; }, async () => null);
      t.renderer.root.add(overlay);
      await t.flush();
      const lines = t.captureCharFrame().split("\n");
      expect(lines.join("\n")).toContain("Very long favorite");
      expect(lines.join("\n")).toContain("Notes move to Global.");
      expect(lines.join("\n")).toContain("Files stay on disk.");
      const actionRow = lines.findIndex(line => line.includes("Remove Ctrl+S"));
      expect(actionRow).toBeGreaterThan(0);
      expect(actionRow).toBeLessThan(height - 1);
      expect(lines[actionRow]).toContain("Cancel Esc");
      t.mockInput.pressKey("RETURN");
      expect(canceled).toBe(true);
      expect(saves).toEqual([]);
    } finally {
      await t.dispose();
    }
  });
}

test.each([60, 77])("compact overflow puts the pager on the first footer line at %ix20", async width => {
  const t = await createTestRenderer({ width, height: 20, enableMouseMovement: true });
  try {
    const state: BoardState = {
      folders: [], folderId: null, noteId: 2, focus: "notes", message: "",
      notes: ["First", "Second", "Third"].map((body, i) => ({ id: i + 1, body, color: 1, width })),
    };
    t.renderer.root.add(board(t.renderer, state, () => {}));
    await t.flush();
    await t.mockMouse.moveTo(width - 2, 15);
    await t.flush();
    const lines = t.captureCharFrame().split("\n");
    const boardX = lines[3].indexOf("│") + 2;
    expect(lines[6].indexOf("First")).toBe(boardX + 2);
    expect(lines[12].indexOf("Second")).toBe(boardX + 2);
    expect(lines[11].slice(boardX, boardX + 13)).toBe("  * Selected ");
    expect(lines[11].slice(-8).trim()).toBe("");
    expect(lines[15][width - 2]).toBe("┘");
    expect(lines[16].slice(boardX).trim()).toBe("");
    expect(lines[18]).toMatch(/R Remove {2,}1–2 \/ 3 $/);
    expect(lines.filter(line => line.includes("1–2 / 3"))).toHaveLength(1);
  } finally {
    await t.dispose();
  }
});

test.each([[60, 20, 34], [80, 24, 6]])("selection and clipping preserve paper, text and grip at %ix%i", async (width, height, cardWidth) => {
  const t = await createTestRenderer({ width, height, enableMouseMovement: true });
  try {
    const state: BoardState = {
      folders: [], folderId: null, noteId: 1, focus: "notes", message: "",
      notes: [{ id: 1, body: "", color: 1, width: cardWidth, height: 5 }],
    };
    const fullLine = "X".repeat(cardWidth - 4);
    for (const [body, clipped] of [
      [`A\nB\n${fullLine}\nD`, true],
      [`${fullLine} `.repeat(5), true],
      [`A\nB\n${fullLine}`, false],
      ["A", false],
    ] as const) {
      for (const child of t.renderer.root.getChildren()) child.destroyRecursively();
      state.notes[0].body = body;
      t.renderer.root.add(board(t.renderer, state, () => {}));
      await t.flush();
      const boardX = t.captureCharFrame().split("\n")[3].indexOf("│") + 2;
      const right = boardX + cardWidth - 1;
      await t.mockMouse.moveTo(boardX, 4);
      await t.mockMouse.moveTo(right, 9);
      await t.flush();
      const lines = t.captureCharFrame().split("\n");
      const badge = cardWidth === 6 ? "*" : " * Selected ";
      const badgeX = boardX + Number(cardWidth > 6);
      expect(lines[5].slice(badgeX, badgeX + badge.length)).toBe(badge);
      expect(lines[5].slice(badgeX + badge.length, right).trim()).toBe(right - badgeX - badge.length > 5 ? "═══" : "");
      const frame = t.captureSpans();
      for (let x = badgeX; x < badgeX + badge.length; x++) {
        expect(cellAt(frame.lines[5], x).bg.toInts()).toEqual(RGBA.fromHex("#211d22").toInts());
      }
      const star = cellAt(frame.lines[5], badgeX + badge.indexOf("*"));
      expect(star.fg.toInts()).toEqual(RGBA.fromHex("#ededed").toInts());
      expect(star.attributes & TextAttributes.BOLD).toBe(TextAttributes.BOLD);
      expect(cellAt(frame.lines[5], right).bg.toInts()).toEqual(RGBA.fromHex("#bce4ce").toInts());
      expect(lines[6].slice(boardX + 2, boardX + 3)).toBe(body[0]);
      if (body.includes("\n")) expect(lines[8].slice(boardX + 2, right - 1)).toBe(fullLine);
      expect(lines[8].slice(right - 1, right + 1)).toBe(clipped ? "… " : "  ");
      expect(lines[9].slice(boardX, right + 1)).toBe(" ".repeat(cardWidth - 1) + "┘");
    }
  } finally {
    await t.dispose();
  }
});

test.each([6, 7, 14, 15, 26])("typing stays inside a %i-cell sticky with a separate resize corner", async cardWidth => {
  const t = await createTestRenderer({ width: 80, height: 24, enableMouseMovement: true });
  try {
    const actions: string[] = [];
    const note = { id: 7, body: "A", color: 2, width: cardWidth, height: 3 };
    const state: BoardState = { folders: [], noteId: 7, folderId: null, focus: "notes", message: "", notes: [note] };
    const render = (editing: boolean) => {
      for (const child of t.renderer.root.getChildren()) child.destroyRecursively();
      t.renderer.root.add(board(t.renderer, state, key => actions.push(key), editing ? { ...note } : undefined));
    };
    render(false);
    await t.flush();
    const lines = t.captureCharFrame().split("\n");
    const left = lines[3].indexOf("Global board");
    const right = left + cardWidth - 1;
    await t.mockMouse.click(left + 2, 6);
    expect(actions).toEqual(["inline"]);
    render(true);
    await t.flush();
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable;
    expect([editor.screenX, editor.screenY, editor.width, editor.height]).toEqual([left+2,6,cardWidth-4,1]);
    await t.mockMouse.moveTo(right, 7);
    await t.flush();
    const active = t.captureCharFrame().split("\n");
    expect(active[7][right]).toBe("┘");
    expect(active[5].slice(left,right+1)).toContain("X");
    await t.mockMouse.click(active[5].indexOf("X"), 5);
    expect(actions.pop()).toBe("blur");
    expect(active[7].slice(left,right-1)).toContain("✓");
    expect(active[23]).toContain("Expand");
    expect(active[23]).toContain("Ctrl+S Save");
    await t.mockMouse.click(active[7].indexOf("✓"), 7);
    expect(actions).toEqual(["inline","save"]);
  } finally {
    await t.dispose();
  }
});

test("compact note editor shows three lines and its actions at 60x20", async () => {
  for (const initialHeight of [20, 24]) {
    const t = await createTestRenderer({ width: 60, height: initialHeight });
    try {
      t.renderer.root.add(form(t.renderer, {
        kind: "note", title: "Edit note", body: "First line\nSecond line\nThird line",
      }, () => {}, () => {}, async () => null));
      await t.flush();
      if (initialHeight !== 20) {
        t.resize(60, 20);
        await t.flush();
      }
      const editor = t.renderer.currentFocusedRenderable;
      expect(editor).toBeInstanceOf(TextareaRenderable);
      expect(editor!.height).toBeGreaterThanOrEqual(3);
      const frame = t.captureCharFrame();
      for (const text of ["First line", "Second line", "Third line", "• Bullet", "Cancel Esc", "✓ Save Ctrl+S"]) {
        expect(frame).toContain(text);
      }
      expect(frame).not.toMatch(/[┌┐└┘│─]/);
      const tint = () => cellAt(t.captureSpans().lines[editor!.y], editor!.x).bg.toInts();
      expect(tint()).toEqual(RGBA.fromHex("#eedb9b").toInts());
      const colors = frame.split("\n").findIndex(line => line.includes("Pink"));
      await t.mockMouse.click(frame.split("\n")[colors].indexOf("Pink"), colors);
      await t.flush();
      expect(tint()).toEqual(RGBA.fromHex("#f1becd").toInts());
      expect(t.captureCharFrame()).toContain("✓ Pink");
      expect(t.captureCharFrame().indexOf("✓ Save")).toBe(frame.indexOf("✓ Save"));
      t.mockInput.pressKey("TAB", { shift: true });
      await t.flush();
      const lines = t.captureCharFrame().split("\n");
      const y = lines.findIndex(line => line.includes("✓ Save"));
      expect(lines[y].indexOf("• Bullet")).toBe(editor!.x);
      const save = cellAt(t.captureSpans().lines[y], lines[y].indexOf("Save"));
      expect(save.attributes & TextAttributes.UNDERLINE).toBe(TextAttributes.UNDERLINE);
    } finally {
      await t.dispose();
    }
  }
});

test("Bullet toggles the current logical line and keeps the caret with wide text", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const line = "Long text ".repeat(8) + "雪";
    const body = "First\n" + line + "\nThird";
    t.renderer.root.add(form(t.renderer, { kind: "note", title: "Edit note", body },
      () => {}, () => {}, async () => null));
    await t.flush();
    const editor = t.renderer.currentFocusedRenderable as TextareaRenderable;
    const lines = t.captureCharFrame().split("\n");
    const y = lines.findIndex(l => l.includes("• Bullet"));
    const toggle = async () => {
      await t.mockMouse.click(lines[y].indexOf("Bullet"), y);
      await t.flush();
      expect(t.renderer.currentFocusedRenderable).toBe(editor);
    };
    editor.setCursor(1, editor.editBuffer.measureText(line));
    await toggle();
    expect(editor.plainText).toBe("First\n• " + line + "\nThird");
    await t.mockInput.typeText("!");
    await toggle();
    expect(editor.plainText).toBe("First\n" + line + "!\nThird");
    editor.selectAll();
    await toggle();
    expect(editor.plainText.replace("• ", "")).toBe("First\n" + line + "!\nThird");
  } finally {
    await t.dispose();
  }
});

test("Save accepts small movements between text and padding, but not releases outside", async () => {
  const t = await createTestRenderer({ width: 60, height: 20, enableMouseMovement: true });
  try {
    let saves = 0;
    t.renderer.root.add(form(t.renderer, { kind: "note", title: "Edit note", body: "Draft" },
      () => { saves++; }, () => {}, async () => null));
    await t.flush();
    const lines = t.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("Save Ctrl+S"));
    const x = lines[y].indexOf("Save Ctrl+S");
    for (const [start, end, count] of [[y, y - 2, 0], [y - 1, y, 1], [y, y + 1, 2]]) {
      await t.mockMouse.pressDown(x, start);
      await t.mockMouse.moveTo(x, end);
      await t.mockMouse.release(x, end);
      await t.flush();
      expect(saves).toBe(count);
    }
  } finally {
    await t.dispose();
  }
});

for (const [width, height] of [[40, 19], [60, 20], [60, 21], [80, 24]] as const) {
  test(`a folder's color can be picked by mouse and keyboard at ${width}x${height}`, async () => {
    const t = await createTestRenderer({ width, height });
    try {
      const saved: unknown[] = [];
      t.renderer.root.add(form(t.renderer, {
        kind: "folder", title: "Edit favorite", path: "C:\\Fixture", name: "Studio", folderColor: "blue",
      }, result => { saved.push(result.folderColor); }, () => {}, async () => null));
      await t.flush();
      const lines = () => t.captureCharFrame().split("\n");
      const swatch = width < 48 ? 2 : 3;
      const y = lines().findIndex(line => line.includes("Color "));
      const x = lines()[y].indexOf("Color ") + 6;
      expect(lines()[y]).toContain("Blue");
      expect(lines()[y].indexOf("✓")).toBe(x + 5 * swatch + 1);
      expect(lines().some(line => line.includes("Edit favorite"))).toBeTrue();
      // The whole Save button fits above the frame's bottom edge.
      const save = lines().findIndex(line => line.includes("Save Ctrl+S"));
      expect(lines()[save + 2]).toContain("└");

      await t.mockMouse.click(x + swatch + 1, y);
      await t.flush();
      expect(lines()[y]).toContain("Red");
      t.mockInput.pressKey("s", { ctrl: true });
      t.mockInput.pressArrow("left");
      await t.flush();
      expect(lines()[y]).toContain("None");
      t.mockInput.pressKey("s", { ctrl: true });
      t.mockInput.pressArrow("left");
      t.mockInput.pressKey("RETURN");
      expect(saved).toEqual(["red", null, "pink"]);
    } finally {
      await t.dispose();
    }
  });
}

test("folder feedback keeps input focus and leaves Save in place", async () => {
  const t = await createTestRenderer({ width: 60, height: 20 });
  try {
    const submissions: string[] = [];
    t.renderer.root.add(form(t.renderer, { kind: "folder", title: "Add favorite" }, result => {
      submissions.push(result.path ?? "");
      return "Folder does not exist. Check the path.";
    }, () => {}, async () => null));
    await t.flush();
    const path = t.renderer.currentFocusedRenderable;
    expect(path).toBeInstanceOf(InputRenderable);
    const saveRow = () => t.captureCharFrame().split("\n").findIndex(line => line.includes("Save Ctrl+S"));
    const initialSaveRow = saveRow();
    expect(initialSaveRow).toBeGreaterThan(0);
    t.mockInput.pressKey("TAB");
    expect(t.renderer.currentFocusedRenderable).not.toBe(path);
    t.mockInput.pressKey("s", { ctrl: true });
    await t.flush();
    expect(t.captureCharFrame()).toContain("Enter a folder path or choose Browse.");
    expect(t.renderer.currentFocusedRenderable).toBe(path);
    expect(submissions).toEqual([]);
    await t.mockInput.pasteBracketedText("C:\\Fixture");
    t.mockInput.pressKey("s", { ctrl: true });
    await t.flush();
    expect(t.captureCharFrame()).toContain("Folder does not exist. Check the path.");
    expect(submissions).toEqual(["C:\\Fixture"]);
    expect(saveRow()).toBe(initialSaveRow);
  } finally {
    await t.dispose();
  }
});
