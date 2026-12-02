'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The installed path, not a fixed version directory: an update leaves the old
// patched directory on disk, where this suite would stay green.
const installed = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'plugins', 'installed_plugins.json'), 'utf8'),
);
const [{ installPath }] = installed.plugins['compact-nudge@claude-toolbelt'];
const HOOK_PATH = process.env.COMPACT_NUDGE_HOOK || path.join(installPath, 'hooks', 'nudge.sh');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compact-nudge-'));
test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const coldReply = {
  type: 'assistant',
  isSidechain: false,
  timestamp: new Date(Date.now() - 400_000).toISOString(),
  message: {
    model: 'claude-opus-5-5',
    usage: {
      input_tokens: 10,
      cache_creation_input_tokens: 5000,
      cache_read_input_tokens: 147000,
      cache_creation: { ephemeral_5m_input_tokens: 5000 },
    },
  },
};

let seq = 0;
function runHook(event, prompt) {
  const id = `s${seq++}`;
  const home = path.join(tmpDir, id);
  fs.mkdirSync(home);
  const transcript = path.join(home, 't.jsonl');
  fs.writeFileSync(transcript, JSON.stringify(coldReply));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('COMPACT_NUDGE_')) delete env[key];
  }
  Object.assign(env, { TMPDIR: home, COMPACT_NUDGE_COLD_MODE: 'block', COMPACT_NUDGE_COLD_MIN: '100k' });
  const input = JSON.stringify({ hook_event_name: event, session_id: id, transcript_path: transcript, prompt });
  return spawnSync('bash', [HOOK_PATH], { input, encoding: 'utf8', env });
}

const submit = (prompt) => runHook('UserPromptSubmit', prompt);

test('compact nudge hook', async (t) => {
  await t.test('holds a typed prompt once when the cache is cold', () => {
    const result = submit('continue with step 2');
    assert.equal(result.status, 0);
    const out = JSON.parse(result.stdout);
    assert.equal(out.decision, 'block');
    assert.match(out.reason, /^Idle for 6min, past the 5-minute cache lifetime: the next request rewrites all 152k tokens/);
  });

  await t.test('lets a subagent hand-back through', () => {
    const result = submit(
      '<agent-message from="a57388ad0f587612a">\n  [Subagent hand-back] The text below is the final report of a subagent this session delegated to.',
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  });

  await t.test('lets a task notification through', () => {
    const result = submit(
      '<task-notification>\n<task-id>ae4071c51a7ac9c11</task-id>\n<status>failed</status>\n</task-notification>',
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  });

  await t.test('lets a message from another session through', () => {
    const result = submit(
      '<cross-session-message from="uds:/tmp/cc-socks/94715.sock" from-name="projects-56" from-mode="prompting">\n[NOTE review-gate-status-turns step -]',
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  });

  await t.test('holds a typed prompt that only mentions the tag mid-text', () => {
    const result = submit('why was this <task-notification> blocked?');
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).decision, 'block');
  });

  await t.test('holds a hand-pasted hand-back', () => {
    const result = submit('  <pasted_content id="eaa6">\n<agent-message from="a57388ad0f587612a">\n[Subagent hand-back]');
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).decision, 'block');
  });

  await t.test('holds a look-alike tag', () => {
    const result = submit('<agent-messages keep getting dropped, why?');
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).decision, 'block');
  });

  await t.test('still reports the context threshold on Stop', () => {
    const result = runHook('Stop');
    assert.equal(result.status, 0);
    assert.match(JSON.parse(result.stdout).systemMessage, /^Context passed 150k tokens \(152k now\)/);
  });

  await t.test('exits 0 and silent on empty input', () => {
    const result = spawnSync('bash', [HOOK_PATH], { input: '', encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  });
});
