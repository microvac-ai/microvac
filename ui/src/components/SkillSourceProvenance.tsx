import type { CompanySkill } from '@paperclipai/shared';
import { Link } from '@/lib/router';
import { t as T } from "@/i18n";
export function SkillSourceProvenance({ skill }: { skill: CompanySkill }) {
  const id = skill.metadata?.skillSourceId ?? skill.metadata?.legacySkillSourceId;
  if (typeof id !== 'string') return null;
  const state = skill.metadata?.skillSourceState;
  const label = !skill.metadata?.skillSourceId ? T("components.SkillSourceProvenance.refreshThisSourceTo") : state === 'removed' ? T("components.SkillSourceProvenance.removedFromSourceLast")
    : state === 'not_syncing' ? T("components.SkillSourceProvenance.notSyncingInstalledCopy")
    : state === 'update_failed' ? T("components.SkillSourceProvenance.updateFailedLastInstalled") : T("components.SkillSourceProvenance.syncedFromGithub");
  return <div className="flex flex-col gap-1 py-3 text-xs text-muted-foreground">
    <span>{label}</span>
    <span className="break-all font-mono">{String(skill.metadata?.skillSourcePath ?? '')}{skill.sourceRef ? ` · ${skill.sourceRef.slice(0, 8)}` : ''}</span>
    <Link to={`/skills/sources/${id}`} className="text-foreground underline">{T("components.SkillSourceProvenance.manageSource")}</Link>
  </div>;
}
