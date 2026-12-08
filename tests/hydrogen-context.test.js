'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOOK_PATH = path.resolve(__dirname, '..', 'hooks', 'hydrogen-context.sh');
const HYDROGEN_REF = path.resolve(__dirname, '..', 'hydrogen-reference.md');
const FLAG_PREFIX = `claude-hydrogen-ctx-theme-ctx-test-${process.pid}-`;

let seq = 0;
const newSession = () => `theme-ctx-test-${process.pid}-${seq++}`;

function repoWith(dependency) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-ctx-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { [dependency]: '1.0.2' } }));
  return dir;
}

const themedRepo = repoWith('@additiv-hydrogen/ui.theme');
const plainRepo = repoWith('react');

test.after(() => {
  for (const name of fs.readdirSync('/tmp')) {
    if (name.startsWith(FLAG_PREFIX)) fs.rmSync(path.join('/tmp', name), { force: true });
  }
  fs.rmSync(themedRepo, { recursive: true, force: true });
  fs.rmSync(plainRepo, { recursive: true, force: true });
});

function run(input) {
  const res = spawnSync('bash', [HOOK_PATH], { input, encoding: 'utf8', env: { ...process.env, HYDROGEN_REF } });
  assert.equal(res.status, 0);
  return res.stdout;
}

const callNaming = (sessionId, cwd, pattern) =>
  JSON.stringify({ session_id: sessionId, cwd, tool_name: 'Grep', tool_input: { pattern } });

const dispatch = (sessionId, cwd, type, prompt) =>
  JSON.stringify({ session_id: sessionId, cwd, tool_name: 'Agent', tool_input: { subagent_type: type, prompt } });

const call = (sessionId, cwd) => callNaming(sessionId, cwd, 'getColor');

const OUTPUT_CEILING = 9800;

const SECTIONS = [
  { heading: '## Ejection', symbol: 'ejected' },
  { heading: '## Layouts', symbol: 'StepContent' },
  { heading: '## Workflows', symbol: 'useProcessState' },
  { heading: '## Data & caching', symbol: 'staleTime' },
  { heading: '## Theming', symbol: 'getColor' },
  { heading: '## Tables', symbol: 'useTableControl' },
  { heading: '## Forms', symbol: 'HydrogenForms' },
];
const ALL_SYMBOLS = SECTIONS.map((section) => section.symbol).join(' ');

const headingWord = (section) => section.heading.slice(3).split(' ')[0];

function sectionText(section) {
  const lines = fs.readFileSync(HYDROGEN_REF, 'utf8').split('\n');
  const start = lines.findIndex((line) => line.startsWith(section.heading));
  const next = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines.slice(start, next === -1 ? undefined : next).join('\n').trimEnd();
}

const contextOf = (stdout) => JSON.parse(stdout).hookSpecificOutput.additionalContext;
const sectionsIn = (context) =>
  SECTIONS.filter((section) => context.split('\n').some((line) => line.startsWith(section.heading)));
const leftOutNames = (context) => {
  const closing = context.match(/left out[^:]*: ([^.]+)\./);
  return closing ? closing[1].split(', ') : [];
};

test('hydrogen context hook', async (t) => {
  await t.test('a call naming getColor injects the Theming section once', () => {
    const sessionId = newSession();
    assert.match(run(call(sessionId, themedRepo)), /## Theming/);
    assert.equal(run(call(sessionId, themedRepo)), '');
  });

  const DATA = SECTIONS.find((section) => section.heading === '## Data & caching');
  const WORKFLOWS = SECTIONS.find((section) => section.heading === '## Workflows');

  await t.test('a call naming useDocumentsSearch or xmlToJson alone injects Data & caching', () => {
    for (const symbol of ['useDocumentsSearch', 'xmlToJson']) {
      const context = contextOf(run(callNaming(newSession(), themedRepo, symbol)));
      assert.deepEqual(sectionsIn(context), [DATA], symbol);
    }
  });

  await t.test('a workflow API path alone injects Workflows', () => {
    const context = contextOf(run(callNaming(newSession(), themedRepo, '/v1.0/workflows/onboarding/schema')));
    assert.deepEqual(sectionsIn(context), [WORKFLOWS]);
  });

  await t.test('near-twins of the new trigger words inject nothing', () => {
    for (const pattern of ['useDocuments', 'jsonToXml', 'workflows', '.github/workflows/ci.yml']) {
      assert.equal(run(callNaming(newSession(), themedRepo, pattern)), '', pattern);
    }
  });

  await t.test('a call in a repo without Hydrogen injects nothing', () => {
    assert.equal(run(call(newSession(), plainRepo)), '');
  });

  const MONOREPO_PATH = path.join(os.homedir(), 'Documents', 'projects', 'hydrogen', 'hydrogen', 'data');
  const diveCall = (sessionId, cwd, searchPath) =>
    JSON.stringify({ session_id: sessionId, cwd, tool_name: 'Grep', tool_input: { pattern: 'useDocument', path: searchPath } });

  await t.test('a dive into the Hydrogen monorepo from a Hydrogen app points at the catalogue script once', () => {
    const sessionId = newSession();
    const context = contextOf(run(diveCall(sessionId, themedRepo, MONOREPO_PATH)));
    assert.match(context, /Hydrogen dive detected/);
    assert.match(context, /automation\/hydrogen-catalogue\.cjs/);
    assert.equal(run(diveCall(sessionId, themedRepo, MONOREPO_PATH)), '');
  });

  await t.test('a dive stays quiet outside a Hydrogen app, outside the monorepo, and when the call already reads the map', () => {
    assert.equal(run(diveCall(newSession(), plainRepo, MONOREPO_PATH)), '');
    assert.equal(run(diveCall(newSession(), themedRepo, '/tmp/elsewhere/hydrogen-notes')), '');
    const mapPath = '~/Documents/projects/hera/.claude/skills/generate-component-map/assets/hydrogen-component-map.json';
    assert.equal(run(diveCall(newSession(), themedRepo, mapPath)), '');
  });

  const denialOf = (stdout) => JSON.parse(stdout).hookSpecificOutput;

  await t.test('an Explore dispatch about the Hydrogen monorepo is denied toward hydrogen-lookup, every time', () => {
    const sessionId = newSession();
    const payload = dispatch(sessionId, themedRepo, 'Explore', 'Which component in the Hydrogen monorepo wraps the table?');
    for (let round = 0; round < 2; round++) {
      const denial = denialOf(run(payload));
      assert.equal(denial.permissionDecision, 'deny');
      assert.match(denial.permissionDecisionReason, /hydrogen-lookup/);
    }
  });

  await t.test('a general-purpose dispatch naming the monorepo path is denied from a non-Hydrogen cwd', () => {
    const denial = denialOf(run(dispatch(newSession(), plainRepo, 'general-purpose', `List the hooks under ${MONOREPO_PATH}`)));
    assert.equal(denial.permissionDecision, 'deny');
    assert.match(denial.permissionDecisionReason, /hydrogen-lookup/);
  });

  await t.test('other agents, app-only briefs and [hydrogen-direct:] dispatches pass untouched', () => {
    const monorepoBrief = `Review ${MONOREPO_PATH} for useTableControl callers`;
    assert.equal(run(dispatch(newSession(), themedRepo, 'reuse-analyzer', monorepoBrief)), '');
    assert.equal(run(dispatch(newSession(), themedRepo, 'Explore', 'Find usages of @additiv-hydrogen/ui.layouts in this app')), '');
    assert.equal(run(dispatch(newSession(), themedRepo, 'Explore', `${monorepoBrief} [hydrogen-direct: diff review]`)), '');
  });

  await t.test('an empty payload passes with no output', () => {
    assert.equal(run(''), '');
  });

  await t.test('a call naming all seven sections stays under the ceiling with whole sections and a closing line', () => {
    const out = run(callNaming(newSession(), themedRepo, ALL_SYMBOLS));
    assert.ok(Buffer.byteLength(out) < OUTPUT_CEILING, `emits ${Buffer.byteLength(out)} bytes, ceiling ${OUTPUT_CEILING}`);
    const context = contextOf(out);
    const present = sectionsIn(context);
    assert.ok(present.length > 0);
    for (const section of present) assert.ok(context.includes(sectionText(section)), `${section.heading} is cut`);
    assert.ok(!context.includes('## hera pointers'));
    const absent = SECTIONS.filter((section) => !present.includes(section)).map(headingWord);
    assert.deepEqual(leftOutNames(context), absent);
  });

  await t.test('repeating the all-seven call delivers every section exactly once, then goes silent', () => {
    const sessionId = newSession();
    const outputs = [];
    for (let round = 0; round < 7; round++) {
      const out = run(callNaming(sessionId, themedRepo, ALL_SYMBOLS));
      if (out === '') break;
      assert.ok(Buffer.byteLength(out) < OUTPUT_CEILING, `round ${round + 1} emits ${Buffer.byteLength(out)} bytes, ceiling ${OUTPUT_CEILING}`);
      outputs.push(contextOf(out));
    }
    assert.equal(run(callNaming(sessionId, themedRepo, ALL_SYMBOLS)), '');
    for (const section of SECTIONS) {
      const holders = outputs.filter((context) => sectionsIn(context).includes(section));
      assert.equal(holders.length, 1, `${section.heading} appears in ${holders.length} outputs`);
    }
  });

  for (const section of SECTIONS) {
    await t.test(`${section.symbol} alone injects ${headingWord(section)} under the ceiling with no closing line`, () => {
      const out = run(callNaming(newSession(), themedRepo, section.symbol));
      assert.notEqual(out, '');
      assert.ok(Buffer.byteLength(out) < OUTPUT_CEILING, `emits ${Buffer.byteLength(out)} bytes, ceiling ${OUTPUT_CEILING}`);
      assert.deepEqual(leftOutNames(contextOf(out)), []);
    });
  }

  const sectionCases = [...fs.readFileSync(HOOK_PATH, 'utf8').matchAll(/^case "\$IN" in (.+)\) inject \w+ '(## [^']+)' ;; esac$/gm)].map(
    ([, patterns, heading]) => ({ heading, words: patterns.split('|').map((pattern) => pattern.replace(/^\*|\*$/g, '')) }),
  );
  assert.deepEqual(sectionCases.map((sectionCase) => sectionCase.heading), SECTIONS.map((section) => section.heading));

  // Adding a bare /workflows/ to the first check would inject Workflows on every .github/workflows/ read.
  const STOPPED_WHEN_ALONE = ['/workflows/'];

  for (const { heading, words } of sectionCases) {
    await t.test(`each trigger word of ${heading.slice(3)} alone gets past the first check`, () => {
      for (const word of words) {
        const out = run(callNaming(newSession(), themedRepo, word));
        if (STOPPED_WHEN_ALONE.includes(word)) {
          assert.equal(out, '', word);
          continue;
        }
        assert.notEqual(out, '', word);
        assert.ok(contextOf(out).split('\n').some((line) => line.startsWith(heading)), word);
      }
    });
  }
});
