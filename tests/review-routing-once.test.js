'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

test('review-routing: high-risk matches whole words, not substrings', () => {
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'routing-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'review-routing.md'), '');
  const repo = path.join(home, 'repo');
  for (const file of ['src/useAuth.ts', 'src/use-session.ts', 'src/recorder.ts', 'author-rules/x.md', 'styles/tokens.css', 'tooling/tokens/build.ts', 'docs/plans/app-token.md', 'src/session.spec.ts', 'auth-pkg/package.json', 'src/auth/mocks/handlers.ts', 'src/auth/tokens/refresh.ts']) {
    fs.mkdirSync(path.join(repo, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), '');
  }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const sessionId = `harness-${process.pid}-${Date.now()}`;
  const payload = JSON.stringify({ prompt: 'review', session_id: sessionId });
  const out = execFileSync('bash', [path.join(ROOT, 'hooks', 'review-routing-once.sh')], { input: payload, cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home } });
  const risk = out.match(/high-risk=(.*?) bulk=/)[1];
  assert.match(risk, /useAuth\.ts/);
  assert.match(risk, /use-session\.ts/);
  assert.match(risk, /src\/auth\/tokens\/refresh\.ts/);
  assert.doesNotMatch(risk, /recorder|author-rules|tokens\.css|tooling\/tokens|app-token|session\.spec|auth-pkg|mocks\/handlers/);
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(`/tmp/claude-review-routing-${sessionId}`, { force: true });
});

test('review-routing: subagent hand-backs do not trigger routing', () => {
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'routing-handback-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'review-routing.md'), 'ROUTED');
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'a.ts'), '');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const run = (prompt, sessionId) => execFileSync('bash', [path.join(ROOT, 'hooks', 'review-routing-once.sh')], { input: JSON.stringify({ prompt, session_id: sessionId }), cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home } });
  const firingId = `harness-fire-${process.pid}-${Date.now()}`;
  const handBackId = `harness-handback-${process.pid}-${Date.now()}`;
  assert.match(run('review high', firingId), /ROUTED/);
  assert.equal(run('<agent-message from="a1">Reviewed it; review high effort=high</agent-message>', handBackId), '');
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(`/tmp/claude-review-routing-${firingId}`, { force: true });
  fs.rmSync(`/tmp/claude-review-routing-${handBackId}`, { force: true });
});

test('review-routing: PR asks trigger and scope lenses to the PR diff', () => {
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'routing-pr-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'review-routing.md'), 'ROUTED');
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  // Only PR 123 has a diff; anything else fails like gh on a branch without a PR.
  fs.writeFileSync(path.join(bin, 'gh'), [
    '#!/bin/sh',
    '[ "$3" = "123" ] || exit 1',
    "cat <<'EOF'",
    'diff --git a/src/useAuth.ts b/src/useAuth.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/useAuth.ts',
    '@@ -0,0 +1,2 @@',
    '+export const token = read() ?? null;',
    '+export type Auth = { id: string };',
    'EOF',
  ].join('\n'), { mode: 0o755 });
  const run = (prompt) => execFileSync('bash', [path.join(ROOT, 'hooks', 'review-routing-once.sh')], {
    input: JSON.stringify({ prompt }), cwd: home, encoding: 'utf8',
    env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` },
  });
  for (const prompt of ['check PR', 'check the PR 999', 'checking a pull request', 'https://github.com/o/r/pull/9']) {
    assert.match(run(prompt), /ROUTED/, prompt);
  }
  for (const prompt of ['open a PR', 'commit and raise a PR', 'check prices']) {
    assert.equal(run(prompt), '', prompt);
  }
  assert.doesNotMatch(run('check PR 999'), /review-joins/);
  const joins = run('check PR 123');
  assert.match(joins, /verb=harden /);
  assert.match(joins, /high-risk=src\/useAuth\.ts /);
  assert.match(joins, /silent-failure-hunter/);
  assert.match(joins, /type-design-analyzer/);
  assert.match(joins, /added=2 new-files=1 pr=123>/);
  fs.rmSync(home, { recursive: true, force: true });
});

test('review-routing battery: the member rules load on a review ask once the session has written or delegated', async (t) => {
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'routing-battery-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'review-battery.md'), 'BATTERY RULES');
  const flags = [];
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    for (const flag of flags) fs.rmSync(flag, { force: true });
  });
  let sessions = 0;
  const session = (toolName) => {
    const id = `harness-battery-${process.pid}-${Date.now()}-${sessions++}`;
    flags.push(`/tmp/claude-inject-review-battery.md-${id}-main`);
    const transcript = path.join(home, `${id}.jsonl`);
    const blocks = toolName ? [{ type: 'tool_use', id: 't1', name: toolName, input: {} }] : [{ type: 'text', text: 'I would use the Edit tool.' }];
    fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { content: blocks } })}\n`);
    return { session_id: id, transcript_path: transcript };
  };
  const run = (script, args, payload) => execFileSync('bash', [path.join(ROOT, 'hooks', script), ...args], { input: JSON.stringify(payload), cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home } });
  const battery = (payload) => run('review-routing-once.sh', ['battery'], payload);

  await t.test('a review ask and a done ask each load it, after a write or an agent dispatch', () => {
    assert.match(battery({ prompt: 'wat about review?', ...session('Edit') }), /review-battery\.md — injected once[\s\S]*BATTERY RULES/);
    assert.match(battery({ prompt: 'is task done?', ...session('Agent') }), /BATTERY RULES/);
  });

  await t.test('quiet: a session that wrote nothing, a prompt that asks for no review, a subagent hand-back', () => {
    assert.equal(battery({ prompt: 'wat about review?', ...session(null) }), '');
    assert.equal(battery({ prompt: 'rename the helper', ...session('Edit') }), '');
    assert.equal(battery({ prompt: '<agent-message from="a1">review found nothing</agent-message>', ...session('Edit') }), '');
  });

  await t.test('empty: no transcript, a missing transcript file and no session id stay quiet', () => {
    const { session_id: id } = session('Edit');
    assert.equal(battery({ prompt: 'review', session_id: id }), '');
    assert.equal(battery({ prompt: 'review', session_id: id, transcript_path: path.join(home, 'missing.jsonl') }), '');
    assert.equal(battery({ prompt: 'review', transcript_path: session('Edit').transcript_path }), '');
  });

  await t.test('one copy per session: a second ask and the dispatch-time injection both stay quiet after it', () => {
    const payload = session('Edit');
    assert.match(battery({ prompt: 'review', ...payload }), /BATTERY RULES/);
    assert.equal(battery({ prompt: 'review', ...payload }), '');
    assert.equal(run('inject-once.sh', ['review-battery.md', 'code-reviewer'], { ...payload, tool_input: { subagent_type: 'code-reviewer' } }), '');
  });

  await t.test('the bare entry never prints the battery doc', () => {
    fs.writeFileSync(path.join(home, '.claude', 'review-routing.md'), 'ROUTED');
    const payload = session('Edit');
    flags.push(`/tmp/claude-review-routing-${payload.session_id}`);
    const out = run('review-routing-once.sh', [], { prompt: 'review', ...payload });
    assert.match(out, /ROUTED/);
    assert.doesNotMatch(out, /BATTERY RULES/);
  });
});

test('review-routing: the first injection stays under the hook output limit with five files owed in another repo', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'routing-size-')));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.copyFileSync(path.join(ROOT, 'review-routing.md'), path.join(home, '.claude', 'review-routing.md'));
  const other = path.join(home, 'projects', 'client-shared', 'project-platform-client-employeeportal-frontend');
  fs.mkdirSync(other, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: other });
  const source = ['// one', '// two', '// three', 'export function load() { try { run(); } catch (e) { report(e); } }', ...Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`)].join('\n');
  const writes = [1, 2, 3, 4, 5].map((n) => ({ type: 'tool_use', id: `w${n}`, name: 'Write', input: { file_path: path.join(other, `src/widgets/glidepath-notice/components/glidepath-detection-${n}.ts`), content: source } }));
  const transcript = path.join(home, 'main.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', timestamp: '2099-01-01T00:00:01.000Z', message: { content: writes } })}\n`);
  const sessionId = `harness-size-${process.pid}-${Date.now()}`;
  const out = execFileSync('bash', [path.join(ROOT, 'hooks', 'review-routing-once.sh')], { input: JSON.stringify({ prompt: 'review', session_id: sessionId, transcript_path: transcript }), cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.match(out, / required=code-reviewer,silent-failure-hunter,reuse-analyzer,comment-analyzer /);
  assert.ok(out.length < 9800, `routing output is ${out.length} characters; over 10,000 the hook output is cut to a preview`);
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(`/tmp/claude-review-routing-${sessionId}`, { force: true });
});
