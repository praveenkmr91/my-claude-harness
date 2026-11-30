'use strict';

const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK_PATH = path.join(ROOT, 'hooks', 'done-claim-gate.sh');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'done-claim-gate-'));
test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const BASE_VERDICTS = 'reuse-analyzer: 0 findings\nplacement-analyzer: skip — single-file change';
const LENS_SKIPS = 'reuse-analyzer: skip — rename only\nplacement-analyzer: skip — nothing moved';
const LEARN_SKIP = 'learn: skip — nothing new this build';
const RAW_OUTPUT = 'Raw output: /private/tmp/s/scratchpad/step1-checks.txt';
const CODE_REVIEW = { type: 'tool_use', id: 'code-review-run', name: 'Agent', input: { subagent_type: 'code-reviewer', prompt: 'review' } };
const TRIM_REVIEWS = [
  { type: 'tool_use', id: 'delete-list-run', name: 'Skill', input: { skill: 'delete-list' } },
  { type: 'tool_use', id: 'simplify-run', name: 'Skill', input: { skill: 'simplify' } },
  { type: 'tool_use', id: 'modern-ts-run', name: 'Agent', input: { subagent_type: 'modern-ts-analyzer', prompt: 'review' } },
  // simplify clears only once four general-purpose agents launched after its Skill call have finished.
  ...Array.from({ length: 4 }, (_, i) => ({ type: 'tool_use', id: `simplify-worker-${i}`, name: 'Agent', input: { subagent_type: 'general-purpose', prompt: 'simplify' } })),
];
const LENS_AGENTS = ['reuse-analyzer', 'placement-analyzer'].map((subagent_type) => ({ type: 'tool_use', name: 'Agent', input: { subagent_type } }));

const handBack = (name) => ({
  type: 'user',
  isMeta: true,
  origin: { kind: 'peer', from: 'a1b2c3', senderTaskId: 'a1b2c3', name, body: '[Subagent hand-back] Step 1 done.', handback: true },
  message: { content: 'Another Claude session sent a message:\n<agent-message from="a1b2c3">\n[Subagent hand-back] Step 1 done.' },
});
const handBackAttachment = (name) => ({
  type: 'attachment',
  attachment: {
    type: 'queued_command',
    commandMode: 'prompt',
    prompt: '<agent-message from="a1b2c3">\n[Subagent hand-back] Step 1 done.',
    origin: { kind: 'peer', from: 'a1b2c3', senderTaskId: 'a1b2c3', name, body: '[Subagent hand-back] Step 1 done.', handback: true, handbackReportText: 'Step 1 done.' },
  },
});
const reportSend = (message, id) => ({ type: 'tool_use', id, name: 'SendMessage', input: { to: 'planner-1', message } });
const sendPayload = (transcriptPath, message, cwd) => ({ transcript_path: transcriptPath, cwd, tool_name: 'SendMessage', tool_input: { to: 'planner-1', message } });

const repoWith = (scripts) => {
  const repo = fs.mkdtempSync(path.join(tmpDir, 'repo-'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ scripts }));
  return repo;
};

// Under the pre-commit hook git exports GIT_INDEX_FILE etc.; inherited, they point a scratch repo at ~/.claude's index.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

let seq = 0;
const nextSeq = () => seq++;
const scratchRepo = () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(tmpDir, 'repo-')));
  spawnSync('git', ['init', '-q'], { cwd: repo, env });
  return repo;
};

// `send: true` replays the reply as a pending SendMessage (its tool_use already in the transcript) through the PreToolUse arm.
// `written` is the line count of a Write into `cwd` (a scratch repo, so the classifier runs); a `reviews` entry with an `id` gets an answered result.
function runFull(reply, { bashCommand, editedFile = '/repo/src/app.ts', lint = true, stopHookActive = false, reviews = [], cwd, written = 0, prompt = 'go', handback, send = false } = {}) {
  const source = Array.from({ length: written }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const write = written ? [{ type: 'tool_use', name: 'Write', input: { file_path: path.join(cwd, 'impl.ts'), content: source } }] : [];
  const content = [...write, ...reviews, send ? reportSend(reply, 'send') : { type: 'text', text: reply }];
  const answers = reviews.filter((r) => r.id).map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: 'ok' }));
  if (editedFile) content.unshift({ type: 'tool_use', name: 'Edit', input: { file_path: editedFile } });
  if (bashCommand) content.unshift({ type: 'tool_use', name: 'Bash', input: { command: bashCommand } });
  if (lint) content.unshift({ type: 'tool_use', name: 'Bash', input: { command: 'pnpm lint && pnpm tsc --noEmit' } });
  const transcriptPath = path.join(tmpDir, `t${seq++}.jsonl`);
  fs.writeFileSync(transcriptPath, [
    { type: 'user', message: { content: prompt } },
    ...(handback ? [handback] : []),
    { type: 'assistant', message: { content } },
    ...(answers.length ? [{ type: 'user', message: { content: answers } }] : []),
  ].map((r) => JSON.stringify(r)).join('\n'));
  const payload = send ? sendPayload(transcriptPath, reply, cwd) : { transcript_path: transcriptPath, stop_hook_active: stopHookActive, cwd };
  return spawnSync('bash', [HOOK_PATH], { input: JSON.stringify(payload), encoding: 'utf8', env });
}
const run = (reply, opts) => runFull(reply, opts).status;

// `send: true` replays the reply as a SendMessage whose tool_use is not yet in the transcript.
function runWithResults(reply, runs, { lint = true, editedFile = '/repo/src/app.ts', send = false, cwd, since, stopHookActive = false, home, transcriptPath = path.join(tmpDir, `t${seq++}.jsonl`) } = {}) {
  const lines = [{ type: 'user', timestamp: since, message: { content: 'go' } }];
  const prelude = [];
  if (lint) prelude.push({ type: 'tool_use', id: 'lint', name: 'Bash', input: { command: 'pnpm lint && pnpm tsc --noEmit' } });
  if (editedFile) prelude.push({ type: 'tool_use', id: 'edit', name: 'Edit', input: { file_path: editedFile } });
  if (prelude.length) lines.push({ type: 'assistant', message: { content: prelude } });
  runs.forEach(({ command, sent, handback, record, prompt, blocks, answered = false, isError = false, output, timestamp }, i) => {
    if (handback || record) {
      lines.push(handback ?? record);
    } else if (blocks) {
      lines.push({ type: 'assistant', timestamp, message: { content: blocks } });
      // A reviewer run clears files only once its result is in the transcript.
      if (answered) lines.push({ type: 'user', timestamp, message: { content: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'ok' })) } });
    } else if (prompt) {
      lines.push({ type: 'user', timestamp, message: { content: prompt } });
    } else {
      const toolUse = sent ? reportSend(sent, `run${i}`) : { type: 'tool_use', id: `run${i}`, name: 'Bash', input: { command } };
      lines.push({ type: 'assistant', timestamp, message: { content: [toolUse] } });
      lines.push({ type: 'user', timestamp, message: { content: [{ type: 'tool_result', tool_use_id: `run${i}`, is_error: isError, content: output }] } });
    }
  });
  if (!send) lines.push({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });
  fs.writeFileSync(transcriptPath, lines.map((l) => JSON.stringify(l)).join('\n'));
  const payload = send ? sendPayload(transcriptPath, reply, cwd) : { transcript_path: transcriptPath, cwd, ...(stopHookActive && { stop_hook_active: true }) };
  return spawnSync('bash', [HOOK_PATH], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...env, ...(home && { HOME: home }) } });
}

module.exports = {
  HOOK_PATH,
  tmpDir,
  BASE_VERDICTS,
  LENS_SKIPS,
  LEARN_SKIP,
  RAW_OUTPUT,
  LENS_AGENTS,
  CODE_REVIEW,
  TRIM_REVIEWS,
  handBack,
  handBackAttachment,
  repoWith,
  scratchRepo,
  env,
  nextSeq,
  runFull,
  run,
  runWithResults,
};
