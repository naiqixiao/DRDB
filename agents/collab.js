#!/usr/bin/env node
// Supervisor-side helper for the Claude + pi workflow. See agents/README.md.
// Usage: node agents/collab.js <command> [args]
//   start <role>              Start pi-frontend, pi-backend or pi-reviewer in a new pane if not already running.
//   dispatch <id> [feedback]  Send task <id> (T-###) to the worker named in its "agent" field; optional feedback text is passed through.
//   verify <id>               Diff changes against the dispatch baseline, run the task's checks, and write <id>.verify.md.
//   review <id>               Prompt pi-reviewer (starting it if needed) to review <id> after verify.
//   accept <id>               Mark <id> ACCEPTED, requiring a passing verification.
//   read <role>               Print the last 100 lines of pi-<role>'s recent output.
//   status                    List all tasks with their status, round, worker, and title.
//   stop                      Close only the panes this script opened.
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, '.agents/collab');
const MODEL = process.env.COLLAB_MODEL || 'glimmer-mac/glimmer15';
const THINKING = process.env.COLLAB_THINKING || 'xhigh';
const MAX_ROUNDS = 3;
// Each worker writes only in its own folders, so the two can work at the same time.
const AREAS = { frontend: ['client/'], backend: ['server/', 'MySQL/'] };
const ROLES = [...Object.keys(AREAS), 'reviewer'];
const TIMEOUT_MS = Number(process.env.COLLAB_TIMEOUT_MS || 30 * 60 * 1000);
// Set to drive a separate named herdr session from outside herdr (used for testing).
const SESSION = process.env.COLLAB_HERDR_SESSION;
// Ignored by git, so `git status` alone would miss changes to them.
const IGNORED_DIRS = ['server/__tests__', 'server/test', 'server/tests', 'client/tests'];

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const file = (...parts) => path.join(DIR, ...parts);
const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback);
const writeJson = (p, value) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, `${JSON.stringify(value, null, 2)}\n`);
};

function herdr(...args) {
  if (!SESSION && process.env.HERDR_ENV !== '1') {
    fail('Not inside a herdr pane. Start `herdr`, run `claude` in a pane there, and retry.');
  }
  const result = spawnSync('herdr', [...(SESSION ? ['--session', SESSION] : []), ...args], {
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`herdr ${args.slice(0, 2).join(' ')}: ${result.stderr || result.stdout}`);
  return result.stdout.trim().startsWith('{') ? JSON.parse(result.stdout).result : result.stdout;
}

const agentName = (role) => `pi-${role}`;

function findAgent(role) {
  return herdr('agent', 'list').agents.find((a) => a.name === agentName(role));
}

function start(role) {
  if (!ROLES.includes(role)) fail(`Usage: start ${ROLES.join('|')}`);
  if (findAgent(role)) return console.log(`${agentName(role)} is already running.`);
  const pane = SESSION
    ? herdr('workspace', 'create', '--cwd', ROOT, '--label', agentName(role), '--no-focus').root_pane
    : herdr('pane', 'split', '--current', '--direction', role === 'reviewer' ? 'down' : 'right', '--cwd', ROOT, '--no-focus').pane;
  const tools = role === 'reviewer' ? 'read,write,grep,find,ls' : 'read,bash,edit,write,grep,find,ls';
  const startArgs = [
    'agent', 'start', agentName(role), '--kind', 'pi', '--pane', pane.pane_id, '--timeout', '120000', '--',
    '--model', MODEL, '--thinking', THINKING,
    // No web or MCP tools: lab code and data stay on the local model.
    '--tools', tools, '--no-mcp', '--approve',
    // Pi would otherwise read the git-ignored AGENTS.md and skip CLAUDE.md.
    '--no-context-files',
    '--append-system-prompt', 'CLAUDE.md',
    ...(AREAS[role] ? ['--append-system-prompt', 'agents/roles/worker.md'] : []),
    '--append-system-prompt', `agents/roles/${role}.md`,
    '--extension', 'agents/pi/guard.ts', '--collab-role', role,
  ];
  // A new pane rejects agents until its shell has finished starting.
  for (let attempt = 1; ; attempt += 1) {
    try {
      herdr(...startArgs);
      break;
    } catch (error) {
      if (attempt === 30 || !error.message.includes('agent_pane_busy')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
  writeJson(file('state', `pane-${role}.json`), { pane: pane.pane_id });
  console.log(`${agentName(role)} started in pane ${pane.pane_id} with ${MODEL}.`);
}

function loadTask(id) {
  if (!/^T-\d{3,}$/.test(id || '')) fail('Give a task id such as T-001.');
  const spec = readJson(file('tasks', `${id}.json`)) || fail(`Missing .agents/collab/tasks/${id}.json`);
  for (const key of ['title', 'objective']) if (!spec[key]) fail(`Task ${id} needs "${key}".`);
  for (const key of ['acceptance', 'scope', 'checks']) {
    if (!Array.isArray(spec[key]) || !spec[key].length) fail(`Task ${id} needs a non-empty "${key}" list.`);
  }
  const state = readJson(file('state', `${id}.json`), { status: 'ASSIGNED', round: 0 });
  return { spec, state, save: () => writeJson(file('state', `${id}.json`), state) };
}

// Content hash of every file that differs from HEAD, plus the ignored test folders.
function snapshot() {
  const listed = execFileSync('git', ['status', '--porcelain', '-z', '-uall', '--no-renames'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter(Boolean).map((line) => line.slice(3));
  for (const dir of IGNORED_DIRS) {
    if (!fs.existsSync(path.join(ROOT, dir))) continue;
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) listed.push(path.relative(ROOT, path.join(entry.parentPath, entry.name)));
    }
  }
  return Object.fromEntries(listed.filter((p) => !p.startsWith('.agents/')).map((p) => {
    const full = path.join(ROOT, p);
    return [p, fs.existsSync(full) ? createHash('sha1').update(fs.readFileSync(full)).digest('hex') : 'deleted'];
  }));
}

const inScope = (scope, p) => scope.some((s) => (s.endsWith('/') ? p.startsWith(s) : p === s));

// Files the other worker was allowed to change while this task was open.
function changedByOthers(id, spec, state) {
  const scopes = taskIds().filter((other) => other !== id).map(loadTask)
    .filter((other) => other.spec.agent && other.spec.agent !== spec.agent && other.state.startedAt
      && !(other.state.acceptedAt < state.startedAt))
    .flatMap((other) => other.spec.scope);
  return (p) => !inScope(spec.scope, p) && inScope(scopes, p);
}

function dispatch(id, feedback) {
  const { spec, state, save } = loadTask(id);
  const role = spec.agent;
  if (!Object.hasOwn(AREAS, role || '')) fail(`Task ${id} needs "agent": ${Object.keys(AREAS).join(' or ')}.`);
  const foreign = spec.scope.filter((s) => path.posix.normalize(s) !== s || !AREAS[role].some((area) => s.startsWith(area)));
  if (foreign.length) fail(`${id}: ${foreign.join(', ')} is outside ${AREAS[role].join(' and ')}. Split the task by worker, or change shared files yourself.`);
  if (state.status === 'ACCEPTED') fail(`${id} is already accepted.`);
  if (state.round >= MAX_ROUNDS) fail(`${id} used all ${MAX_ROUNDS} rounds. Take it over or ask the human.`);
  const agent = findAgent(role) || fail(`No ${agentName(role)}. Run: node agents/collab.js start ${role}`);
  if (agent.agent_status === 'working') fail(`${agentName(role)} is busy.`);

  // The baseline is kept across rounds so verify shows everything the task changed.
  if (state.round === 0) {
    writeJson(file('state', `${id}.baseline.json`), snapshot());
    state.startedAt = new Date().toISOString();
  }
  writeJson(file('state', `active-${role}.json`), { task: id, scope: spec.scope });
  const report = `.agents/collab/reports/${id}.md`;
  fs.mkdirSync(file('reports'), { recursive: true });
  fs.rmSync(path.join(ROOT, report), { force: true });
  Object.assign(state, { status: 'WORKING', round: state.round + 1, verified: false });
  save();

  const message = `Task ${id}, round ${state.round}. Specification: .agents/collab/tasks/${id}.json. `
    + `Write your report to ${report}.${feedback ? ` Fix from review: ${feedback}` : ''}`;
  try {
    herdr('agent', 'prompt', agentName(role), message, '--wait', '--timeout', String(TIMEOUT_MS));
  } catch (error) {
    fail(`${error.message}\nThe prompt may still have arrived. Check with: node agents/collab.js read ${role}`);
  }
  const text = fs.existsSync(path.join(ROOT, report)) ? fs.readFileSync(path.join(ROOT, report), 'utf8') : '';
  state.status = text.startsWith('Status: COMPLETED') ? 'REVIEW' : 'BLOCKED';
  save();
  console.log(`${id}: ${state.status}\n${text || `No report was written. Run: node agents/collab.js read ${role}`}`);
}

function verify(id) {
  const { spec, state, save } = loadTask(id);
  const baseline = readJson(file('state', `${id}.baseline.json`)) || fail(`${id} was never dispatched.`);
  const now = snapshot();
  const isOthers = changedByOthers(id, spec, state);
  const all = [...new Set([...Object.keys(baseline), ...Object.keys(now)])]
    .filter((p) => baseline[p] !== now[p]).sort();
  const others = all.filter(isOthers);
  const changed = all.filter((p) => !isOthers(p));
  const outside = changed.filter((p) => !inScope(spec.scope, p));
  const checks = spec.checks.map((command) => {
    const run = spawnSync(command, { cwd: ROOT, shell: true, encoding: 'utf8', timeout: TIMEOUT_MS });
    return { command, code: run.status, output: `${run.stdout}${run.stderr}`.slice(-6000) };
  });
  const passed = changed.length > 0 && !outside.length && checks.every((c) => c.code === 0);
  const diff = changed.length
    ? execFileSync('git', ['diff', 'HEAD', '--', ...changed], { cwd: ROOT, encoding: 'utf8' })
    : '';
  const list = (items) => items.map((p) => `- ${p}`).join('\n') || '- none';
  const result = [
    `# Verification ${id}: ${passed ? 'PASS' : 'FAIL'}`,
    `## Changed by this task\n${list(changed)}`,
    `## Outside scope\n${list(outside)}`,
    ...(others.length ? [`## In the other worker's open task (not checked here)\n${list(others)}`] : []),
    ...checks.map((c) => `## \`${c.command}\` exit ${c.code}\n\`\`\`\n${c.output}\n\`\`\``),
    `## Diff against HEAD (new and ignored files are not in it; read them directly)\n\`\`\`diff\n${diff}\n\`\`\``,
  ].join('\n\n');
  fs.writeFileSync(file('state', `${id}.verify.md`), result);
  state.verified = passed;
  save();
  console.log(result);
  if (!passed) process.exitCode = 1;
}

function review(id) {
  const { state } = loadTask(id);
  if (!fs.existsSync(file('state', `${id}.verify.md`))) fail(`Run verify ${id} first.`);
  const agent = findAgent('reviewer');
  if (agent?.agent_status === 'working') fail('pi-reviewer is busy.');
  if (!agent) start('reviewer');
  writeJson(file('state', 'active-reviewer.json'), { task: id, scope: [] });
  const out = `.agents/collab/reviews/${id}.md`;
  fs.mkdirSync(file('reviews'), { recursive: true });
  fs.rmSync(path.join(ROOT, out), { force: true });
  herdr('agent', 'prompt', agentName('reviewer'),
    `Review task ${id}, round ${state.round}. Specification: .agents/collab/tasks/${id}.json. `
    + `Verification: .agents/collab/state/${id}.verify.md. Write your review to ${out}.`,
    '--wait', '--timeout', String(TIMEOUT_MS));
  console.log(fs.existsSync(path.join(ROOT, out)) ? fs.readFileSync(path.join(ROOT, out), 'utf8') : 'No review was written.');
}

function accept(id) {
  const { state, save } = loadTask(id);
  if (!state.verified) fail(`${id} has no passing verification.`);
  state.status = 'ACCEPTED';
  state.acceptedAt = new Date().toISOString();
  save();
  console.log(`${id}: ACCEPTED`);
}

function taskIds() {
  const dir = file('tasks');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort() : [];
}

function status() {
  const ids = taskIds();
  for (const id of ids) {
    const { spec, state } = loadTask(id);
    console.log(`${id}  ${state.status.padEnd(9)} round ${state.round}  ${(spec.agent || '-').padEnd(8)}  ${spec.title}`);
  }
  if (!ids.length) console.log('No tasks yet.');
}

// Closes only the panes this script opened.
function stop() {
  for (const role of ROLES) {
    const record = file('state', `pane-${role}.json`);
    const agent = findAgent(role);
    if (agent && readJson(record)?.pane === agent.pane_id) {
      herdr('pane', 'close', agent.pane_id);
      console.log(`Closed ${agentName(role)}.`);
    }
    fs.rmSync(record, { force: true });
  }
}

const [command, arg, ...rest] = process.argv.slice(2);
const commands = {
  start: () => start(arg),
  dispatch: () => dispatch(arg, rest.join(' ')),
  verify: () => verify(arg),
  review: () => review(arg),
  accept: () => accept(arg),
  read: () => {
    if (!ROLES.includes(arg)) fail(`Usage: read ${ROLES.join('|')}`);
    console.log(herdr('agent', 'read', agentName(arg), '--source', 'recent-unwrapped', '--lines', '100'));
  },
  status,
  stop,
};
if (!commands[command]) fail(`Usage: node agents/collab.js ${Object.keys(commands).join('|')} [id|role]`);
commands[command]();
