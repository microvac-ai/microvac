import { t as T } from "@/i18n";
export const GITHUB_PRIVATE_KEY_FILE_MAX_BYTES = 64 * 1024;

export function createGitHubPrivateKeyReadGuard() {
  let revision = 0;
  return {
    start() {
      revision += 1;
      return revision;
    },
    invalidate() {
      revision += 1;
    },
    isCurrent(candidate: number) {
      return candidate === revision;
    },
  };
}

export async function readGitHubPrivateKeyFile(
  file: Pick<File, "size" | "text">,
): Promise<string> {
  if (file.size === 0) {
    throw new Error(
      T("pages.apps.chat.githubPrivateKeyFile.thatFileIsEmpty"),
    );
  }
  if (file.size > GITHUB_PRIVATE_KEY_FILE_MAX_BYTES) {
    throw new Error(
      T("pages.apps.chat.githubPrivateKeyFile.thatFileIsToo"),
    );
  }

  let value: string;
  try {
    value = await file.text();
  } catch {
    throw new Error(
      T("pages.apps.chat.githubPrivateKeyFile.productCouldnTRead", { product: "Paperclip" }),
    );
  }
  if (!value.trim()) {
    throw new Error(
      T("pages.apps.chat.githubPrivateKeyFile.thatFileIsEmpty"),
    );
  }
  return value;
}
