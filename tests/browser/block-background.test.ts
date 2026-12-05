import { afterEach, describe, expect, it } from "vitest";
import { cleanup, createEditor, type TestEditor } from "./utils";

const hdr = (lang = "text") => `\n∞∞∞${lang}\n`;

describe("block backgrounds (browser tests)", () => {
  let te: TestEditor;

  afterEach(() => {
    cleanup(te);
  });

  it("aligns each block background with its divider", async () => {
    te = createEditor(hdr() + "wrapped text ".repeat(12) + hdr() + "second" + hdr() + hdr() + "fourth");
    te.container.style.width = "240px";
    const { view } = te.editor;
    const offsets = () => {
      const dividers = [...view.contentDOM.querySelectorAll(".edna-block-divider")];
      const backgrounds = [...view.scrollDOM.querySelectorAll(".edna-block-background")];
      if (dividers.length !== 3 || backgrounds.length !== 4) return [];
      return dividers.map((divider, index) => {
        const top = divider.getBoundingClientRect().top;
        const previous = backgrounds[index].getBoundingClientRect();
        const next = backgrounds[index + 1].getBoundingClientRect();
        return Math.round(Math.max(Math.abs(previous.bottom - top), Math.abs(next.top - top)));
      });
    };
    await expect.poll(offsets).toEqual([0, 0, 0]);
    // the divider is in the middle of the gap, so text isn't pushed further from its block's top
    const textBelowDivider = [...view.contentDOM.querySelectorAll(".edna-block-divider")].map((divider) => {
      const line = divider.parentElement!.nextElementSibling!;
      return Math.round(line.getBoundingClientRect().top - divider.getBoundingClientRect().top);
    });
    expect(textBelowDivider).toEqual([6, 6, 6]);

    te.container.style.transform = "scale(0.85)";
    view.requestMeasure();
    await expect.poll(() => view.scaleY).toBeLessThan(1);
    await expect.poll(offsets).toEqual([0, 0, 0]);
  });
});
