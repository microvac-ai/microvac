import { t as T } from "@/i18n";
import type { ProjectSkillRepository } from '@paperclipai/shared';
import { GithubIcon } from '@/components/icons/github-icon';
import { Button } from '@/components/ui/button';
import { LoaderCircle } from 'lucide-react';

export function ProjectSkillRepositoryRow({ repository, pending, backgroundPending, disabled, onImport }: {
  repository: ProjectSkillRepository;
  pending?: boolean;
  backgroundPending?: boolean;
  disabled?: boolean;
  onImport: () => void;
}) {
  const actionPending = pending || repository.status === 'pending';
  const importing = actionPending || backgroundPending;
  return <section className="flex flex-col gap-2 py-3" aria-label={T("components.skillStudio.ProjectSkillRepositoryRow.skillsFromProjectname", { projectName: repository.projectName })} aria-busy={Boolean(importing)}>
    <div className="flex items-center gap-3">
      <GithubIcon className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <a href={repository.repositoryUrl} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium hover:underline">
          {repository.repositoryUrl.replace('https://github.com/', '')}
        </a>
        <p className="truncate text-xs text-muted-foreground">{repository.projectName} · {repository.trackingRef === 'HEAD' ? T("components.skillStudio.ProjectSkillRepositoryRow.defaultBranch") : repository.trackingRef}{repository.projectVisibility === 'private' ? T("components.skillStudio.ProjectSkillRepositoryRow.projectAccess") : ''}</p>
      </div>
      <Button size="sm" variant="outline" disabled={actionPending || disabled} onClick={onImport}>
        {importing && <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />}
        {actionPending ? T("components.skillStudio.ProjectSkillRepositoryRow.importing") : repository.status === 'error' ? T("components.skillStudio.ProjectSkillRepositoryRow.retryImport") : backgroundPending ? T("components.skillStudio.ProjectSkillRepositoryRow.importRemainingSkills") : T("components.skillStudio.ProjectSkillRepositoryRow.importSkills")}
      </Button>
    </div>
    {importing && <p role="status" className="ml-8 text-xs text-muted-foreground">{pending ? T("components.skillStudio.ProjectSkillRepositoryRow.startingImport") : repository.importState === 'importing'
      ? T("components.skillStudio.ProjectSkillRepositoryRow.checkingRepositoryForSkills") : T("components.skillStudio.ProjectSkillRepositoryRow.importQueuedSkillsWill")}</p>}
    {repository.lastError && <p role="alert" className="text-sm text-destructive">{repository.lastError}</p>}
  </section>;
}
