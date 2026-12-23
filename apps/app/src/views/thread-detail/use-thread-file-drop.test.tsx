// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QUESTION_FILES_EVENT } from "@bb/shared-ui/question-form";
import {
  dispatchQuestionFiles,
  useThreadFileDrop,
} from "./use-thread-file-drop";

function Harness({
  enabled = true,
  onFiles,
}: {
  enabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const drop = useThreadFileDrop({ enabled, onFiles });
  return (
    <div data-thread-window="">
      <div data-testid="timeline">messages</div>
      <form data-promptbox="" data-testid="composer" />
      <span ref={drop.anchorRef} hidden />
      {drop.overlay}
    </div>
  );
}

function AcceptsNothing() {
  const drop = useThreadFileDrop({
    enabled: true,
    onFiles: () => {},
    accepts: () => false,
  });
  return (
    <div data-thread-window="">
      <div data-testid="timeline">messages</div>
      <span ref={drop.anchorRef} hidden />
      {drop.overlay}
    </div>
  );
}

const fileTransfer = (files: File[]) => ({
  types: ["Files"],
  files,
  dropEffect: "none",
});
const overlay = () => document.querySelector("[data-thread-file-drop-overlay]");

afterEach(cleanup);

describe("useThreadFileDrop", () => {
  it("attaches files dropped anywhere on the thread and shows a drop overlay while dragging", () => {
    const onFiles = vi.fn();
    const view = render(<Harness onFiles={onFiles} />);
    const timeline = view.getByTestId("timeline");
    const file = new File(["x"], "shot.png", { type: "image/png" });

    act(() => {
      fireEvent.dragEnter(timeline, { dataTransfer: fileTransfer([file]) });
    });
    expect(overlay()?.textContent).toBe("Drop to attach to your message");
    const over = fireEvent.dragOver(timeline, {
      dataTransfer: fileTransfer([file]),
    });
    expect(over).toBe(false);

    act(() => {
      fireEvent.drop(timeline, { dataTransfer: fileTransfer([file]) });
    });
    expect(onFiles).toHaveBeenCalledWith([file], expect.any(HTMLElement));
    expect(overlay()).toBeNull();
  });

  it("leaves drops on the composer to the composer and ignores non-file drags", () => {
    const onFiles = vi.fn();
    const view = render(<Harness onFiles={onFiles} />);
    const file = new File(["x"], "a.txt");
    act(() => {
      fireEvent.drop(view.getByTestId("composer"), {
        dataTransfer: fileTransfer([file]),
      });
    });
    act(() => {
      fireEvent.dragEnter(view.getByTestId("timeline"), {
        dataTransfer: { types: ["text/plain"], files: [] },
      });
    });
    expect(onFiles).not.toHaveBeenCalled();
    expect(overlay()).toBeNull();
  });

  it("does nothing while disabled", () => {
    const onFiles = vi.fn();
    const view = render(<Harness enabled={false} onFiles={onFiles} />);
    const file = new File(["x"], "a.txt");
    act(() => {
      fireEvent.dragEnter(view.getByTestId("timeline"), {
        dataTransfer: fileTransfer([file]),
      });
      fireEvent.drop(view.getByTestId("timeline"), {
        dataTransfer: fileTransfer([file]),
      });
    });
    expect(onFiles).not.toHaveBeenCalled();
    expect(overlay()).toBeNull();
  });

  it("hides the overlay once drags stop arriving or move outside the thread", () => {
    vi.useFakeTimers();
    try {
      const view = render(
        <>
          <Harness onFiles={vi.fn()} />
          <div data-testid="outside">sidebar</div>
        </>,
      );
      const timeline = view.getByTestId("timeline");
      const dt = fileTransfer([new File(["x"], "a.txt")]);
      act(() => {
        fireEvent.dragEnter(timeline, { dataTransfer: dt });
      });
      expect(overlay()).not.toBeNull();
      act(() => {
        fireEvent.dragOver(view.getByTestId("outside"), { dataTransfer: dt });
      });
      expect(overlay()).toBeNull();
      act(() => {
        fireEvent.dragOver(timeline, { dataTransfer: dt });
      });
      expect(overlay()).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(overlay()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("hands files to an open question that takes images, and reports when none does", () => {
    const root = document.createElement("div");
    const form = document.createElement("div");
    form.setAttribute("data-question-form", "");
    root.append(form);
    const file = new File(["x"], "a.png");
    expect(dispatchQuestionFiles(root, [file])).toBe(false);

    form.setAttribute("data-question-accepts-files", "");
    const received: File[][] = [];
    form.addEventListener(QUESTION_FILES_EVENT, (event) => {
      received.push((event as CustomEvent<File[]>).detail);
      event.preventDefault();
    });
    expect(dispatchQuestionFiles(root, [file])).toBe(true);
    expect(received).toEqual([[file]]);
  });

  it("shows no overlay where the thread cannot take the files", () => {
    const view = render(<AcceptsNothing />);
    act(() => {
      fireEvent.dragEnter(view.getByTestId("timeline"), {
        dataTransfer: fileTransfer([new File(["x"], "a.png")]),
      });
    });
    expect(overlay()).toBeNull();
  });
});
