// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ExperimentalComposerVoice } from "@get-bb/plugin-sdk/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useHoldToTalk } from "./hold-to-talk";

function createHandlers() {
  return {
    start: vi.fn<() => void>(),
    stop: vi.fn<() => void>(),
    cancel: vi.fn<() => void>(),
    send: vi.fn<() => void>(),
  };
}

function Harness({
  voiceState,
  handlers,
  text = "",
  isPointerCoarse = true,
}: {
  voiceState: ExperimentalComposerVoice["state"];
  handlers: ReturnType<typeof createHandlers>;
  text?: string;
  isPointerCoarse?: boolean;
}) {
  const voice: ExperimentalComposerVoice = {
    state: voiceState,
    delivery: "insert",
    microphoneWarning: null,
    isSupported: true,
    unsupportedMessage: "",
    levels: null,
    failedRecordings: [],
    start: handlers.start,
    stop: handlers.stop,
    cancel: handlers.cancel,
    send: handlers.send,
    retry: () => {},
    discard: () => {},
    download: () => {},
  };
  const holdToTalk = useHoldToTalk({
    voice,
    isPointerCoarse,
    canStartVoiceInput: true,
    startVoiceInput: handlers.start,
    cancelVoiceInput: handlers.cancel,
    isComposerEmpty: text.trim() === "",
    onFallbackPointerDown: () => {},
    onFallbackClick: () => {},
  });
  return (
    <>
      <div data-testid="input" {...holdToTalk.inputProps}>
        <p>{text}</p>
        <div data-testid="editor" tabIndex={0} />
      </div>
      {holdToTalk.overlay}
    </>
  );
}

function pointerEvent(
  type: string,
  init: { clientX?: number; clientY?: number; pointerType?: string } = {},
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    pointerId: 7,
    isPrimary: true,
    button: 0,
    pointerType: "touch",
    clientX: 100,
    clientY: 100,
    ...init,
  });
  return event;
}

function press(init?: Parameters<typeof pointerEvent>[1]): void {
  fireEvent(screen.getByTestId("input"), pointerEvent("pointerdown", init));
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "caretRangeFromPoint");
});

describe("useHoldToTalk on the composer input", () => {
  it("leaves a tap alone so it focuses and types as usual", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} />);

    const down = pointerEvent("pointerdown");
    fireEvent(screen.getByTestId("input"), down);
    expect(down.defaultPrevented).toBe(false);
    advance(150);
    fireEvent(window, pointerEvent("pointerup"));
    advance(1_000);

    expect(handlers.start).not.toHaveBeenCalled();
  });

  it("records after a still hold and keeps the transcript when released", () => {
    const handlers = createHandlers();
    const { rerender } = render(
      <Harness voiceState="idle" handlers={handlers} />,
    );

    press();
    advance(449);
    expect(handlers.start).not.toHaveBeenCalled();
    advance(1);
    expect(handlers.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Release to put it in the composer")).toBeTruthy();

    rerender(<Harness voiceState="recording" handlers={handlers} />);
    advance(1_200);
    fireEvent(window, pointerEvent("pointerup"));

    expect(handlers.stop).toHaveBeenCalledTimes(1);
    expect(handlers.send).not.toHaveBeenCalled();
  });

  it("stops and keeps the transcript when the browser cancels the held pointer", () => {
    const handlers = createHandlers();
    const { rerender } = render(
      <Harness voiceState="idle" handlers={handlers} />,
    );

    press();
    advance(450);
    rerender(<Harness voiceState="recording" handlers={handlers} />);
    advance(1_200);
    fireEvent(window, pointerEvent("pointercancel"));

    expect(handlers.stop).toHaveBeenCalledTimes(1);
  });

  it("blocks the native long-press menu and scrolling while recording", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} />);

    press();
    advance(450);
    const touchmove = new Event("touchmove", { cancelable: true });
    window.dispatchEvent(touchmove);
    const menu = new Event("contextmenu", { cancelable: true });
    window.dispatchEvent(menu);

    expect(touchmove.defaultPrevented).toBe(true);
    expect(menu.defaultPrevented).toBe(true);
  });

  it("leaves a long press to the browser once there is text (Paste, selection)", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} text="draft" />);
    press();
    advance(1_000);
    expect(handlers.start).not.toHaveBeenCalled();
  });

  it("leaves a long press in a focused empty composer to the browser so Paste works", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} />);
    act(() => {
      screen.getByTestId("editor").focus();
    });
    press();
    advance(1_000);
    expect(handlers.start).not.toHaveBeenCalled();

    act(() => {
      screen.getByTestId("editor").blur();
    });
    press();
    advance(450);
    expect(handlers.start).toHaveBeenCalledTimes(1);
  });

  it("lets the next tap through right after a hold ends", () => {
    const handlers = createHandlers();
    const { rerender } = render(
      <Harness voiceState="idle" handlers={handlers} />,
    );

    press();
    advance(450);
    rerender(<Harness voiceState="recording" handlers={handlers} />);
    advance(1_200);
    fireEvent(window, pointerEvent("pointerup"));
    const holdEnd = new Event("touchend", { cancelable: true });
    window.dispatchEvent(holdEnd);
    expect(holdEnd.defaultPrevented).toBe(true);

    window.dispatchEvent(new Event("touchstart"));
    const tapEnd = new Event("touchend", { cancelable: true });
    window.dispatchEvent(tapEnd);
    expect(tapEnd.defaultPrevented).toBe(false);
  });

  it("lets a drag scroll instead of recording", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} />);

    press();
    advance(100);
    fireEvent(window, pointerEvent("pointermove", { clientY: 130 }));
    advance(1_000);

    expect(handlers.start).not.toHaveBeenCalled();
  });

  it("disarms when the composer scrolls under the finger", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} />);

    press();
    advance(100);
    fireEvent.scroll(screen.getByTestId("input"));
    advance(1_000);

    expect(handlers.start).not.toHaveBeenCalled();
  });

  it("keeps long-press text selection on a draft, on or beside its text", () => {
    const handlers = createHandlers();
    render(<Harness voiceState="idle" handlers={handlers} text="select me" />);
    const textNode = screen.getByText("select me").firstChild!;
    Object.assign(document, {
      caretRangeFromPoint: () => {
        const range = document.createRange();
        range.setStart(textNode, 3);
        return range;
      },
    });
    const getClientRects = vi
      .spyOn(Range.prototype, "getClientRects")
      .mockReturnValue([
        { left: 90, right: 110, top: 90, bottom: 110 },
      ] as unknown as DOMRectList);

    press();
    advance(1_000);
    expect(handlers.start).not.toHaveBeenCalled();

    press({ clientX: 300, clientY: 300 });
    advance(1_000);
    expect(handlers.start).not.toHaveBeenCalled();
    getClientRects.mockRestore();
  });

  it("ignores mouse and pen presses and fine pointers", () => {
    const handlers = createHandlers();
    const { rerender } = render(
      <Harness voiceState="idle" handlers={handlers} />,
    );

    press({ pointerType: "mouse" });
    advance(1_000);
    rerender(
      <Harness voiceState="idle" handlers={handlers} isPointerCoarse={false} />,
    );
    press();
    advance(1_000);

    expect(handlers.start).not.toHaveBeenCalled();
  });
});
