'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  tmpDir, env, stamp, sourceLines, withCatch, toolCall, writeOf, classifyTranscript, linkedRun, reviewer, owedFor, withTrim, trimRuns, trimReviewer, bigFive,
} = require('./helpers/review-classify');

test('review-classify writes outside the session repo', async (t) => {
  const scratch = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(tmpDir, prefix)));
  const otherRepo = (name = 'other-') => {
    const dir = scratch(name);
    execFileSync('git', ['init', '-q'], { cwd: dir, env });
    return dir;
  };
  const onDiskIn = (dir, file, source = sourceLines(30)) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), source);
    return path.join(dir, file);
  };
  const writeIn = (dir, file, lines = 30) => () => [writeOf(path.join(dir, file), sourceLines(lines), { at: stamp(1) })];

  await t.test('30 source lines written into another repo owe code-reviewer, named by full path', () => {
    const other = otherRepo();
    const out = classifyTranscript({ main: writeIn(other, 'src/impl.ts') });
    assert.match(out, / code-added=30 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
    assert.equal(owedFor(out, 'code-reviewer'), `${other}/src/impl.ts`);
  });

  await t.test('quiet: the same write into a directory that is no repo owes nothing', () => {
    assert.match(classifyTranscript({ main: writeIn(scratch('plain-'), 'src/impl.ts') }), / code-added=0 required=none>/);
  });

  await t.test('quiet: 19 lines in another repo stay under the floor', () => {
    assert.match(classifyTranscript({ main: writeIn(otherRepo(), 'src/impl.ts', 19) }), / code-added=19 required=none>/);
  });

  await t.test('lines in the session repo and in another repo add up, each file named in its own form', () => {
    const other = otherRepo();
    const out = classifyTranscript({ main: (repo) => [writeOf(path.join(repo, 'here.ts'), sourceLines(10), { at: stamp(1) }), ...writeIn(other, 'there.ts', 10)()] });
    assert.match(out, / code-added=20 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
    assert.deepEqual(owedFor(out, 'code-reviewer').split(',').sort(), [`${other}/there.ts`, 'here.ts'].sort());
  });

  await t.test('a session started outside any repo still owes its write into a repo', () => {
    const other = otherRepo();
    const out = classifyTranscript({ main: writeIn(other, 'src/impl.ts'), runIn: scratch('plain-') });
    assert.equal(out, `<review-joins code-added=30 required=code-reviewer,delete-list,simplify,modern-ts-analyzer first-run=code-reviewer,delete-list,simplify,modern-ts-analyzer owed-files=code-reviewer,delete-list,simplify,modern-ts-analyzer:${other}/src/impl.ts>\n`);
  });

  await t.test('quiet: a session outside any repo that wrote outside any repo owes nothing', () => {
    const out = classifyTranscript({ main: writeIn(scratch('plain-'), 'src/impl.ts'), runIn: scratch('plain-') });
    assert.equal(out, '<review-joins code-added=0 required=none>\n');
  });

  await t.test('empty: a session outside any repo with an empty transcript owes nothing', () => {
    assert.equal(classifyTranscript({ runIn: scratch('plain-') }), '<review-joins code-added=0 required=none>\n');
  });

  const reviewed = (shown) => {
    const other = otherRepo();
    onDiskIn(other, 'src/impl.ts');
    onDiskIn(other, 'src/unrelated.ts');
    return classifyTranscript({
      main: () => [...writeIn(other, 'src/impl.ts')(), ...linkedRun('code-reviewer', { at: 2 }), ...trimRuns()],
      agents: { ...reviewer([shown(other)]), ...trimReviewer([`${other}/src/impl.ts`]) },
    });
  };

  await t.test('a reviewer shown the other repo file, by full path or by its repo and its path inside it, clears it', () => {
    assert.match(reviewed((other) => `${other}/src/impl.ts`), / code-added=0 required=none/);
    assert.match(reviewed((other) => `git -C ${other} diff -- src/impl.ts`), / code-added=0 required=none/);
  });

  await t.test('quiet: a different file of that repo, or the inside path with no repo named, clears nothing', () => {
    assert.match(reviewed((other) => `${other}/src/unrelated.ts`), / code-added=30 required=code-reviewer /);
    assert.match(reviewed(() => 'src/impl.ts'), / code-added=30 required=code-reviewer /);
  });

  await t.test('a repo written and reviewed through a symlinked spelling of its path is cleared', (sub) => {
    if (fs.realpathSync(tmpDir) === tmpDir) return sub.skip('tmpDir has no symlink in its path here, so the two spellings are equal');
    const other = otherRepo();
    onDiskIn(other, 'src/impl.ts');
    const unresolved = path.join(tmpDir, path.basename(other));
    const out = classifyTranscript({
      main: () => [...writeIn(unresolved, 'src/impl.ts')(), ...linkedRun('code-reviewer', { at: 2 }), ...trimRuns()],
      agents: { ...reviewer([`${unresolved}/src/impl.ts`]), ...trimReviewer([`${unresolved}/src/impl.ts`]) },
    });
    assert.match(out, / code-added=0 required=none/);
  });

  await t.test('a reviewer shown one repo leaves the same inside path in a second repo owed', () => {
    const [first, second] = [otherRepo(), otherRepo()];
    for (const dir of [first, second]) onDiskIn(dir, 'src/index.ts');
    const out = classifyTranscript({
      main: () => [...writeIn(first, 'src/index.ts')(), ...writeIn(second, 'src/index.ts')(), ...linkedRun('code-reviewer', { at: 2 }), ...trimRuns()],
      agents: { ...reviewer([`${first}/src/index.ts`]), ...trimReviewer([`${first}/src/index.ts`, `${second}/src/index.ts`]) },
    });
    assert.match(out, / code-added=30 required=code-reviewer /);
    assert.equal(owedFor(out, 'code-reviewer'), `${second}/src/index.ts`);
  });

  const styledSource = "export const A = () => <div className='p-4' />;\n";
  const afterAudit = (styledIn) => classifyTranscript({
    onDisk: { 'a.tsx': styledSource },
    main: (repo) => [
      writeOf(path.join(repo, 'a.tsx'), styledSource, { at: stamp(1) }),
      toolCall('Skill', { skill: 'impeccable:impeccable', args: 'audit a.tsx' }, { id: 'audit', at: stamp(2) }),
      writeOf(path.join(styledIn(repo), 'b.tsx'), styledSource, { at: stamp(3) }),
    ],
  });

  await t.test('styling written in another repo after the audit does not bring the impeccable lens back', () => {
    assert.doesNotMatch(afterAudit(() => otherRepo()), / lenses=[^ ]*impeccable/);
  });

  await t.test('the same styling written in the session repo does', () => {
    assert.match(afterAudit((repo) => repo), / lenses=[^ ]*impeccable/);
  });

  await t.test('risk reads the path inside the other repo: a high-risk file there owes the Big members and security-review', () => {
    assert.match(classifyTranscript({ main: writeIn(otherRepo(), 'src/auth/login.ts') }), bigFive);
  });

  await t.test('quiet: a repo whose own directory name is a risk word flags nothing', () => {
    const parent = scratch('parent-');
    const authRepo = path.join(parent, 'auth');
    fs.mkdirSync(authRepo);
    execFileSync('git', ['init', '-q'], { cwd: authRepo, env });
    assert.match(classifyTranscript({ main: writeIn(authRepo, 'src/impl.ts') }), withTrim(['code-reviewer']));
  });

  await t.test('members that owe the same files share one owed-files entry', () => {
    const other = otherRepo();
    const out = classifyTranscript({ main: () => [writeOf(path.join(other, 'impl.ts'), sourceLines(30, withCatch), { at: stamp(1) })] });
    assert.match(out, new RegExp(` owed-files=code-reviewer,silent-failure-hunter,delete-list,simplify,modern-ts-analyzer:${other}/impl\\.ts>`));
  });

  await t.test('quiet: members that owe different files keep an entry each', () => {
    const files = { 'a.ts': sourceLines(30, withCatch), 'b.ts': sourceLines(30) };
    const out = classifyTranscript({
      onDisk: files,
      main: (repo) => [...Object.entries(files).map(([name, source]) => writeOf(path.join(repo, name), source, { at: stamp(1) })), ...linkedRun('code-reviewer', { at: 2 })],
      agents: reviewer(['a.ts']),
    });
    assert.match(out, / owed-files=code-reviewer:b\.ts;silent-failure-hunter,delete-list,simplify,modern-ts-analyzer:a\.ts,b\.ts>/);
  });

  const comments = Array.from({ length: 30 }, (_, i) => `// note ${i}`).join('\n') + '\n';
  const commentOnlyHere = (extra = () => []) => classifyTranscript({
    commit: { 'a.ts': 'export const a = 1;\n' },
    onDisk: { 'a.ts': `export const a = 1;\n${comments}` },
    main: (repo) => [writeOf(path.join(repo, 'a.ts'), comments, { at: stamp(1) }), ...extra()],
  });

  await t.test('a comment-only diff in the session repo clears its own lines and leaves source written in another repo owed', () => {
    const other = otherRepo();
    const out = commentOnlyHere(writeIn(other, 'src/impl.ts'));
    assert.match(out, / lenses=comment-analyzer /);
    assert.match(out, withTrim(['code-reviewer']));
    assert.match(out, new RegExp(` owed-files=code-reviewer,delete-list,simplify,modern-ts-analyzer:${other}/src/impl\\.ts>`));
  });

  await t.test('quiet: two lines in another repo beside that comment-only diff stay under the floor', () => {
    assert.match(commentOnlyHere(writeIn(otherRepo(), 'src/impl.ts', 2)), / required=none /);
  });

  await t.test('quiet: the same comment-only diff with no write elsewhere requires nothing', () => {
    assert.match(commentOnlyHere(), / required=none /);
  });
});
