# Hook JSON on stdin (it may also carry review_base, the sha before a builder step, review_scope=report for a REPORT and review_harden=typed when the prompt names harden, all set by done-claim-gate.sh), <review-joins> line out. done-claim-gate.sh parses verb=, lenses=, required= (matched as `code-added=<n> required=`) and owed-files= — keep those keys. first-run= (after required= and effort=) lists the required members that have never finished a run; enforce-subagent-model.sh reads it.
# required= is the only clearing path: a write to a code file outside TEST_FILE_ANY, in the session's repo or any other git repo, is cleared for a member by a finished, non-errored main-thread run of that member started after the write and shown the file; every run up to this call counts. code-reviewer is owed at 20+ uncleared lines, silent-failure-hunter and type-design-analyzer at 20+ when their own uncleared web text holds their signal, and those two plus placement-analyzer, adversarial-reviewer and security-review when the 20+ reach 200 or a path is high-risk (on a REPORT, security-review only for a high-risk path). pr-test-analyzer is owed at 20+ lines of TS, JS or Vue in a repo whose package.json has a test script. reuse-analyzer and comment-analyzer are owed at 20+ on their own signal alone, never by size. The trim members are owed at 20+ lines too: delete-list and simplify always, modern-ts-analyzer at 20+ web lines, shortcut-debt when the uncleared web text holds a `shortcut:` marker; once one of the first three has cleared 20 lines it is owed again only at 50 lines written after its last run. security-review, delete-list, simplify and shortcut-debt run as main-thread Skill calls, the rest as agents; simplify counts as run only once four general-purpose agents started after its Skill call have finished. review_scope=report lists only the members the Big rule owes. owed-files= names each owed member's uncleared files, as `member,member:file,file` entries joined by `;`.
import functools
import glob
import json
import locale
import os
import re
import shutil
import subprocess
import sys
import urllib.parse

try:
    locale.setlocale(locale.LC_ALL, '')
except locale.Error:
    pass
UTF8_LOCALE = locale.nl_langinfo(locale.CODESET) == 'UTF-8'


def rx(pattern, flags=0):
    return re.compile(pattern, flags if UTF8_LOCALE else flags | re.ASCII)


# Stated forms only: a bare level word also reads "high-risk", "low priority", "--max-findings".
EFFORT_STATED = rx(r'\beffort[ =:]+(low|medium|x?high|max)\b|\b(low|medium|x?high|max)[ -]effort\b|\b(review|battery|harden|trim|audit|verify) (low|medium|x?high|max)([\s.,;:!?]|$)', re.I)
EFFORT_LEVEL = rx(r'low|medium|x?high|max', re.I)
PR_ASK = rx(r'\b(check|review)(ing)? (out |over )?(the |my |this |that |a )?(PR|pull request)s?\b|github\.com/[^ ]+/pull/[0-9]+', re.I)
PR_URL = rx(r'https://github\.com/\S+/pull/[0-9]+')
PR_NUMBER = rx(r'\b(?:PR|pull request) ?#?([0-9]+)', re.I)
DIFF_HEADER = rx(r'^diff --git a/.* b/(.*)$')
WEB_FILE = rx(r'\.(ts|tsx|js|jsx|mjs|cjs|vue)$')
TEST_PATH = rx(r'\.(test|spec)\.|__tests__/|^tests/')
SOURCE_FILE = rx(r'\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|swift|kt|kts|dart)$')
NOT_RISK_SOURCE = rx(r'\.(test|spec)\.|__tests__/|(^|/)tests?/|(^|/)mocks/|__mocks__/')
REACT_FILE = rx(r'\.(tsx|jsx)$|/use-[a-z0-9-]+\.ts$')
STYLE_FILE = rx(r'\.(css|scss|less|sass)$')
STYLE_TEXT = rx(r'className=|[\s:]class=|[\s:]style=|@apply|css`|\ssx=')
TESTABLE_FILE = rx(r'\.(ts|tsx|js|jsx|vue)$')
TEST_FILE_ANY = rx(r'\.(test|spec)\.|__tests__/|(^|/)tests?/')
CAMEL_JOIN = re.compile(r'([a-z0-9])([A-Z])')
TOKENS_DIR = re.compile(r'(^|/)tokens/')
RISK = re.compile(r'(^|[^a-z0-9])(o?auth|authentic[a-z]*|authori[sz][a-z]*|session|tokens?|(re)?payments?|checkout|orders?|wallet)([^a-z0-9]|$)')
RISK_EXEMPT = re.compile(r'design-tokens|tokens?\.(css|scss|less)$')
NUMSTAT_ADDED = re.compile(r'[ \t]*([0-9]+)(?:[ \t]|$)')
# The comment-only patterns come from awk, which matches bytes here whatever the locale.
BLANK = re.compile(r'^\s*$', re.ASCII)
LEADING_SPACE = re.compile(r'^\s+', re.ASCII)
JSX_CLOSE = re.compile(r'^\}\s*$', re.ASCII)
CLOSING_COMMENT = re.compile(r'\*/\}?\s*$', re.ASCII)
DIRECTIVE_COMMENT = re.compile(r'eslint-|oxlint-|@ts-|@type|@vitest-|<reference|prettier-ignore|istanbul|webpackChunkName|@vite-ignore|__PURE__')
SILENT_FAILURE = rx(r'catch\s*[({]|\.catch\(|\?\?|\|\|\s*(null|undefined|\[\]|\{\}|0|false)(\W|$)')
TYPE_DECLARATION = rx(r'^\s*(export\s+)?(declare\s+)?(type|interface|enum|(abstract\s+)?class)\s+[A-Z]')
COMMENT_LINE = rx(r'^\s*(//|/\*|\*)')
# Matched a line at a time and never parses a parameter list: a `function` keyword, or a `const` whose value opens with `(`, `<` or a name and reaches `=>` on that line. A wrapped list counts by its opener (`= ({`, `= ([`, `= async (`, `= <T>(`) or by the line closing it (`) => {`); a bare `= (` at line end also opens a wrapped expression or JSX, so it is left to the closing line.
CONST_VALUE = r'^\s*(export\s+)?const\s+[A-Za-z_$][\w$]*\s*(:[^=]+)?=\s*'
NEW_SYMBOL = rx(r'^\s*(export\s+)?(default\s+)?(async\s+)?function\b|' + CONST_VALUE + r'((async\s+)?function\b|(async\b\s*)?([(<].*=>|[A-Za-z_$][\w$]*\s*=>|\(\s*[{\[]\s*$|<.*>\s*\(\s*$)|async\s*\(\s*$)|^\s*\)\s*(:[^=]+)?=>')
LEGACY_SYNTAX = rx(r'(^|[^.\w$])var\s|\.indexOf\([^)]*\)\s*[!=<>]=*\s*-1|Object\.assign\(\s*\{\}|\.apply\(\s*(this|null)|\.substr\(|(^|[^.\w$])require\(')
# Content signals read non-test web code only: Swift/Kotlin `var` and test-fixture strings trip the patterns.
CODE_PATHSPEC = ['*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs', '*.vue', ':!*.test.*', ':!*.spec.*', ':!**/__tests__/**', ':!tests/**']
BIG_MEMBERS = ('silent-failure-hunter', 'type-design-analyzer', 'placement-analyzer', 'adversarial-reviewer', 'security-review')
SIGNAL_MEMBERS = ('reuse-analyzer', 'comment-analyzer')
TRIM_MEMBERS = ('delete-list', 'simplify', 'modern-ts-analyzer', 'shortcut-debt')
RERUN_FLOOR_MEMBERS = ('delete-list', 'simplify', 'modern-ts-analyzer')
OWED_MEMBERS = ('code-reviewer',) + BIG_MEMBERS + SIGNAL_MEMBERS + TRIM_MEMBERS + ('pr-test-analyzer',)
SKILL_MEMBERS = ('security-review', 'delete-list', 'simplify', 'shortcut-debt')
# Members that count only their own kind of file: legacy-idiom review reads web code, test coverage reads files a spec can cover.
MEMBER_FILES = {'modern-ts-analyzer': WEB_FILE, 'pr-test-analyzer': TESTABLE_FILE}
SIMPLIFY_AGENTS = 4


def run(program, *args):
    try:
        done = subprocess.run((program,) + args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError:
        return '', False
    if done.returncode != 0:
        return '', False
    return done.stdout.decode('utf-8', 'surrogateescape'), True


def chomp(text):
    return text.rstrip('\n')


def sort_unique(lines):
    # strcoll, not strxfrm: macOS strxfrm raises on U+00C5 and U+212B.
    return sorted(set(lines), key=functools.cmp_to_key(lambda a, b: locale.strcoll(a, b) or (a > b) - (a < b)))


def read_payload():
    text = sys.stdin.buffer.read().decode('utf-8', 'replace').lstrip('﻿').lstrip(' \t\n\r')
    try:
        payload, _ = json.JSONDecoder().raw_decode(text)
    except ValueError:
        return {}
    return payload if isinstance(payload, dict) else {}


def field(payload, *keys):
    value = payload
    for key in keys:
        value = value.get(key) if isinstance(value, dict) else None
    return chomp(value) if isinstance(value, str) else ''


def effort_level(prompt):
    for line in prompt.split('\n'):
        stated = EFFORT_STATED.search(line)
        if stated:
            level = EFFORT_LEVEL.search(stated.group()).group().lower()
            return 'high' if level in ('xhigh', 'max') else level
    return ''


def result_text(result):
    if isinstance(result, list):
        result = '\n'.join(item['text'] for item in result if isinstance(item, dict) and isinstance(item.get('text'), str))
    return result if isinstance(result, str) else ''


def pr_target(prompt_lines):
    for line in prompt_lines:
        url = PR_URL.search(line)
        if url:
            return url.group()
    for line in prompt_lines:
        number = PR_NUMBER.search(line)
        if number:
            return number.group(1)
    return ''


def scan_transcript(top, main):
    top = os.path.realpath(top) if top else None
    # Default macOS volumes ignore case; elsewhere two spellings differing in case are two paths.
    fold = str.lower if sys.platform == 'darwin' else str
    NEEDLE = re.compile(rb'"name":"(?:Write|Edit|MultiEdit|Agent|Task|Skill)"|"is_error":true')
    RESULT_ID = re.compile(rb'"tool_use_id":"([^"]+)"')
    NOTICE = re.compile(r'<tool-use-id>([^<]+)</tool-use-id>.*?<status>([a-z]+)</status>', re.S)
    BACKGROUND_NOTE = 'Async agent launched successfully'
    # Twin of `agent_id` in done-claim-gate.sh, narrowed to a filename-safe id.
    AGENT_ID = re.compile(r'agentId: ([A-Za-z0-9_-]+)')
    # Twin of `code` in done-claim-gate.sh.
    CODE = re.compile(r'\.(jsx?|tsx?|mjs|cjs|vue|svelte|css|scss|html|swift|kt|dart|sh|py)\b')
    WORKTREE_PREFIX = re.compile(r'^\.claude/worktrees/[^/]+/')
    agent_dir = os.path.splitext(main)[0] + '/subagents'
    subagents = glob.escape(agent_dir)
    agent_members = tuple(member for member in OWED_MEMBERS if member not in SKILL_MEMBERS)

    def member_of(name, inp):
        by_skill = name == 'Skill'
        kind = ((inp.get('skill') if by_skill else inp.get('subagent_type')) or '').rsplit(':', 1)[-1]
        return kind if name in ('Agent', 'Task', 'Skill') and kind in (SKILL_MEMBERS if by_skill else agent_members) else ''

    # The agents a /simplify run fans out to, tracked like members so their results and notices are found by call id.
    def general_agent(name, inp):
        return name in ('Agent', 'Task') and inp.get('subagent_type') == 'general-purpose'

    since = ''
    calls = []
    failed = set()
    agent_ids = {}
    # A reviewer's result and a background run's notification carry no NEEDLE marker, so they are found by call id.
    reviewers = set()
    answered = set()
    background = set()
    completed = set()
    # A failed or stopped background run resumed through SendMessage reports `completed` under the SendMessage's call id.
    resumed = {}

    def answers_reviewer(raw):
        return bool(reviewers) and b'"tool_result"' in raw and any(call_id.decode() in reviewers for call_id in RESULT_ID.findall(raw))

    for path in [main] + sorted(glob.glob(subagents + '/agent-*.jsonl')):
        is_main = path == main
        try:
            f = open(path, 'rb')
        except OSError:
            continue
        with f:
            for raw in f:
                hit = NEEDLE.search(raw) or (is_main and (b'agentId: ' in raw or b'<task-notification>' in raw or b'"name":"SendMessage"' in raw or answers_reviewer(raw)))
                if not (hit or (is_main and not since)):
                    continue
                try:
                    rec = json.loads(raw)
                except ValueError:
                    continue
                if is_main and not since:
                    since = rec.get('timestamp') or ''
                content = (rec.get('message') or {}).get('content')
                if is_main:
                    attachment = rec.get('attachment')
                    notice = content if isinstance(content, str) else attachment.get('prompt') if isinstance(attachment, dict) else None
                    if isinstance(notice, str) and notice.lstrip().startswith('<task-notification>'):
                        notified = NOTICE.search(notice)
                        if notified and notified.group(2) == 'completed':
                            completed.add(resumed.get(notified.group(1), notified.group(1)))
                        continue
                if not (hit and isinstance(content, list)):
                    continue
                for block in content:
                    if not isinstance(block, dict):
                        continue
                    if rec.get('type') == 'user' and block.get('type') == 'tool_result':
                        call_id = block.get('tool_use_id')
                        if block.get('is_error'):
                            failed.add(call_id)
                        elif is_main:
                            text = result_text(block.get('content'))
                            found = AGENT_ID.findall(text)
                            if found and isinstance(call_id, str):
                                agent_ids[call_id] = found[-1]
                            if call_id in reviewers:
                                answered.add(call_id)
                                if BACKGROUND_NOTE in text:
                                    background.add(call_id)
                    elif rec.get('type') == 'assistant' and block.get('type') == 'tool_use':
                        name, inp = block.get('name'), block.get('input') or {}
                        calls.append((rec.get('timestamp') or '', name, inp, block.get('id'), is_main))
                        if is_main and (member_of(name, inp) or general_agent(name, inp)):
                            reviewers.add(block.get('id'))
                            if inp.get('run_in_background') is True:
                                background.add(block.get('id'))
                        if is_main and block.get('name') == 'SendMessage':
                            origin = next((original for original, agent_id in agent_ids.items() if original in reviewers and agent_id == (block.get('input') or {}).get('to')), None)
                            if origin:
                                resumed[block.get('id')] = origin
    def finished(call_id):
        return call_id in answered and call_id not in failed and (call_id not in background or call_id in completed)

    runs = {member: [] for member in OWED_MEMBERS}
    workers = [ts for ts, name, inp, call_id, is_main in calls if is_main and general_agent(name, inp) and finished(call_id)]
    for ts, name, inp, call_id, is_main in calls:
        member = member_of(name, inp) if is_main else ''
        if member and finished(call_id):
            if member == 'simplify' and sum(1 for started in workers if started >= ts) < SIMPLIFY_AGENTS:
                continue
            runs[member].append((ts, call_id))

    # What the reviewer was shown: its own replies and tool results. The brief, its copies in api-request-blob
    # and the harness attachments (injected docs, git status) are not.
    @functools.cache
    def reviewer_text(agent_id):
        shown = []
        try:
            with open('%s/agent-%s.jsonl' % (agent_dir, agent_id), 'rb') as f:
                for raw in f:
                    if not (b'"type":"assistant"' in raw or (b'"type":"user"' in raw and b'"tool_result"' in raw)):
                        continue
                    try:
                        rec = json.loads(raw)
                    except ValueError:
                        continue
                    content = (rec.get('message') or {}).get('content')
                    if rec.get('type') == 'assistant':
                        shown.append(json.dumps(content, ensure_ascii=False))
                    elif rec.get('type') == 'user' and isinstance(content, list):
                        shown += [result_text(block.get('content')) for block in content if isinstance(block, dict) and block.get('type') == 'tool_result']
        except OSError:
            return None
        return '\n'.join(shown).encode('utf-8', 'replace')

    # A run with no linked or readable transcript clears as before; a change in the wording of the
    # result's `agentId:` line would silently turn this check off.
    @functools.cache
    def clears_file(call_id, repo, rel, spelled):
        agent_id = agent_ids.get(call_id)
        text = reviewer_text(agent_id) if agent_id else None
        # A file written inside a worktree is keyed `.claude/worktrees/<name>/src/…` once the session
        # leaves it, while its reviewer names it `src/…`; match on the path inside its own checkout.
        own = WORKTREE_PREFIX.sub('', rel)
        if text is None or not os.path.exists(repo + '/' + rel):
            return True
        # Sibling repos share inside paths (`src/index.ts`), so a file outside the session repo also needs its repo named, in a full path or a `git -C` / `cd` target.
        # shortcut: a session-repo file is matched by its inside path alone, so a reviewer shown that inside path in another repo clears it too; upgrade = match whole path tokens once such a missed review is seen.
        def shown(part):
            return part.encode('utf-8', 'surrogateescape') in text

        return shown(own) and (repo == top or shown(repo) or shown(spelled))

    def cleared(ts, repo, rel, spelled, member_points):
        return any(ts <= point_ts and clears_file(call_id, repo, rel, spelled) for point_ts, call_id in member_points)

    # A write outside the session's repo is owed in the repo that holds it; one outside every repo (scratch, /tmp) is never owed.
    @functools.cache
    def repo_holding(directory):
        if os.path.exists(directory + '/.git'):
            return directory
        parent = os.path.dirname(directory)
        return repo_holding(parent) if parent != directory else None

    edited = {}
    reviewed = dict.fromkeys(OWED_MEMBERS, 0)
    unseen = set()
    last_run = {member: max((point_ts for point_ts, _ in points), default='') for member, points in runs.items()}
    lines = {member: {} for member in OWED_MEMBERS}
    texts = {member: {} for member in OWED_MEMBERS}
    # The impeccable join reads every commit since the session began, so one styled edit would owe an
    # audit on every later claim; once an audit has run, only styling written after it owes another.
    audits = [ts for ts, name, inp, call_id, is_main in calls if is_main and name == 'Skill' and (inp.get('skill') or '').rsplit(':', 1)[-1] == 'impeccable' and call_id not in failed]
    restyled = None if not audits else False
    for ts, name, inp, call_id, is_main in calls:
        file_path = inp.get('file_path')
        if name not in ('Write', 'Edit', 'MultiEdit') or not file_path:
            continue
        path = os.path.realpath(file_path)
        if top and fold(path[:len(top) + 1]) == fold(top + '/'):
            path = top + path[len(top):]
        edited[path] = None
        in_session_repo = bool(top) and path.startswith(top + '/')
        repo = top if in_session_repo else repo_holding(os.path.dirname(path))
        if call_id in failed or not repo:
            continue
        rel = path[len(repo) + 1:]
        # A reviewer names the repo as the write spelled it, which a symlink makes differ from the resolved path (`/tmp/x` for `/private/tmp/x`).
        spelled = file_path[:-len(rel) - 1] if file_path.endswith('/' + rel) else repo
        new = [inp.get('content'), inp.get('new_string')] + [e.get('new_string') for e in inp.get('edits') or []]
        new = [s for s in new if isinstance(s, str)]
        # The impeccable join reads the session repo's diff, so styling written elsewhere does not reopen it.
        if in_session_repo and audits and ts > audits[-1] and not TEST_FILE_ANY.search(rel) and (STYLE_FILE.search(rel) or any(STYLE_TEXT.search(s) for s in new)):
            restyled = True
        if not CODE.search(rel):
            continue
        written = sum(len(s.splitlines()) for s in new)
        if written and not TEST_FILE_ANY.search(rel):
            for member in OWED_MEMBERS:
                if member in MEMBER_FILES and not MEMBER_FILES[member].search(rel):
                    continue
                if cleared(ts, repo, rel, spelled, runs[member]):
                    # A file gone from disk clears unchecked, so it is no proof the member reviewed anything.
                    reviewed[member] += written if os.path.exists(repo + '/' + rel) else 0
                    continue
                if ts <= last_run[member]:
                    unseen.add(member)
                lines[member][(repo, rel)] = lines[member].get((repo, rel), 0) + written
                if WEB_FILE.search(rel):
                    texts[member].setdefault((repo, rel), []).extend(new)
    # Rerun floor: a round applying review findings would otherwise re-owe the whole fan-out. It holds only for a member whose runs cleared 20 lines (a run over one line, or over none, excuses nothing) and whose uncleared lines were all written after its last run (a file it was never shown keeps the 20-line floor).
    for member in RERUN_FLOOR_MEMBERS:
        if reviewed[member] >= 20 and member not in unseen and sum(lines[member].values()) < 50:
            lines[member], texts[member] = {}, {}
    return str(since), '\n'.join(edited), lines, texts, restyled, {member for member, points in runs.items() if points}


def log_since(since, flags, pathspec):
    if not since:
        return ''
    return run('git', 'log', *flags, '--pretty=format:', '--since=' + since, '--', *pathspec)[0]


def untracked_files(pathspec):
    listing = run('git', 'ls-files', '--others', '--exclude-standard', '-z', '--', *pathspec)[0]
    return [path for path in listing.split('\0') if path]


def read_bytes(path):
    try:
        with open(path, 'rb') as f:
            return f.read()
    except OSError:
        return b''


def count_newlines(path):
    try:
        with open(path, 'rb') as f:
            return sum(chunk.count(b'\n') for chunk in iter(lambda: f.read(1 << 20), b''))
    except OSError:
        return 0


def has_test_script(top):
    try:
        package = json.loads(read_bytes(top + '/package.json').decode('utf-8', 'replace'))
    except ValueError:
        return False
    scripts = package.get('scripts') if isinstance(package, dict) else None
    test = scripts.get('test') if isinstance(scripts, dict) else None
    return isinstance(test, str) and test != '' and 'no test specified' not in test


# Repo-agnostic on purpose; this runs in every repo. Whole-word match after a camelCase split —
# bare substrings flag author/, recorder.ts and design tokens, silently upgrading review to harden.
# Risk reads source paths only: docs, manifests, specs and mocks never carry it, and a tokens/ directory is no credential.
def high_risk(files):
    risky = []
    for path in files:
        if not SOURCE_FILE.search(path) or NOT_RISK_SOURCE.search(path):
            continue
        folded = TOKENS_DIR.sub('/', CAMEL_JOIN.sub(r'\1-\2', path)).lower()
        if RISK.search(folded) and not RISK_EXEMPT.search(folded):
            risky.append(path)
    return ''.join(path + ' ' for path in risky[:5])


# Member paths are keyed (repo, path inside it); risk reads the inside path, so a repo named `auth-service` flags nothing by its name.
def risky_paths(member_paths):
    return high_risk([rel for _, rel in member_paths])


def big_owed(member_paths):
    member_lines = sum(member_paths.values())
    return member_lines >= 20 and (member_lines >= 200 or risky_paths(member_paths))


def member_owed(member, paths, text, report_scope, harden_asked):
    # A typed harden owes both members over any uncleared line, whatever the size or risk.
    if harden_asked and member in ('adversarial-reviewer', 'security-review'):
        return bool(paths)
    if sum(paths.values()) < 20:
        return False
    if member in ('code-reviewer', 'delete-list', 'simplify', 'modern-ts-analyzer'):
        return not report_scope
    if member == 'shortcut-debt':
        return not report_scope and 'shortcut:' in text
    # A builder REPORT keeps it to a high-risk path; the done claim over 200 lines owes it whatever the path.
    if member == 'security-review':
        return bool(risky_paths(paths)) if report_scope else big_owed(paths)
    # Only a repo whose package.json has a test script: a missing-tests nag where no suite runs is noise.
    if member == 'pr-test-analyzer':
        return not report_scope and any(has_test_script(repo) for repo in {repo for repo, _ in paths})
    signalled = not report_scope and member in signals(text)
    return signalled if member in SIGNAL_MEMBERS else big_owed(paths) or signalled


def owed_summary(member_lines, member_texts, report_scope, session_repo, harden_asked):
    # A member's signal is read from the text of the files it still owes, so a file dropped from its lines takes its text along.
    def owed_text(member):
        written = member_texts.get(member, {})
        return '\n'.join(text for key in member_lines.get(member, {}) for text in written.get(key, []))

    owed = [member for member in OWED_MEMBERS if member_owed(member, member_lines.get(member, {}), owed_text(member), report_scope, harden_asked)]
    # Members that owe the same files share one entry: a full path per member would push the routing hook's output past the 10,000 characters a hook may print.
    members_by_files = {}
    for member in owed:
        # A file in the session repo is named by its path there, any other by its full path.
        named = [(rel if repo == session_repo else repo + '/' + rel, count) for (repo, rel), count in member_lines[member].items()]
        ranked = sorted(named, key=lambda item: (-item[1], item[0]))
        listed = [urllib.parse.quote(path, safe='/', errors='surrogateescape') for path, _ in ranked[:5]]
        if len(ranked) > 5:
            listed.append('+%d' % (len(ranked) - 5))
        members_by_files.setdefault(','.join(listed), []).append(member)
    entries = ['%s:%s' % (','.join(members), files) for files, members in members_by_files.items()]
    return ','.join(owed) or 'none', entries


def signals(text):
    lines = text.split('\n')
    found = []
    if any(SILENT_FAILURE.search(line) for line in lines):
        found.append('silent-failure-hunter')
    if any(TYPE_DECLARATION.search(line) for line in lines):
        found.append('type-design-analyzer')
    if sum(1 for line in lines if COMMENT_LINE.search(line)) >= 3:
        found.append('comment-analyzer')
    if any(LEGACY_SYNTAX.search(line) for line in lines):
        found.append('modern-ts-analyzer')
    if any(NEW_SYMBOL.search(line) for line in lines):
        found.append('reuse-analyzer')
    return found


# Comment-only exit: lines are judged alone, never by block state. Directive comments (lint, ts, build hints) change tool output, so they count as code.
def comment_only(diff_text):
    changed = 0
    code = 0
    for line in diff_text.split('\n'):
        if line[:1] not in ('+', '-') or line.startswith(('+++ ', '--- ')):
            continue
        text = line[1:]
        changed += 1
        if DIRECTIVE_COMMENT.search(text):
            code += 1
            continue
        if BLANK.search(text):
            continue
        text = LEADING_SPACE.sub('', text)
        if text.startswith('//'):
            continue
        if text.startswith('/*') or text.startswith('{/*'):
            jsx = text.startswith('{')
            rest = text[3 if jsx else 2:]
            end = rest.find('*/')
            if end < 0:
                continue
            after = rest[end + 2:]
            if BLANK.search(after) or (jsx and JSX_CLOSE.search(after)):
                continue
            code += 1
            continue
        if '/*' not in text and '=' not in text and '(' not in text and CLOSING_COMMENT.search(text):
            continue
        code += 1
    return changed > 0 and code == 0


def classify(payload):
    transcript = field(payload, 'transcript_path')
    edited = ''
    prompt = field(payload, 'prompt')
    base = field(payload, 'review_base')
    report_scope = field(payload, 'review_scope') == 'report'
    harden_asked = field(payload, 'review_harden') == 'typed'
    effort = effort_level(prompt)
    no_scope = '<review-joins effort=%s>' % effort if effort else None

    # A named PR replaces session scope: a colleague's PR has no edits here and a clean tree.
    pr = ''
    pr_diff = ''
    prompt_lines = prompt.split('\n')
    if any(PR_ASK.search(line) for line in prompt_lines) and shutil.which('gh'):
        pr = pr_target(prompt_lines)
        pr_diff = chomp(run('gh', 'pr', 'diff', *([pr] if pr else []))[0])

    top = None
    session_repo = None
    ref = 'HEAD'
    base_window = False
    since = ''
    member_lines = {}
    member_texts = {}
    restyled = None
    scoped = ''
    untracked = ''
    scope = []
    scope_code = []
    scanned_ok = False
    required = 'none'
    entries = []
    code_added = 0
    ran = set()

    # The keys both output forms end with; read at print time, since the comment-only branch recomputes required.
    def closing_keys():
        fresh = [] if required in (None, 'none') else [member for member in required.split(',') if member not in ran]
        return '%s%s%s' % (' effort=%s' % effort if effort else '', ' first-run=%s' % ','.join(fresh) if fresh else '', ' owed-files=%s' % ';'.join(entries) if entries else '')

    # No git scope, but a scanned transcript still owes its reviews.
    def without_scope():
        if not scanned_ok:
            return no_scope
        return '<review-joins code-added=%d required=%s%s>' % (code_added, required, closing_keys())

    if pr_diff:
        names = []
        for line in pr_diff.split('\n'):
            header = DIFF_HEADER.match(line)
            if header:
                names.append(header.group(1))
        files = chomp('\n'.join(sort_unique(names)))
    else:
        if run('git', 'rev-parse', '--is-inside-work-tree')[1]:
            top = chomp(run('git', 'rev-parse', '--show-toplevel')[0])
        session_repo = os.path.realpath(top) if top else None
        if transcript and os.access(transcript, os.R_OK):
            try:
                since, scanned, member_lines, member_texts, restyled, ran = scan_transcript(top, transcript)
                scanned_ok = True
            except Exception as error:
                print('review-classify scan failed: %r' % error, file=sys.stderr)
                since, scanned, member_lines, member_texts, restyled, ran = '', '', {}, {}, None, set()
                required = None
            edited = chomp(scanned)
        if required is not None:
            required, entries = owed_summary(member_lines, member_texts, report_scope, session_repo, harden_asked)
            code_added = sum(member_lines.get('code-reviewer', {}).values())
        # A session started outside any repo has no diff to read, but its writes into a repo still owe their reviews.
        if top is None:
            return without_scope()
        # Steps amend into one commit, so --since cannot isolate a step, and the step window outranks session edits.
        if base and run('git', 'cat-file', '-e', base + '^{commit}')[1]:
            ref = base
            base_window = True
            since = ''
            edited = ''
        # The dirty tree often carries another task's in-flight work; it is scope only when this session edited nothing here.
        prefix = top + '/'
        scoped = chomp('\n'.join(sort_unique([line[len(prefix):] for line in edited.split('\n') if line.startswith(prefix)])))
        # Pathspecs for the git reads below. An empty pathspec means the whole tree, so a scoped run with no
        # code files must skip the content read rather than pass an empty list.
        if scoped:
            try:
                os.chdir(top or '.')
            except OSError:
                return without_scope()
            files = scoped
            scope = scoped.split('\n')
            scope_code = [path for path in scope if path and WEB_FILE.search(path) and not TEST_PATH.search(path)]
        else:
            committed = chomp(run('git', 'log', '--name-only', '--pretty=format:', '--since=' + since)[0]) if since else ''
            names = committed.split('\n') + run('git', 'diff', '--name-only', ref)[0].split('\n') + run('git', 'ls-files', '--others', '--exclude-standard')[0].split('\n')
            files = '\n'.join(sort_unique([name for name in names if name]))
        untracked = run('git', 'ls-files', '--others', '--exclude-standard', '--', *scope)[0]
    if not files:
        return without_scope()
    file_lines = files.split('\n')

    react = 'yes' if any(REACT_FILE.search(line) for line in file_lines) else 'no'
    risk = high_risk(file_lines)

    # Bulk = over-engineering risk: added lines across committed-this-session + dirty + untracked, new files likewise.
    if pr_diff:
        diff_lines = pr_diff.split('\n')
        added = sum(1 for line in diff_lines if line.startswith('+') and not line.startswith(('+++ b/', '+++ /dev/null')))
        new_files = sum(1 for line in diff_lines if line.startswith('new file mode'))
    else:
        numstat = log_since(since, ['--numstat'], scope) + run('git', 'diff', '--numstat', ref, '--', *scope)[0]
        counted = [NUMSTAT_ADDED.match(line) for line in numstat.split('\n')]
        added = sum(int(found.group(1)) for found in counted if found)
        for path in untracked_files(scope):
            if path.split()[:1] != ['total']:
                added += count_newlines(path)
        new_names = log_since(since, ['--diff-filter=A', '--name-only'], scope) + run('git', 'diff', '--diff-filter=A', '--name-only', ref, '--', *scope)[0] + untracked
        new_files = len(set(name for name in new_names.split('\n') if name))

    verb = 'review'
    lenses = ['reuse-analyzer', 'placement-analyzer']
    if react == 'yes':
        lenses.append('react-best-practices')
    if risk:
        verb = 'harden'
        lenses += ['adversarial-reviewer', 'security-review']
    bulk = 'yes' if added >= 200 or new_files >= 3 else 'no'
    if bulk == 'yes':
        lenses.append('delete-list')

    def lens(member):
        if member not in lenses:
            lenses.append(member)

    if risk and bulk == 'yes':
        lens('code-reviewer')

    if pr_diff:
        added_lines = []
        keep = False
        for line in pr_diff.split('\n'):
            if line.startswith('diff --git '):
                name = re.sub(r'^b/', '', re.findall(r'[^ \t]+', line)[-1])
                keep = bool(WEB_FILE.search(name)) and not TEST_PATH.search(name)
            elif keep and line.startswith('+') and not line.startswith('+++ '):
                added_lines.append(line[1:])
        added_text = chomp('\n'.join(added_lines))
    elif not scope_code and scoped:
        added_text = ''
    else:
        code_spec = scope_code or CODE_PATHSPEC
        patch = log_since(since, ['-p'], code_spec) + run('git', 'diff', ref, '--', *code_spec)[0]
        text = ''.join(line[1:] + '\n' for line in patch.split('\n') if line.startswith('+') and not line.startswith('+++'))
        text += b''.join(read_bytes(path) for path in untracked_files(code_spec)).decode('utf-8', 'replace')
        added_text = chomp(text.replace('\0', ''))
    added_text_lines = added_text.split('\n')

    styled = any(STYLE_FILE.search(line) for line in file_lines) or any(STYLE_TEXT.search(line) for line in added_text_lines)
    if restyled is not None and not pr_diff:
        styled = restyled
    for member in signals(added_text):
        lens(member)
    if styled:
        lens('impeccable')
    package_top = top if top is not None and not scoped else chomp(run('git', 'rev-parse', '--show-toplevel')[0])
    if has_test_script(package_top) and any(TESTABLE_FILE.search(line) for line in file_lines) and not any(TEST_FILE_ANY.search(line) for line in file_lines):
        lens('pr-test-analyzer')

    if pr_diff:
        diff_text = pr_diff
        untracked = ''
    else:
        diff_text = chomp(log_since(since, ['-p'], scope) + run('git', 'diff', ref, '--', *scope)[0])
        untracked = chomp(untracked)
    if not untracked and comment_only(diff_text):
        verb = 'review'
        lenses = ['comment-analyzer']
        # A review_base window can hold earlier uncleared code, so only the session-scope diff clears, and it clears the session repo's lines alone: it says nothing about a write in another repo.
        if not base_window and required is not None:
            elsewhere = {member: {key: count for key, count in paths.items() if key[0] != session_repo} for member, paths in member_lines.items()}
            required, entries = owed_summary(elsewhere, member_texts, report_scope, session_repo, harden_asked)

    return '<review-joins verb=%s lenses=%s react=%s high-risk=%s bulk=%s code-added=%d%s added=%d new-files=%d%s%s>' % (
        verb, ','.join(lenses), react, risk or 'none', bulk, code_added, ' required=%s' % required if required is not None else '', added, new_files,
        ' pr=%s' % (pr or 'current') if pr_diff else '',
        closing_keys())


try:
    joins = classify(read_payload())
    if joins:
        sys.stdout.buffer.write((joins + '\n').encode('utf-8', 'surrogateescape'))
except Exception as error:
    print(repr(error), file=sys.stderr)
