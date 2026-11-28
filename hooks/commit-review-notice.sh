#!/usr/bin/env bash
# PreToolUse Bash, main thread only. Advisory: every path exits 0 with no decision, so the commit always runs; done-claim-gate.sh stays the block.
IN=$(exec cat)
[ -n "$(exec jq -r '.agent_id // empty' <<<"$IN" 2>/dev/null)" ] && exit 0
CMD=$(exec jq -r '.tool_input.command // ""' <<<"$IN" 2>/dev/null)
grep -qE '(^|[^[:alnum:]_./-])git([[:space:]]+(-[Cc][[:space:]]+[^[:space:]]+|--[[:alnum:]-]+=[^[:space:]]+|--no-pager|-P))*[[:space:]]+commit([^[:alnum:]_./-]|$)' <<<"$CMD" || exit 0
JOINS=$(python3 -B "$(exec dirname "$0")/review-classify.py" <<<"$IN" 2>/dev/null)
grep -qE 'code-added=[0-9]+ required=' <<<"$JOINS" || exit 0
grep -q ' required=none' <<<"$JOINS" && exit 0
jq -n --arg c "Reviewers are owed on this session's code. Run every required= member before the reply that reports this work, not after the Stop gate blocks it, each at \`effort: high\` (\`low\` only for a rerun after a round that applied its own findings); a plan-build \`Step N\` reply is exempt (~/.claude/review-battery.md, Required members). $JOINS" '{hookSpecificOutput:{hookEventName:"PreToolUse",additionalContext:$c}}'
exit 0
