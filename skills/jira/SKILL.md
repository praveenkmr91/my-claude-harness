---
provenance: authored 2026-10-01 from the 13 transcripts that wrote Jira comments (73 writes, 43 of them edits); tool shapes sampled from those calls
name: jira
description: Use before any Jira read or write through the Atlassian Rovo MCP — an atlassian.net/browse link or ticket key (APAC-938, DPLK-91), reading a ticket or its comments, drafting, posting or editing a comment, replying to someone, @mentioning, editing fields or transitioning status.
---

# Jira

## Reads
- `cloudId`: `additiv.atlassian.net`.
- `getJiraIssue` with only the `fields` the task needs; add `comment` to see the thread. A whole thread or a JQL sweep goes to `external-io`.
- Re-read the ticket before drafting: someone may have answered or edited it since the last read.
- The connector's deprecated-V1-endpoint notice is the organisation's to fix, not Praveen's. Never list it as his pending item or next step.

## When to comment
- **Finished work gets no comment** unless Praveen asks for one: no done note, no "fixed and verified" post. A comment is drafted only for a question or ask someone must act on, or to answer one raised on the ticket; with neither, say there is nothing to post. A done reply never lists a Jira comment as a next step.
- **An ask that blocks the ticket being built goes on that ticket**, @mentioning the owner and citing their ticket by key. Another team's ticket is never written on.
- **What is written to another team about their service stays at endpoint level,** a question and an ask as much as a defect report: what was sent, what came back and the identifiers (ids, correlation id, time), with no handler, stored-procedure or method names, even when read from their repo. A defect they own is reported, never diagnosed for them: no instructions on how to investigate or fix it, and a diagnosis or fix idea goes in only when Praveen asks for one, as one optional line.

## Every write waits for a yes to that exact change
- Draft the comment in chat and post it only after a "post" or "yes" to that draft. "Proceed", "go" or "do what you need" about other work is not approval to post.
- A question or confirmation request @mentions whoever must answer — the reporter by default (`getJiraIssue` `fields: ["reporter"]`; its `accountId` is the mention id), plus anyone it's addressed to; the draft shown for approval already carries the tag. An untagged question goes unseen.
- Transitions and field edits the same: name the transition or field and value, then wait.

## One comment per round
- This account's latest comment with no reply after it → edit it with `commentId` instead of posting another. Post new only when someone replied after it, or on ask. Unsure → one line: "edit <id> or post new?"
- Never split one message across comments. There is no delete tool: a comment merged away stays on the ticket as a stub.
- When later work changes a fact in a posted comment, name the stale comment and offer the edit.

## Replies cannot thread
- `addCommentToJiraIssue` has no parent field, so every comment lands at the bottom. "Reply to X" → say so, and offer a new comment that @mentions X and quotes the line it answers.

## Format
- Length and shape follow CLAUDE.md's stakeholder-text rule.
- A reply to a teammate's question answers it, plus facts that help the asker understand (why, where it shows, how the sibling portal behaves). No offers such as "we could raise a ticket". Before showing the draft, read it against the whole thread: drop points the asker already made, and check each claim against the code.
- Ask a question only when its answer changes what we build or how it behaves for users (blocks the task, or alters flow / UX / correctness / data integrity), and only after the ticket text and its attachments, linked tickets and theirs, the backend source (`gh` on its repo), sibling app code and any peer session fail to answer it. Not asked either: what a dev sample or test answers once the change lands, a choice that is ours to make, and a product choice with a minimal default; state that default in the comment instead, so the owner only has to object. What only the other side can do goes in as a request, not a question. Business curiosity → drop it.
- An ask that says a field, endpoint or lookup is missing waits until `CLAUDE.md`'s "Field missing" / "API missing" evidence is in hand for that environment. A code comment, an earlier ticket or another environment's schema tree is not that evidence.
- Behaviour I only infer to be wrong (no ticket text or owner's statement says so) goes in as a confirmation question, never as an instruction. State what was observed, the rule I expect and what it rests on, and address it to whoever owns that rule: a business rule to the PM or reporter, a technical contract to the developer. The change request follows in the same comment, conditional on the answer.
- A question round is complete before it is drafted. When a design is on the table, trace it end to end first (create, interruption, resume, completion, every list or reader, sibling apps) and assume each likely answer, then ask every open point in one comment. A later round asks only what the answers newly raised; a question that existed before the last round was a miss.
- A ticket's `attachment` field is read before any claim about what the ticket holds. A file the connector cannot open is asked of Praveen, never described as missing or as an image.
- A question names the exact value or state it needs and what we already hold, so an answer restating the known part does not close it. Screen text quoted in a comment is copied from the translations file, never paraphrased.
- Praveen's "are you sure?" about a draft re-checks every question in it against those sources, never just the one he named.
- Name the environment of every piece of evidence ("verified on dev"). A finding from another env than the one the ticket was raised in (dev data on a UAT bug) is not a question unless reproduced there.
- A statement about the past ("it worked before X", "this broke after Y") goes in only with a sample from that time or the owner's own word. A cause inferred from timing, whether mine or Praveen's hedge ("must have"), stays out: the comment states what was sampled now and asks.
- A comment that says something is fixed, or asks someone to retest, is drafted only after I ran that retest myself in the ticket's environment. A teammate's "done" is a claim until then. When the run needs an approval (a write on a shared environment), ask for it before drafting.
- The finished draft goes through the `humanizer` skill as the last step, after the checks above; the draft shown for approval is its final text.
- Plain comment → `contentFormat: "markdown"`.
- @mention → `contentFormat: "adf"` with a mention node `{"type":"mention","attrs":{"id":"<accountId>","text":"@<Name>"}}`. The id comes from `lookupJiraAccountId` (`searchString`: name or email local part); never guess one.
- ADF `code` combines only with `link`: with `strike`, `strong` or `em` on the same text node the whole write is rejected. Format that name as plain text.
- ADF rejects a `table` inside a `listItem` and nothing posts: keep tables at the top level, and use paragraphs with a bold `1.` lead-in instead of an `orderedList`.
