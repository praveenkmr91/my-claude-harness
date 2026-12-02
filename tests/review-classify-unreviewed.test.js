'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  tmpDir, stamp, sourceLines, withCatch, toolCall, writeOf, editOf, dispatchOf, resultOf, classifyTranscript,
  written, plainRun, linkedRun, reviewer, required, owedFor, big, trim, withTrim, simplifyWorkers, trimRuns, trimReviewer, bigFive, bigFiveWithout,
} = require('./helpers/review-classify');

test('review-classify unreviewed source lines', async (t) => {
  const planEdit = (repo) => editOf(path.join(repo, 'plan.md'), 'step one', { at: stamp(0) });
  const mainOnly = (repo) => [planEdit(repo)];

  await t.test('a subagent transcript writes 30 source lines: code-added counts them and code-reviewer is required', () => {
    const out = classifyTranscript({ main: mainOnly, agents: { 'agent-a1.jsonl': (repo) => [writeOf(path.join(repo, 'impl.ts'), sourceLines(30), { at: stamp(1) })] } });
    assert.match(out, / code-added=30 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
  });

  await t.test('quiet: the same main transcript with no subagents directory counts nothing', () => {
    assert.match(classifyTranscript({ main: mainOnly }), / code-added=0 required=none /);
  });

  await t.test('a catch in the written source adds silent-failure-hunter to required', () => {
    const out = classifyTranscript({ main: written('impl.ts', sourceLines(30, withCatch)) });
    assert.match(out, withTrim(['code-reviewer', 'silent-failure-hunter']));
  });

  await t.test('quiet: the same catch in a test file owes nothing, code-reviewer included', () => {
    const out = classifyTranscript({ main: written('impl.test.ts', sourceLines(30, withCatch)) });
    assert.match(out, / code-added=0 required=none /);
  });

  await t.test('quiet: a 5-line source with a catch is under the floor', () => {
    const out = classifyTranscript({ main: written('impl.ts', sourceLines(5, withCatch)) });
    assert.match(out, / code-added=5 required=none /);
  });

  await t.test('a comment-only change of 30 lines requires nothing', () => {
    const comments = Array.from({ length: 30 }, (_, i) => `// note ${i}`).join('\n') + '\n';
    const out = classifyTranscript({ commit: { 'a.ts': 'export const a = 1;\n' }, onDisk: { 'a.ts': `export const a = 1;\n${comments}` }, main: written('a.ts', comments) });
    assert.match(out, / lenses=comment-analyzer /);
    assert.match(out, / required=none /);
  });

  await t.test('quiet: the same 30 lines as code keep code-reviewer required', () => {
    const code = sourceLines(30);
    const out = classifyTranscript({ commit: { 'a.ts': 'export const a = 1;\n' }, onDisk: { 'a.ts': `export const a = 1;\n${code}` }, main: written('a.ts', code) });
    assert.doesNotMatch(out, / lenses=comment-analyzer /);
    assert.match(out, withTrim(['code-reviewer']));
  });

  const ab = { 'a.ts': sourceLines(30), 'b.ts': sourceLines(25) };
  const coverage = (secondShown, input) => classifyTranscript({
    onDisk: ab,
    input,
    main: (repo) => [
      writeOf(path.join(repo, 'a.ts'), ab['a.ts'], { at: stamp(1) }),
      ...linkedRun('code-reviewer', { id: 'run1', agent: 'r1', at: 2 }),
      writeOf(path.join(repo, 'b.ts'), ab['b.ts'], { at: stamp(3) }),
      ...(secondShown ? linkedRun('code-reviewer', { id: 'run2', agent: 'r2', at: 5 }) : []),
      ...trimRuns({ at: 6 }),
    ],
    agents: { ...reviewer(['a.ts'], { agent: 'r1' }), ...(secondShown ? reviewer(secondShown, { agent: 'r2' }) : {}), ...trimReviewer(['a.ts', 'b.ts']) },
  });

  await t.test('coverage: 30 lines in a.ts shown to a code-reviewer run, then 25 in b.ts, leave code-reviewer required for b.ts', () => {
    const out = coverage(null);
    assert.match(out, / code-added=25 required=code-reviewer /);
    assert.equal(owedFor(out, 'code-reviewer'), 'b.ts');
  });

  await t.test('coverage: a later code-reviewer run not shown b.ts leaves it listed', () => {
    const out = coverage(['a.ts']);
    assert.match(out, / code-added=25 required=code-reviewer /);
    assert.equal(owedFor(out, 'code-reviewer'), 'b.ts');
  });

  await t.test('coverage: a later run shown b.ts clears it, with a review_cutoff earlier than that run in the payload', () => {
    assert.match(coverage(['b.ts'], { review_cutoff: stamp(4) }), / code-added=0 required=none /);
  });

  await t.test('coverage twin: the same later run with no review_cutoff clears it too', () => {
    assert.match(coverage(['b.ts']), / code-added=0 required=none /);
  });

  await t.test('coverage: 30 reviewed lines in a.ts plus 5 new owe 5, not 35', () => {
    const out = classifyTranscript({
      onDisk: { 'a.ts': sourceLines(35) },
      main: (repo) => [
        writeOf(path.join(repo, 'a.ts'), sourceLines(30), { at: stamp(1) }),
        ...linkedRun('code-reviewer', { at: 2 }),
        ...trimRuns(),
        editOf(path.join(repo, 'a.ts'), sourceLines(5), { at: stamp(3) }),
      ],
      agents: { ...reviewer(['a.ts']), ...trimReviewer(['a.ts']) },
    });
    assert.match(out, / code-added=5 required=none /);
  });

  const reviewed = (subagentType, { error = false, id = 'review', tool = 'Agent', result = true } = {}) => (repo) => [
    writeOf(path.join(repo, 'impl.ts'), sourceLines(30), { at: stamp(1) }),
    ...trimRuns(),
    ...(subagentType ? [toolCall(tool, { subagent_type: subagentType, description: 'review', prompt: 'review' }, { id, at: stamp(2) }), ...(result ? [resultOf(id, { error, at: stamp(2) })] : [])] : []),
    editOf(path.join(repo, 'impl.ts'), sourceLines(5), { at: stamp(3) }),
  ];

  await t.test('review run: only the lines written after a finished code-reviewer run count', () => {
    assert.match(classifyTranscript({ main: reviewed('code-reviewer') }), / code-added=5 required=none /);
  });

  await t.test('review run: a plugin prefix on the dispatch is stripped', () => {
    assert.match(classifyTranscript({ main: reviewed('pr-review-toolkit:code-reviewer') }), / code-added=5 required=none /);
  });

  await t.test('review run: a dispatch under the older Task tool name counts too', () => {
    assert.match(classifyTranscript({ main: reviewed('code-reviewer', { tool: 'Task' }) }), / code-added=5 required=none /);
  });

  const twins = [
    ['no dispatch', reviewed(null)],
    ['a dispatch with an errored result', reviewed('code-reviewer', { error: true })],
    ['a dispatch with no result yet', reviewed('code-reviewer', { result: false })],
    ['a silent-failure-hunter run', reviewed('silent-failure-hunter')],
  ];
  for (const [name, main] of twins) {
    await t.test(`review run twin: ${name} leaves all 35 lines counted`, () => {
      assert.match(classifyTranscript({ main }), / code-added=35 /);
    });
  }

  await t.test('a review_cutoff in the payload moves no run: the run at the cutoff still clears', () => {
    assert.match(classifyTranscript({ main: reviewed('code-reviewer'), input: { review_cutoff: stamp(2) } }), / code-added=5 /);
  });

  await t.test('SINCE is the first top-level timestamp, not a nested one', () => {
    const out = classifyTranscript({
      commit: { 'a.ts': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n' },
      main: () => [{ type: 'user', snapshot: { timestamp: stamp(0) } }, { type: 'user', timestamp: '2020-01-01T00:00:00.000Z' }],
    });
    assert.match(out, / added=3 /);
  });

  await t.test('a record of another type holding the Write block adds nothing', () => {
    const block = (type) => (repo) => [planEdit(repo), writeOf(path.join(repo, 'impl.ts'), sourceLines(30), { type })];
    assert.match(classifyTranscript({ main: block('user') }), / code-added=0 /);
    assert.match(classifyTranscript({ main: block('assistant') }), / code-added=30 /);
  });

  await t.test('a Write whose result is an error adds no lines but keeps its file in scope', () => {
    const run = (error) => classifyTranscript({
      onDisk: { 'a.ts': sourceLines(3), 'b.ts': sourceLines(40) },
      main: (repo) => [writeOf(path.join(repo, 'a.ts'), sourceLines(30), { id: 'w1', at: stamp(1) }), resultOf('w1', { error, at: stamp(2) })],
    });
    assert.match(run(true), / code-added=0 .* added=3 /);
    assert.match(run(false), / code-added=30 /);
  });

  await t.test('a Write under an unresolved spelling of the repo path counts; a path outside every repo does not', (sub) => {
    if (fs.realpathSync(tmpDir) === tmpDir) return sub.skip('tmpDir has no symlink in its path here, so the two spellings are equal');
    const spelled = (dir, file) => (repo) => [planEdit(repo), writeOf(path.join(tmpDir, dir ?? path.basename(repo), file), sourceLines(30), { at: stamp(1) })];
    assert.match(classifyTranscript({ main: spelled(null, 'impl.ts') }), / code-added=30 /);
    assert.match(classifyTranscript({ main: spelled('elsewhere', 'impl.ts') }), / code-added=0 /);
  });

  const strayString = (repo) => ({ type: 'assistant', timestamp: stamp(0), message: { content: ['stray', { type: 'tool_use', id: 'note', name: 'Edit', input: { file_path: path.join(repo, 'notes.md'), old_string: 'a', new_string: 'b' } }] } });

  await t.test('a string inside a content list does not drop the Write beside it', () => {
    assert.match(classifyTranscript({ main: (repo) => [strayString(repo), writeOf(path.join(repo, 'impl.ts'), sourceLines(30), { at: stamp(1) })] }), / code-added=30 /);
    assert.match(classifyTranscript({ main: (repo) => [strayString(repo)] }), / code-added=0 /);
  });

  await t.test('an unreadable subagent transcript does not drop the one beside it', () => {
    const write = (repo) => [writeOf(path.join(repo, 'impl.ts'), sourceLines(30), { at: stamp(1) })];
    assert.match(classifyTranscript({ main: mainOnly, agents: { 'agent-b.jsonl': write }, unreadable: ['agent-a.jsonl'] }), / code-added=30 /);
    assert.match(classifyTranscript({ main: mainOnly, unreadable: ['agent-a.jsonl'] }), / code-added=0 /);
  });

  await t.test('big: 250 source lines list code-reviewer and the five Big members, security-review after adversarial-reviewer', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(250)) }), bigFive);
  });

  await t.test('big: 200 source lines reach the Big rule', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(200)) }), bigFive);
  });

  await t.test('quiet: 199 source lines list code-reviewer and the trim members, no Big member', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(199)) }), / code-added=199 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
  });

  await t.test('quiet: 200 lines in impl.test.ts list nothing', () => {
    assert.match(classifyTranscript({ main: written('impl.test.ts', sourceLines(200)) }), / code-added=0 required=none /);
  });

  await t.test('quiet: 200 lines in e2e/tests/flow.ts list nothing', () => {
    assert.match(classifyTranscript({ main: written('e2e/tests/flow.ts', sourceLines(200)) }), / code-added=0 required=none /);
  });

  await t.test('quiet: 30 lines under src/tests/ list nothing', () => {
    assert.match(classifyTranscript({ main: written('src/tests/flow.ts', sourceLines(30)) }), / code-added=0 required=none /);
  });

  await t.test('quiet: three new 10-line source files are bulk but list code-reviewer and the trim members only', () => {
    const names = ['one.ts', 'two.ts', 'three.ts'];
    const out = classifyTranscript({
      onDisk: Object.fromEntries(names.map((name) => [name, sourceLines(10)])),
      main: (repo) => names.map((name, i) => writeOf(path.join(repo, name), sourceLines(10), { at: stamp(i + 1) })),
    });
    assert.match(out, / bulk=yes code-added=30 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
  });

  await t.test('big: 25 lines in src/useAuth.ts, a risk path, list code-reviewer and the five Big members', () => {
    assert.match(classifyTranscript({ main: written('src/useAuth.ts', sourceLines(25)) }), bigFive);
  });

  await t.test('quiet: 10 lines in src/useAuth.ts are under the floor', () => {
    assert.match(classifyTranscript({ main: written('src/useAuth.ts', sourceLines(10)) }), / required=none /);
  });

  await t.test('quiet: 25 lines in src/useAuth.test.ts list nothing', () => {
    assert.match(classifyTranscript({ main: written('src/useAuth.test.ts', sourceLines(25)) }), / code-added=0 required=none /);
  });

  await t.test('big: 200 lines holding a catch list silent-failure-hunter once', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(200, withCatch)) }), bigFive);
  });

  await t.test('reuse-analyzer leaves required but stays in lenses beside delete-list on 300 bulk lines', () => {
    const out = classifyTranscript({ onDisk: { 'impl.ts': sourceLines(300) }, main: written('impl.ts', sourceLines(300)) });
    assert.match(out, bigFive);
    assert.match(out, / lenses=\S*reuse-analyzer\S*delete-list/);
  });

  const lensFile = [
    '// first',
    '// second',
    '// third',
    'var legacy = 1;',
    ...Array.from({ length: 26 }, (_, i) => `export const v${i} = ${i};`),
  ].join('\n') + '\n';

  await t.test('signals: 30 code lines holding 3 comment lines and a legacy var join lenses; comment-analyzer is required beside the trim members', () => {
    const out = classifyTranscript({ onDisk: { 'impl.ts': lensFile }, main: written('impl.ts', lensFile) });
    assert.match(out, / lenses=\S*comment-analyzer/);
    assert.match(out, / lenses=\S*modern-ts-analyzer/);
    assert.match(out, withTrim(['code-reviewer', 'comment-analyzer']));
  });

  const afterBig = (...records) => (repo) => [writeOf(path.join(repo, 'impl.ts'), sourceLines(200), { at: stamp(1) }), ...records.flat()];

  await t.test('a code-reviewer run clears none of the Big members', () => {
    const out = classifyTranscript({
      main: (repo) => [
        ...afterBig(plainRun('code-reviewer'))(repo),
        editOf(path.join(repo, 'impl.ts'), sourceLines(5), { at: stamp(3) }),
      ],
    });
    assert.match(out, / code-added=5 /);
    assert.match(out, required([...big, ...trim]));
  });

  await t.test('big: a placement-analyzer run after 200 lines clears placement-analyzer alone', () => {
    assert.match(classifyTranscript({ main: afterBig(plainRun('placement-analyzer')) }), bigFiveWithout('placement-analyzer'));
  });

  await t.test('big: a silent-failure-hunter run after 200 lines clears silent-failure-hunter alone', () => {
    assert.match(classifyTranscript({ main: afterBig(plainRun('silent-failure-hunter')) }), bigFiveWithout('silent-failure-hunter'));
  });

  await t.test('big: a silent-failure-hunter run after 200 catch lines clears its signal with its lines', () => {
    const out = classifyTranscript({
      main: (repo) => [writeOf(path.join(repo, 'impl.ts'), sourceLines(200, withCatch), { at: stamp(1) }), ...plainRun('silent-failure-hunter')],
    });
    assert.match(out, bigFiveWithout('silent-failure-hunter'));
  });

  await t.test('big: 200 more lines after a placement-analyzer run list placement-analyzer again', () => {
    const out = classifyTranscript({
      main: (repo) => [...afterBig(plainRun('placement-analyzer'))(repo), writeOf(path.join(repo, 'more.ts'), sourceLines(200), { at: stamp(3) })],
    });
    assert.match(out, bigFive);
  });

  const unclearing = [
    ['an errored result', afterBig(plainRun('placement-analyzer', { error: true }))],
    ['no result yet', afterBig([dispatchOf('placement-analyzer', { id: 'run', at: stamp(2) })])],
    ['a run before the writes', (repo) => [...plainRun('placement-analyzer', { at: 0 }), ...afterBig()(repo)]],
  ];
  for (const [name, main] of unclearing) {
    await t.test(`big twin: a placement-analyzer run with ${name} keeps placement-analyzer listed`, () => {
      assert.match(classifyTranscript({ main }), bigFive);
    });
  }

  await t.test('big twin: a review_cutoff earlier than the run does not keep placement-analyzer listed', () => {
    assert.match(classifyTranscript({ main: afterBig(plainRun('placement-analyzer')), input: { review_cutoff: stamp(2) } }), bigFiveWithout('placement-analyzer'));
  });

  const afterRisk = (...records) => (repo) => [writeOf(path.join(repo, 'src/useAuth.ts'), sourceLines(25), { at: stamp(1) }), ...records.flat()];

  await t.test('skill member: a main-thread Skill security-review call after 25 lines in a risk path drops it from required and owed-files', () => {
    const before = classifyTranscript({ main: afterRisk() });
    assert.match(before, bigFive);
    assert.equal(owedFor(before, 'security-review'), 'src/useAuth.ts');
    const out = classifyTranscript({ main: afterRisk(plainRun('security-review')) });
    assert.match(out, bigFiveWithout('security-review'));
    assert.equal(owedFor(out, 'security-review'), undefined);
    assert.equal(owedFor(out, 'adversarial-reviewer'), 'src/useAuth.ts');
    assert.match(classifyTranscript({ main: afterRisk([toolCall('Skill', { skill: 'plugin:security-review' }, { id: 'run', at: stamp(2) }), resultOf('run')]) }), bigFiveWithout('security-review'));
  });

  const skillTwins = [
    ['an Agent dispatch named security-review', afterRisk([dispatchOf('security-review', { id: 'run', at: stamp(2) }), resultOf('run')])],
    ['a Skill call before the writes', (repo) => [...plainRun('security-review', { at: 0 }), ...afterRisk()(repo)]],
    ['a Skill call with an errored result', afterRisk(plainRun('security-review', { error: true }))],
    ['a Skill call with no result yet', afterRisk([toolCall('Skill', { skill: 'security-review' }, { id: 'run', at: stamp(2) })])],
    ['a Skill call named for an agent member', afterRisk([toolCall('Skill', { skill: 'placement-analyzer' }, { id: 'run', at: stamp(2) }), resultOf('run')])],
  ];
  for (const [name, main] of skillTwins) {
    await t.test(`skill member twin: ${name} leaves security-review listed and owed`, () => {
      const out = classifyTranscript({ main });
      assert.match(out, bigFive);
      assert.equal(owedFor(out, 'security-review'), 'src/useAuth.ts');
    });
  }

  await t.test('skill member twin: a Skill call inside a subagent clears nothing', () => {
    const out = classifyTranscript({ main: afterRisk(), agents: { 'agent-s1.jsonl': () => plainRun('security-review') } });
    assert.match(out, bigFive);
    assert.equal(owedFor(out, 'security-review'), 'src/useAuth.ts');
  });

  const shortcutLine = '// shortcut: x, upgrade when y';
  const sharedAgents = { ...reviewer(['impl.ts'], { agent: 'r1' }), ...reviewer(['impl.ts'], { agent: 'r2' }) };
  const clearedRuns = ({ without } = {}) => [
    ...linkedRun('code-reviewer', { id: 'cr', agent: 'r1' }),
    ...['delete-list', 'simplify'].filter((member) => member !== without).flatMap((member) => [...linkedRun(member, { id: member }), ...(member === 'simplify' ? simplifyWorkers() : [])]),
    ...linkedRun('modern-ts-analyzer', { id: 'mt', agent: 'r2' }),
  ];
  const trimWrite = (repo, count = 30) => writeOf(path.join(repo, 'impl.ts'), sourceLines(count), { at: stamp(1) });

  await t.test('trim: 30 lines in a .ts file list code-reviewer, delete-list, simplify and modern-ts-analyzer', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(30)) }), / code-added=30 required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
  });

  await t.test('trim: Skill calls for delete-list and simplify, with finished modern-ts-analyzer and code-reviewer runs shown the file, list nothing', () => {
    const out = classifyTranscript({ onDisk: { 'impl.ts': sourceLines(30) }, main: (repo) => [trimWrite(repo), ...clearedRuns()], agents: sharedAgents });
    assert.match(out, / required=none /);
    assert.doesNotMatch(out, /owed-files=/);
  });

  await t.test('trim twin: 19 lines list none of the four', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(19)) }), / code-added=19 required=none /);
  });

  await t.test('trim twin: 30 lines in a .sh file list delete-list and simplify but not modern-ts-analyzer', () => {
    const out = classifyTranscript({ main: written('run.sh', sourceLines(30)) });
    assert.match(out, required(['code-reviewer', 'delete-list', 'simplify']));
    assert.doesNotMatch(out, /modern-ts-analyzer/);
  });

  await t.test('trim twin: 25 .sh lines beside 2 .ts lines keep modern-ts-analyzer under its floor, which counts web lines alone', () => {
    const out = classifyTranscript({ main: (repo) => [...written('run.sh', sourceLines(25))(repo), ...written('impl.ts', sourceLines(2))(repo)] });
    assert.match(out, required(['code-reviewer', 'delete-list', 'simplify']));
  });

  await t.test('trim twin: 30 .ts lines under review_scope=report list none of the four', () => {
    assert.match(classifyTranscript({ main: written('impl.ts', sourceLines(30)), input: { review_scope: 'report' } }), / required=none /);
  });

  await t.test('trim twin: a 10-line edit after every member cleared the file lists nothing', () => {
    const out = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns(), editOf(path.join(repo, 'impl.ts'), sourceLines(10), { at: stamp(3) })],
      agents: sharedAgents,
    });
    assert.match(out, / required=none /);
  });

  await t.test('trim rerun: after every member ran, a 30-line fix round owes code-reviewer alone and a 50-line one owes the trim members again', () => {
    const later = (count) => classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns(), editOf(path.join(repo, 'impl.ts'), sourceLines(count), { at: stamp(3) })],
      agents: sharedAgents,
    });
    assert.match(later(30), required(['code-reviewer']));
    assert.match(later(50), required(['code-reviewer', 'delete-list', 'simplify', 'modern-ts-analyzer']));
  });

  await t.test('trim rerun twin: trim runs over a 1-line write do not excuse 49 lines written after them', () => {
    const out = classifyTranscript({
      main: (repo) => [
        writeOf(path.join(repo, 'a.css'), 'a {}', { at: stamp(1) }),
        ...['delete-list', 'simplify'].flatMap((member) => [...linkedRun(member, { id: member }), ...(member === 'simplify' ? simplifyWorkers() : [])]),
        writeOf(path.join(repo, 'feature.ts'), sourceLines(49), { at: stamp(3) }),
      ],
    });
    assert.match(out, required(['code-reviewer', 'delete-list', 'simplify', 'modern-ts-analyzer']));
  });

  await t.test('trim rerun twin: a modern-ts-analyzer run shown another file leaves the 30 lines it never saw owed', () => {
    const out = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns()],
      agents: { ...reviewer(['impl.ts'], { agent: 'r1' }), ...reviewer(['other.ts'], { agent: 'r2' }) },
    });
    assert.match(out, required(['modern-ts-analyzer']));
  });

  await t.test('trim rerun twin: shortcut-debt has no rerun floor, so a new marker in a 30-line edit after its run lists it', () => {
    const out = classifyTranscript({
      main: (repo) => [
        writeOf(path.join(repo, 'impl.ts'), sourceLines(30, shortcutLine), { at: stamp(1) }),
        ...linkedRun('shortcut-debt', { id: 'sd' }),
        editOf(path.join(repo, 'impl.ts'), sourceLines(30, shortcutLine), { at: stamp(3) }),
      ],
    });
    assert.match(out, / required=\S*shortcut-debt /);
  });

  await t.test('trim: 30 .ts lines holding a shortcut: marker also list shortcut-debt', () => {
    const out = classifyTranscript({ main: written('impl.ts', sourceLines(30, shortcutLine)) });
    assert.match(out, required(['code-reviewer', ...trim, 'shortcut-debt']));
  });

  await t.test('trim twin: the same 30 lines without the marker do not list shortcut-debt', () => {
    const out = classifyTranscript({ main: written('impl.ts', sourceLines(30)) });
    assert.match(out, withTrim(['code-reviewer']));
    assert.doesNotMatch(out, /shortcut-debt/);
  });

  const simplifyTwins = [
    ['a simplify Skill call before the write', (repo) => [...plainRun('simplify', { id: 'simplify', at: 0 }), ...simplifyWorkers({ at: 0 }), trimWrite(repo), ...clearedRuns({ without: 'simplify' })]],
    ['a simplify Skill call with an errored result', (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify', error: true }), ...simplifyWorkers()]],
    ['an Agent dispatch with subagent_type simplify', (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), dispatchOf('simplify', { id: 'simplify', at: stamp(2) }), resultOf('simplify', { at: stamp(2) })]],
    ['a Skill call with three finished general-purpose agents', (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' }), ...simplifyWorkers({ count: 3 })]],
    ['a Skill call with four general-purpose agents, one in the background with no completion notice', (repo) => [
      trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' }), ...simplifyWorkers({ count: 3 }),
      toolCall('Agent', { subagent_type: 'general-purpose', description: 'simplify', prompt: 'simplify', run_in_background: true }, { id: 'simplify-bg', at: stamp(2) }),
      resultOf('simplify-bg', { at: stamp(2), content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: bg (internal ID)' }] }),
    ]],
    ['a Skill call with four general-purpose agents dispatched before it', (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...simplifyWorkers({ at: 2 }), ...plainRun('simplify', { id: 'simplify', at: 4 })]],
    ['a Skill call with no general-purpose agents', (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' })]],
    ['a Skill call with four code-reviewer agents instead', (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' }), ...Array.from({ length: 4 }, (_, i) => plainRun('code-reviewer', { id: `other-${i}` })).flat()]],
  ];
  for (const [name, main] of simplifyTwins) {
    await t.test(`trim twin: ${name} leaves simplify listed`, () => {
      assert.match(classifyTranscript({ onDisk: { 'impl.ts': sourceLines(30) }, main, agents: sharedAgents }), / required=simplify /);
    });
  }

  await t.test('simplify: a Skill call with four finished general-purpose agents launched after it clears it', () => {
    const out = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' }), ...simplifyWorkers()],
      agents: sharedAgents,
    });
    assert.match(out, / required=none /);
    assert.doesNotMatch(out, /first-run=/);
  });

  await t.test('simplify: a Skill call with four agents, one background run reported completed, clears it', () => {
    const notice = { type: 'user', timestamp: stamp(6), message: { role: 'user', content: '<task-notification>\n<task-id>bg</task-id>\n<tool-use-id>simplify-bg</tool-use-id>\n<status>completed</status>\n</task-notification>' } };
    const out = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [
        trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' }), ...simplifyWorkers({ count: 3 }),
        toolCall('Agent', { subagent_type: 'general-purpose', description: 'simplify', prompt: 'simplify', run_in_background: true }, { id: 'simplify-bg', at: stamp(2) }),
        resultOf('simplify-bg', { at: stamp(2), content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: bg (internal ID)' }] }),
        notice,
      ],
      agents: sharedAgents,
    });
    assert.match(out, / required=none /);
  });

  await t.test('first-run: members that never ran are listed after required=, in its order', () => {
    const out = classifyTranscript({ main: written('impl.ts', sourceLines(30)) });
    assert.match(out, / required=code-reviewer,delete-list,simplify,modern-ts-analyzer .*first-run=code-reviewer,delete-list,simplify,modern-ts-analyzer owed-files=/);
  });

  await t.test('first-run: a simplify Skill call short of four agents is no run, so simplify is listed; one with four, owed again, is not', () => {
    const short = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns({ without: 'simplify' }), ...plainRun('simplify', { id: 'simplify' }), ...simplifyWorkers({ count: 3 })],
      agents: sharedAgents,
    });
    assert.match(short, / required=simplify .*first-run=simplify /);
    const again = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns(), editOf(path.join(repo, 'impl.ts'), sourceLines(50), { at: stamp(3) })],
      agents: sharedAgents,
    });
    assert.match(again, / required=code-reviewer,delete-list,simplify,modern-ts-analyzer /);
    assert.doesNotMatch(again, /first-run=/);
  });

  await t.test('first-run twin: a member with a finished run that is owed again is required but not listed', () => {
    const out = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...linkedRun('code-reviewer', { id: 'cr', agent: 'r1' }), editOf(path.join(repo, 'impl.ts'), sourceLines(30), { at: stamp(3) })],
      agents: sharedAgents,
    });
    assert.match(out, / required=code-reviewer,delete-list,simplify,modern-ts-analyzer .*first-run=delete-list,simplify,modern-ts-analyzer /);
  });

  await t.test('first-run twin: every owed member has run before, so the key is absent', () => {
    const out = classifyTranscript({
      onDisk: { 'impl.ts': sourceLines(30) },
      main: (repo) => [trimWrite(repo), ...clearedRuns(), editOf(path.join(repo, 'impl.ts'), sourceLines(30), { at: stamp(3) })],
      agents: sharedAgents,
    });
    assert.match(out, / required=code-reviewer /);
    assert.doesNotMatch(out, /first-run=/);
  });

  await t.test('first-run twin: nothing owed prints no key, and an empty payload prints no join line', () => {
    assert.doesNotMatch(classifyTranscript({ main: written('impl.ts', sourceLines(19)) }), /first-run=/);
    assert.equal(classifyTranscript({ stdin: '' }), '');
  });

  await t.test('first-run: the full form carries the key after effort= and before owed-files=', () => {
    const out = classifyTranscript({ main: written('impl.ts', sourceLines(30)), input: { prompt: 'review at effort: low' } });
    assert.match(out, / effort=low first-run=code-reviewer,delete-list,simplify,modern-ts-analyzer owed-files=/);
  });
});
