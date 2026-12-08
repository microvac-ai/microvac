import fs from "node:fs/promises";
import path from "node:path";

// ADR 0027: a Hermes profile hired by several companies (company-os ADR 0028).
// Microvac materializes each company's runtime skills under
// <instance>/skills/<companyId>/..., and the profile has one link per skill
// name. When the link points at another company of the same instance, the
// running company takes it back instead of failing the run.

const COMPANY_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function companySkillsRoot(source: string): string | null {
  const parts = path.resolve(source).split(path.sep);
  for (let index = parts.length - 2; index > 0; index -= 1) {
    if (parts[index - 1] === "skills" && COMPANY_DIR.test(parts[index])) {
      return parts.slice(0, index).join(path.sep);
    }
  }
  return null;
}

export async function releaseOtherCompanySkillLink(source: string, target: string): Promise<void> {
  const root = companySkillsRoot(source);
  if (!root) return;
  const existing = await fs.lstat(target).catch(() => null);
  if (!existing?.isSymbolicLink()) return;
  const linked = await fs.readlink(target).catch(() => null);
  if (!linked) return;
  const resolved = path.resolve(path.dirname(target), linked);
  if (resolved === path.resolve(source)) return;
  if (companySkillsRoot(resolved) !== root) return;
  await fs.unlink(target);
}
