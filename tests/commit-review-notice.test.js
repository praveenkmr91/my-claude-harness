'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const HOOK = path.resolve(__dirname, '..', 'hooks', 'commit-review-notice.sh');

test('commit-review-notice', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'commit-notice-')));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const source = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const transcriptOf = (name, file) => {
    const transcript = path.join(home, `${name}.jsonl`);
    const write = { type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: path.join(repo, file), content: source } };
    fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', timestamp: '2099-01-01T00:00:01.000Z', message: { content: [write] } })}\n`);
    return transcript;
  };
  const owing = transcriptOf('owing', 'src/impl.ts');
  const run = (input) => execFileSync('bash', [HOOK], { input, cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home } });
  const commit = (command, transcript = owing, agentId) => run(JSON.stringify({
    session_id: 'commit-notice', transcript_path: transcript, cwd: repo, ...(agentId && { agent_id: agentId }), tool_name: 'Bash', tool_input: { command },
  }));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  await t.test('a commit while code-reviewer is owed names it, without a decision', () => {
    for (const command of ['git commit -q -m "x"', `cd ${repo} && git -C ${repo} commit -m x`, 'git -C $HOME/.claude commit -m x', `git -C "${repo}" commit -m x`, 'git --git-dir .git commit -m x', 'git commit-tree abc']) {
      const out = JSON.parse(commit(command)).hookSpecificOutput;
      assert.match(out.additionalContext, /before the reply that reports this work.*each agent at `effort: high`/, command);
      assert.match(out.additionalContext, / code-added=30 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /, command);
      assert.equal(out.permissionDecision, undefined, command);
    }
  });

  await t.test('quiet: a git command that is no commit, a subagent commit and a commit with nothing owed', () => {
    for (const command of ['git log --grep commit', 'git status']) {
      assert.equal(commit(command), '', command);
    }
    assert.equal(commit('git commit -m x', owing, 'a1'), '');
    assert.equal(commit('git commit -m x', transcriptOf('doc', 'docs/notes.md')), '');
  });

  await t.test('quiet on empty input and on a transcript that is missing', () => {
    assert.equal(run(''), '');
    assert.equal(commit('git commit -m x', path.join(home, 'absent.jsonl')), '');
  });
});
