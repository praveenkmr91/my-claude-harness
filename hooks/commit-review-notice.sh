#!/usr/bin/env bash
# PreToolUse Bash, main thread only. Advisory: every path exits 0 with no decision, so the commit always runs; done-claim-gate.sh stays the block.
IN=$(exec cat)
[ -n "$(exec jq -r '.agent_id // empty' <<<"$IN" 2>/dev/null)" ] && exit 0
CMD=$(exec jq -r '.tool_input.command // ""' <<<"$IN" 2>/dev/null)
# Copied from block-dangerous-git.sh.
ARG='("[^"]*"|'\''[^'\'']*'\''|[^[:space:]]+)'
GIT_COMMIT='\bgit([[:space:]]+(-[Cc]|--git-dir|--work-tree|--namespace|--config-env)[[:space:]]+'"$ARG"'|[[:space:]]+--?[a-zA-Z][^[:space:]]*)*[[:space:]]+commit\b'
grep -qE "$GIT_COMMIT" <<<"$CMD" || exit 0
JOINS=$(python3 -B "$(exec dirname "$0")/review-classify.py" <<<"$IN" 2>/dev/null)
# Read as done-claim-gate.sh reads it: `high-risk=` prints raw paths ahead of this key, so the last match is the real one.
REQUIRED=$(grep -oE 'code-added=[0-9]+ required=[^ >]+' <<<"$JOINS" | tail -1)
case "${REQUIRED##*=}" in '' | none) exit 0 ;; esac
jq -n --arg c "Reviewers are owed on this session's code. Run every required= member before the reply that reports this work, not after the Stop gate blocks it, skill members as \`Skill\` calls and each agent at \`effort: high\` (\`low\` only for a rerun after a round that applied its own findings); a plan-build \`Step N\` reply is exempt (~/.claude/review-battery.md, Required members). $JOINS" '{hookSpecificOutput:{hookEventName:"PreToolUse",additionalContext:$c}}'
exit 0
