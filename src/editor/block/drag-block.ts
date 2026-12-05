import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { blockBackgroundTop, getBlockN, getBlocks, getNoteBlockFromPos, type Block } from "./block";
import { moveBlockTo } from "./commands";

// how close to the block's top right corner the mouse must be to show the handle
const kHoverWidth = 72;
const kHoverHeight = 28;
const kHandleSize = 18;
const kHandleMargin = 4;
// distance from the scroller's top / bottom edge that scrolls while dragging
const kAutoScrollZone = 32;
const kAutoScrollMaxSpeed = 16;

const gripIcon =
  '<svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">' +
  '<circle cx="2.5" cy="2.5" r="1.4"/><circle cx="7.5" cy="2.5" r="1.4"/>' +
  '<circle cx="2.5" cy="7" r="1.4"/><circle cx="7.5" cy="7" r="1.4"/>' +
  '<circle cx="2.5" cy="11.5" r="1.4"/><circle cx="7.5" cy="11.5" r="1.4"/></svg>';

interface Drag {
  src: number;
  gap: number;
  clientY: number;
  pointerId: number;
  scrollSpeed: number;
  frame: number;
}

class BlockDragHandle {
  handle: HTMLElement;
  indicator: HTMLElement;
  source: HTMLElement;
  // block the handle is shown for
  block = -1;
  drag: Drag | null = null;

  constructor(readonly view: EditorView) {
    this.handle = this.element("edna-block-drag-handle");
    this.handle.innerHTML = gripIcon;
    this.handle.title = "Drag to move block";
    this.indicator = this.element("edna-block-drop-indicator");
    this.source = this.element("edna-block-drag-source");
    view.dom.addEventListener("mousemove", this.onMouseMove);
    view.dom.addEventListener("mouseleave", this.onMouseLeave);
    view.scrollDOM.addEventListener("scroll", this.onScroll);
    this.handle.addEventListener("pointerdown", this.onPointerDown);
    this.handle.addEventListener("pointermove", this.onPointerMove);
    this.handle.addEventListener("pointerup", this.onPointerUp);
    this.handle.addEventListener("pointercancel", this.cancelDrag);
    this.handle.addEventListener("lostpointercapture", this.cancelDrag);
  }

  element(className: string): HTMLElement {
    const element = this.view.dom.appendChild(document.createElement("div"));
    element.className = className;
    element.style.display = "none";
    return element;
  }

  update(update: ViewUpdate) {
    if (!update.docChanged && !update.geometryChanged && update.startState.readOnly === update.state.readOnly) return;
    if (this.drag && (update.docChanged || update.state.readOnly)) {
      this.cancelDrag();
      return;
    }
    if (this.drag) {
      this.view.requestMeasure({ read: () => this.positionDragMarkers() });
      return;
    }
    this.hideHandle();
  }

  destroy() {
    this.cancelDrag();
    this.view.dom.removeEventListener("mousemove", this.onMouseMove);
    this.view.dom.removeEventListener("mouseleave", this.onMouseLeave);
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
    this.handle.remove();
    this.indicator.remove();
    this.source.remove();
  }

  canDrag(): boolean {
    return !this.view.state.readOnly && getBlocks(this.view.state).length > 1;
  }

  // top and bottom of the block's shaded area, relative to the top of the document
  // (the last block ends at its last line, not at the end of the padding below it)
  blockExtent(block: Block): { top: number; bottom: number } {
    const { view } = this;
    const next = getBlockN(view.state, block.index + 1);
    const top = blockBackgroundTop(view, block);
    const bottom = next ? blockBackgroundTop(view, next) : view.lineBlockAt(view.state.doc.length).bottom;
    return { top, bottom };
  }

  blockAtClientY(clientY: number): Block {
    const { view } = this;
    const blocks = getBlocks(view.state);
    const y = clientY - view.documentTop;
    if (y < 0) return blocks[0];
    if (y >= view.contentHeight - view.documentPadding.top) return blocks[blocks.length - 1];
    const line = view.lineBlockAtHeight(y);
    return getNoteBlockFromPos(view.state, line.from) ?? blocks[blocks.length - 1];
  }

  // x of the right edge of the visible text area (left of a vertical scrollbar)
  rightEdge(): number {
    const { scrollDOM } = this.view;
    return scrollDOM.getBoundingClientRect().left + scrollDOM.clientLeft + scrollDOM.clientWidth;
  }

  onMouseMove = (event: MouseEvent) => {
    if (this.drag) return;
    if (!this.canDrag()) {
      this.hideHandle();
      return;
    }
    if (event.target instanceof Node && this.handle.contains(event.target)) return;
    const block = this.blockAtClientY(event.clientY);
    const blockTop = this.view.documentTop + Math.max(0, this.blockExtent(block).top);
    const right = this.rightEdge();
    const inCorner = event.clientX >= right - kHoverWidth && event.clientX <= right &&
      event.clientY >= blockTop && event.clientY <= blockTop + kHoverHeight;
    if (!inCorner) {
      this.hideHandle();
      return;
    }
    this.showHandle(block);
  };

  onMouseLeave = (event: MouseEvent) => {
    if (this.drag) return;
    if (event.relatedTarget instanceof Node && this.view.dom.contains(event.relatedTarget)) return;
    this.hideHandle();
  };

  onScroll = () => {
    if (this.drag) {
      this.positionDragMarkers();
      return;
    }
    this.hideHandle();
  };

  showHandle(block: Block) {
    const { view, handle } = this;
    this.block = block.index;
    const domRect = view.dom.getBoundingClientRect();
    const top = view.documentTop + Math.max(0, this.blockExtent(block).top) - domRect.top + kHandleMargin;
    const left = this.rightEdge() - domRect.left - kHandleSize - kHandleMargin;
    handle.style.top = `${top}px`;
    handle.style.left = `${left}px`;
    handle.style.display = "";
  }

  hideHandle() {
    this.block = -1;
    this.handle.style.display = "none";
  }

  onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.block < 0 || !this.canDrag()) return;
    event.preventDefault();
    event.stopPropagation();
    this.handle.setPointerCapture(event.pointerId);
    this.drag = { src: this.block, gap: this.block, clientY: event.clientY, pointerId: event.pointerId, scrollSpeed: 0, frame: 0 };
    this.view.dom.classList.add("edna-block-dragging");
    document.addEventListener("keydown", this.onKeyDown, true);
    this.updateDrag();
  };

  onPointerMove = (event: PointerEvent) => {
    const { drag } = this;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.clientY = event.clientY;
    this.updateDrag();
    this.updateAutoScroll();
  };

  onPointerUp = (event: PointerEvent) => {
    const { drag } = this;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.clientY = event.clientY;
    this.updateDrag();
    const { src, gap } = drag;
    this.cancelDrag();
    if (moveBlockTo(this.view, src, gap)) this.view.focus();
  };

  onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    this.cancelDrag();
  };

  cancelDrag = () => {
    const { drag } = this;
    if (!drag) return;
    this.drag = null;
    cancelAnimationFrame(drag.frame);
    if (this.handle.hasPointerCapture(drag.pointerId)) this.handle.releasePointerCapture(drag.pointerId);
    document.removeEventListener("keydown", this.onKeyDown, true);
    this.view.dom.classList.remove("edna-block-dragging");
    this.indicator.style.display = "none";
    this.source.style.display = "none";
    this.hideHandle();
  };

  updateDrag() {
    const { drag, view } = this;
    if (!drag) return;
    const block = this.blockAtClientY(drag.clientY);
    const { top, bottom } = this.blockExtent(block);
    const y = drag.clientY - view.documentTop;
    drag.gap = y < (top + bottom) / 2 ? block.index : block.index + 1;
    this.positionDragMarkers();
  }

  positionDragMarkers() {
    const { drag, view, indicator, source, handle } = this;
    if (!drag) return;
    const blocks = getBlocks(view.state);
    const moved = blocks[drag.src];
    if (!moved) return;
    const domRect = view.dom.getBoundingClientRect();
    const scrollRect = view.scrollDOM.getBoundingClientRect();
    const toDom = (y: number) => view.documentTop + y - domRect.top;
    const visibleTop = scrollRect.top - domRect.top;
    const visibleBottom = visibleTop + view.scrollDOM.clientHeight;
    const clamp = (y: number) => Math.min(visibleBottom, Math.max(visibleTop, y));
    const left = this.rightEdge() - domRect.left;

    const extent = this.blockExtent(moved);
    const sourceTop = clamp(toDom(Math.max(0, extent.top)));
    const sourceBottom = clamp(toDom(extent.bottom));
    source.style.top = `${sourceTop}px`;
    source.style.height = `${Math.max(0, sourceBottom - sourceTop)}px`;
    source.style.left = `${scrollRect.left - domRect.left}px`;
    source.style.width = `${left - (scrollRect.left - domRect.left)}px`;
    source.style.display = "";

    const noop = drag.gap === drag.src || drag.gap === drag.src + 1;
    const gapY = drag.gap < blocks.length ? this.blockExtent(blocks[drag.gap]).top : this.blockExtent(blocks[blocks.length - 1]).bottom;
    indicator.style.top = `${clamp(toDom(Math.max(0, gapY))) - 1}px`;
    indicator.style.left = source.style.left;
    indicator.style.width = source.style.width;
    indicator.style.display = noop ? "none" : "";

    handle.style.top = `${clamp(drag.clientY - domRect.top) - kHandleSize / 2}px`;
  }

  updateAutoScroll() {
    const { drag, view } = this;
    if (!drag) return;
    const rect = view.scrollDOM.getBoundingClientRect();
    const bottom = rect.top + view.scrollDOM.clientHeight;
    let speed = 0;
    if (drag.clientY < rect.top + kAutoScrollZone) {
      speed = -Math.min(1, (rect.top + kAutoScrollZone - drag.clientY) / kAutoScrollZone) * kAutoScrollMaxSpeed;
    } else if (drag.clientY > bottom - kAutoScrollZone) {
      speed = Math.min(1, (drag.clientY - bottom + kAutoScrollZone) / kAutoScrollZone) * kAutoScrollMaxSpeed;
    }
    const wasScrolling = drag.scrollSpeed !== 0;
    drag.scrollSpeed = speed;
    if (speed && !wasScrolling) drag.frame = requestAnimationFrame(this.autoScrollStep);
  }

  autoScrollStep = () => {
    const { drag, view } = this;
    if (!drag || !drag.scrollSpeed) return;
    const before = view.scrollDOM.scrollTop;
    view.scrollDOM.scrollTop += drag.scrollSpeed;
    if (view.scrollDOM.scrollTop !== before) this.updateDrag();
    drag.frame = requestAnimationFrame(this.autoScrollStep);
  };
}

const dragStyle = EditorView.baseTheme({
  ".edna-block-drag-handle": {
    position: "absolute",
    zIndex: "250",
    width: kHandleSize + "px",
    height: kHandleSize + "px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "3px",
    cursor: "grab",
    touchAction: "none",
    userSelect: "none",
    color: "var(--edna-fold-marker)",
    backgroundColor: "var(--edna-fold-background)",
  },
  ".edna-block-drag-handle:hover": { color: "inherit" },
  ".edna-block-dragging, .edna-block-dragging *": { cursor: "grabbing !important" },
  ".edna-block-drop-indicator": {
    position: "absolute",
    zIndex: "240",
    height: "2px",
    pointerEvents: "none",
    backgroundColor: "var(--edna-link)",
  },
  ".edna-block-drag-source": {
    position: "absolute",
    zIndex: "230",
    pointerEvents: "none",
    backgroundColor: "var(--edna-fold-background)",
    outline: "1px dashed var(--edna-fold-marker)",
    outlineOffset: "-1px",
  },
});

export const blockDragHandle = [ViewPlugin.fromClass(BlockDragHandle), dragStyle];
