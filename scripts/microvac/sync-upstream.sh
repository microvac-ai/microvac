#!/usr/bin/env bash
# Merge upstream Paperclip into a sync branch cut from origin/rc.
# Conflicts on fork-owned files (see UPSTREAM.md) are resolved automatically;
# any other conflict stops the script for a manual resolution.
set -euo pipefail

UPSTREAM_REF="${UPSTREAM_REF:-upstream/master}"
BRANCH="chore/upstream-sync-$(date +%Y%m%d)"

git remote get-url upstream >/dev/null 2>&1 \
  || git remote add upstream https://github.com/paperclipai/paperclip.git
git fetch --quiet upstream
git fetch --quiet origin
git switch --create "$BRANCH" origin/rc

# --no-commit: even a clean merge may bring new upstream workflows to drop.
git merge --no-commit --no-ff "$UPSTREAM_REF" || true

is_fork_owned() {
  case "$1" in
    README.md|CREDITS.md|UPSTREAM.md|CONSTRAINTS.md) return 0 ;;
    .github/workflows/*|.github/CODEOWNERS) return 0 ;;
    .releaserc.json|deploy/images.txt|scripts/release-images.sh) return 0 ;;
    ui/public/site.webmanifest|ui/public/favicon.svg|ui/public/favicon.ico|ui/public/favicon-16x16.png|ui/public/favicon-32x32.png|ui/public/apple-touch-icon.png|ui/public/android-chrome-*.png) return 0 ;;
    scripts/microvac/*|*/microvac/*) return 0 ;;
  esac
  return 1
}

remaining=0
while IFS= read -r path; do
  if is_fork_owned "$path"; then
    if git cat-file -e "HEAD:$path" 2>/dev/null; then
      git checkout --ours -- "$path" && git add -- "$path"
    else
      git rm --quiet --force -- "$path"
    fi
    echo "fork-owned, kept Microvac version: $path"
  else
    echo "CONFLICT to resolve by hand: $path"
    remaining=$((remaining + 1))
  fi
done < <(git diff --name-only --diff-filter=U)

# Upstream may add new workflows: they never run in this fork.
git ls-files .github/workflows | grep -v '^.github/workflows/quality-release.yml$' \
  | xargs -r git rm --quiet --force --

if [ "$remaining" -gt 0 ]; then
  echo "$remaining conflict(s) left. Resolve them, then: git commit --no-edit" >&2
  exit 1
fi
if ! git rev-parse -q --verify MERGE_HEAD >/dev/null; then
  echo "Already up to date with $UPSTREAM_REF."
  exit 0
fi
git commit --no-edit
echo "Merged $UPSTREAM_REF into $BRANCH (fork-owned conflicts resolved)."
