import type { ThreadReferenceSearchResponse } from "@bb/server-contract";
import { getThreadDisplayTitle } from "@/lib/thread-title";
import type { PaletteAction } from "./palette-action";

export const THREAD_REFERENCE_ACTION_PREFIX = "thread-ref:";

export interface PaletteThreadReferenceEntry {
  action: PaletteAction;
  reason: string;
  archived: boolean;
}

interface BuildThreadReferenceEntriesArgs {
  response: ThreadReferenceSearchResponse | undefined;
  open: (target: { projectId: string; threadId: string }) => void;
}

export function isThreadReferenceAction(action: PaletteAction): boolean {
  return action.id.startsWith(THREAD_REFERENCE_ACTION_PREFIX);
}

export function buildThreadReferenceEntries({
  response,
  open,
}: BuildThreadReferenceEntriesArgs): PaletteThreadReferenceEntry[] {
  return (response?.results ?? []).map(({ thread, reasons }) => ({
    action: {
      id: `${THREAD_REFERENCE_ACTION_PREFIX}${thread.id}`,
      bucket: "Threads",
      group: "Threads",
      title: getThreadDisplayTitle(thread),
      shortcut: null,
      run: () => open({ projectId: thread.projectId, threadId: thread.id }),
    },
    reason: reasons[0]?.label ?? "",
    archived: thread.archivedAt !== null,
  }));
}
