'use strict';

/**
 * The Table bridge forwards hive task events into a channel a human reads from
 * a phone. Two properties matter enough to pin:
 *
 *  1. It is a FORWARDER. It reads tasks.json and never writes anything back, so
 *     log.jsonl stays the single source of truth inside the app.
 *  2. Its synthesised SIGN-OFF is built from evidence only. A fabricated commit
 *     hash or a made-up validation URL is worse than an absent one, because the
 *     absent one is not believed. Unknown fields must carry the honest
 *     placeholder instead.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// HARD GUARD, set before the module is loaded: this suite drives real status
// transitions, and the bridge posts on a transition. Without this the suite
// would shell out to the operator's REAL agent-channel and create junk channels
// named after temp directories in their actual Table. The forwarding path is
// covered in table-bridge-forward.test.cjs against a stub CLI instead.
process.env.MD_TABLE_BRIDGE = '0';

const loadTs = require('./load-ts.cjs');

const { __testables, onHiveEvent, resetTableBridgeState } = loadTs('src/main/tableBridge.ts');
const { launchPost, landingPost, signOff, readLedger, ownerRepo, officerFor } = __testables;

const NO_FACTS = { path: '/tmp/none', remote: null, branch: null, head: null };
const REAL_FACTS = {
  path: '/tmp/repo',
  remote: 'git@github.com:PodJamz/munder-difflin.git',
  branch: 'feat/phase1-8gi-hardening',
  head: 'abc1234'
};

function tmpHive() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'md-bridge-'));
  return root;
}

function writeLedger(root, tasks) {
  fs.writeFileSync(path.join(root, 'tasks.json'), JSON.stringify({ tasks }), 'utf8');
}

test('owner/repo parses out of both SSH and HTTPS remotes', () => {
  assert.equal(ownerRepo('git@github.com:PodJamz/munder-difflin.git'), 'PodJamz/munder-difflin');
  assert.equal(ownerRepo('https://github.com/PodJamz/munder-difflin.git'), 'PodJamz/munder-difflin');
  assert.equal(ownerRepo('https://github.com/PodJamz/munder-difflin'), 'PodJamz/munder-difflin');
  assert.equal(ownerRepo(null), null);
});

test('the sign-off never invents a commit, a repo or a URL', () => {
  const block = signOff({ id: 't1', title: 'Do the thing', status: 'done' }, NO_FACTS, 'Rishi');
  assert.match(block, /COMMIT:\s+No commit recorded/);
  assert.match(block, /PUSHED:\s+No git remote resolved/);
  assert.match(block, /ISSUE:\s+No linked issue/);
  assert.match(block, /VISUAL:\s+Deploy pending/);
  // The failure mode being guarded: anything that looks like a plausible hash.
  assert.ok(!/COMMIT:\s+[0-9a-f]{7}/.test(block), 'must not fabricate a hash');
});

test('the sign-off uses the real hash and branch when the card recorded them', () => {
  const block = signOff(
    { id: 't1', title: 'Ship it', status: 'done', commit: 'deadbeef1234' },
    REAL_FACTS,
    'Rishi'
  );
  assert.match(block, /COMMIT:\s+deadbeef1234 on feat\/phase1-8gi-hardening/);
  assert.match(block, /PUSHED:\s+PodJamz\/munder-difflin feat\/phase1-8gi-hardening/);
  assert.match(block, /OUTCOME:\s+done/);
});

test('a HEAD fallback is LABELLED as a fallback, not passed off as the commit', () => {
  const block = signOff({ id: 't1', title: 'x', status: 'done' }, REAL_FACTS, 'Rishi');
  assert.match(block, /COMMIT:\s+abc1234 \(repo HEAD at report time\)/);
});

test('a junk commit value is rejected rather than echoed into the block', () => {
  for (const bad of ['not-a-hash', '', 'HEAD', 12345, null]) {
    const block = signOff({ id: 't1', title: 'x', status: 'done', commit: bad }, NO_FACTS, 'Rishi');
    assert.match(block, /COMMIT:\s+No commit recorded/, `rejected: ${String(bad)}`);
  }
});

test('a blocked card reports BLOCKED and quotes the open question as the ask', () => {
  const body = landingPost(
    {
      id: 't1', title: 'Wire the payment webhook', status: 'blocked', assignee: '8TO Rishi',
      humanQA: [{ q: 'Which Stripe account should this use?' }, { q: 'answered one', a: 'yes' }]
    },
    REAL_FACTS, 'FoodstackOS', 'Rishi'
  );
  assert.match(body, /⛔ Blocked/);
  assert.match(body, /Needs you:/);
  assert.match(body, /Which Stripe account should this use\?/);
  assert.ok(!body.includes('answered one'), 'an answered question is not an open ask');
  assert.match(body, /OUTCOME:\s+BLOCKED/);
});

test('a landed card says what changed and that nothing is needed', () => {
  const body = landingPost(
    { id: 't1', title: 'Add the export', status: 'done', result: 'Export lands as CSV, 40 rows verified.' },
    REAL_FACTS, 'EasyRFP', 'AIJames'
  );
  assert.match(body, /✅ Landed/);
  assert.match(body, /What changed: Export lands as CSV, 40 rows verified\./);
  assert.match(body, /Needs you: nothing\./);
});

test('a card with no recorded outcome says so rather than implying success', () => {
  const body = landingPost({ id: 't1', title: 'Vague card', status: 'done' }, NO_FACTS, 'Personal', 'AIJames');
  assert.match(body, /No outcome was recorded on the card\./);
});

test('the launch post is written for a person, not as a transcript', () => {
  const body = launchPost(
    { id: 't1', title: 'Rebuild the office view', description: 'Rewire the cast to officers.', assignee: '8DO Moira' },
    REAL_FACTS, '8GI'
  );
  assert.match(body, /▶ Started: Rebuild the office view/);
  assert.match(body, /Workspace: 8GI/);
  assert.match(body, /Owner: 8DO Moira/);
  assert.ok(!body.includes('SIGN-OFF'), 'a sign-off belongs on the landing, not the launch');
});

test('officer voice comes from the assignee and falls back to the narrator', () => {
  assert.equal(officerFor('8TO Rishi'), 'Rishi');
  assert.equal(officerFor('8so'), 'Karen');
  assert.equal(officerFor('some contractor'), 'AIJames');
  assert.equal(officerFor(undefined), 'AIJames');
});

test('a malformed tasks.json yields nothing instead of throwing', () => {
  const root = tmpHive();
  fs.writeFileSync(path.join(root, 'tasks.json'), '{ not json', 'utf8');
  assert.deepEqual(readLedger(root), []);
  assert.deepEqual(readLedger(path.join(root, 'absent')), []);
});

test('the bridge only ever reads: no hive file is created or modified', () => {
  const root = tmpHive();
  writeLedger(root, [{ id: 't1', title: 'x', status: 'doing' }]);
  const before = fs.readdirSync(root).sort();
  const ledgerBefore = fs.readFileSync(path.join(root, 'tasks.json'), 'utf8');

  resetTableBridgeState();
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  writeLedger(root, [{ id: 't1', title: 'x', status: 'done' }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);

  assert.deepEqual(fs.readdirSync(root).sort(), before, 'the bridge must not create files');
  assert.equal(
    fs.readFileSync(path.join(root, 'tasks.json'), 'utf8'),
    // only our own writeLedger changed it
    JSON.stringify({ tasks: [{ id: 't1', title: 'x', status: 'done' }] }),
    'the bridge must not write back'
  );
  assert.ok(ledgerBefore.length > 0);
});

test('a non-task hive event and a null root are both no-ops', () => {
  resetTableBridgeState();
  assert.doesNotThrow(() => onHiveEvent({ kind: 'spawn', agentId: 'a1' }, tmpHive()));
  assert.doesNotThrow(() => onHiveEvent({ kind: 'tasks', count: 1 }, null));
  assert.doesNotThrow(() => onHiveEvent({}, null));
});

test('git facts are read from a real repository, not guessed', () => {
  // Proves the evidence path end to end: a real commit in a real repo produces
  // the hash and branch that actually exist there.
  const root = tmpHive();
  const opts = { cwd: root, stdio: 'ignore' };
  execFileSync('git', ['init', '-q', '-b', 'trunk'], opts);
  execFileSync('git', ['config', 'user.email', 'test@local'], opts);
  execFileSync('git', ['config', 'user.name', 'test'], opts);
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:PodJamz/example.git'], opts);
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello', 'utf8');
  execFileSync('git', ['add', 'a.txt'], opts);
  execFileSync('git', ['commit', '-q', '-m', 'first'], opts);

  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const facts = { path: root, remote: 'git@github.com:PodJamz/example.git', branch: 'trunk', head };
  const block = signOff({ id: 't1', title: 'x', status: 'done' }, facts, 'Rishi');
  assert.match(block, new RegExp(`COMMIT:\\s+${head} \\(repo HEAD at report time\\) on trunk`));
  assert.match(block, /PUSHED:\s+PodJamz\/example trunk/);
});
