import { Command, Option } from "commander";
import {
  addCommonClientOptions,
  apiPath,
  formatInlineRecord,
  handleCommandError,
  printOutput,
  resolveCommandContext,
  type BaseClientOptions,
} from "./common.js";

interface Subject {
  id: string;
  title: string;
  goalId: string | null;
  state: string;
}

interface SubjectOptions extends BaseClientOptions {
  companyId?: string;
}

interface SubjectCreateOptions extends SubjectOptions {
  title: string;
  goalId?: string;
}

/** Subjects of the home page; the `home-overview` plugin serves them (ADR 0048). */
export function registerSubjectCommands(program: Command): void {
  const subject = program.command("subject").description("Subject operations: the lines of the home page");

  addCommonClientOptions(
    subject
      .command("list")
      .description("List the subjects of a company")
      .action(async (opts: SubjectOptions) => {
        try {
          const ctx = resolveCommandContext(opts, { requireCompany: true });
          const { subjects = [] } = (await ctx.api.get<{ subjects: Subject[] }>(apiPath`/api/companies/${ctx.companyId}/home-overview/subjects`)) ?? {};
          if (ctx.json || subjects.length === 0) {
            printOutput(subjects, { json: ctx.json });
            return;
          }
          for (const { id, state, title, goalId } of subjects) console.log(formatInlineRecord({ id, state, title, goalId }));
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: true },
  );

  addCommonClientOptions(
    subject
      .command("create")
      .description("Create a subject")
      .requiredOption("--title <title>", "Short title, in the language of the task")
      .option("--goal-id <id>", "Goal that the subject serves")
      .action(async (opts: SubjectCreateOptions) => {
        try {
          const ctx = resolveCommandContext(opts, { requireCompany: true });
          const created = await ctx.api.post<Subject>(apiPath`/api/companies/${ctx.companyId}/home-overview/subjects`, {
            title: opts.title,
            goalId: opts.goalId,
          });
          printOutput(created, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: true },
  );

  addCommonClientOptions(
    subject
      .command("result")
      .description("Say what a task delivered, in one or two sentences for the home page")
      .argument("<task>", "Task ID or identifier")
      .requiredOption("--text <text>", "What changed for the person, in the language of the task")
      .action(async (task: string, opts: BaseClientOptions & { text: string }) => {
        try {
          const ctx = resolveCommandContext(opts);
          const issue = await ctx.api.get<{ id: string; companyId: string }>(apiPath`/api/issues/${task}`);
          const result = await ctx.api.put(apiPath`/api/companies/${issue?.companyId}/home-overview/tasks/${issue?.id}/result`, { text: opts.text });
          printOutput(result, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );

  addCommonClientOptions(
    subject
      .command("alert")
      .description("Notify a person of an emergency; not for a question or a result")
      .argument("<task>", "Task ID or identifier")
      .addOption(new Option("--emergency <kind>", "What happens").choices(["production_down", "security_hole", "deadline_today"]).makeOptionMandatory())
      .requiredOption("--text <text>", "One short sentence, in the language of the task")
      .action(async (task: string, opts: BaseClientOptions & { emergency: string; text: string }) => {
        try {
          const ctx = resolveCommandContext(opts);
          const issue = await ctx.api.get<{ id: string; companyId: string }>(apiPath`/api/issues/${task}`);
          const result = await ctx.api.post(apiPath`/api/companies/${issue?.companyId}/home-overview/tasks/${issue?.id}/alert`, { emergency: opts.emergency, text: opts.text });
          printOutput(result, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );

  addCommonClientOptions(
    subject
      .command("attach")
      .description("Attach the root of a task to a subject")
      .argument("<task>", "Task ID or identifier")
      .argument("<subjectId|none>", "Subject ID, or none for no subject")
      .action(async (task: string, subjectId: string, opts: BaseClientOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const issue = await ctx.api.get<{ id: string; companyId: string }>(apiPath`/api/issues/${task}`);
          const result = await ctx.api.put(apiPath`/api/companies/${issue?.companyId}/home-overview/tasks/${issue?.id}/subject`, {
            subjectId: subjectId === "none" ? null : subjectId,
          });
          printOutput(result, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
  );
}
