import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
} from "lucide-react";
import type {
  PaperclipQuestionResponse,
  PaperclipQuestionSet,
} from "@paperclipai/adapter-utils";
import type { MentionOption } from "@/components/MarkdownEditor";
import { DecisionCardFooter } from "@/components/DecisionCardFooter";
import { NeedsYouPanel } from "@/components/coordinator/NeedsYouCardKit";
import { MarkdownBody } from "@/components/MarkdownBody";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./question-form.css";
import {
  clearDraft,
  loadStructuredDraft,
  saveStructuredDraft,
} from "@/lib/composer-draft";
import { cn } from "@/lib/utils";
import {
  TaskChatComposerTakeoverControls,
  useTaskChatComposerTakeoverActions,
} from "./TaskChatComposerTakeoverContext";
import { TaskChatRichInput } from "./TaskChatRichInput";
import { matchSafeQuestionValidationPattern } from "./question-validation-pattern";
import { t as T } from "@/i18n";

type Question = PaperclipQuestionSet["questions"][number];
type Answer = PaperclipQuestionResponse["answers"][string];

/**
 * A form-level message, tagged with whether answering a question resolves it.
 *
 * Only a missing-answer complaint is something a selection can settle. A send
 * that failed is not: the answers are still unsent, so the message has to
 * outlive the next click rather than disappear the moment the reader touches
 * an option.
 */
type FormError = { message: string; fromMissingAnswer?: boolean };


export interface QuestionFormProps {
  footerSlot?: ReactNode;
  id: string;
  presentation?: "default" | "decision";
  /** A decision card's ask already is this (single) question's prompt. */
  promptStated?: boolean;
  questionSet: PaperclipQuestionSet;
  initialResponse?: PaperclipQuestionResponse | null;
  implicitCustomAnswer?: boolean;
  draftKey?: string;
  disabled?: boolean;
  imageUploadHandler?: (file: File) => Promise<string>;
  mentions?: MentionOption[];
  onSubmit: (response: PaperclipQuestionResponse) => void | Promise<void>;
  /**
   * Resolves the request itself (a timeline card cancelling the interaction).
   * Inside the composer takeover the form falls back to dismissing the
   * takeover, which returns the plain composer without touching the request.
   */
  onCancel?: () => void | Promise<void>;
}

function answerHasValue(answer: Answer | undefined): boolean {
  return Boolean(
    answer?.text?.trim() ||
    answer?.customText?.trim() ||
    answer?.selectedOptionIds?.length,
  );
}

function answerError(
  question: Question,
  answer: Answer | undefined,
): string | null {
  if (question.required && !answerHasValue(answer))
    return T("components.taskChat.QuestionForm.thisQuestionIsRequired");
  if (
    question.answerMode !== "text" &&
    answer?.customText !== undefined &&
    !answer.customText.trim()
  ) {
    return T("components.taskChat.QuestionForm.enterACustomAnswer");
  }
  const value =
    question.answerMode === "text" ? answer?.text : answer?.customText;
  if (value == null || value.length === 0) return null;
  const validation = question.textValidation;
  if (validation?.minLength != null && value.length < validation.minLength)
    return T("components.taskChat.QuestionForm.enterAtLeastMinlength", { minLength: validation.minLength });
  if (validation?.maxLength != null && value.length > validation.maxLength)
    return T("components.taskChat.QuestionForm.enterNoMoreThan", { maxLength: validation.maxLength });
  if (validation?.pattern) {
    const result = matchSafeQuestionValidationPattern(validation.pattern, value);
    if (result === "unsupported")
      return T("components.taskChat.QuestionForm.thisQuestionHasAn");
    if (result === "no_match") return T("components.taskChat.QuestionForm.useTheRequestedFormat");
  }
  if (
    validation?.inputType === "number" ||
    validation?.inputType === "integer"
  ) {
    const numeric = Number(value);
    if (
      !Number.isFinite(numeric) ||
      (validation.inputType === "integer" && !Number.isInteger(numeric))
    ) {
      return T("components.taskChat.QuestionForm.enterAValidInputtype", { inputType: validation.inputType });
    }
    if (validation.minimum != null && numeric < validation.minimum)
      return T("components.taskChat.QuestionForm.enterAValueOf", { minimum: validation.minimum });
    if (validation.maximum != null && numeric > validation.maximum)
      return T("components.taskChat.QuestionForm.enterAValueNo", { maximum: validation.maximum });
  }
  return null;
}

/** A, B, C… for the first 26 options, then numeric (27, 28…) so a huge list
 * never silently repeats a letter (keyboard shortcuts above only cover 1-9
 * anyway, see the digit handler in QuestionFormForRequest). */
function optionLetter(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

function SelectOption({
  id,
  label,
  description,
  recommended,
  selected,
  multiple,
  disabled,
  letter,
  onClick,
}: {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
  selected: boolean;
  multiple: boolean;
  disabled: boolean;
  /** Visible A/B/C… marker derived from the option's index; the free-text
   * "Other" toggle has none, since it is not an enumerated option (MON-1336). */
  letter?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      id={id}
      role={multiple ? "checkbox" : "radio"}
      aria-checked={selected}
      data-decision-choice
      disabled={disabled}
      className={cn(
        "tc-question-option flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
        selected
          ? "border border-primary bg-primary/10"
          : recommended
            ? "bg-muted/70"
            : "hover:bg-muted/60",
      )}
      data-selected={selected ? "true" : "false"}
      data-recommended={recommended ? "true" : "false"}
      onClick={onClick}
    >
      <span
        aria-hidden
        data-letter={letter}
        className={cn(
          "relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border text-(length:--text-micro) font-semibold",
          multiple ? "rounded-sm" : "rounded-full",
          letter && "tc-question-option-letter",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground/50 text-muted-foreground",
        )}
      >
        {!letter && selected ? (
          multiple ? (
            <Check className="h-3 w-3" />
          ) : (
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
          )
        ) : null}
        {letter && selected ? (
          <span
            aria-hidden
            className="absolute -bottom-1 -right-1 flex h-3 w-3 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground"
          >
            <Check className="h-2 w-2" />
          </span>
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium leading-5 text-foreground">
          <span>{label}</span>
          {recommended ? (
            <span className="rounded-sm bg-background/70 px-1.5 py-0.5 text-(length:--text-micro) font-medium text-muted-foreground">
              {T("components.taskChat.QuestionForm.recommended")}
            </span>
          ) : null}
        </span>
        {description ? (
          <span className="block text-xs leading-4 text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function QuestionResponseSummary({
  questionSet,
  response,
}: {
  questionSet: PaperclipQuestionSet;
  response: PaperclipQuestionResponse;
}) {
  return (
    <dl className="grid gap-2 text-sm">
      {questionSet.questions.map((question) => {
        const answer = response.answers[question.id];
        const selectedLabels = (answer?.selectedOptionIds ?? []).map(
          (optionId) =>
            question.options?.find((option) => option.id === optionId)?.label ??
            optionId,
        );
        // Free text can carry a pasted image (see TaskChatRichInput's
        // imageUploadHandler, which inserts `![alt](url)`). Rendering it as
        // Markdown (rather than joining it into a plain string) turns that
        // back into a real <img>, so the reader can view and copy it — a
        // joined string only ever shows the literal `![alt](url)` source.
        const freeTextValues = [answer?.text, answer?.customText].filter(
          (value): value is string => Boolean(value),
        );
        const hasAnswer = selectedLabels.length > 0 || freeTextValues.length > 0;
        return (
          <div key={question.id}>
            <dt>
              {question.header ? (
                <span className="block text-xs font-medium text-muted-foreground">
                  {question.header}
                </span>
              ) : null}
              <span className="block text-sm text-foreground">
                {question.prompt}
              </span>
            </dt>
            <dd className="mt-0.5 text-foreground">
              {!hasAnswer ? (
                T("components.taskChat.QuestionForm.noAnswer")
              ) : (
                <>
                  {selectedLabels.length > 0 ? <p>{selectedLabels.join(", ")}</p> : null}
                  {freeTextValues.map((value, index) => (
                    <MarkdownBody key={index} className="min-w-0">
                      {value}
                    </MarkdownBody>
                  ))}
                </>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function QuestionForm(props: QuestionFormProps) {
  // Takeovers can reuse this component for another pending request. Remount
  // before draft persistence runs so one request cannot overwrite another.
  return <QuestionFormForRequest key={JSON.stringify([props.id, props.draftKey])} {...props} />;
}

function QuestionFormForRequest({
  footerSlot,
  id,
  presentation = "default",
  promptStated = false,
  questionSet,
  initialResponse,
  implicitCustomAnswer = false,
  draftKey,
  disabled = false,
  imageUploadHandler,
  mentions,
  onSubmit,
  onCancel,
}: QuestionFormProps) {
  const takeoverActions = useTaskChatComposerTakeoverActions();
  // A provider default is an editable draft only. An existing response or
  // saved draft, including an explicitly cleared value, always wins. State
  // initialization runs once so request refreshes cannot replace user edits.
  const startingAnswers = initialResponse?.answers ?? Object.fromEntries(
    questionSet.questions
      .filter((question) => question.answerMode === "text" && question.initialText !== undefined)
      .map((question) => [question.id, { text: question.initialText! }]),
  );
  const initialDraft = draftKey
    ? loadStructuredDraft<{
        page: number;
        answers: Record<string, Answer>;
        customActive: Record<string, boolean>;
      }>(draftKey, {
        page: 0,
        answers: structuredClone(startingAnswers),
        customActive: Object.fromEntries(
          Object.entries(initialResponse?.answers ?? {})
            .filter(([, answer]) => Boolean(answer.customText))
            .map(([questionId]) => [questionId, true]),
        ),
      })
    : null;
  const [page, setPage] = useState(initialDraft?.page ?? 0);
  const [answers, setAnswers] = useState<Record<string, Answer>>(
    () =>
      initialDraft?.answers ?? structuredClone(startingAnswers),
  );
  const [customActive, setCustomActive] = useState<Record<string, boolean>>(
    () =>
      initialDraft?.customActive ??
      Object.fromEntries(
        Object.entries(initialResponse?.answers ?? {})
          .filter(([, answer]) => Boolean(answer.customText))
          .map(([questionId]) => [questionId, true]),
      ),
  );
  const [working, setWorking] = useState<"submit" | "cancel" | null>(null);
  const [inputUploading, setInputUploading] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [attemptedQuestions, setAttemptedQuestions] = useState<Record<string, boolean>>({});
  const promptRef = useRef<HTMLDivElement>(null);
  const previousPage = useRef(page);

  useEffect(() => {
    if (previousPage.current !== page) {
      promptRef.current?.focus();
      previousPage.current = page;
    }
  }, [page]);

  const [filters, setFilters] = useState<Record<string, string>>({});

  useEffect(() => {
    setPage((current) =>
      Math.min(current, Math.max(questionSet.questions.length - 1, 0)),
    );
  }, [questionSet.questions.length]);
  useEffect(() => {
    if (draftKey)
      saveStructuredDraft(draftKey, { page, answers, customActive });
  }, [answers, customActive, draftKey, page]);

  const question = questionSet.questions[page];
  const validationErrors = useMemo(
    () =>
      Object.fromEntries(
        questionSet.questions.map((candidate) => [
          candidate.id,
          answerError(candidate, answers[candidate.id]),
        ]),
      ),
    [answers, questionSet.questions],
  );
  if (!question)
    return (
      <p className="text-sm text-muted-foreground">
        {T("components.taskChat.QuestionForm.noAnswerableQuestionsWere")}
      </p>
    );
  const answer = answers[question.id] ?? {};
  const selected = answer.selectedOptionIds ?? [];
  const multiple = question.answerMode === "multi_select";
  const allowsCustom =
    question.answerMode !== "text" &&
    (question.customAnswer?.enabled === true || implicitCustomAnswer);
  const isCustomActive = customActive[question.id] === true;
  const optionFilter = filters[question.id]?.trim().toLowerCase() ?? "";
  const visibleOptions = (question.options ?? []).filter(
    (option) =>
      !optionFilter ||
      option.label.toLowerCase().includes(optionFilter) ||
      option.description?.toLowerCase().includes(optionFilter),
  );

  function updateAnswer(next: Answer) {
    setAnswers((current) => ({ ...current, [question.id]: next }));
    if (answerError(question, next) == null) {
      setError((current) => current?.fromMissingAnswer ? null : current);
    }
  }

  function toggleOption(optionId: string) {
    if (disabled || working || inputUploading) return;
    const optionIds = multiple
      ? selected.includes(optionId)
        ? selected.filter((candidate) => candidate !== optionId)
        : [...selected, optionId]
      : [optionId];
    const nextAnswer = {
      ...answer,
      selectedOptionIds: optionIds,
      ...(!multiple ? { customText: undefined } : {}),
    };
    setAnswers({ ...answers, [question.id]: nextAnswer });
    if (!multiple) {
      setCustomActive((current) => ({ ...current, [question.id]: false }));
      // Picking an option answers the question; it does not navigate. Moving on
      // stays an explicit act — Next, the pagination arrows, or Submit — so a
      // misclick never costs the reader the page they were still reading.
      //
      // Clear only the complaint this selection actually answers. A failed send
      // has to survive it, or the last page quietly loses the one sign that the
      // answers never left.
      setError((current) => (current?.fromMissingAnswer ? null : current));
    }
  }

  function toggleCustom() {
    if (disabled || working || inputUploading) return;
    const active = !multiple || !isCustomActive;
    setCustomActive((current) => ({ ...current, [question.id]: active }));
    updateAnswer({
      ...answer,
      ...(!multiple && active ? { selectedOptionIds: [] } : {}),
      ...(active
        ? { customText: answer.customText ?? "" }
        : { customText: undefined }),
    });
  }

  async function submit(responseAnswers: Record<string, Answer> = answers) {
    if (disabled || working || inputUploading) return;
    const invalidIndex = questionSet.questions.findIndex(
      (candidate) =>
        answerError(candidate, responseAnswers[candidate.id]) != null,
    );
    if (invalidIndex >= 0) {
      setAttemptedQuestions((current) => ({ ...current, [questionSet.questions[invalidIndex]!.id]: true }));
      // A required answer is missing: the pagination arrows browse without
      // validating, and a restored draft can land past it. Go back to that
      // question and say so rather than dropping the send.
      setPage(invalidIndex);
      setError({
        message: T("components.taskChat.QuestionForm.questionValueNeedsAn", { value: invalidIndex + 1 }),
        fromMissingAnswer: true,
      });
      return;
    }
    setWorking("submit");
    setError(null);
    try {
      await onSubmit({
        schema: "paperclip.question_response.v1",
        answers: structuredClone(responseAnswers),
      });
      if (draftKey) clearDraft(draftKey);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError({
        message:
          cause instanceof Error
            ? cause.message
            : T("components.taskChat.QuestionForm.theAnswersCouldNot"),
      });
    } finally {
      setWorking(null);
    }
  }

  async function cancel() {
    if (!onCancel || disabled || working || inputUploading) return;
    setWorking("cancel");
    setError(null);
    try {
      await onCancel();
      if (draftKey) clearDraft(draftKey);
    } catch (cause) {
      setError({
        message:
          cause instanceof Error
            ? cause.message
            : T("components.taskChat.QuestionForm.theQuestionsCouldNot"),
      });
    } finally {
      setWorking(null);
    }
  }

  const currentError = validationErrors[question.id];
  const errorMessage = error?.message ?? null;
  const isLastPage = page === questionSet.questions.length - 1;
  const busy = disabled || working != null || inputUploading;
  // Cancel resolves the request when the host owns that; otherwise it just
  // closes the composer takeover so the user can type freely.
  const cancelAction = onCancel
    ? () => void cancel()
    : takeoverActions?.dismiss;

  /** Leaves the current question unanswered and moves on (or sends). */
  function skipQuestion() {
    if (busy) return;
    const { [question.id]: _skipped, ...rest } = answers;
    setAnswers(rest);
    setCustomActive((current) => ({ ...current, [question.id]: false }));
    if (isLastPage) void submit(rest);
    else setPage(page + 1);
  }
  const pagination =
    questionSet.questions.length > 1 ? (
      <nav
        className="flex shrink-0 items-center gap-1"
        aria-label={T("components.taskChat.QuestionForm.questionPagination")}
      >
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={T("components.taskChat.QuestionForm.previousQuestion")}
          disabled={disabled || working != null || page === 0}
          onClick={() => setPage((current) => current - 1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <span className="min-w-10 text-center tabular-nums">
          {page + 1} of {questionSet.questions.length}
        </span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={T("components.taskChat.QuestionForm.nextQuestion")}
          // The arrows browse; they do not validate. A send that finds an
          // earlier answer missing returns to that question (see submit).
          disabled={disabled || working != null || isLastPage}
          onClick={() => setPage((current) => current + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </nav>
    ) : null;

  function progressOrSubmit() {
    if (busy) return;
    if (currentError) {
      setAttemptedQuestions((current) => ({ ...current, [question.id]: true }));
      return;
    }
    if (!isLastPage) {
      setPage((current) =>
        Math.min(current + 1, questionSet.questions.length - 1),
      );
      return;
    }
    void submit();
  }
  // A Needs You decision card puts the question in its inset panel under the
  // card's ask, numbered when there are several (PAP-775).
  const decision = presentation === "decision";
  const body = <>
      {questionSet.description ? (
        <div
          role="region"
          aria-label={T("components.taskChat.QuestionForm.questionContext")}
          tabIndex={0}
          className={cn("max-h-96 overflow-auto text-muted-foreground", decision ? "text-xs" : "mb-3 text-sm")}
        >
          <MarkdownBody mediaMode="reference" linkIssueReferences={false}>{questionSet.description}</MarkdownBody>
        </div>
      ) : null}
      {question.answerMode === "text" && !decision ? (
        <div className="mb-2 flex items-center gap-3 text-xs text-muted-foreground">
          {question.answerMode === "text" ? <span>{T("components.taskChat.QuestionForm.writeAnAnswer")}</span> : null}
        </div>
      ) : null}
      {pagination ? (
        takeoverActions ? (
          <TaskChatComposerTakeoverControls>
            {pagination}
          </TaskChatComposerTakeoverControls>
        ) : (
          <div className={cn("flex justify-end text-xs text-muted-foreground", !decision && "mb-2")}>
            {pagination}
          </div>
        )
      ) : null}
      <div>
        {question.header && !decision ? (
          <p className="mb-1 text-xs font-medium text-muted-foreground">
            {question.header}
          </p>
        ) : null}
        <div ref={promptRef} tabIndex={-1} className={cn("leading-5", decision ? "text-(length:--text-compact)" : "text-sm", decision && promptStated && "sr-only")}>
          <div id={`${id}-${question.id}-prompt`} className="flex items-start gap-1 font-medium text-foreground">
            {decision && questionSet.questions.length > 1 ? <span>{page + 1}.</span> : null}
            <MarkdownBody mediaMode="reference" linkIssueReferences={false} className={cn("min-w-0", decision && "text-(length:--text-compact)")}>{question.prompt}</MarkdownBody>
          </div>
          {decision ? <span aria-hidden className="text-muted-foreground"> · {question.required ? T("components.taskChat.QuestionForm.required") : T("components.taskChat.QuestionForm.optional")}</span> : null}
        </div>
        {question.helpText ? (
          <p className="mt-1 text-xs leading-4 text-muted-foreground">
            {question.helpText}
          </p>
        ) : null}
      </div>
      {question.answerMode === "text" ? (
        <div className={decision ? undefined : "mt-3"}>
          <TaskChatRichInput
            questionAnswer
            ariaLabelledBy={`${id}-${question.id}-prompt`}
            testId="question-text-answer-composer"
            value={answer.text ?? ""}
            disabled={disabled || working != null}
            onChange={(value) => updateAnswer({ text: value })}
            placeholder={decision ? T("components.taskChat.QuestionForm.addContextForThe") : T("components.taskChat.QuestionForm.writeYourAnswer")}
            imageUploadHandler={imageUploadHandler}
            mentions={mentions}
            autoFocus={!decision}
            onUploadingChange={setInputUploading}
            onSubmit={() => {
              progressOrSubmit();
            }}
            attachAriaLabel={T("components.taskChat.QuestionForm.attachImageToAnswer", { prompt: question.prompt })}
          />
        </div>
      ) : (
        <div
          className={cn("grid gap-1.5", !decision && "mt-3")}
          role={multiple ? "group" : "radiogroup"}
          aria-labelledby={`${id}-${question.id}-prompt`}
        >
          {(question.options?.length ?? 0) > 8 ? (
            <label className="relative mb-1 block">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={filters[question.id] ?? ""}
                onChange={(event) =>
                  setFilters((current) => ({
                    ...current,
                    [question.id]: event.target.value,
                  }))
                }
                placeholder={T("components.taskChat.QuestionForm.filterChoices")}
                aria-label={T("components.taskChat.QuestionForm.filterChoicesForPrompt", { prompt: question.prompt })}
                className="pl-8"
              />
            </label>
          ) : null}
          {visibleOptions.map((option, optionIndex) => (
            <SelectOption
              key={option.id}
              id={`${id}-${question.id}-${option.id}`}
              label={option.label}
              description={option.description}
              recommended={option.recommended}
              selected={selected.includes(option.id)}
              multiple={multiple}
              disabled={disabled || working != null}
              letter={optionLetter(optionIndex)}
              onClick={() => toggleOption(option.id)}
            />
          ))}
          {allowsCustom ? (
            <div className="space-y-1.5">
              <SelectOption
                id={`${id}-${question.id}-custom`}
                label={question.customAnswer?.label ?? T("components.taskChat.QuestionForm.other")}
                selected={isCustomActive}
                multiple={multiple}
                disabled={disabled || working != null}
                onClick={toggleCustom}
              />
              {isCustomActive ? (
                <TaskChatRichInput
                  questionAnswer
                  ariaLabelledBy={`${id}-${question.id}-prompt`}
                  testId="question-other-answer-composer"
                  value={answer.customText ?? ""}
                  placeholder={
                    question.customAnswer?.placeholder ?? T("components.taskChat.QuestionForm.typeYourAnswer")
                  }
                  disabled={disabled || working != null}
                  onChange={(value) =>
                    updateAnswer({ ...answer, customText: value })
                  }
                  autoFocus
                  imageUploadHandler={imageUploadHandler}
                  mentions={mentions}
                  onUploadingChange={setInputUploading}
                  onSubmit={() => {
                    progressOrSubmit();
                  }}
                  attachAriaLabel={T("components.taskChat.QuestionForm.attachImageToOther", { prompt: question.prompt })}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      {currentError && attemptedQuestions[question.id] ? (
        <p role="alert" className="mt-2 text-xs text-destructive">{currentError}</p>
      ) : null}
  </>;
  return (
    <div
      key={question.id}
      className="tc-question-page"
      onKeyDown={(event) => {
        if (disabled || working || event.repeat) return;
        const isModEnter = event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
        const isShiftEnter = event.key === "Enter" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
        if (isModEnter || isShiftEnter) {
          // The rich text editors (answer + "Other") already submit on
          // Cmd/Ctrl+Enter themselves and stop this event from bubbling here;
          // Shift+Enter inserts a newline inside them instead of reaching
          // here. This branch only catches either shortcut when focus sits
          // elsewhere on the card — an option button, the choice filter,
          // nothing at all — so finishing an answer and hitting Cmd/Ctrl+Enter
          // or Shift+Enter always presses Submit (or Next) instead of doing
          // nothing.
          const target = event.target as HTMLElement;
          if (target.matches("textarea, [contenteditable='true']")) return;
          event.preventDefault();
          progressOrSubmit();
          return;
        }
        if (question.answerMode === "text" || event.metaKey || event.ctrlKey || event.altKey)
          return;
        const target = event.target as HTMLElement;
        if (target.matches("input, textarea, [contenteditable='true']")) return;
        const optionIndex = Number.parseInt(event.key, 10) - 1;
        const option = visibleOptions[optionIndex];
        if (!option || optionIndex < 0 || optionIndex > 8) return;
        event.preventDefault();
        toggleOption(option.id);
      }}
    >
      {decision ? <NeedsYouPanel>{body}</NeedsYouPanel> : body}
      <div aria-live="assertive">
        {errorMessage ? (
          <div className="mt-2 rounded-sm border border-destructive/60 bg-destructive/10 px-2.5 py-2 text-sm text-destructive">
            {errorMessage}
          </div>
        ) : null}
      </div>
      <DecisionCardFooter leading={footerSlot} className="mt-3">
        <div className={cn(!footerSlot && "mt-3", "flex flex-wrap items-center justify-end gap-2")}>
          {cancelAction ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={cancelAction}
            >
              {working === "cancel" ? (
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
              ) : null}{" "}
              {T("components.taskChat.QuestionForm.cancel")}
            </Button>
          ) : null}
          {!question.required ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={skipQuestion}
            >
              {T("components.taskChat.QuestionForm.skip")}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={progressOrSubmit}
          >
            {working === "submit" ? (
              <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            ) : null}
            {isLastPage ? (questionSet.submitLabel ?? T("components.taskChat.QuestionForm.submitAnswers")) : T("components.taskChat.QuestionForm.next")}
          </Button>
        </div>
      </DecisionCardFooter>
    </div>
  );
}
