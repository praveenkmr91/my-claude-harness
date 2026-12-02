# Review battery — recipe (injected on the main thread's first write to a code file, or its first implementer or review-agent dispatch; read on the `battery` verb, a Big done bar or a `required=` list)

| Member | Tier |
|---|---|
| code-reviewer, silent-failure-hunter, type-design-analyzer, reuse-analyzer, placement-analyzer | session (model omitted) — multi-hop lenses; the tier hook injects opus if the session is below it, so the battery cannot silently drop tier |
| comment-analyzer, modern-ts-analyzer | `model: "opus"` — single-pass lenses; still review work, so Opus and never the Sonnet mechanical tier |
| pr-test-analyzer | `model: "opus"`; only when package.json scripts has a test runner — a "missing tests" nag on a repo with no suite is noise, and the same finding from any other member (adversarial-reviewer's New Hire included) is dropped the same way, never offered |

- Members run on Opus even from a Fable session; the tier hook places them there unless Praveen's last typed turn contains `fable battery` / `battery fable` or says yes to a reply that ends a sentence with `Fable battery?`, the reserved phrase the hook keys on. Propose it only when the diff earns it, cost named.
- A model typed with the verb (`fable battery`, `battery sonnet`) goes to every member as `model:`, overriding the table. Sonnet is his cheap pass, never proposed: the launch line says so, since it missed real bugs Opus found in a tier eval. Haiku stays denied.
- HIGH risk flagged by the routing hook → add the adversarial-reviewer agent, plus security-review on the main thread. Bulk flagged → add /delete-list + /shortcut-debt. Neither flag → the members above, nothing more. Big work (Required members below) owes the Big members listed there with or without a flag, and the trim members as listed there.
- The launch line names the diff under review (e.g. "plan commit `00b1bfa5`, local, no PR").
- Beyond the required members, add the ones the diff calls for and name each member's effort on the launch line.
- All output is leads; confirm each at source before relaying. A code-reviewer, silent-failure-hunter or adversarial-reviewer finding names its check (a command, a test or a `file:line` read): run it to confirm the finding and again after the fix; `no check` leaves the confirming to a read of the cited lines.

## Required members

- **Uncleared write.** A source line from a Write, Edit or MultiEdit call, main thread or subagent, to a code file outside the test paths, in the session's repo or any other git repo; a file outside every repo never counts. It is cleared for a member by a finished main-thread run of that member started after the write, with no errored result, whose transcript shows the file; a background run is finished once its completion notification is in the transcript. `hooks/review-classify.py` alone decides this, over every run up to its call; the block names each owed member's unshown files.
- **Floor.** Under 20 uncleared lines a member is never owed, whatever the signal.
- **code-reviewer** is owed at 20 or more uncleared lines. **silent-failure-hunter** and **type-design-analyzer** are also owed at 20 or more when that member's own uncleared web text holds its signal; so are **reuse-analyzer** (a function declaration or an arrow-function `const`) and **comment-analyzer** (three comment lines), which size alone never owes. **pr-test-analyzer** is owed at 20 or more lines of TS, JS or Vue in a repo whose `package.json` has a test script.
- **Trim.** `/delete-list` and `/simplify` are owed at 20 or more too, modern-ts-analyzer at 20 or more web lines, `/shortcut-debt` when the uncleared web text holds a `shortcut:` marker. Once `/delete-list`, `/simplify` or modern-ts-analyzer has cleared 20 lines, it is owed again only at 50 lines written after its last run, so a round applying review findings does not repeat the fan-out; a file it was never shown keeps the 20-line floor. None is skipped as covered by another member: `/simplify` overlaps reuse-analyzer and `/delete-list` and still finds what they miss.
- **Big.** With 20 or more uncleared lines that reach 200, or include a high-risk path, `required=` adds silent-failure-hunter and type-design-analyzer unsignalled, plus placement-analyzer, adversarial-reviewer and security-review; on a REPORT, security-review joins only for a high-risk path. Three new files alone list none, unlike the Big tier of `~/.claude/review-routing.md`.
- **Range.** Every owed member is given everything written since its last run, never the last commit alone; a file named only in its brief stays unshown, so the block names it and a rerun reads it. The brief has the member Read each owed file, one Read call per file, before anything else: a low-effort member left to choose skims `git diff` or opens a few files, and every file it never printed stays owed. A rerun owed after a round that only applied the members' own confirmed findings goes at `effort: low` with a brief that asks for confirmed defects only and lists every decision already made as not to be raised; a rerun at the first round's depth re-finds decided items and grows another fix round. That list never pre-clears the member's own subject (comment length for comment-analyzer, size for /delete-list): that is the finding it was dispatched for.
- **Cleared by** a run as above: an agent dispatch of the member, or for `security-review`, `/delete-list`, `/simplify` and `/shortcut-debt` a main-thread `Skill` call, except that `/simplify` counts only once four `general-purpose` agents launched after its `Skill` call have finished; a typed findings, skip or not-run line, a typed slash command, and an agent dispatch named for the skill never clear one. `hooks/enforce-subagent-model.sh` refuses an owed member's first run below `effort: high`.
- **Owed at** a done-claim whose first line is not `Step N`, a REPORT, the shipping commit that deletes the plan file, or a commit while source is unreviewed, which is blocked once per commit; a commit ask alone owes nothing. A `Step N` claim stays exempt unless the turn ships. A REPORT answering a STOP, and a no-code Stop in the window it opened, are exempt. A REPORT, and a Stop in a window a delivered REPORT opened, owe only the Big members, never `code-reviewer`, a trim member or a member owed by its signal alone. The gate blocks while `required=` is non-empty, however many blocks came before; a reply that claims nothing passes unless a commit followed the last block. Run the owed members before writing the claim: the gate is the backstop for a miss, never the cue. A main-thread `git commit` while members are owed is told which (`hooks/commit-review-notice.sh`, advisory).
- **Effort** is set per member on each dispatch (levels: the Effort bullet of `~/.claude/review-routing.md`); a dispatch with none is denied.

## What calls for each member

- **code-reviewer:** new logic or changed control flow.
- **silent-failure-hunter:** catch blocks, fallbacks, default values.
- **type-design-analyzer:** new or reshaped types.
- **reuse-analyzer:** a new function, hook, helper or component.
- **placement-analyzer:** a new file, moved code, a call across layers.
- **comment-analyzer:** added comments.
- **modern-ts-analyzer:** legacy idioms in added TS or JS.
- **pr-test-analyzer:** source without specs, in a repo with a test runner.
