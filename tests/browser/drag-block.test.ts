// Moving blocks with the mouse, by the drag handle in a block's top right corner.
import { afterEach, describe, expect, it } from "vitest";
import { getBlocks } from "../../src/editor/block/block";
import { moveBlockTo } from "../../src/editor/block/commands";
import { visibleBlocks } from "./editor-ui";
import { cleanup, createEditor, type TestEditor } from "./utils";

describe("drag block", () => {
  let te: TestEditor;

  afterEach(() => cleanup(te));

  it.each([
    ["first to end", 0, 3, ["B", "C", "A"]],
    ["first before last", 0, 2, ["B", "A", "C"]],
    ["last to start", 2, 0, ["C", "A", "B"]],
    ["middle to start", 1, 0, ["B", "A", "C"]],
    ["middle to end", 1, 3, ["A", "C", "B"]],
  ] as const)("moveBlockTo %s", (_, src, gap, order) => {
    for (const first of ["∞∞∞text\n", "\n∞∞∞text\n"]) {
      te = createEditor(`${first}A\n∞∞∞markdown\nB\n∞∞∞text\nC`);
      const { view } = te.editor;
      const name = "ABC"[src];
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(name) + 1 } });
      expect(moveBlockTo(view, src, gap)).toBe(true);
      expect(visibleBlocks(te.container)).toEqual([...order]);
      const doc = view.state.doc.toString();
      expect(doc.startsWith(first.slice(0, first.indexOf("∞")) + "∞")).toBe(true);
      expect(getBlocks(view.state).map((b) => b.language)).toEqual(order.map((n) => (n === "B" ? "markdown" : "text")));
      expect(view.state.selection.main.head).toBe(doc.indexOf(name) + 1);
      cleanup(te);
    }
    te = createEditor("∞∞∞text\nA");
  });

  it("moveBlockTo does nothing for a move in place or a read-only editor", () => {
    te = createEditor("∞∞∞text\nA\n∞∞∞text\nB");
    expect(moveBlockTo(te.editor.view, 0, 0)).toBe(false);
    expect(moveBlockTo(te.editor.view, 0, 1)).toBe(false);
    te.editor.setReadOnly(true);
    expect(moveBlockTo(te.editor.view, 0, 2)).toBe(false);
  });

  it("moveBlockTo moves a read-only block", () => {
    te = createEditor("∞∞∞text\nA\n∞∞∞text-ro\nB\n∞∞∞text\nC");
    expect(moveBlockTo(te.editor.view, 1, 0)).toBe(true);
    expect(te.editor.view.state.doc.toString()).toBe("∞∞∞text-ro\nB\n∞∞∞text\nA\n∞∞∞text\nC");
  });

  function corner(blockIndex: number): { x: number; y: number } {
    const { view } = te.editor;
    const scroller = view.scrollDOM.getBoundingClientRect();
    const starts = te.container.querySelectorAll<HTMLElement>(".edna-block-start");
    const y = starts[blockIndex].getBoundingClientRect().bottom + 4;
    return { x: scroller.left + view.scrollDOM.clientWidth - 10, y };
  }

  function handle(): HTMLElement {
    return te.container.querySelector<HTMLElement>(".edna-block-drag-handle")!;
  }

  function fire(target: Element, type: string, x: number, y: number) {
    const init = { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true };
    target.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init));
  }

  it("shows the handle near a block's top right corner and moves the block by dragging it", () => {
    te = createEditor("∞∞∞text\nA\n∞∞∞text\nB\n∞∞∞text\nC");
    const { view } = te.editor;
    const middle = corner(1);
    fire(view.contentDOM, "mousemove", middle.x - 200, middle.y);
    expect(handle().style.display).toBe("none");
    fire(view.contentDOM, "mousemove", middle.x, middle.y);
    expect(handle().style.display).toBe("");

    // synthetic pointer events have no active pointer to capture
    handle().setPointerCapture = () => {};
    handle().hasPointerCapture = () => false;
    const r = handle().getBoundingClientRect();
    fire(handle(), "pointerdown", r.left + 2, r.top + 2);
    const bottom = te.container.querySelectorAll(".cm-line");
    const last = bottom[bottom.length - 1].getBoundingClientRect();
    fire(handle(), "pointermove", r.left, last.bottom + 2);
    expect(te.container.querySelector<HTMLElement>(".edna-block-drop-indicator")!.style.display).toBe("");
    fire(handle(), "pointerup", r.left, last.bottom + 2);
    expect(visibleBlocks(te.container)).toEqual(["A", "C", "B"]);
  });

  it("doesn't show the handle in a read-only editor or with one block", () => {
    te = createEditor("∞∞∞text\nA");
    let c = corner(0);
    fire(te.editor.view.contentDOM, "mousemove", c.x, c.y);
    expect(handle().style.display).toBe("none");
    cleanup(te);

    te = createEditor("∞∞∞text\nA\n∞∞∞text\nB");
    te.editor.setReadOnly(true);
    c = corner(1);
    fire(te.editor.view.contentDOM, "mousemove", c.x, c.y);
    expect(handle().style.display).toBe("none");
  });
});
