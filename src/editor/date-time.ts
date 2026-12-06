import type { EditorView } from "@codemirror/view";
import { blockHdrMarkdown } from "../constants";
import { formatDateYYYYMMDDDay } from "../util";
import { insertAfterActiveBlock } from "./block/block";

function insertFormattedDate({ state, dispatch }: EditorView, options: Intl.DateTimeFormatOptions): boolean {
  if (state.readOnly) {
    return false;
  }
  const text = new Intl.DateTimeFormat(undefined, options).format(new Date());
  dispatch(state.replaceSelection(text + " "), { scrollIntoView: true, userEvent: "input" });
  return true;
}

export const insertDateAndTime = (view: EditorView): boolean =>
  insertFormattedDate(view, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export const insertTime = (view: EditorView): boolean =>
  insertFormattedDate(view, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// "YYYY-MM-DD DayOfWeek HH:MM", same date format as daily journal headings
export function formatDateTimeHeading(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${formatDateYYYYMMDDDay(date)} ${hh}:${mm}`;
}

// adds a markdown block with "# <date and time>" heading after the current block
export function addDateTimeBlockAfterCurrent(view: EditorView): boolean {
  return insertAfterActiveBlock(view, blockHdrMarkdown + "# " + formatDateTimeHeading() + "\n");
}
