import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useLatestRef } from "@bb/shared-ui/hooks/use-latest-ref";

const THREAD_DROP_ROOT_SELECTOR = "[data-thread-window]";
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
  onFiles: (files: File[]) => unknown;
}

export function useThreadFileDrop({
  enabled,
  onFiles,
}: ThreadFileDropOptions): {
  anchorRef: RefObject<HTMLSpanElement | null>;
  overlay: ReactNode;
} {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const onFilesRef = useLatestRef(onFiles);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const root = anchorRef.current?.closest<HTMLElement>(
      THREAD_DROP_ROOT_SELECTOR,
    );
    if (!root) return;
    let depth = 0;
    const reset = () => {
      depth = 0;
      setRect(null);
    };
    const onDragEnter = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      depth += 1;
      setRect(root.getBoundingClientRect());
    };
    const onDragOver = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      if (handledByOwnTarget(event.target)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setRect(null);
    };
    const onDrop = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      reset();
      if (handledByOwnTarget(event.target)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) void onFilesRef.current(files);
    };
    root.addEventListener("dragenter", onDragEnter);
    root.addEventListener("dragover", onDragOver);
    root.addEventListener("dragleave", onDragLeave);
    root.addEventListener("drop", onDrop);
    window.addEventListener("dragend", reset);
    return () => {
      root.removeEventListener("dragenter", onDragEnter);
      root.removeEventListener("dragover", onDragOver);
      root.removeEventListener("dragleave", onDragLeave);
      root.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", reset);
      setRect(null);
    };
  }, [enabled, onFilesRef]);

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
            Drop to attach to your message
          </div>,
          document.body,
        );

  return { anchorRef, overlay };
}
