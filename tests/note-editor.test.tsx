import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteEditor } from "@/app/components/maps/note-editor";
import type { NotePin } from "@/app/lib/maps/types";

const original: NotePin = { id: "n1", position: { x: 0, z: 0 }, title: "Before", body: "", color: "#c8b384" };

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("note editor", () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  it("does not write edited text back over an undo when it closes", async () => {
    const onChange = vi.fn();
    const root = createRoot(host);
    const render = (note: NotePin) =>
      root.render(<NoteEditor note={note} onChange={onChange} onDelete={() => {}} onDiscard={() => {}} onClose={() => {}} />);

    await act(async () => render(original));
    await act(async () => type(host.querySelector("input")!, "After"));
    await act(async () => vi.advanceTimersByTime(500));
    expect(onChange).toHaveBeenCalledWith({ title: "After", body: "" });

    await act(async () => render({ ...original, title: "After" }));
    await act(async () => render(original));
    expect(host.querySelector("input")!.value).toBe("Before");

    onChange.mockClear();
    await act(async () => root.unmount());
    expect(onChange).not.toHaveBeenCalled();
  });

  describe("text on the map", () => {
    const text: NotePin = { ...original, title: "", style: "text" };

    it("shows one field for the text and discards it if it's left empty", async () => {
      const onDiscard = vi.fn();
      const root = createRoot(host);
      // StrictMode disconnects and reconnects effects once: that alone mustn't discard the text.
      await act(async () =>
        root.render(
          <StrictMode>
            <NoteEditor note={text} onChange={() => {}} onDelete={() => {}} onDiscard={onDiscard} onClose={() => {}} />
          </StrictMode>
        )
      );
      expect(host.querySelectorAll("input")).toHaveLength(1);
      expect(host.querySelector("textarea")).toBeNull();
      expect(host.querySelector("input")!.placeholder).toBe("Write on the map");
      await act(async () => vi.advanceTimersByTime(10));
      expect(onDiscard).not.toHaveBeenCalled();

      await act(async () => root.unmount());
      await act(async () => vi.advanceTimersByTime(10));
      expect(onDiscard).toHaveBeenCalledTimes(1);
    });

    it("keeps what was typed when it closes before the save delay", async () => {
      const onChange = vi.fn();
      const onDiscard = vi.fn();
      const root = createRoot(host);
      await act(async () => root.render(<NoteEditor note={text} onChange={onChange} onDelete={() => {}} onDiscard={onDiscard} onClose={() => {}} />));
      await act(async () => type(host.querySelector("input")!, "Rush here"));
      await act(async () => root.unmount());
      await act(async () => vi.advanceTimersByTime(10));
      expect(onChange).toHaveBeenCalledWith({ title: "Rush here", body: "" });
      expect(onDiscard).not.toHaveBeenCalled();
    });
  });
});
