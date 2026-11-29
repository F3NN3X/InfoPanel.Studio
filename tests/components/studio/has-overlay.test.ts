// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { hasOverlay, shortcutAction } from "@/components/studio/use-studio-shortcuts";

const popup = (role: string, ending = false) => {
  const el = document.createElement("div");
  el.setAttribute("role", role);
  if (ending) el.setAttribute("data-ending-style", "");
  document.body.append(el);
  return el;
};

afterEach(() => document.body.replaceChildren());

describe("hasOverlay", () => {
  it("is false with nothing open", () => {
    expect(hasOverlay()).toBe(false);
  });

  it("is true for an open dialog, alert dialog or menu", () => {
    for (const role of ["dialog", "alertdialog", "menu"]) {
      const el = popup(role);
      expect(hasOverlay()).toBe(true);
      el.remove();
    }
  });

  it("ignores a dialog whose close animation is running, so Ctrl+K opens the palette", () => {
    popup("dialog", true);
    expect(hasOverlay()).toBe(false);
    const ctrlK = { key: "k", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    expect(shortcutAction(ctrlK, { typing: false, overlay: hasOverlay() })).toEqual({ type: "palette" });
  });
});
