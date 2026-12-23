import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { ExperimentalComposerVoice } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type HoldZone = "compose" | "send" | "cancel";

type HoldPhase = "none" | "tracking" | "held";

interface HoldToTalkOptions {
  voice: ExperimentalComposerVoice | undefined;
  isPointerCoarse: boolean;
  canStartVoiceInput: boolean;
  startVoiceInput: () => void;
  cancelVoiceInput: () => void;
  isComposerEmpty: boolean;
  onFallbackPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onFallbackClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}

export interface HoldToTalkMicButtonProps {
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  style?: CSSProperties;
}

export interface HoldToTalkInputProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

export interface HoldToTalk {
  micButtonProps: HoldToTalkMicButtonProps;
  inputProps: HoldToTalkInputProps;
  overlay: ReactNode;
}

type HoldSource = "mic" | "input";

interface ArmedInputHold {
  pointerId: number;
  clientX: number;
  clientY: number;
  element: HTMLElement;
}

const TAP_MAX_MS = 250;
const MIN_RECORDING_MS = 1_000;
const TARGET_SLOP_PX = 20;
const PENDING_CANCEL_TIMEOUT_MS = 10_000;
const CLICK_SUPPRESSION_MS = 600;
const TARGET_SIZE_PX = 60;
const TARGET_GAP_PX = 14;
const VIEWPORT_MARGIN_PX = 8;
const INPUT_HOLD_DELAY_MS = 450;
const INPUT_HOLD_MOVE_SLOP_PX = 10;
const INPUT_HOLD_ANCHOR_PX = 44;
const TEXT_HIT_SLOP_PX = 2;

const MIC_BUTTON_STYLE: CSSProperties = {
  touchAction: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
  WebkitTouchCallout: "none",
};

const ZONE_HINT: Record<HoldZone, string> = {
  compose: "Release to put it in the composer",
  send: "Release to send",
  cancel: "Release to discard",
};

function vibrate(durationMs: number): void {
  if (typeof navigator === "undefined") return;
  if (typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(durationMs);
  } catch {}
}

function isWithin(
  rect: DOMRect | undefined,
  clientX: number,
  clientY: number,
): boolean {
  if (!rect) return false;
  return (
    clientX >= rect.left - TARGET_SLOP_PX &&
    clientX <= rect.right + TARGET_SLOP_PX &&
    clientY >= rect.top - TARGET_SLOP_PX &&
    clientY <= rect.bottom + TARGET_SLOP_PX
  );
}

function caretTextRangeAt(
  root: HTMLElement,
  clientX: number,
  clientY: number,
): Range | null {
  const doc = root.ownerDocument;
  let node: Node | null = null;
  let offset = 0;
  if (typeof doc.caretPositionFromPoint === "function") {
    const position = doc.caretPositionFromPoint(clientX, clientY);
    node = position?.offsetNode ?? null;
    offset = position?.offset ?? 0;
  } else if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(clientX, clientY);
    node = range?.startContainer ?? null;
    offset = range?.startOffset ?? 0;
  }
  if (node === null || node.nodeType !== Node.TEXT_NODE) return null;
  if (!root.contains(node)) return null;
  const length = node.textContent?.length ?? 0;
  if (length === 0) return null;
  const start = Math.min(Math.max(0, offset - 1), length - 1);
  const range = doc.createRange();
  range.setStart(node, start);
  range.setEnd(node, Math.min(length, start + 2));
  return range;
}

export function isPointOverText(
  root: HTMLElement,
  clientX: number,
  clientY: number,
): boolean {
  if ((root.textContent ?? "").trim() === "") return false;
  const range = caretTextRangeAt(root, clientX, clientY);
  if (range === null) return false;
  return Array.from(range.getClientRects()).some(
    (rect) =>
      clientX >= rect.left - TEXT_HIT_SLOP_PX &&
      clientX <= rect.right + TEXT_HIT_SLOP_PX &&
      clientY >= rect.top - TEXT_HIT_SLOP_PX &&
      clientY <= rect.bottom + TEXT_HIT_SLOP_PX,
  );
}

function pointAnchorRect(clientX: number, clientY: number): DOMRect {
  const left = clientX - INPUT_HOLD_ANCHOR_PX / 2;
  const top = clientY - INPUT_HOLD_ANCHOR_PX / 2;
  const box = {
    left,
    top,
    width: INPUT_HOLD_ANCHOR_PX,
    height: INPUT_HOLD_ANCHOR_PX,
    right: left + INPUT_HOLD_ANCHOR_PX,
    bottom: top + INPUT_HOLD_ANCHOR_PX,
    x: left,
    y: top,
  };
  return { ...box, toJSON: () => box };
}

export function useHoldToTalk(options: HoldToTalkOptions): HoldToTalk {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const { voice, isPointerCoarse, canStartVoiceInput } = options;
  const voiceState = voice?.state ?? "idle";
  const enabled =
    isPointerCoarse &&
    voice !== undefined &&
    voice.isSupported &&
    canStartVoiceInput;

  const [phase, setPhase] = useState<HoldPhase>("none");
  const [zone, setZone] = useState<HoldZone>("compose");
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [pendingCancel, setPendingCancel] = useState(false);

  const holdPointerIdRef = useRef<number | null>(null);
  const holdStartedAtRef = useRef(0);
  const zoneRef = useRef<HoldZone>("compose");
  const voiceStateRef = useRef(voiceState);
  voiceStateRef.current = voiceState;
  const recordingStartedAtRef = useRef<number | null>(null);
  const sendTargetRef = useRef<HTMLDivElement | null>(null);
  const cancelTargetRef = useRef<HTMLDivElement | null>(null);
  const suppressClickUntilRef = useRef(0);
  const heldTimeoutRef = useRef<number | null>(null);
  const stopTimeoutRef = useRef<number | null>(null);
  const holdSourceRef = useRef<HoldSource>("mic");
  const [heldSource, setHeldSource] = useState<HoldSource | null>(null);
  const armedInputRef = useRef<ArmedInputHold | null>(null);
  const disarmInputRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (voiceState === "recording") {
      if (recordingStartedAtRef.current === null) {
        recordingStartedAtRef.current = Date.now();
      }
      return;
    }
    recordingStartedAtRef.current = null;
  }, [voiceState]);

  useEffect(
    () => () => {
      if (heldTimeoutRef.current !== null) {
        window.clearTimeout(heldTimeoutRef.current);
      }
      if (stopTimeoutRef.current !== null) {
        window.clearTimeout(stopTimeoutRef.current);
      }
      disarmInputRef.current?.();
    },
    [],
  );

  useEffect(() => {
    if (!pendingCancel) return;
    if (voiceState === "recording" || voiceState === "transcribing") {
      setPendingCancel(false);
      optionsRef.current.cancelVoiceInput();
      return;
    }
    const timeout = window.setTimeout(() => {
      setPendingCancel(false);
    }, PENDING_CANCEL_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [pendingCancel, voiceState]);

  const resolveZone = useCallback(
    (clientX: number, clientY: number): HoldZone => {
      if (
        isWithin(
          cancelTargetRef.current?.getBoundingClientRect(),
          clientX,
          clientY,
        )
      ) {
        return "cancel";
      }
      if (
        isWithin(
          sendTargetRef.current?.getBoundingClientRect(),
          clientX,
          clientY,
        )
      ) {
        return "send";
      }
      return "compose";
    },
    [],
  );

  const stopAfterMinimumDuration = useCallback((send: boolean) => {
    const finish = () => {
      const currentVoice = optionsRef.current.voice;
      if (send) currentVoice?.send();
      else currentVoice?.stop();
    };
    const startedAt = recordingStartedAtRef.current;
    const elapsedMs =
      startedAt === null ? MIN_RECORDING_MS : Date.now() - startedAt;
    const remainingMs = Math.max(0, MIN_RECORDING_MS - elapsedMs);
    if (remainingMs === 0) {
      finish();
      return;
    }
    if (stopTimeoutRef.current !== null) {
      window.clearTimeout(stopTimeoutRef.current);
    }
    stopTimeoutRef.current = window.setTimeout(() => {
      stopTimeoutRef.current = null;
      finish();
    }, remainingMs);
  }, []);

  const endHold = useCallback(
    (finalZone: HoldZone, interrupted: boolean) => {
      const startedAtMs = holdStartedAtRef.current;
      holdPointerIdRef.current = null;
      if (heldTimeoutRef.current !== null) {
        window.clearTimeout(heldTimeoutRef.current);
        heldTimeoutRef.current = null;
      }
      suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESSION_MS;
      setPhase("none");
      setHeldSource(null);
      setZone("compose");
      zoneRef.current = "compose";

      if (finalZone === "cancel") {
        vibrate(24);
        setPendingCancel(true);
        return;
      }
      if (interrupted) return;
      if (Date.now() - startedAtMs < TAP_MAX_MS) return;
      if (voiceStateRef.current !== "recording") return;

      vibrate(12);
      stopAfterMinimumDuration(finalZone === "send");
    },
    [stopAfterMinimumDuration],
  );

  useEffect(() => {
    if (phase === "none") return;

    const handleMove = (event: PointerEvent) => {
      if (event.pointerId !== holdPointerIdRef.current) return;
      const nextZone = resolveZone(event.clientX, event.clientY);
      if (nextZone === zoneRef.current) return;
      zoneRef.current = nextZone;
      setZone(nextZone);
      vibrate(nextZone === "compose" ? 6 : 14);
    };
    const handleUp = (event: PointerEvent) => {
      if (event.pointerId !== holdPointerIdRef.current) return;
      endHold(resolveZone(event.clientX, event.clientY), false);
    };
    const handleCancel = (event: PointerEvent) => {
      if (event.pointerId !== holdPointerIdRef.current) return;
      endHold("compose", holdSourceRef.current === "mic");
    };

    window.addEventListener("pointermove", handleMove, { passive: true });
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleCancel);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleCancel);
    };
  }, [endHold, phase, resolveZone]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!enabled) {
        optionsRef.current.onFallbackPointerDown(event);
        return;
      }
      if (event.button !== 0 || holdPointerIdRef.current !== null) return;
      if (
        voiceStateRef.current === "recording" ||
        voiceStateRef.current === "transcribing"
      ) {
        return;
      }
      event.preventDefault();

      const button = event.currentTarget;
      try {
        button.setPointerCapture(event.pointerId);
      } catch {}

      suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESSION_MS;
      holdSourceRef.current = "mic";
      holdPointerIdRef.current = event.pointerId;
      holdStartedAtRef.current = Date.now();
      zoneRef.current = "compose";
      setZone("compose");
      setAnchorRect(button.getBoundingClientRect());
      setPhase("tracking");
      if (heldTimeoutRef.current !== null) {
        window.clearTimeout(heldTimeoutRef.current);
      }
      heldTimeoutRef.current = window.setTimeout(() => {
        heldTimeoutRef.current = null;
        if (holdPointerIdRef.current === null) return;
        setPhase("held");
      }, TAP_MAX_MS);

      vibrate(8);
      optionsRef.current.startVoiceInput();
    },
    [enabled],
  );

  useEffect(() => {
    if (heldSource !== "input") return;
    const element = armedInputRef.current?.element ?? null;
    const previousUserSelect = element?.style.webkitUserSelect ?? "";
    if (element) element.style.webkitUserSelect = "none";
    const block = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    window.addEventListener("touchmove", block, { passive: false });
    window.addEventListener("touchend", block, { passive: false });
    window.addEventListener("contextmenu", block);
    document.addEventListener("selectstart", block);
    return () => {
      if (element) element.style.webkitUserSelect = previousUserSelect;
      window.removeEventListener("touchmove", block);
      document.removeEventListener("selectstart", block);
      const release = () => {
        window.clearTimeout(releaseTimer);
        window.removeEventListener("touchstart", release, true);
        window.removeEventListener("touchend", block);
        window.removeEventListener("contextmenu", block);
      };
      const releaseTimer = window.setTimeout(release, CLICK_SUPPRESSION_MS);
      window.addEventListener("touchstart", release, true);
    };
  }, [heldSource]);

  const handleInputPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.pointerType !== "touch") return;
      if (event.button !== 0 || event.isPrimary === false) return;
      if (holdPointerIdRef.current !== null) return;
      if (
        voiceStateRef.current === "recording" ||
        voiceStateRef.current === "transcribing"
      ) {
        return;
      }
      if (!optionsRef.current.isComposerEmpty) return;
      const element = event.currentTarget;
      const active = element.ownerDocument.activeElement;
      if (active && element.contains(active)) return;
      if (isPointOverText(element, event.clientX, event.clientY)) return;

      disarmInputRef.current?.();
      const armed: ArmedInputHold = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        element,
      };
      armedInputRef.current = armed;

      const disarm = () => {
        window.clearTimeout(timeout);
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleEnd);
        window.removeEventListener("pointercancel", handleEnd);
        window.removeEventListener("scroll", handleScroll, true);
        if (disarmInputRef.current === disarm) disarmInputRef.current = null;
      };
      const handleMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== armed.pointerId) return;
        const distance = Math.hypot(
          moveEvent.clientX - armed.clientX,
          moveEvent.clientY - armed.clientY,
        );
        if (distance > INPUT_HOLD_MOVE_SLOP_PX) disarm();
      };
      const handleEnd = (endEvent: PointerEvent) => {
        if (endEvent.pointerId === armed.pointerId) disarm();
      };
      const handleScroll = () => disarm();
      const timeout = window.setTimeout(() => {
        disarm();
        if (armedInputRef.current !== armed) return;
        if (!element.isConnected) return;
        const selection = element.ownerDocument.getSelection();
        if (selection && !selection.isCollapsed) return;
        holdSourceRef.current = "input";
        holdPointerIdRef.current = armed.pointerId;
        holdStartedAtRef.current = Date.now() - TAP_MAX_MS;
        suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESSION_MS;
        zoneRef.current = "compose";
        setZone("compose");
        setAnchorRect(pointAnchorRect(armed.clientX, armed.clientY));
        setHeldSource("input");
        setPhase("held");
        vibrate(12);
        optionsRef.current.startVoiceInput();
      }, INPUT_HOLD_DELAY_MS);

      window.addEventListener("pointermove", handleMove, { passive: true });
      window.addEventListener("pointerup", handleEnd);
      window.addEventListener("pointercancel", handleEnd);
      window.addEventListener("scroll", handleScroll, true);
      disarmInputRef.current = disarm;
    },
    [enabled],
  );

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (Date.now() < suppressClickUntilRef.current) {
        suppressClickUntilRef.current = 0;
        event.preventDefault();
        return;
      }
      optionsRef.current.onFallbackClick(event);
    },
    [],
  );

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (!enabled) return;
      event.preventDefault();
    },
    [enabled],
  );

  const overlay =
    phase === "held" && anchorRect !== null
      ? createPortal(
          <HoldToTalkTargets
            anchorRect={anchorRect}
            zone={zone}
            sendTargetRef={sendTargetRef}
            cancelTargetRef={cancelTargetRef}
          />,
          document.body,
        )
      : null;

  return {
    micButtonProps: {
      onPointerDown: handlePointerDown,
      onClick: handleClick,
      onContextMenu: handleContextMenu,
      style: enabled ? MIC_BUTTON_STYLE : undefined,
    },
    inputProps: { onPointerDown: handleInputPointerDown },
    overlay,
  };
}

function HoldToTalkTargets({
  anchorRect,
  zone,
  sendTargetRef,
  cancelTargetRef,
}: {
  anchorRect: DOMRect;
  zone: HoldZone;
  sendTargetRef: RefObject<HTMLDivElement | null>;
  cancelTargetRef: RefObject<HTMLDivElement | null>;
}) {
  const anchorCenterX = anchorRect.left + anchorRect.width / 2;
  const sendLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    Math.min(
      anchorCenterX - TARGET_SIZE_PX / 2,
      window.innerWidth - VIEWPORT_MARGIN_PX - TARGET_SIZE_PX,
    ),
  );
  const sendTop = Math.max(
    VIEWPORT_MARGIN_PX,
    anchorRect.top - TARGET_GAP_PX - TARGET_SIZE_PX,
  );
  const cancelLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    anchorRect.left - TARGET_GAP_PX - TARGET_SIZE_PX,
  );
  const cancelTop = anchorRect.top + anchorRect.height / 2 - TARGET_SIZE_PX / 2;

  return (
    <div
      data-hold-to-talk-targets=""
      className="pointer-events-none fixed inset-0 z-50 select-none"
      aria-hidden="true"
    >
      <div
        ref={sendTargetRef}
        style={{
          left: sendLeft,
          top: sendTop,
          width: TARGET_SIZE_PX,
          height: TARGET_SIZE_PX,
        }}
        className={cn(
          "absolute flex flex-col items-center justify-center gap-0.5 rounded-full border shadow-lg transition-[transform,background-color,color] duration-150",
          zone === "send"
            ? "scale-110 border-transparent bg-primary text-primary-foreground"
            : "border-border bg-popover text-muted-foreground",
        )}
      >
        <Icon name="ArrowUp" className="size-5" />
        <span className="text-2xs font-medium leading-none">Send</span>
      </div>
      <div
        ref={cancelTargetRef}
        style={{
          left: cancelLeft,
          top: cancelTop,
          width: TARGET_SIZE_PX,
          height: TARGET_SIZE_PX,
        }}
        className={cn(
          "absolute flex flex-col items-center justify-center gap-0.5 rounded-full border shadow-lg transition-[transform,background-color,color] duration-150",
          zone === "cancel"
            ? "scale-110 border-transparent bg-destructive text-destructive-foreground"
            : "border-border bg-popover text-muted-foreground",
        )}
      >
        <Icon name="X" className="size-5" />
        <span className="text-2xs font-medium leading-none">Discard</span>
      </div>
      <div
        style={{
          top: Math.max(VIEWPORT_MARGIN_PX, sendTop - TARGET_GAP_PX - 28),
        }}
        className="absolute inset-x-0 flex justify-center"
      >
        <span className="rounded-full bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-lg ring-1 ring-border">
          {ZONE_HINT[zone]}
        </span>
      </div>
    </div>
  );
}
