import {
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type ChangeSpec,
  type Extension,
  type Text as DocText,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  RectangleMarker,
  WidgetType,
  gutter,
  layer,
  type DecorationSet,
} from "@codemirror/view";
import { delimiterLine, kDelimiterPrefix, type NoteBlock } from "../../block-format";
import { ednaEvent, isStructuralChange, kAddNewBlock, kSetContent } from "../annotation";
import { focusOnGutterMouseDown } from "../cmutils";
import { SelectionChangeEvent } from "../event";
import type { SimpleRange } from "../types";
import { getBlocksFromSyntaxTree } from "./block-parsing";

export type Block = NoteBlock;

export const blockState = StateField.define<Block[]>({
  create: getBlocksFromSyntaxTree,
  update(blocks, tr) {
    return tr.docChanged ? getBlocksFromSyntaxTree(tr.state) : blocks;
  },
});

export function getBlocks(state: EditorState): Block[] {
  return state.field(blockState, false) ?? getBlocksFromSyntaxTree(state);
}

// text of block's content (without its header)
export function blockContentText(state: EditorState, block: Block): string {
  return state.sliceDoc(block.contentFrom, block.to);
}

export function blockHeaderChange(
  state: EditorState,
  block: Block,
  language: string,
  autoDetect: boolean,
  readOnly: boolean,
): ChangeSpec {
  const lineFrom = block.from + Number(state.sliceDoc(block.from, block.from + 1) === "\n");
  return {
    from: lineFrom + kDelimiterPrefix.length,
    to: block.contentFrom - 1,
    insert: delimiterLine(language, autoDetect, readOnly).slice(kDelimiterPrefix.length),
  };
}

export function getFirstNoteBlock(state: EditorState): Block {
  return getBlockN(state, 0);
}

export function getLastNoteBlock(state: EditorState): Block {
  return getBlocks(state).at(-1)!;
}

// range moved out of the text before the first block's content (which can't be edited)
export function editableRange(state: EditorState, range: SimpleRange): SimpleRange {
  const firstContent = getFirstNoteBlock(state)?.contentFrom ?? 0;
  return { from: Math.max(firstContent, range.from), to: Math.max(firstContent, range.to) };
}

// block whose header starts at from
export function getBlockStartingAt(state: EditorState, from: number): Block | undefined {
  return getBlocks(state).find((block) => block.from === from);
}

export function getBlockN(state: EditorState, n: number): Block {
  return getBlocks(state)[n];
}

function findBlock(blocks: readonly Block[], pos: number): Block | undefined {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (blocks[mid].to < pos) low = mid + 1;
    else high = mid;
  }
  // When two blocks share an endpoint, the lower bound keeps the preceding block.
  const block = blocks[low];
  return block && pos >= block.from ? block : undefined;
}

export function getNoteBlockFromPos(state: EditorState, pos: number): Block | undefined {
  return findBlock(getBlocks(state), pos);
}

// part of from..to in the content of the block where it starts. A selection
// can span blocks but block delimiters shouldn't be passed to functions (#47).
// clipped: true if from..to was made smaller
export function rangeInFirstBlock(state: EditorState, from: number, to: number): SimpleRange & { clipped: boolean } {
  const block = getNoteBlockFromPos(state, from);
  if (!block) return { from, to, clipped: false };
  const from2 = Math.max(from, block.contentFrom);
  const to2 = Math.max(from2, Math.min(to, block.to));
  return { from: from2, to: to2, clipped: from2 !== from || to2 !== to };
}

export function getActiveNoteBlock(state: EditorState): Block | undefined {
  return getNoteBlockFromPos(state, state.selection.main.head);
}

// numbers of the first and last line of block's content
export function blockLineRange(doc: DocText, block: Block): { first: number; last: number } {
  return { first: doc.lineAt(block.contentFrom).number, last: doc.lineAt(block.to).number };
}

// active block, or undefined if the editor is read-only
export function getEditableActiveBlock(state: EditorState): Block | undefined {
  return state.readOnly ? undefined : getActiveNoteBlock(state);
}

export interface BlocksInfo {
  blocks: Block[];
  active: number;
}

export function getBlocksInfo(state: EditorState): BlocksInfo {
  const blocks = getBlocks(state);
  return { blocks, active: findBlock(blocks, state.selection.main.head)?.index ?? 0 };
}

export function getNoteBlocksBetween(state: EditorState, from: number, to: number): Block[] {
  const blocks = getBlocks(state);
  const first = findBlock(blocks, from) ?? (from < blocks[0]?.from ? blocks[0] : undefined);
  const last = findBlock(blocks, to);
  if (!first || !last) return [];
  return blocks.slice(first.index, last.index + 1);
}

export function getNoteBlocksFromRangeSet(state: EditorState, ranges: Iterable<SimpleRange>): Block[] {
  const matches = new Set<Block>();
  for (const { from, to } of ranges) {
    for (const block of getNoteBlocksBetween(state, from, to)) matches.add(block);
  }
  return [...matches].sort((a, b) => a.index - b.index);
}

// pos, moved to the start of block's content if it's in block's header line
// (pos as is if there's no block)
export function outOfBlockHeader(block: Block | undefined, pos: number): number {
  return block ? Math.max(pos, block.contentFrom) : pos;
}

export function getBlockLineFromPos(state: EditorState, pos: number): { line: number; col: number; length: number } | null {
  const block = getNoteBlockFromPos(state, pos);
  if (!block) return null;

  const contentPos = outOfBlockHeader(block, pos);
  const line = state.doc.lineAt(contentPos);
  const startLine = state.doc.lineAt(block.contentFrom);
  return {
    line: line.number - startLine.number + 1,
    col: contentPos - line.from + 1,
    length: line.length,
  };
}

class LineNumber extends GutterMarker {
  constructor(readonly label: string) {
    super();
  }

  eq(other: LineNumber): boolean {
    return this.label === other.label;
  }

  toDOM(): Text {
    return document.createTextNode(this.label);
  }
}

export const blockLineNumbers = gutter({
  class: "cm-lineNumbers",
  domEventHandlers: {
    mousedown: focusOnGutterMouseDown,
  },
  lineMarker(view, line) {
    const number = getBlockLineFromPos(view.state, line.from);
    return number ? new LineNumber(String(number.line)) : null;
  },
  initialSpacer: () => new LineNumber("99"),
  updateSpacer(spacer, update) {
    if (!update.docChanged) return spacer;
    let maxLines = 1;
    for (const block of getBlocks(update.state)) {
      const { first, last } = blockLineRange(update.state.doc, block);
      maxLines = Math.max(maxLines, last - first + 1);
    }
    return new LineNumber("9".repeat(Math.max(2, String(maxLines).length)));
  },
});

export const selectEmptyBlock = StateEffect.define<number>();

export const emptyBlockSelected = StateField.define<number | null>({
  create: () => null,
  update(selected, tr) {
    for (const effect of tr.effects) {
      if (effect.is(selectEmptyBlock)) return effect.value;
    }
    return tr.docChanged || tr.selection ? null : selected;
  },
});

// The gap between blocks; the divider and the shading boundary are in its middle
// so text has the same space above and below it as in the first block.
const kBlockGap = 12;
const kDividerOffset = kBlockGap / 2;

class BlockStart extends WidgetType {
  constructor(readonly first: boolean, readonly selected: boolean) {
    super();
  }

  eq(other: BlockStart): boolean {
    return this.first === other.first && this.selected === other.selected;
  }

  get estimatedHeight(): number {
    return this.first ? 0 : kBlockGap;
  }

  toDOM(): HTMLElement {
    const element = document.createElement("div");
    element.className = "edna-block-start";
    element.classList.toggle("first", this.first);
    element.classList.toggle("edna-empty-block-selected", this.selected);
    if (!this.first) element.appendChild(document.createElement("div")).className = "edna-block-divider";
    return element;
  }
}

function blockHeaderStart(block: Block): number {
  // Leave later leading newlines in the layout so the gutters see separate text lines.
  return block.index === 0 ? block.from : block.from + 1;
}

function renderHeaders(state: EditorState): DecorationSet {
  const selected = state.field(emptyBlockSelected);
  return Decoration.set(
    getBlocks(state).map((block) =>
      Decoration.replace({
        block: true,
        inclusiveStart: true,
        inclusiveEnd: false,
        widget: new BlockStart(block.index === 0, selected === block.index),
      }).range(blockHeaderStart(block), block.contentFrom),
    ),
  );
}

const headers = StateField.define<DecorationSet>({
  create: renderHeaders,
  update(previous, tr) {
    if (!tr.docChanged && tr.startState.field(emptyBlockSelected) === tr.state.field(emptyBlockSelected)) return previous;
    return renderHeaders(tr.state);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const hiddenHeader = Decoration.mark({});
const atomicHeaders = EditorView.atomicRanges.from(blockState, (blocks) => {
  const ranges = Decoration.set(blocks.map((block) => hiddenHeader.range(block.from, block.contentFrom)));
  return () => ranges;
});

const blockBackgrounds = Prec.low(layer({
  above: false,
  class: "edna-blocks-layer",
  update: (update) => update.docChanged || update.viewportChanged || update.geometryChanged,
  markers(view) {
    const blocks = getNoteBlocksBetween(view.state, view.viewport.from, view.viewport.to);
    const { scrollDOM } = view;
    const origin = view.documentTop - scrollDOM.getBoundingClientRect().top + scrollDOM.scrollTop * view.scaleY;
    const width = scrollDOM.clientWidth * view.scaleX;
    const height = view.contentHeight - view.documentPadding.top;
    let top = blocks.length ? blockBackgroundTop(view, blocks[0]) : 0;
    return blocks.map((block) => {
      const next = getBlockN(view.state, block.index + 1);
      const bottom = next ? blockBackgroundTop(view, next) : height;
      // CodeMirror's line positions and content height already include the editor's scale.
      const marker = new RectangleMarker(
        block.index % 2 ? "edna-block-background block-odd" : "edna-block-background block-even",
        0,
        origin + top,
        width,
        Math.max(0, bottom - top),
      );
      top = bottom;
      return marker;
    });
  },
}));

// top of block's shaded area, relative to the top of the document
export function blockBackgroundTop(view: EditorView, block: Block): number {
  // The first block has no divider and also shades the padding above the document.
  return block.index === 0
    ? -view.documentPadding.top
    : view.lineBlockAt(blockHeaderStart(block)).top + kDividerOffset * view.scaleY;
}

const blockStyle = EditorView.baseTheme({
  ".edna-block-start": { boxSizing: "border-box", height: kBlockGap + "px", paddingTop: kDividerOffset + "px" },
  ".edna-block-divider": { height: "1px" },
  ".edna-block-start.first": { height: "0", padding: "0" },
  ".edna-empty-block-selected": { boxShadow: "0 0 0 1px currentColor" },
});

const protectDelimiters = EditorState.changeFilter.of((tr) => {
  if (!tr.docChanged || isStructuralChange(tr)) return true;

  const blocks = getBlocks(tr.startState);
  if (!blocks.length) return true;
  if (tr.isUserEvent("input.replace")) {
    return blocks.flatMap((block) => [block.from, block.contentFrom]);
  }
  return [blocks[0].from, blocks[0].contentFrom];
});

const normalizeSelection = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.annotation(ednaEvent) === kSetContent) return tr;
  const blocks = getBlocks(tr.state);
  if (!blocks.length) return tr;

  function normalize(pos: number): number {
    if (pos < blocks[0].contentFrom) return blocks[0].contentFrom;
    return outOfBlockHeader(findBlock(blocks, pos), pos);
  }

  let changed = false;
  const ranges = tr.selection.ranges.map((range) => {
    const anchor = normalize(range.anchor);
    const head = normalize(range.head);
    // A cursor next to a header belongs to the content side for vertical motion.
    const startOfContent = range.empty && findBlock(blocks, head)?.contentFrom === head;
    const assoc = startOfContent ? 1 : range.assoc;
    if (anchor === range.anchor && head === range.head && assoc === range.assoc) return range;
    changed = true;
    if (anchor === head) return EditorSelection.cursor(head, assoc, range.bidiLevel ?? undefined, range.goalColumn);
    return EditorSelection.range(anchor, head, range.goalColumn, range.bidiLevel ?? undefined, assoc);
  });
  return changed ? [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex), sequential: true }] : tr;
});

const selectionEvents = EditorView.updateListener.of((update) => {
  if (!update.docChanged && !update.selectionSet) return;
  const { state, view } = update;
  const head = state.selection.main.head;
  const block = getActiveNoteBlock(state);
  const cursorLine = getBlockLineFromPos(state, head);
  if (!block || !cursorLine) return;

  let selectionSize = 0;
  for (const range of state.selection.ranges) {
    if (range.empty) continue;
    const blocks = getNoteBlocksBetween(state, range.from, range.to);
    selectionSize += Math.max(0, blocks.length - 1) * 2;
    for (const selected of blocks) {
      selectionSize += Math.max(0, Math.min(range.to, selected.to) - Math.max(range.from, selected.contentFrom));
    }
  }
  view.dom.parentElement?.dispatchEvent(
    new SelectionChangeEvent({
      cursorLine,
      selectionSize,
      language: block.language,
      languageAuto: block.autoDetect,
    }),
  );
});

export const noteBlockExtension: Extension = [
  blockState,
  emptyBlockSelected,
  headers,
  atomicHeaders,
  blockBackgrounds,
  blockStyle,
  protectDelimiters,
  normalizeSelection,
  selectionEvents,
];

// replaces content of block with text and puts the cursor cursorOffset characters
// into it (clamped to the new content)
export function replaceBlockContent(
  view: EditorView,
  block: Block,
  text: string,
  cursorOffset: number,
  spec: Omit<TransactionSpec, "changes" | "selection"> = {},
) {
  view.dispatch({
    changes: { from: block.contentFrom, to: block.to, insert: text },
    selection: { anchor: block.contentFrom + Math.min(text.length, Math.max(0, cursorOffset)) },
    scrollIntoView: true,
    ...spec,
  });
}

// inserts text (starting with a block header) at pos and puts the cursor at its end
export function insertBlockAt(
  view: EditorView,
  pos: number,
  text: string,
  spec: Omit<TransactionSpec, "changes" | "selection"> = {},
) {
  const insert = view.state.toText(text);
  view.dispatch({
    changes: { from: pos, insert },
    selection: { anchor: pos + insert.length },
    annotations: ednaEvent.of(kAddNewBlock),
    scrollIntoView: true,
    ...spec,
  });
}

export function insertAfterActiveBlock(view: EditorView, text: string): boolean {
  const active = getEditableActiveBlock(view.state);
  if (!active) return false;
  insertBlockAt(view, active.to, text);
  return true;
}
