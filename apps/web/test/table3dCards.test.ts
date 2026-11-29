import { cardOf } from "@kryphochroma/rules";
import { Texture, TextureLoader } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCardKit } from "@/components/table3d/cards";

describe("3d table card materials", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the back image on a face until its own image has arrived", () => {
    const arrivals = new Map<string, () => void>();
    vi.spyOn(TextureLoader.prototype, "load").mockImplementation((url, onLoad) => {
      const texture = new Texture();
      arrivals.set(url, () => onLoad?.(texture));
      return texture;
    });
    const redraw = vi.fn();
    const kit = createCardKit(1, redraw);
    const face = kit.faceMaterial(cardOf(0, 5), false);
    const back = kit.backMat.map;

    expect(back).toBeInstanceOf(Texture);
    expect(face.map).toBe(back);

    const url = [...arrivals.keys()].find((key) => !key.endsWith("back.webp")) ?? "";
    arrivals.get(url)?.();

    expect(face.map).not.toBe(back);
    expect(face.map).toBeInstanceOf(Texture);
    expect(redraw).toHaveBeenCalled();
    expect(kit.faceMaterial(cardOf(0, 5), false)).toBe(face);
    kit.dispose();
  });
});
