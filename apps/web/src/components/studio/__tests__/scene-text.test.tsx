/* A8 re-test 3: with the engine off and a file made before, the scenes' words are locked like the other options (the
   same reason as their title and accessible description; no save). Otherwise they can be edited. */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ENGINE_OFF_LOCKED, studioEditing } from "@/lib/video";
import { SceneText } from "../video-studio";

const show = (o: Parameters<typeof studioEditing>[0]) => {
  const editing = studioEditing(o);
  const onSave = vi.fn();
  render(<SceneText n={1} text="Fresh roses" locked={editing.locked} why={editing.why} onSave={onSave} />);
  const input = screen.getByRole("textbox", { name: "Scene 1 text" });
  fireEvent.change(input, { target: { value: "New words" } });
  fireEvent.blur(input);
  return { input, onSave };
};

describe("a scene's text in the video studio", () => {
  it("is locked when the engine is off and a file was made before", () => {
    const { input, onSave } = show({ engine: "off", hasFile: true, stale: false });
    expect(input).toHaveAttribute("readonly");
    expect(input).toHaveAttribute("title", ENGINE_OFF_LOCKED);
    expect(input).toHaveAccessibleDescription(ENGINE_OFF_LOCKED);
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    { engine: "off" as const, hasFile: false, stale: true },
    { engine: "on" as const, hasFile: true, stale: false },
    { engine: undefined, hasFile: false, stale: true },
  ])("can be edited otherwise (%o)", (o) => {
    const { input, onSave } = show(o);
    expect(input).not.toHaveAttribute("readonly");
    expect(input).not.toHaveAttribute("title");
    expect(onSave).toHaveBeenCalledWith("New words");
  });
});
