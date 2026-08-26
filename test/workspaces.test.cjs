'use strict';

/**
 * The repo-to-workspace mapping is shared by the Table bridge (which channel a
 * post lands in) and the Office view (which room an agent sits in). If those
 * two ever disagree, the record and the picture of the record disagree, so the
 * rules get pinned here once for both.
 *
 * The property that matters most is the NEGATIVE one: an unrecognised repo must
 * fall back to `personal`, never be guessed into a client's room. A task filed
 * under the wrong business is worse than one filed under none.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { workspaceForRepo, workspaceById, teamSlugForRepo, WORKSPACES } = loadTs('src/shared/workspaces.ts');

test('each business resolves from a realistic checkout path', () => {
  const cases = [
    ['/Users/x/dev/foodstack-os', 'foodstack'],
    ['/Users/x/dev/easyrfp-web', 'easyrfp'],
    ['/Users/x/dev/brotherhood-tattoo', 'brotherhood'],
    ['/Users/x/dev/scf-design-lab', 'scf'],
    ['/Users/x/dev/8gent-code', '8gi'],
    ['/Users/x/dev/munder-difflin', '8gi'],
    ['/Users/x/dev/ndi-website', 'ndi'],
    ['/Users/x/dev/ADHDiversity', 'ndi']
  ];
  for (const [path, expected] of cases) {
    assert.equal(workspaceForRepo(path).id, expected, path);
  }
});

test('the git remote resolves a repo whose local path is ambiguous', () => {
  // `~/work/app` says nothing; the remote says everything.
  assert.equal(workspaceForRepo('/Users/x/work/app').id, 'personal');
  assert.equal(
    workspaceForRepo('/Users/x/work/app', 'git@github.com:org/foodstack-api.git').id,
    'foodstack'
  );
  assert.equal(
    workspaceForRepo('/Users/x/work/app', 'https://github.com/neurodiversityireland/site').id,
    'ndi'
  );
});

test('an unrecognised repo falls back to personal rather than a client room', () => {
  for (const p of ['/Users/x/dev/random-thing', '/tmp/scratch', '', '/']) {
    assert.equal(workspaceForRepo(p).id, 'personal', p);
  }
  assert.equal(workspaceForRepo(undefined, undefined).id, 'personal');
});

test('matching is case-insensitive across path and remote', () => {
  assert.equal(workspaceForRepo('/Users/X/Dev/FoodStack-OS').id, 'foodstack');
  assert.equal(workspaceForRepo('', 'git@github.com:PodJamz/EasyRFP.git').id, 'easyrfp');
});

test('every workspace carries a human label for the room header', () => {
  for (const ws of WORKSPACES) {
    assert.ok(ws.label && ws.label.trim().length > 0, `${ws.id} has no label`);
    // Room headers are read by a person, so no slugs and no product jargon.
    assert.ok(!ws.label.includes('-'), `${ws.id} label looks like a slug`);
  }
  assert.equal(workspaceById('foodstack').label, 'FoodstackOS');
  assert.equal(workspaceById('nope').id, 'personal', 'an unknown id falls back');
  assert.equal(workspaceById(undefined).id, 'personal');
});

test('the team slug is a safe channel name derived from the repo directory', () => {
  assert.equal(teamSlugForRepo('/Users/x/dev/foodstack-os'), 'foodstack-os');
  assert.equal(teamSlugForRepo('/Users/x/dev/My Repo!'), 'my-repo');
  assert.equal(teamSlugForRepo('/Users/x/dev/trailing/'), 'trailing');
  assert.equal(teamSlugForRepo('C:\\work\\Thing'), 'thing', 'windows separators');
  // Never empty: agent-channel needs a name it can build ws-<a>--<b> from.
  assert.equal(teamSlugForRepo(''), 'hive');
  assert.equal(teamSlugForRepo('/'), 'hive');
  assert.equal(teamSlugForRepo('/Users/x/dev/___'), 'hive');
});

test('no workspace id collides and personal is the only catch-all', () => {
  const ids = WORKSPACES.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate workspace id');
  const catchAlls = WORKSPACES.filter((w) => w.match.length === 0).map((w) => w.id);
  assert.deepEqual(catchAlls, ['personal'], 'exactly one fallback, and it is personal');
  assert.equal(WORKSPACES[WORKSPACES.length - 1].id, 'personal', 'the fallback must be matched last');
});
