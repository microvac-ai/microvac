// @vitest-environment node

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  PaperclipQuestionResponse,
  PaperclipQuestionSet,
} from "@paperclipai/adapter-utils";
import { ThemeProvider } from "../../context/ThemeContext";
import { QuestionResponseSummary } from "./QuestionForm";

vi.mock("@/lib/router", () => ({
  Link: ({
    children,
    to,
    ...props
  }: { children: React.ReactNode; to: string } & React.ComponentProps<"a">) => (
    <a href={to} {...props}>{children}</a>
  ),
  useLocation: () => ({ pathname: "/PAP/issues/PAP-1", search: "", hash: "", state: null }),
}));

vi.mock("../../api/issues", () => ({
  issuesApi: { get: vi.fn() },
}));

vi.mock("../../context/CompanyContext", () => ({
  useOptionalCompany: () => null,
}));

function renderSummary(questionSet: PaperclipQuestionSet, response: PaperclipQuestionResponse) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <QuestionResponseSummary questionSet={questionSet} response={response} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("QuestionResponseSummary", () => {
  it("renders an image pasted into a free-text answer as a real, copyable <img>, not literal markdown text", () => {
    const questionSet: PaperclipQuestionSet = {
      schema: "paperclip.question_set.v1",
      questions: [
        {
          id: "repro",
          prompt: "Attach a screenshot of the bug",
          answerMode: "text",
          required: true,
        },
      ],
    };
    const response: PaperclipQuestionResponse = {
      schema: "paperclip.question_response.v1",
      answers: {
        repro: { text: "Here it is:\n\n![screen.png](https://cdn.example.com/screen.png)" },
      },
    };
    const html = renderSummary(questionSet, response);
    expect(html).toContain('<img');
    expect(html).toContain('src="https://cdn.example.com/screen.png"');
    expect(html).not.toContain("![screen.png](https://cdn.example.com/screen.png)");
  });

  it("still shows selected options and plain custom text as before", () => {
    const questionSet: PaperclipQuestionSet = {
      schema: "paperclip.question_set.v1",
      questions: [
        {
          id: "pick",
          prompt: "Pick one",
          answerMode: "single_select",
          required: true,
          options: [{ id: "a", label: "Option A" }],
          customAnswer: { enabled: true },
        },
      ],
    };
    const response: PaperclipQuestionResponse = {
      schema: "paperclip.question_response.v1",
      answers: {
        pick: { selectedOptionIds: ["a"], customText: "plain note" },
      },
    };
    const html = renderSummary(questionSet, response);
    expect(html).toContain("Option A");
    expect(html).toContain("plain note");
  });

  it("still shows No answer when nothing was answered", () => {
    const questionSet: PaperclipQuestionSet = {
      schema: "paperclip.question_set.v1",
      questions: [
        { id: "q", prompt: "Anything?", answerMode: "text", required: false },
      ],
    };
    const response: PaperclipQuestionResponse = {
      schema: "paperclip.question_response.v1",
      answers: {},
    };
    const html = renderSummary(questionSet, response);
    expect(html).toContain("No answer");
  });
});
