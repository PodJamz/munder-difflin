'use strict';

/**
 * End-to-end for the forwarding path, against a STUB agent-channel that records
 * its argv.
 *
 * The sibling suite (table-bridge.test.cjs) composes post bodies with the bridge
 * switched off, which proves the wording and proves nothing about whether a post
 * ever leaves the process. The Chair's requirement was a synthesised sign-off
 * that actually works rather than a stub, so this file exercises the real thing:
 * a task ledger changes on disk, and a real child process is invoked with the
 * real composed body.
 *
 * The stub is pointed at via MD_TABLE_BRIDGE_CLI, which must be set BEFORE the
 * module is loaded because the CLI path is resolved once at import.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const STUB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'md-bridge-cli-'));
const CALL_LOG = path.join(STUB_DIR, 'calls.jsonl');
const STUB = path.join(STUB_DIR, 'agent-channel');

// A stub that appends its own argv, so the assertions below are about what the
// bridge really passed, not about what we hoped it would pass.
fs.writeFileSync(
  STUB,
  '#!/usr/bin/env node\n'
    + 'const fs = require("node:fs");\n'
    + `fs.appendFileSync(${JSON.stringify(CALL_LOG)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`,
  'utf8'
);
fs.chmodSync(STUB, 0o755);

process.env.MD_TABLE_BRIDGE_CLI = STUB;
delete process.env.MD_TABLE_BRIDGE;

const loadTs = require('./load-ts.cjs');
const { onHiveEvent, flushTableBridge, resetTableBridgeState, cliUsable } = loadTs('src/main/tableBridge.ts');

function calls() {
  if (!fs.existsSync(CALL_LOG)) return [];
  return fs.readFileSync(CALL_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function hive() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'md-hive-'));
}

function setLedger(root, tasks) {
  fs.writeFileSync(path.join(root, 'tasks.json'), JSON.stringify({ tasks }), 'utf8');
}

test('a cold start seeds the board silently instead of replaying its history', async () => {
  fs.rmSync(CALL_LOG, { force: true });
  resetTableBridgeState();
  const root = hive();
  setLedger(root, [
    { id: 'a', title: 'old done card', status: 'done' },
    { id: 'b', title: 'old blocked card', status: 'blocked' }
  ]);

  onHiveEvent({ kind: 'tasks', count: 2 }, root);
  await flushTableBridge();

  assert.equal(calls().length, 0, 'a restart must not republish the backlog');
});

test('a task moving to doing then done posts exactly twice, opening the channel first', async () => {
  fs.rmSync(CALL_LOG, { force: true });
  resetTableBridgeState();
  const root = hive();

  setLedger(root, [{ id: 't1', title: 'Wire the CSV export', status: 'todo' }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();
  assert.equal(calls().length, 0, 'seeding is silent');

  setLedger(root, [{ id: 't1', title: 'Wire the CSV export', status: 'doing', assignee: '8TO Rishi' }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  setLedger(root, [{
    id: 't1', title: 'Wire the CSV export', status: 'done', assignee: '8TO Rishi',
    result: 'Export ships as CSV.', commit: 'abcdef1234567'
  }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  const argvs = calls();
  const opens = argvs.filter((a) => a[0] === 'open');
  const posts = argvs.filter((a) => a[0] === 'post');

  assert.equal(opens.length, 1, 'the channel is opened once, not once per post');
  assert.equal(posts.length, 2, 'exactly one launch post and one landing post');

  const [launch, landing] = posts.map((a) => a[a.indexOf('--text') + 1]);
  assert.match(launch, /▶ Started: Wire the CSV export/);
  assert.ok(!launch.includes('SIGN-OFF'), 'no sign-off on the launch post');

  assert.match(landing, /✅ Landed: Wire the CSV export/);
  assert.match(landing, /What changed: Export ships as CSV\./);
  assert.match(landing, /SIGN-OFF:/);
  assert.match(landing, /COMMIT:\s+abcdef123456/, 'the real recorded hash reaches Table');
  assert.match(landing, /VOICE:\s+say -v Rishi/);
  assert.match(landing, /OUTCOME:\s+done/);
});

test('the workspace and team the post is routed to come from the repo, not a guess', async () => {
  fs.rmSync(CALL_LOG, { force: true });
  resetTableBridgeState();
  const root = hive();
  // A card naming its own repo path; the workspace rules map it by name.
  const repo = path.join(os.tmpdir(), 'foodstack-os-checkout');
  fs.mkdirSync(repo, { recursive: true });

  setLedger(root, [{ id: 't9', title: 'x', status: 'todo', repo }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  setLedger(root, [{ id: 't9', title: 'x', status: 'doing', repo }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  const open = calls().find((a) => a[0] === 'open');
  assert.ok(open, 'a channel was opened');
  assert.equal(open[1], 'foodstack', 'workspace resolved from the repo path');
  assert.equal(open[2], 'foodstack-os-checkout', 'team slug is the repo directory name');
});

test('a blocked landing carries the open question through to Table', async () => {
  fs.rmSync(CALL_LOG, { force: true });
  resetTableBridgeState();
  const root = hive();

  setLedger(root, [{ id: 'b1', title: 'Connect billing', status: 'doing' }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  setLedger(root, [{
    id: 'b1', title: 'Connect billing', status: 'blocked',
    humanQA: [{ q: 'Which account is live?' }]
  }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  const landing = calls().filter((a) => a[0] === 'post').map((a) => a[a.indexOf('--text') + 1]).pop();
  assert.match(landing, /⛔ Blocked: Connect billing/);
  assert.match(landing, /Needs you:/);
  assert.match(landing, /Which account is live\?/);
  assert.match(landing, /OUTCOME:\s+BLOCKED/);
  assert.match(landing, /COMMIT:\s+No commit recorded/, 'no repo means no invented hash');
});

test('an unchanged ledger posts nothing, however often the event fires', async () => {
  fs.rmSync(CALL_LOG, { force: true });
  resetTableBridgeState();
  const root = hive();
  setLedger(root, [{ id: 'q', title: 'steady', status: 'doing' }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();
  const afterSeed = calls().length;

  for (let i = 0; i < 5; i += 1) onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  assert.equal(calls().length, afterSeed, 'only transitions post');
});

test('forwarding is read-only: a live post leaves the hive directory untouched', async () => {
  // The "Table is canonical, the bridge is a forwarder" rule, asserted with the
  // bridge ACTIVE and actually posting. The sibling suite can only assert this
  // with the bridge switched off, which proves nothing about the live path.
  fs.rmSync(CALL_LOG, { force: true });
  resetTableBridgeState();
  const root = hive();

  setLedger(root, [{ id: 'r1', title: 'Read only', status: 'doing' }]);
  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  const ledger = JSON.stringify({ tasks: [{ id: 'r1', title: 'Read only', status: 'done', result: 'ok' }] });
  fs.writeFileSync(path.join(root, 'tasks.json'), ledger, 'utf8');
  const entriesBefore = fs.readdirSync(root).sort();

  onHiveEvent({ kind: 'tasks', count: 1 }, root);
  await flushTableBridge();

  assert.ok(calls().some((a) => a[0] === 'post'), 'a post really did go out');
  assert.deepEqual(fs.readdirSync(root).sort(), entriesBefore, 'no file created in the hive');
  assert.equal(fs.readFileSync(path.join(root, 'tasks.json'), 'utf8'), ledger, 'tasks.json untouched');
  assert.ok(!fs.existsSync(path.join(root, 'log.jsonl')), 'the bridge never writes the log it forwards from');
});

test('the gate: an absent or non-executable CLI is not usable', () => {
  // The default posture on a machine with no Table installed. Tested directly
  // rather than by reloading the module, because the gate is the whole claim.
  assert.equal(cliUsable(STUB), true, 'the stub we just chmod +x is usable');
  assert.equal(cliUsable(path.join(STUB_DIR, 'does-not-exist')), false);
  assert.equal(cliUsable(CALL_LOG), false, 'a plain file is not executable');
  assert.equal(cliUsable(''), false);
});
