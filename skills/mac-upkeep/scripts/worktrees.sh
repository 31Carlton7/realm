#!/bin/bash
# Read-only report of a repo's linked worktrees: size, age, and whether removing one could lose work.
# Usage: worktrees.sh <repo> [base-branch]
# The base defaults to origin/main, because a local main is often weeks behind.

repo=${1:?usage: worktrees.sh <repo> [base-branch]}
base=${2:-origin/main}
git -C "$repo" fetch -q origin 2>/dev/null
git -C "$repo" rev-parse --verify -q "$base" >/dev/null || { echo "no branch $base in $repo"; exit 1; }

printf "%-8s %-6s %-6s %-12s %s\n" SIZE AGE DIRTY VERDICT WORKTREE
git -C "$repo" worktree list --porcelain | awk '/^worktree /{print substr($0,10)}' | tail -n +2 | while read -r wt; do
  [ -d "$wt" ] || { printf "%-8s %-6s %-6s %-12s %s\n" - - - prunable "$wt"; continue; }
  size=$(du -xsh "$wt" 2>/dev/null | cut -f1)
  age=$(( ( $(date +%s) - $(git -C "$wt" log -1 --format=%ct 2>/dev/null || echo 0) ) / 86400 ))d
  dirty=$(git -C "$wt" status --porcelain 2>/dev/null | wc -l | tr -d ' ')
  # Commits in this worktree that the base branch doesn't have, by patch, so squash and rebase merges count as landed.
  unlanded=$(git -C "$wt" cherry "$base" HEAD 2>/dev/null | grep -c '^+')
  # Commits that exist on no remote at all: removing the worktree and its branch would lose these.
  unpushed=$(git -C "$wt" rev-list HEAD --not --remotes 2>/dev/null | wc -l | tr -d ' ')
  if [ "$dirty" -gt 0 ]; then verdict=dirty
  elif [ "$unpushed" -gt 0 ]; then verdict="unpushed:$unpushed"
  elif [ "$unlanded" -gt 0 ]; then verdict=pushed
  else verdict=landed
  fi
  printf "%-8s %-6s %-6s %-12s %s\n" "$size" "$age" "$dirty" "$verdict" "$wt"
done
