import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { QUESTION_FILES_EVENT } from "@bb/shared-ui/question-form";
import { useLatestRef } from "@bb/shared-ui/hooks/use-latest-ref";

const THREAD_DROP_ROOT_SELECTOR = "[data-thread-window]";
const DRAG_IDLE_HIDE_MS = 400;
const OWN_DROP_TARGET_SELECTOR = "[data-promptbox], [data-file-drop-target]";

export function dataTransferHasFiles(
  dataTransfer: DataTransfer | null,
): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types).includes("Files");
}

function handledByOwnTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(OWN_DROP_TARGET_SELECTOR) !== null
  );
}

export interface ThreadFileDropOptions {
  enabled: boolean;
  onFiles: (files: File[], root: HTMLElement) => unknown;
  accepts?: (root: HTMLElement) => boolean;
  label?: string;
}

export function dispatchQuestionFiles(
  root: HTMLElement,
  files: File[],
): boolean {
  const form = root.querySelector("[data-question-accepts-files]");
  if (!form) return false;
  const event = new CustomEvent(QUESTION_FILES_EVENT, {
    detail: files,
    cancelable: true,
  });
  form.dispatchEvent(event);
  return event.defaultPrevented;
}

export function useThreadFileDrop({
  enabled,
  onFiles,
  accepts,
  label = "Drop to attach to your message",
}: ThreadFileDropOptions): {
  anchorRef: RefObject<HTMLSpanElement | null>;
  overlay: ReactNode;
} {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const onFilesRef = useLatestRef(onFiles);
  const acceptsRef = useLatestRef(accepts);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const root = anchorRef.current?.closest<HTMLElement>(
      THREAD_DROP_ROOT_SELECTOR,
    );
    if (!root) return;
    let hideTimer: number | undefined;
    const hide = () => {
      window.clearTimeout(hideTimer);
      setRect(null);
    };
    const show = () => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(hide, DRAG_IDLE_HIDE_MS);
      setRect((current) => current ?? root.getBoundingClientRect());
    };
    const inRoot = (target: EventTarget | null) =>
      target instanceof Node &&
      root.contains(target) &&
      (acceptsRef.current?.(root) ?? true);
    const onDragEnter = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      if (inRoot(event.target)) show();
      else hide();
    };
    const onDragOver = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      if (!inRoot(event.target)) {
        hide();
        return;
      }
      show();
      if (handledByOwnTarget(event.target)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (event: DragEvent) => {
      hide();
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      if (!inRoot(event.target) || handledByOwnTarget(event.target)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) void onFilesRef.current(files, root);
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", hide);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", hide);
      hide();
    };
  }, [acceptsRef, enabled, onFilesRef]);

  const overlay =
    rect === null
      ? null
      : createPortal(
          <div
            aria-hidden
            data-thread-file-drop-overlay=""
            className="pointer-events-none fixed z-50 flex items-center justify-center rounded-lg border-2 border-dashed border-primary/60 bg-background/70 text-sm font-medium text-foreground backdrop-blur-[1px]"
            style={{
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
            }}
          >
            {label}
          </div>,
          document.body,
        );

  return { anchorRef, overlay };
}
