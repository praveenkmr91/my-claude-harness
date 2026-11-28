#!/usr/bin/env bash
# UserPromptSubmit, two entries in one group because a hook's output over 10,000 characters is cut to a preview: bare prints review-routing.md and the joins line, `battery` prints review-battery.md. Every failure path exits 0 — a non-zero exit eats the prompt.
IN=$(exec cat)
P=$(exec jq -r '.prompt // ""' <<<"$IN")
case "$P" in *'<task-notification>'*|*'[SYSTEM NOTIFICATION'*|*'<agent-message'*) exit 0;; esac
grep -qiE '\b(review|audit|de-?vibe|modern|simplif|comments|clean ?up|tidy|verif|harden|trim|battery|agents|security|find (the |any )?bugs?|bug ?hunt|adversarial|break it|look over|a11y|accessib|ready to (ship|commit|merge)|check (my|this|the|it)|check(ing)? (out |over )?(that |a )?(PR|pull request)s?\b|github\.com/[^ ]+/pull/[0-9]+|is (it|this) done|done\?)' <<<"$P" || exit 0
SID=$(exec jq -r '.session_id // empty' <<<"$IN")
if [ "$1" = battery ]; then
  # The member rules decide what review is owed, so waiting for the first reviewer dispatch leaves the session answering without them. Sessions that never wrote or delegated skip the doc. The flag is inject-once.sh's own, so the dispatch-time injection never adds a second copy.
  FLAG="/tmp/claude-inject-review-battery.md-$SID-main"
  [ -n "$SID" ] && [ ! -e "$FLAG" ] || exit 0
  TRANSCRIPT=$(exec jq -r '.transcript_path // empty' <<<"$IN")
  grep -qE '"name":"(Write|Edit|MultiEdit|Agent|Task)"' "$TRANSCRIPT" 2>/dev/null || exit 0
  echo "[review-battery.md — injected once for this session; re-Read ~/.claude/review-battery.md if this scrolls out]"
  cat "$HOME/.claude/review-battery.md"
  touch "$FLAG"
  exit 0
fi
FLAG="/tmp/claude-review-routing-$SID"
if [ -n "$SID" ] && [ -e "$FLAG" ]; then
  echo "<review-routing>applies (injected earlier this session; re-Read ~/.claude/review-routing.md if it scrolled out of context). Announce the chosen pass as a \`Pass: <verb>\` line, then do it.</review-routing>"
else
  cat "$HOME/.claude/review-routing.md"
fi

python3 "$(exec dirname "$0")/review-classify.py" <<<"$IN"
# Latch last: a timeout kill drops all output, so an early flag would hide the doc all session.
[ -n "$SID" ] && touch "$FLAG"
exit 0
