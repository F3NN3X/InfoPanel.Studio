// @vitest-environment happy-dom
// A widget's picture that cannot be had (a plugin's server that is down, a CDN that is gone, a blank address) draws the icon in the
// picture's place; the look baselines (tests/visual/look) rely on it, and refuse every localhost picture to show it.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Img } from "@/widgets/core/primitives";

afterEach(cleanup);

describe("Img", () => {
  it("draws the picture, and the icon once it fails to load", () => {
    const { container } = render(<Img src="http://localhost:39482/steam/logos/1.png" icon="trophy" className="h-8 w-8" />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("http://localhost:39482/steam/logos/1.png");
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-part=icon]")).not.toBeNull();
    expect(container.firstElementChild?.className).toContain("h-8 w-8");
  });

  it("draws the icon at once for a blank address, and tries a new address after a failed one", () => {
    const { container, rerender } = render(<Img src="" icon="image" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-part=icon]")).not.toBeNull();
    rerender(<Img src="http://localhost:1/a.png" icon="image" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    rerender(<Img src="http://localhost:1/b.png" icon="image" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("http://localhost:1/b.png");
  });
});
