<review-routing>
- Six verbs are the only entry points; everything else is a lens a verb pulls in.
- Default ask is **review**; the hook's `<review-joins>` line picks verb + lenses — load exactly those. No `lenses=` on it → nothing in scope; the verb row's members apply.
- A named verb, even in a question, runs its whole row, any diff size, and overrides hook `verb=` (heavier: battery > harden > review); `lenses=` ride along.
- Announce the pass as `Pass: <verb>`, then do it — main thread, session tier, unless the verb says otherwise. A `Pass:` line names the check that was run (command, file read, probe); re-reading my own text is not a pass.
- Effort (`effort=` on the joins line, only when the ask states one; xhigh / max read as high) sets depth, never members, and overrides the per-lens and threshold rules below. **low** → only findings verified at source with a reproduced failure scenario. **medium** or unstated → as below. **high** → every joined lens dispatched as an agent; findings 60-74 reported too, tagged uncertain. A stated level also goes to the `code-review` skill on PR asks and sets each agent's dispatch `effort`, above or below its frontmatter. Unstated, the dispatcher sets agent `effort` by risk and names it at launch: **high** on HIGH risk (below), a loosened guard or an owed member's first run over a range, **low** for a mechanical check or the rerun after a fix-only round, else **medium**.

| Verb | Members | Runs as |
|---|---|---|
| **review** — also "code review", "check this", "look over", or no verb | Me + reuse-analyzer and placement-analyzer lenses by hand | Main thread; every finding verified at source; never the battery |
| **battery** — also "batteries", "full review", "deep review", "thorough review", "agents" | `~/.claude/review-battery.md` | Agents. "Which" → propose members, await yes; "relevant" → pick from the diff, name skips |
| **harden** — also "security review", "find bugs", "bug hunt", "adversarial", "break it" | adversarial-reviewer agent + security-review skill | Cheap escalation for a hot path; joins battery on HIGH risk; typed, both run whatever the risk (gate-enforced) |
| **trim** — also "simplify", "simplifier", "modernise", "modern", "comments", "de-vibe", "clean up", "tidy" | /delete-list, /simplify, comment-analyzer, modern-ts-analyzer, /shortcut-debt | Quality only, no bug hunt |
| **audit** — bare = all, or `bloat` \| `a11y` \| `arch` \| `perf` | /delete-audit; a11y-audit; improve-codebase-architecture; web-quality-audit / core-web-vitals | Whole repo. Bare: fork per flavor, one ranked report; arch skips grilling; then `hooks/audit-due.sh --stamp`. Security → harden |
| **verify** — also any "done / ready to ship" claim | verification-before-completion → runtime replay of the ticket's worked example → advisor if irreversible. A done-claim (first line not `Step N`), a REPORT, a shipping commit (it deletes `docs/plans/<slug>.md`) or a commit while source is unreviewed owes the `required=` members, each run as an agent or skill that was shown the files; a typed findings, skip or hand-pass line clears nothing. Plus one `/learn` pass per build session, or `learn: skip — <reason>`. | Before agreeing anything is done; `hooks/done-claim-gate.sh` enforces |

Hook joins (scope = this session's edits in the session repo, dirty tree only when none; `required=` also counts its writes in any other repo):
- React files → react-best-practices; a finding needs a named rule id; no generic "could be slow".
- Styled diff → `/impeccable audit <files>`; hand lines never count.
- Comment-only scope → comment-analyzer alone.
- HIGH-risk source path (no specs, mocks, docs), an ask naming shared state / public API / money-moving mutation, or a diff touching a money-moving submit screen's controls → adversarial-reviewer + security-review as agents; with bulk, + code-reviewer.
- Bulk (≥200 added lines or ≥3 new files) → /delete-list (report, never auto-apply).
- Added web code → one lens per signal (fallbacks, new types, comments, legacy idioms, untested source); a new function or three comment lines owes its lens (reuse-analyzer, comment-analyzer); patterns in `hooks/review-classify.py`.
- a11y-audit never auto-joins.
- Per joined lens outside `required=`: hand pass first, reading its definition (`~/.claude/agents/`); agent only on a lead. One line per lens, `<lens>: N findings` or `<lens>: skip — <reason>`. Write a skip reason only after reading the diff, an implementer's included (sweeps: `subagent-tiers.md` residue census).
- PR ask ("check PR", "review PR 12", a PR URL; joins show `pr=`) → the `code-review` skill on that PR, lenses scored from its diff. `--comment` only on explicit ask.
- Auto: the Stop gate blocks a done-claim, a REPORT, the shipping commit and, once, a commit while source is unreviewed, while `required=` is non-empty, whatever the turn wrote; a commit ask alone owes no review.

Explicit ask only: grilling (stress-test a plan), systematic-debugging (bug survived two hypotheses).

Done bar scales; never cite a bigger tier's bar on smaller work. Trivial → lint + tsc. Small → + affected specs. Each plan step → + affected specs + lens hand pass. Big (bulk or HIGH-risk) → two review rounds over fresh diffs + the `required=` members over the full range (unasked); `required=` includes the trim members (`/delete-list`, `/simplify`, modern-ts-analyzer) from 20 lines. Tier and lenses read the full range before the shipping commit, never one step's slice or the commit's own diff; on Big work that is the checkpoint members, rerun after any later round. Any tier but a plan step also owes the `required=` members at its done-claim (`review-battery.md`). The repo's full gate exiting non-zero blocks a ship claim even on a foreign or untracked file; members run one by one are not a pass; it runs in the push's checkout after a frozen install.

Findings:
- Score 0-100 before reporting. Pre-existing / linter-catchable / stylistic-not-in-CLAUDE.md / nitpick → 0-50; real defect with a concrete failure scenario → 75-100.
- Report ≥75 only; one line "N findings below threshold suppressed".
- Each finding = observation, impact, suggestion.
- Findings routed to a named peer session: every later recheck on that work goes there unasked. Work in another repo or a builder session's is reviewed there, the first review included: ask Praveen for that session before dispatching here.
- Pre-existing debt: Critical (incident or security path) → report, tag pre-existing, never silently fix; High (blocks current work / recurs weekly) → one line; Medium/Low → suppressed count.
- Refactor recommendation needs a trigger (region touched 3+ times for bugs, 3+ duplicates, >3 mocks to test, planned work depends on it) and a behavioral-equivalence check; ugly-but-correct outside the change path → leave, say so.
</review-routing>
