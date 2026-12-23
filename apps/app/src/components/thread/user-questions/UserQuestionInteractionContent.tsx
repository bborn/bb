import { useCallback, useMemo, useState } from "react";
import type {
  PendingInteractionUserQuestionQuestion,
  PromptInput,
} from "@bb/domain";
import {
  promptDraftToInput,
  type PromptDraftAttachment,
} from "@bb/client-core";
import {
  QuestionForm,
  type QuestionFormAttachments,
} from "@bb/shared-ui/question-form";
import { useDraftAttachmentUploads } from "@/components/thread/composer";
import { useResolveThreadPendingInteraction } from "@/hooks/mutations/thread-interaction-mutations";
import { useSendThreadMessage } from "@/hooks/mutations/thread-runtime-mutations";
import { usePendingInteractionCancel } from "@/components/thread/pending-interactions/usePendingInteractionCancel";
import { getMutationErrorMessage } from "@/lib/mutation-errors";
import { appToast } from "@/components/ui/app-toast";

interface UserQuestionAnswerFormProps {
  interactionId: string;
  isResolving: boolean;
  questions: readonly PendingInteractionUserQuestionQuestion[];
  threadId: string;
  projectId?: string;
}

type QuestionAttachmentMap = Readonly<
  Record<string, readonly PromptDraftAttachment[]>
>;

export function buildQuestionImagesInput(
  questions: readonly { id: string; shortLabel: string }[],
  attachments: QuestionAttachmentMap,
): PromptInput[] {
  return questions.flatMap((question) => {
    const items = attachments[question.id] ?? [];
    if (items.length === 0) return [];
    return promptDraftToInput({
      text: `Attached to my answer to "${question.shortLabel}":`,
      mentions: [],
      attachments: [...items],
    });
  });
}

const questionAttachmentsByForm = new Map<string, QuestionAttachmentMap>();

function useQuestionAttachments(
  projectId: string | undefined,
  storageKey: string,
) {
  const [byQuestion, setByQuestionState] = useState<QuestionAttachmentMap>(
    () => questionAttachmentsByForm.get(storageKey) ?? {},
  );
  const setByQuestion = useCallback(
    (update: (current: QuestionAttachmentMap) => QuestionAttachmentMap) => {
      setByQuestionState((current) => {
        const next = update(current);
        questionAttachmentsByForm.set(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );
  const clear = useCallback(() => {
    questionAttachmentsByForm.delete(storageKey);
  }, [storageKey]);
  const draft = useMemo(
    () => (projectId ? { storageKey, addAttachment: () => {} } : null),
    [projectId, storageKey],
  );
  const uploads = useDraftAttachmentUploads({
    projectId: projectId ?? "",
    draft,
  });
  const { handleAttachFiles, setAttachmentError } = uploads;
  const formAttachments = useMemo<QuestionFormAttachments | undefined>(
    () =>
      projectId
        ? {
            itemsFor: (questionId) =>
              (byQuestion[questionId] ?? []).map((item) => ({
                key: item.path,
                name: item.name,
              })),
            busy: uploads.isAttachingFiles,
            error: uploads.attachmentError,
            onAdd: (questionId, files) => {
              setAttachmentError(null);
              void handleAttachFiles(files).then((added) => {
                if (added.length === 0) return;
                setByQuestion((current) => ({
                  ...current,
                  [questionId]: [...(current[questionId] ?? []), ...added],
                }));
              });
            },
            onRemove: (questionId, key) =>
              setByQuestion((current) => ({
                ...current,
                [questionId]: (current[questionId] ?? []).filter(
                  (item) => item.path !== key,
                ),
              })),
          }
        : undefined,
    [
      byQuestion,
      handleAttachFiles,
      projectId,
      setAttachmentError,
      setByQuestion,
      uploads.attachmentError,
      uploads.isAttachingFiles,
    ],
  );
  return { byQuestion, formAttachments, clear };
}

export function UserQuestionAnswerForm({
  interactionId,
  isResolving,
  questions,
  threadId,
  projectId,
}: UserQuestionAnswerFormProps) {
  const normalizedQuestions = useMemo(
    () =>
      questions.map((question, index) => ({
        ...question,
        shortLabel: question.shortLabel ?? `Question ${index + 1}`,
        options: question.options ?? [],
      })),
    [questions],
  );
  const resolvePendingInteraction =
    useResolveThreadPendingInteraction(threadId);
  const sendThreadMessage = useSendThreadMessage();
  const { byQuestion, formAttachments, clear } = useQuestionAttachments(
    projectId,
    `question:${threadId}:${interactionId}`,
  );
  const { cancel, isStopping } = usePendingInteractionCancel({
    interactionId,
    threadId,
    origin: "provider",
  });
  const disabled = resolvePendingInteraction.isPending || isResolving;
  const error = resolvePendingInteraction.error
    ? getMutationErrorMessage({
        error: resolvePendingInteraction.error,
        fallbackMessage: "Failed to submit answer",
        lifecycleOperation: "resolve_interaction",
      })
    : null;
  return (
    <div>
      <QuestionForm
        key={interactionId}
        draftKey={`${threadId}:${interactionId}`}
        questions={normalizedQuestions}
        disabled={disabled}
        cancelDisabled={disabled || isStopping}
        onSubmit={(answers) => {
          return resolvePendingInteraction
            .mutateAsync({
              threadId,
              interactionId,
              resolution: { kind: "user_answer", answers },
            })
            .then(async () => {
              clear();
              const input = buildQuestionImagesInput(
                normalizedQuestions.filter(
                  (question) => answers[question.id]?.freeText !== undefined,
                ),
                byQuestion,
              );
              if (input.length === 0) return;
              await sendThreadMessage
                .mutateAsync({
                  id: threadId,
                  input,
                  mode: "steer-if-supported",
                })
                .catch((sendError: unknown) => {
                  appToast.error(
                    getMutationErrorMessage({
                      error: sendError,
                      fallbackMessage:
                        "Your answer was sent, but its images were not. Attach them in a message instead.",
                      lifecycleOperation: "send_message",
                    }),
                  );
                });
            });
        }}
        onCancel={cancel}
        attachments={formAttachments}
      />
      {error ? (
        <div className="mt-2 shrink-0 rounded-md border border-surface-destructive-border bg-surface-destructive px-3 py-2 text-xs text-destructive-text">
          {error}
        </div>
      ) : null}
    </div>
  );
}
