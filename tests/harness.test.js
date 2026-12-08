'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const words = (text) => text.split(/\s+/).filter(Boolean).length;

const RULE_DOCS = [
  'CLAUDE.md',
  'persona-core.md',
  'hydrogen.md',
  'hydrogen-reference.md',
  'review-routing.md',
  'review-battery.md',
  'subagent-tiers.md',
  'subagent-tiers-enforcement.md',
  'external-io.md',
  'plan-mode.md',
  'plan-review.md',
  'plan-build.md',
  'plugin-curation.md',
  'harness.md',
  'code-craft.md',
  'code-craft-specs.md',
  'committing.md',
  'committing-worktrees.md',
  'peer-sessions.md',
];

const HOOK_SCRIPTS = fs.readdirSync(path.join(ROOT, 'hooks')).filter((f) => /\.(sh|js|py)$/.test(f));

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, "$1");
  }
  return data;
}

test.describe('pointers resolve', () => {
  for (const doc of RULE_DOCS) {
    test(`${doc}: every ~/.claude/ path and hooks/ script exists`, () => {
      const text = read(doc);
      const refs = new Set([
        ...(text.match(/~\/\.claude\/[A-Za-z0-9_./-]+/g) || []).map((p) => p.replace(/^~\/\.claude\//, '')),
        ...(text.match(/\bhooks\/[a-z0-9-]+\.(?:sh|js)(?![.\w])/g) || []),
      ]);
      const missing = [...refs].filter((rel) => !exists(rel.replace(/[.,;:)]+$/, '')));
      assert.deepEqual(missing, [], `${doc} points at missing paths`);
    });
  }

  test('settings.json: every hook command path exists', () => {
    const commands = JSON.stringify(JSON.parse(read('settings.json')).hooks);
    const paths = new Set(commands.match(/\/Users\/praveenkumar\/\.claude\/[A-Za-z0-9_./-]+/g) || []);
    const missing = [...paths].filter((p) => !fs.existsSync(p));
    assert.deepEqual(missing, []);
  });

  test('agent names cited in review docs exist in agents/, skills/ or a plugin', () => {
    const installed = new Set();
    for (const f of fs.readdirSync(path.join(ROOT, 'agents'))) installed.add(f.replace(/\.md$/, ''));
    for (const d of fs.readdirSync(path.join(ROOT, 'skills'))) installed.add(d);
    const out = execFileSync('find', [path.join(ROOT, 'plugins'), '-path', '*/agents/*.md'], { encoding: 'utf8' });
    for (const f of out.split('\n').filter(Boolean)) installed.add(path.basename(f, '.md'));

    const cited = new Set();
    for (const doc of ['review-routing.md', 'review-battery.md', 'subagent-tiers.md']) {
      for (const name of read(doc).match(/\b[a-z]+(?:-[a-z]+)*-(?:analyzer|reviewer|hunter|simplifier|explorer)\b/g) || []) {
        cited.add(name.replace(/^[a-z-]+:/, ''));
      }
    }
    const missing = [...cited].filter((n) => !installed.has(n));
    assert.deepEqual(missing, []);
  });
});

test.describe('frontmatter', () => {
  const skillDirs = fs.readdirSync(path.join(ROOT, 'skills')).filter((d) => exists(`skills/${d}/SKILL.md`));
  for (const dir of skillDirs) {
    test(`skills/${dir}: name matches directory, description present`, () => {
      const fm = frontmatter(read(`skills/${dir}/SKILL.md`));
      assert.ok(fm, 'no frontmatter');
      assert.equal(fm.name, dir);
      assert.ok(fm.description, 'missing description');
    });
  }
  for (const file of fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md'))) {
    test(`agents/${file}: name matches filename, description carries a trigger`, () => {
      const fm = frontmatter(read(`agents/${file}`));
      assert.ok(fm, 'no frontmatter');
      assert.equal(fm.name, path.basename(file, '.md'));
      assert.match(fm.description ?? '', /Use (when|for)/);
    });
    test(`agents/${file}: body matches its tool grants`, () => {
      const text = read(`agents/${file}`);
      const fm = frontmatter(text);
      const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
      if (fm?.tools !== undefined) {
        const granted = fm.tools.split(/,\s*/);
        assert.ok(!granted.includes('AskUserQuestion'), 'AskUserQuestion granted to a subagent');
        if (body.includes('Skill(')) assert.ok(granted.some((t) => /^Skill\b/.test(t)), 'body names Skill( without the grant');
        if (/\bBash\b/.test(body)) assert.ok(granted.includes('Bash'), 'body names Bash without the grant');
      }
      const askSentences = body
        .split(/(?<=[.!?])\s+|\n+/)
        .filter((s) => /ask the user|confirm with the user/i.test(s) && !/cannot|never|no way|not available/i.test(s));
      assert.deepEqual(askSentences, [], 'a subagent cannot ask the user');
    });
  }
});

test.describe('hook scripts', () => {
  for (const script of HOOK_SCRIPTS) {
    test(`hooks/${script} parses`, () => {
      const abs = path.join(ROOT, 'hooks', script);
      if (script.endsWith('.sh')) execFileSync('bash', ['-n', abs]);
      else if (script.endsWith('.py')) execFileSync('python3', ['-c', 'import ast,sys; ast.parse(open(sys.argv[1]).read())', abs]);
      else execFileSync('node', ['--check', abs]);
    });
  }

  const libDir = path.join(ROOT, 'hooks', 'lib');
  for (const module of fs.readdirSync(libDir).filter((f) => f.endsWith('.jq'))) {
    test(`hooks/lib/${module} parses`, () => {
      execFileSync('jq', ['-n', '-L', libDir, `include "${path.basename(module, '.jq')}"; true`]);
    });
  }

  test('hooks invoked by bare path are executable', () => {
    const commands = JSON.parse(read('settings.json')).hooks;
    const bare = JSON.stringify(commands).match(/"command":"\/Users\/praveenkumar\/\.claude\/hooks\/[^"\s]+/g) || [];
    for (const entry of bare) {
      const abs = entry.replace(/^"command":"/, '');
      assert.doesNotThrow(() => fs.accessSync(abs, fs.constants.X_OK), `${abs} not executable`);
    }
  });

  test('shellcheck over hooks/*.sh', { skip: !hasBinary('shellcheck') && 'shellcheck not installed' }, () => {
    for (const script of HOOK_SCRIPTS.filter((f) => f.endsWith('.sh'))) {
      execFileSync('shellcheck', ['-S', 'warning', path.join(ROOT, 'hooks', script)]);
    }
  });
});

function hasBinary(name) {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

test.describe('rule and hook agree', () => {
  const pairs = [
    ['hooks/block-dangerous-git.sh', /co-authored-by/i, 'committing.md', /Co-Authored-By/],
    ['hooks/commit-trailer-check.sh', /co-authored-by/i, 'committing.md', /commit-trailer-check\.sh/],
    ['hooks/block-dangerous-git.sh', /push and PR need a yes/, 'committing.md', /`gh pr create` hook-asked/],
    ['hooks/done-claim-gate.sh', /ran git commit/, 'committing.md', /Stop gate checks lint on any committing turn/],
    ['hooks/enforce-subagent-model.sh', /is review\/planning work/, 'subagent-tiers.md', /denied for review\/planning agents \(one exception/],
    ['hooks/enforce-subagent-model.sh', /= "Explore" \] && inject "haiku"/, 'subagent-tiers.md', /\| Explore \| Haiku always/],
    ['hooks/enforce-subagent-model.sh', /is_brain_agent" = true \][\s\S]*inject "opus"/, 'subagent-tiers.md', /sub-Opus session the hook injects opus/],
    ['settings.json', /inject-once\.sh subagent-tiers\.md/, 'CLAUDE.md', /injected on the first Agent call/],
    ['settings.json', /inject-once\.sh browser-verify\.md/, 'CLAUDE.md', /injected on the first chrome-devtools call/],
    ['settings.json', /inject-once\.sh external-io\.md/, 'CLAUDE.md', /external-io\.md`, injected on the first MCP, `gh` or `curl` call/],
    ['settings.json', /"if": "Bash\(gh:\*\)",[^}]*inject-once\.sh external-io\.md[^"]*"|inject-once\.sh external-io\.md[^"]*",[^}]*"if": "Bash\(gh:\*\)"/, 'CLAUDE.md', /injected on the first MCP, `gh` or `curl` call/],
    ['settings.json', /"if": "Bash\(curl:\*\)",[^}]*inject-once\.sh external-io\.md[^"]*"|inject-once\.sh external-io\.md[^"]*",[^}]*"if": "Bash\(curl:\*\)"/, 'CLAUDE.md', /injected on the first MCP, `gh` or `curl` call/],
    ['settings.json', /inject-once\.sh review-battery\.md '\(\^\|:\)\(implementer\|code-reviewer\|/, 'review-battery.md', /or its first implementer or review-agent dispatch/],
    ['settings.json', /inject-once\.sh review-battery\.md '\[\.\]\(jsx\?\|/, 'review-battery.md', /injected on the main thread's first write to a code file/],
    ['settings.json', /commit-review-notice\.sh",[^}]*"if": "Bash\(git:\*\)"/, 'review-battery.md', /`git commit` while members are owed is told which \(`hooks\/commit-review-notice\.sh`, advisory\)/],
    ['settings.json', /inject-once\.sh peer-sessions\.md/, 'CLAUDE.md', /injected on the first SendMessage/],
    ['settings.json', /inject-once\.sh code-craft\.md '\[\.\]\(tsx\?[^']*\|sh\|[^']*dart\)[$]'/, 'CLAUDE.md', /code-craft\.md`\*\*.*injected on the first Read, Write or Edit of a source file/],
    ['settings.json', /"if": "Bash\(git:\*\)",[^}]*inject-once\.sh committing\.md[^"]*"|inject-once\.sh committing\.md[^"]*",[^}]*"if": "Bash\(git:\*\)"/, 'CLAUDE.md', /committing\.md`\*\*, injected on the first git command/],
    ['hooks/new-dep-gate.js', /dependency ladder/, 'CLAUDE.md', /installs and new `package\.json` keys are hook-asked/],
    ['hooks/enforce-subagent-model.sh', /Fable needs a confirmed Opus session/, 'subagent-tiers-enforcement.md', /fails CLOSED/],
    ['hooks/comment-delta-check.js', /ZERO by default/, 'code-craft.md', /default to ZERO/],
    ['settings.json', /tsx\?\|jsx\?\|mjs\|cjs\|mts\|cts\|sh\|vue\|svelte\|css\|scss\|swift\|kts\?\|dart/, 'hooks/comment-delta-check.js', /tsx\?\|jsx\?\|mjs\|cjs\|mts\|cts\|sh\|vue\|svelte\|css\|scss\|swift\|kts\?\|dart/],
    ['hooks/comment-delta-check.js', /when to upgrade/, 'code-craft.md', /when to upgrade/],
    ['hooks/comment-delta-check.js', /until\|once\|when\|upgrade\|revisit\|lands\?\|replaced\?\|before/, 'commands/shortcut-debt.md', /until\|once\|when\|upgrade\|revisit\|lands\?\|replaced\?\|before/],
    ['hooks/agent-file-scope.sh', /wrote outside the files its brief named/, 'code-craft.md', /Surgical on build tasks/],
    ['hooks/done-claim-gate.sh', /REVIEW AGENTS NOT RUN/, 'review-routing.md', /Stop gate blocks/],
    ['hooks/done-claim-gate.sh', /'Pass'/, 'review-routing.md', /`Pass: <verb>`/],
    ['hooks/done-claim-gate.sh', /LINT\/TSC NOT RUN/, 'CLAUDE.md', /run linter \+ type checker/],
    ['hooks/block-dangerous-git.sh', /updatedInput/, 'CLAUDE.md', /auto-quotes unquoted/],
    ['hooks/audit-due.sh', /--stamp/, 'review-routing.md', /audit-due\.sh --stamp/],
    ['hooks/review-classify.py', /' effort=%s' % effort/, 'review-routing.md', /`effort=` on the joins line/],
    ['hooks/bash-write-guard.js', /Use Write or Edit/, 'harness.md', /bash-write-guard\.js` blocks them/],
    ['hooks/docs-context.sh', /library-docs\.md/, 'CLAUDE.md', /cites `pkg@x\.y\.z`/],
    ['hooks/plan-lint.js', /rephrase as an instruction/, 'plan-mode.md', /plan-lint\.js` refuses/],
    ['hooks/plan-lint.js', /has no step/, 'plan-mode.md', /\(P7\)/],
    ['hooks/plan-lint.js', /move facts/, 'plan-mode.md', /\(P10\)/],
    ['hooks/plan-lint.js', /detail one chunk at a time/, 'plan-mode.md', /\(P11\)/],
    ['hooks/bash-write-guard.js', /edit plan files with Write or Edit/, 'harness.md', /which only Write or Edit may change/],
    ['hooks/browser-main-guard.sh', /browser-verifier/, 'external-io.md', /browser-main-guard\.sh/],
    ['hooks/done-claim-gate.sh', /pass\|fail\|blocked/, 'agents/browser-verifier.md', /pass\|fail\|blocked/],
    ['hooks/enforce-subagent-model.sh', /no `subagent_type`/, 'subagent-tiers-enforcement.md', /no `subagent_type`/],
    ['hooks/enforce-subagent-model.sh', /cold-reader/, 'plan-review.md', /cold-reader/],
    ['hooks/opus-write-nudge.sh', /about to write source/, 'subagent-tiers-enforcement.md', /first source write of every turn/],
    ['hooks/opus-write-nudge.sh', /Harness files are the main thread's to write/, 'subagent-tiers-enforcement.md', /harness files under `~\/\.claude\/` pass both arms/],
    ['hooks/step-gate.sh', /handed back with no/, 'plan-build.md', /step-gate\.sh/],
    ['hooks/step-gate.sh', /handed back with no/, 'README.md', /step-gate\.sh/],
    ['hooks/done-claim-gate.sh', /REPORT WITHOUT RAW OUTPUT/, 'peer-sessions.md', /done-claim-gate\.sh refuses the send/],
    ['hooks/done-claim-gate.sh', /the raw output of the checks goes in the message itself/, 'README.md', /blocks a "done" claim, a REPORT send/],
    ['hooks/done-claim-gate.sh', /a typed findings or skip line does not count/, 'review-routing.md', /a typed findings, skip or hand-pass line clears nothing/],
    ['hooks/done-claim-gate.sh', /IMPECCABLE NOT RUN/, 'review-routing.md', /\/impeccable audit <files>/],
    ['hooks/done-claim-gate.sh', /LEARN NOT RUN/, 'review-routing.md', /one `\/learn` pass per build session/],
    ['hooks/review-classify.py', /code-added=%d required=%s/, 'review-routing.md', /`required=`/],
    ['hooks/done-claim-gate.sh', /REVIEW AGENTS NOT RUN/, 'review-battery.md', /## Required members/],
    ['hooks/review-classify.py', /^BIG_MEMBERS = \('silent-failure-hunter', 'type-design-analyzer', 'placement-analyzer', 'adversarial-reviewer', 'security-review'\)$/m, 'review-battery.md', /\*\*Big\.\*\* .*silent-failure-hunter and type-design-analyzer unsignalled, plus placement-analyzer, adversarial-reviewer and security-review; on a REPORT, security-review joins only for a high-risk path/],
    ['hooks/review-classify.py', /^MEMBER_FILES = \{.*'pr-test-analyzer': TESTABLE_FILE\}$/m, 'review-battery.md', /\*\*pr-test-analyzer\*\* is owed at 20 or more lines of TS, JS or Vue in a repo whose `package\.json` has a test script\./],
    ['hooks/review-classify.py', /^SIGNAL_MEMBERS = \('reuse-analyzer', 'comment-analyzer'\)$/m, 'review-battery.md', /\*\*reuse-analyzer\*\* \(a function declaration or an arrow-function `const`\) and \*\*comment-analyzer\*\* \(three comment lines\)/],
    ['hooks/done-claim-gate.sh', /commit_due=any\(commit_at\.search\(c\) for c in cmds\[feedback_cmds:\]\)/, 'review-battery.md', /a commit while source is unreviewed, which is blocked once per commit/],
    ['hooks/review-classify.py', /^TRIM_MEMBERS = \('delete-list', 'simplify', 'modern-ts-analyzer', 'shortcut-debt'\)$/m, 'review-battery.md', /\*\*Trim\.\*\* `\/delete-list` and `\/simplify` are owed at 20 or more too, modern-ts-analyzer at 20 or more web lines, `\/shortcut-debt` when/],
    ['hooks/done-claim-gate.sh', /each agent at `effort: high`, or `effort: low` for a rerun/, 'review-routing.md', /\*\*high\*\* on HIGH risk \(below\), a loosened guard or an owed member's first run over a range/],
    ['hooks/enforce-subagent-model.sh', /names its effort/, 'subagent-tiers-enforcement.md', /with no `effort`/],
  ];
  for (const [hook, hookPattern, doc, docPattern] of pairs) {
    test(`${hook} ↔ ${doc}: ${docPattern.source}`, () => {
      assert.match(read(hook), hookPattern, `${hook} no longer enforces this`);
      assert.match(read(doc), docPattern, `${doc} no longer states the rule the hook enforces`);
    });
  }

  test('settings.json: the SendMessage PreToolUse group runs done-claim-gate.sh', () => {
    const group = JSON.parse(read('settings.json')).hooks.PreToolUse.find((g) => g.matcher === 'SendMessage');
    assert.ok(group, 'no PreToolUse group matches SendMessage');
    assert.ok(group.hooks.some((h) => h.command.endsWith('hooks/done-claim-gate.sh')), 'a REPORT send is never gated: done-claim-gate.sh is not wired on SendMessage');
  });
});

test('eval-run.sh: the cold-read brief grep yields the brief without the dispatch-prompt rule', () => {
  const brief = execFileSync('grep', ['-o', 'You will execute this plan with only this file.*Do not redesign\\.', path.join(ROOT, 'agents/cold-reader.md')], { encoding: 'utf8' });
  assert.ok(brief.startsWith('You will execute'), 'the brief must start at "You will execute"');
  assert.doesNotMatch(brief, /dispatch prompt/, 'the brief must not carry the dispatch-prompt rule');
});

test('reset-context-flags.sh: every hook flag is reset on compaction', () => {
  const reset = read('hooks/reset-context-flags.sh');
  const prefixes = new Set();
  for (const script of HOOK_SCRIPTS) {
    for (const m of read(`hooks/${script}`).matchAll(/\/tmp\/(claude-[a-z-]+?)-\$/g)) prefixes.add(m[1]);
  }
  const unreset = [...prefixes].filter((p) => !reset.includes(`/tmp/${p}-`));
  assert.deepEqual(unreset, [], 'a new context-injection flag must be cleared in reset-context-flags.sh');
});

test('context-canary: every expected answer appears in its source file', () => {
  const script = read('automation/context-canary.sh');
  const defs = [/^C=.*$/m, /^MEMORY_CWD=.*$/m, /^SOURCES=\([\s\S]*?\)$/m, /^EXPECT=\([\s\S]*?\)$/m]
    .map((pattern) => script.match(pattern)[0])
    .join('\n');
  const pairs = execFileSync('bash', ['-c', `${defs}; for i in "\${!SOURCES[@]}"; do printf '%s\\t%s\\n' "\${SOURCES[$i]}" "\${EXPECT[$i]}"; done`], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
  const failures = [];
  for (const [source, expected] of pairs) {
    if (!fs.existsSync(source)) failures.push(`${source} does not exist`);
    else if (!fs.readFileSync(source, 'utf8').includes(expected)) failures.push(`${source} lacks "${expected}"`);
  }
  assert.ok(pairs.length > 0, 'no SOURCES/EXPECT pairs resolved from context-canary.sh');
  assert.deepEqual(failures, [], 'update the canary question in automation/context-canary.sh when moving the text');
});

test('weekly-learn: DENY covers every MCP server settings.json pre-allows plus the seven write tools', () => {
  const defs = read('automation/weekly-learn.sh').match(/^DENY=\([\s\S]*?\)$/m)[0];
  const denied = execFileSync('bash', ['-c', `${defs}; printf '%s\\n' "\${DENY[@]}"`], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  const servers = new Set(
    JSON.parse(read('settings.json')).permissions.allow
      .filter((rule) => rule.startsWith('mcp__'))
      .map((rule) => rule.split('__').slice(0, 2).join('__')),
  );
  const required = ['Edit', 'Write', 'NotebookEdit', 'Agent', 'Bash', 'Skill', 'SendMessage', ...servers];
  assert.ok(servers.size > 0, 'no mcp__ servers found in settings.json permissions.allow');
  assert.deepEqual(required.filter((name) => !denied.includes(name)), [], 'add the missing names to DENY in automation/weekly-learn.sh');
});

test('block-dangerous-git.sh: every command family it guards has its own if-gate', () => {
  const families = [
    ['git', /git (push|commit|add)/],
    ['gh', /GH_PR='\\bgh\(/],
    ['cp', /\\bcp\\b[^\n]*node_modules/],
    ['rm', /\\brm\\b[^\n]*package-lock/],
  ];
  const script = read('hooks/block-dangerous-git.sh');
  const gates = JSON.parse(read('settings.json')).hooks.PreToolUse
    .flatMap((entry) => entry.hooks)
    .filter((hook) => hook.command.endsWith('hooks/block-dangerous-git.sh'))
    .map((hook) => hook.if);
  for (const [family, guard] of families) {
    assert.match(script, guard, `script no longer guards ${family}; drop it from this list`);
    assert.ok(gates.includes(`Bash(${family}:*)`), `no Bash(${family}:*) if-gate: the ${family} guard never runs`);
  }
});

test('plugin-curation.md: every enabledPlugins key has exactly one row in the table matching its value', () => {
  const enabled = JSON.parse(read('settings.json')).enabledPlugins;
  const doc = read('plugin-curation.md');
  const table = (heading) => {
    const section = doc.split(/\n(?=## )/).find((s) => s.startsWith(heading));
    return [...section.matchAll(/^\| `([^`]+@[^`]+)` \|/gm)].map((m) => m[1]);
  };
  const rows = [
    ...table('## Always-on core').map((key) => [key, true]),
    ...table('## Tombstones').map((key) => [key, false]),
  ];
  const documented = rows.map(([key]) => key);
  const problems = [
    ...documented.filter((key, i) => documented.indexOf(key) !== i).map((key) => `${key}: more than one row`),
    ...rows.filter(([key, value]) => enabled[key] !== value).map(([key, value]) => `${key}: doc says ${value}, settings says ${enabled[key]}`),
    ...Object.keys(enabled).filter((key) => !documented.includes(key)).map((key) => `${key}: no row`),
  ];
  assert.deepEqual(problems, []);
});

test.describe('always-load budget', () => {
  const baseline = JSON.parse(read('tests/budget-baseline.json'));
  for (const [doc, ceiling] of Object.entries(baseline)) {
    test(`${doc} ≤ ${ceiling} words`, () => {
      const count = words(read(doc));
      assert.ok(count <= ceiling, `${doc} is ${count} words, ceiling ${ceiling}; trim or raise the baseline deliberately`);
    });
  }
});

test('one tier owns a rule: no sentence repeated across rule docs', () => {
  const docs = RULE_DOCS.filter((d) => d !== 'persona-core.md');
  const seen = new Map();
  const dupes = [];
  for (const doc of docs) {
    for (const raw of read(doc).split(/(?<=[.!?])\s+|\n/)) {
      const sentence = raw.replace(/[*`_>-]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (words(sentence) < 10) continue;
      const owner = seen.get(sentence);
      if (owner && owner !== doc) dupes.push(`${owner} + ${doc}: "${sentence.slice(0, 80)}"`);
      else seen.set(sentence, doc);
    }
  }
  assert.deepEqual(dupes, []);
});
