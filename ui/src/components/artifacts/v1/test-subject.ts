import { t as T } from "@/i18n";
import type { ArtifactSubject } from "./kinds";

export function testSubject(overrides: Partial<ArtifactSubject> & Pick<ArtifactSubject, "kind">): ArtifactSubject {
  return { title: T("components.artifacts.v1.testSubject.anArtifact"), updatedAt: "2026-09-28T11:07:00", taskIdentifier: "ACM-3", ...overrides };
}
