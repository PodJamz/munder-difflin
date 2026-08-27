/**
 * Forward hive task events into Table, so an unattended run leaves a record a
 * human can read from a phone.
 *
 * ─── The one rule ───────────────────────────────────────────────────────────
 *
 * Table is CANONICAL for the human. `log.jsonl` remains the single source of
 * truth INSIDE the app, and this file only ever READS it. There is no write
 * path back, no reconciliation, no bidirectional sync: one direction, one
 * writer, no second copy of the truth to drift. If Table is down, the hive does
 * not notice and does not care.
 *
 * ─── What gets posted ───────────────────────────────────────────────────────
 *
 * Twice per task, minimum: when it starts, and when it lands. Written for a
 * person, not as a transcript dump. Nobody reads a log tail on a phone, so a
 * post says what the task is, what happened, and what needs the human. Every
 * other hive event stays in log.jsonl where it belongs.
 *
 * A landing post carries a SIGN-OFF block synthesised from REAL evidence: the
 * commit the task recorded (or the resolved HEAD of its repo), the branch that
 * repo is actually on, the outcome the ledger actually holds. Where a field is
 * genuinely unknown it says so in the honest placeholder form ("Deploy
 * pending", "No linked issue"). It never invents a hash, a URL or a result,
 * because a fabricated sign-off is worse than no sign-off: it is the one that
 * gets believed.
 *
 * ─── Failure posture ────────────────────────────────────────────────────────
 *
 * Best-effort and completely silent on failure. The bridge is inert unless the
 * `agent-channel` CLI is present and executable, it never throws into the hive
 * beat, and every post runs detached through a serial queue so a slow or dead
 * Table daemon cannot stall the app or pile up processes.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, constants as fsConstants, accessSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Relative, not '@shared': that alias is configured for the RENDERER build only
// (electron.vite.config.ts), so main-process code resolves shared modules by path.
import { workspaceForRepo, teamSlugForRepo } from '../shared/workspaces';

/**
 * The Table CLI. Absent or non-executable means the bridge simply does nothing,
 * which is what makes it safe to leave wired in on a machine that has no Table.
 *
 * MD_TABLE_BRIDGE_CLI overrides the path. That exists so the forwarding path can
 * be tested for real against a stub that records its argv, rather than being
 * asserted around: a bridge whose only test disables it has not been tested.
 */
const AGENT_CHANNEL = process.env.MD_TABLE_BRIDGE_CLI || join(homedir(), '.claude', 'bin', 'agent-channel');

/** Escape hatch for a run that must not touch Table (a scratch hive). */
const DISABLED = process.env.MD_TABLE_BRIDGE === '0';

type TaskStatus = 'todo' | 'doing' | 'blocked' | 'done';

interface LedgerTask {
  id: string;
  title?: string;
  description?: string;
  assignee?: string;
  status?: TaskStatus;
  result?: string;
  /** Unmodelled on HiveTask but written by the god and preserved by the ledger
   *  merge. Read defensively: it is a string when it exists at all. */
  commit?: unknown;
  repo?: unknown;
  humanQA?: Array<{ q?: string; a?: string }>;
}

/**
 * Last seen status per task id, per hive root.
 *
 * Seeded WITHOUT posting on the first event of a process (see `seeded`): a cold
 * start otherwise republishes the entire backlog into Table, which is exactly
 * the transcript dump this bridge exists not to be.
 */
const lastStatus = new Map<string, Map<string, TaskStatus>>();
const seeded = new Set<string>();

/** Serial queue: one `agent-channel` process at a time, ordering preserved. */
let queue: Promise<void> = Promise.resolve();
/** Channels this process has already opened, so `open` runs once per channel. */
const opened = new Set<string>();

/**
 * Is there an executable CLI at this path?
 *
 * Separated from the module-level state so the gate itself is directly testable:
 * "no Table installed means inert" is the default posture on most machines and
 * deserves a real assertion rather than an inference.
 */
export function cliUsable(cliPath: string): boolean {
  try {
    accessSync(cliPath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function bridgeAvailable(): boolean {
  return !DISABLED && cliUsable(AGENT_CHANNEL);
}

/** Read-only git, with a hard timeout. Never throws, never writes. */
function git(args: string[], cwd: string): string | null {
  try {
    if (!cwd || !existsSync(cwd)) return null;
    const res = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 5_000 });
    if (res.status !== 0) return null;
    const out = (res.stdout ?? '').trim();
    return out || null;
  } catch {
    return null;
  }
}

/** `owner/repo` parsed out of an origin URL, both SSH and HTTPS forms. */
function ownerRepo(remote: string | null): string | null {
  if (!remote) return null;
  const m = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?$/.exec(remote.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

interface RepoFacts {
  path: string;
  remote: string | null;
  branch: string | null;
  head: string | null;
}

function repoFacts(repoPath: string): RepoFacts {
  return {
    path: repoPath,
    remote: git(['remote', 'get-url', 'origin'], repoPath),
    branch: git(['rev-parse', '--abbrev-ref', 'HEAD'], repoPath),
    head: git(['rev-parse', '--short', 'HEAD'], repoPath)
  };
}

function readLedger(root: string): LedgerTask[] {
  try {
    const path = join(root, 'tasks.json');
    if (!existsSync(path)) return [];
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { tasks?: unknown };
    if (!Array.isArray(parsed?.tasks)) return [];
    return parsed.tasks.filter(
      (t): t is LedgerTask => !!t && typeof t === 'object' && typeof (t as LedgerTask).id === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * Which repo does this task concern?
 *
 * The card's own `repo` field when the god set one, otherwise the hive root's
 * repo. `<root>/hive` is the convention, so the working tree is its parent.
 */
function repoForTask(task: LedgerTask, root: string): string {
  if (typeof task.repo === 'string' && task.repo.trim()) return task.repo.trim();
  return root.endsWith(`${'/'}hive`) ? root.slice(0, -5) : root;
}

/**
 * Build the SIGN-OFF block from evidence only.
 *
 * Every value here is read from the ledger or from git. Nothing is inferred and
 * nothing is filled in to look complete: an unknown field gets the agreed
 * placeholder so a reader can tell "we did not check" apart from "there was
 * nothing". That distinction is the entire point of the block.
 */
function signOff(task: LedgerTask, facts: RepoFacts, id: OfficerIdentity): string {
  const cardCommit = typeof task.commit === 'string' && /^[0-9a-f]{7,40}$/i.test(task.commit.trim())
    ? task.commit.trim().slice(0, 12)
    : null;
  // The card's own hash is preferred: it is what the task recorded at the time.
  // HEAD is the fallback and is labelled as such, because HEAD may have moved on.
  const commitLine = cardCommit
    ? `${cardCommit} on ${facts.branch ?? 'unknown branch'}`
    : facts.head
      ? `${facts.head} (repo HEAD at report time) on ${facts.branch ?? 'unknown branch'}`
      : 'No commit recorded';

  const slug = ownerRepo(facts.remote);
  const outcome = task.status === 'done' ? 'done' : task.status === 'blocked' ? 'BLOCKED' : String(task.status ?? 'unknown');

  return [
    'SIGN-OFF:',
    `  VOICE:    say -v ${id.voice} "${oneLine(task.title ?? task.id)}"`,
    '  VALIDATE: Not deployed by this task',
    '  VISUAL:   Deploy pending',
    `  COMMIT:   ${commitLine}`,
    `  PUSHED:   ${slug ? `${slug} ${facts.branch ?? 'unknown branch'}` : 'No git remote resolved'}`,
    '  ISSUE:    No linked issue',
    '  PR:       No PR opened by this task',
    `  OUTCOME:  ${outcome}`
  ].join('\n');
}

/** Collapse to a single line and clip, so a title cannot break the block. */
function oneLine(s: string, max = 120): string {
  const flat = String(s).replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Clip a free-text field. Table is a ledger, not a transcript sink. */
function clip(s: string | undefined, max: number): string | null {
  if (!s || !String(s).trim()) return null;
  const flat = String(s).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function launchPost(task: LedgerTask, facts: RepoFacts, wsLabel: string, id: OfficerIdentity): string {
  const lines = [
    `▶ Started: ${oneLine(task.title ?? task.id)}`,
    '',
    `Workspace: ${wsLabel}`,
    `Repo: ${ownerRepo(facts.remote) ?? facts.path}${facts.branch ? ` (${facts.branch})` : ''}`,
    `Owner: ${ownerLine(task, id)}`
  ];
  const what = clip(task.description, 400);
  if (what) lines.push('', `What it is: ${what}`);
  lines.push('', 'Nothing needed from you yet. The next post on this card is the outcome.');
  return lines.join('\n');
}

function landingPost(task: LedgerTask, facts: RepoFacts, wsLabel: string, id: OfficerIdentity): string {
  const blocked = task.status === 'blocked';
  const lines = [
    `${blocked ? '⛔ Blocked' : '✅ Landed'}: ${oneLine(task.title ?? task.id)}`,
    '',
    `Workspace: ${wsLabel}`,
    `Repo: ${ownerRepo(facts.remote) ?? facts.path}${facts.branch ? ` (${facts.branch})` : ''}`,
    `Owner: ${ownerLine(task, id)}`
  ];

  const result = clip(task.result, 700);
  lines.push('', `What changed: ${result ?? clip(task.description, 300) ?? 'No outcome was recorded on the card.'}`);

  // What needs the human. An unanswered question on a blocked card IS the ask,
  // so it is quoted rather than summarised.
  const openQ = Array.isArray(task.humanQA)
    ? task.humanQA.filter((e) => e && typeof e.q === 'string' && !e.a).map((e) => clip(e.q, 300)).filter(Boolean)
    : [];
  if (openQ.length) {
    lines.push('', 'Needs you:', ...openQ.map((q) => `  - ${q}`));
  } else if (blocked) {
    lines.push('', 'Needs you: the card is blocked with no question recorded. Open the board to see why.');
  } else {
    lines.push('', 'Needs you: nothing.');
  }

  lines.push('', signOff(task, facts, id));
  return lines.join('\n');
}

/**
 * Officer identity for a card. Identity is DECLARED, never inferred.
 *
 * `assignee` is free text. The realtime agent writes it from a spoken phrase
 * (see realtime/actions.ts, "Agent id/name to own it") and in a fork any writer
 * can set it to anything. The previous rule here was substring containment, so
 * any assignee merely CONTAINING "karen" spoke as the Security Officer. That is
 * harmless while the value only picks a TTS voice and is a misattribution
 * primitive the moment officer identity carries any weight at all.
 *
 * So the rule is: the FIRST token of the assignee, matched exactly against the
 * eight officer codes. "8TO" and "8TO Rishi" declare 8TO. "a contractor named
 * karen" declares nothing, and neither does the bare display name "Rishi" - a
 * name is a label, a code is a declaration.
 *
 * Scope, stated honestly: this removes accidental misattribution and makes a
 * declaration explicit and auditable. It does NOT authenticate the declarer.
 * Nothing here can, because the ledger has no notion of who wrote a card, and
 * inventing one is a whole trust substrate rather than a bug fix.
 *
 * The registry itself lives in 8gent-code (packages/table/officers.ts) and is
 * deliberately NOT vendored into this fork. The map below is not that registry:
 * it is the eight code -> TTS voice bindings the SIGN-OFF line needs in order to
 * emit a runnable `say` command, and it resolves nothing that was not declared.
 */
const OFFICER_VOICE: Record<string, string> = {
  '8eo': 'AIJames', '8to': 'Rishi', '8po': 'Samantha', '8do': 'Moira',
  '8so': 'Karen', '8co': 'Luis', '8mo': 'Zara', '8go': 'Solomon'
};

/** The default narrator, per the voice contract: no declaration, no officer. */
const NARRATOR = 'AIJames';

interface OfficerIdentity {
  /**
   * Voice for the SIGN-OFF line. Always a runnable voice - the narrator when
   * the card declared no officer, so the block stays copy-pasteable.
   */
  voice: string;
  /** The declared officer code, upper case, or null when none was declared. */
  code: string | null;
}

function officerFor(assignee: string | undefined): OfficerIdentity {
  const first = String(assignee ?? '').trim().split(/\s+/, 1)[0] ?? '';
  const key = first.replace(/^@+/, '').toLowerCase();
  const voice = Object.prototype.hasOwnProperty.call(OFFICER_VOICE, key)
    ? OFFICER_VOICE[key]
    : undefined;
  return voice ? { voice, code: key.toUpperCase() } : { voice: NARRATOR, code: null };
}

/**
 * The Owner line, which must never read as an officer attribution the card did
 * not make. An undeclared owner is labelled as such rather than quietly
 * rendered the same way a declared one is: absent beats wrong.
 */
function ownerLine(task: LedgerTask, id: OfficerIdentity): string {
  const raw = clip(task.assignee, 80);
  if (!raw) return 'unassigned';
  return id.code ? raw : `${raw} (no officer declared)`;
}

/** Enqueue one post. Detached, timed out, and silent whatever happens. */
function enqueuePost(workspace: string, team: string, body: string): void {
  queue = queue.then(
    () =>
      new Promise<void>((resolve) => {
        const key = `${workspace}--${team}`;
        const run = (args: string[]): Promise<void> =>
          new Promise<void>((done) => {
            let settled = false;
            const finish = (): void => { if (!settled) { settled = true; done(); } };
            try {
              const child = spawn(AGENT_CHANNEL, args, { stdio: 'ignore' });
              const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } finish(); }, 20_000);
              child.on('error', () => { clearTimeout(timer); finish(); });
              child.on('close', () => { clearTimeout(timer); finish(); });
            } catch {
              finish();
            }
          });

        // `agent-channel post` refuses a channel that does not exist yet, and
        // `open` is idempotent, so it runs once per channel per process.
        const first = opened.has(key)
          ? Promise.resolve()
          : run(['open', workspace, team, '--topic', 'Agent work from the harness']).then(() => { opened.add(key); });

        void first.then(() => run(['post', workspace, team, '--text', body])).then(resolve, () => resolve());
      }),
    () => undefined
  );
}

/**
 * Called from Hive.appendLog for every mutation. Only `kind: 'tasks'` does any
 * work; everything else returns immediately, so the cost on the hot path is one
 * string comparison.
 *
 * MUST NOT throw: appendLog is on the hive's write path and a broken bridge is
 * never a reason to lose a log line.
 */
export function onHiveEvent(event: Record<string, unknown>, root: string | null): void {
  try {
    if (!root || event?.kind !== 'tasks') return;
    if (!bridgeAvailable()) return;

    const tasks = readLedger(root);
    if (!tasks.length) return;

    let prev = lastStatus.get(root);
    if (!prev) { prev = new Map(); lastStatus.set(root, prev); }

    // Cold start: learn the board without narrating its history.
    if (!seeded.has(root)) {
      for (const t of tasks) if (t.status) prev.set(t.id, t.status);
      seeded.add(root);
      return;
    }

    for (const task of tasks) {
      const status = task.status;
      if (!status) continue;
      const before = prev.get(task.id);
      if (before === status) continue;
      prev.set(task.id, status);

      const launched = status === 'doing' && before !== 'doing';
      const landed = (status === 'done' || status === 'blocked') && before !== status;
      if (!launched && !landed) continue;

      const repoPath = repoForTask(task, root);
      const facts = repoFacts(repoPath);
      const ws = workspaceForRepo(facts.path, facts.remote ?? undefined);
      const team = teamSlugForRepo(facts.path);
      // Resolved once, so the start post and the landing post can never
      // attribute the same card to two different owners.
      const id = officerFor(task.assignee);
      enqueuePost(
        ws.id,
        team,
        launched ? launchPost(task, facts, ws.label, id) : landingPost(task, facts, ws.label, id)
      );
    }
  } catch {
    /* the bridge must never break the hive */
  }
}

/**
 * Resolve once every queued post has finished.
 *
 * Production never needs this: posts are fire-and-forget by design. A test does,
 * because otherwise it asserts on a queue that has not run yet and passes for
 * the wrong reason.
 */
export function flushTableBridge(): Promise<void> {
  return queue;
}

/** Test seam: forget what this process has observed. */
export function resetTableBridgeState(): void {
  lastStatus.clear();
  seeded.clear();
  opened.clear();
}

/** Exported for tests: the composed bodies, with no process spawning. */
export const __testables = { launchPost, landingPost, signOff, readLedger, ownerRepo, officerFor };
