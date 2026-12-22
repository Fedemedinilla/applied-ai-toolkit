#!/usr/bin/env bash
# Tells a CI job whether this push or pull request changed any of the paths it is given, so the
# job can skip its steps and still report success under its own name. A required check that is
# skipped at the job level would also pass when the job deciding to skip it broke; here the
# decision and the steps share one job, so a broken decision fails that job.
#
# Usage: changed.sh <path>...  A path ending in / matches everything under it; any other path
# matches that file only. Writes run=true or run=false to $GITHUB_OUTPUT.
#
# Reads EVENT (github.event_name) and, for a push, BEFORE (github.event.before), both from env,
# never interpolated into the script. Every case it cannot decide runs the job: another event, the
# first push of a branch, a base it cannot fetch, a pull request checkout that is not a merge.
#
# A pull_request checkout is the merge commit GitHub makes: its first parent is the base branch, so
# HEAD^1..HEAD is the whole pull request. That needs fetch-depth: 2. A push compares with the commit
# the branch pointed to before, fetched on its own when the shallow checkout lacks it.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"
decide() {
  echo "run=$1" >> "$out"
  echo "changed.sh: run=$1 ($2)"
  exit 0
}

[ "$#" -gt 0 ] || { echo "changed.sh: no paths given" >&2; exit 2; }

case "${EVENT:-}" in
  pull_request)
    git rev-parse --verify --quiet 'HEAD^2^{commit}' > /dev/null || decide true 'the checkout is not a merge commit'
    base=$(git rev-parse 'HEAD^1')
    ;;
  push)
    before="${BEFORE:-}"
    [[ "$before" =~ ^[0-9a-f]{40}$ ]] || decide true 'no previous commit'
    [[ "$before" =~ ^0+$ ]] && decide true 'a new branch'
    if ! git cat-file -e "${before}^{commit}" 2> /dev/null; then
      git fetch --quiet --no-tags --depth=1 origin "$before" || decide true "cannot fetch $before"
    fi
    base="$before"
    ;;
  *)
    decide true "event ${EVENT:-unknown}"
    ;;
esac

# --no-renames lists both paths of a move, so a file leaving a listed folder counts.
# -z keeps git from quoting a name with a non-ASCII letter or a quote, which would hide its folder.
# A name with a line break splits in two, and its first part still starts with the folder.
files=$(git diff --name-only --no-renames -z "$base" HEAD | tr '\0' '\n') || decide true "cannot diff $base"
while IFS= read -r file; do
  [ -n "$file" ] || continue
  for path in "$@"; do
    if [[ "$path" == */ && "$file" == "$path"* ]] || [ "$file" = "$path" ]; then
      # %q escapes control characters, so a file name cannot write a line of its own in the log.
      decide true "$(printf '%q' "$file") changed"
    fi
  done
done <<< "$files"
decide false "none of $* changed"
