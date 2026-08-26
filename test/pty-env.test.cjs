'use strict';

/**
 * The app is often launched from inside a Claude Code session, and the parent
 * session's identity markers used to flow into every agent PTY. One of them
 * (CLAUDE_CODE_CHILD_SESSION) silently disables transcript saving, which broke
 * --resume for every agent of a run — invisible until someone needed a resume.
 * These tests pin the layering rule: inherited env is stripped of the parent's
 * Claude identity by PREFIX, config-not-identity names survive, and per-agent
 * values always win.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { buildPtyEnv } = loadTs('src/main/ptyEnv.ts');

/** The twelve markers dumped from a live Claude Code session in review of the
 *  fix — the original hardcoded list caught only the first five. */
const LIVE_SESSION_MARKERS = {
  CLAUDE_CODE_CHILD_SESSION: 'true',
  CLAUDE_CODE_SESSION_ID: 'abc-123',
  CLAUDE_PID: '4242',
  CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/claude.sock',
  CLAUDE_CODE_MESSAGING_TOKEN: 'tok',
  CLAUDE_CODE_FORCE_SESSION_PERSISTENCE: '1',
  CLAUDE_EFFORT: 'high',
  CLAUDE_CODE_EXECPATH: '/usr/local/bin/claude',
  CLAUDECODE: '1',
  CLAUDE_CODE_ENTRYPOINT: 'cli',
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX: 'rc'
};

test('every live-session identity marker is stripped from the inherited env', () => {
  const env = buildPtyEnv({ HOME: '/Users/x', ...LIVE_SESSION_MARKERS }, '/bin', undefined, 'darwin');
  for (const k of Object.keys(LIVE_SESSION_MARKERS)) {
    assert.ok(!(k in env), `${k} must not leak into an agent PTY`);
  }
  assert.equal(env.HOME, '/Users/x');
});

test('markers the CLI has not invented yet are stripped by the prefix rule', () => {
  const env = buildPtyEnv(
    { CLAUDE_CODE_SOME_FUTURE_THING: 'x', CLAUDE_NEXT_YEAR: 'y' },
    '/bin', undefined, 'darwin'
  );
  assert.ok(!('CLAUDE_CODE_SOME_FUTURE_THING' in env));
  assert.ok(!('CLAUDE_NEXT_YEAR' in env));
});

test('operator configuration sharing the prefix survives: config dir, auth, backend', () => {
  const env = buildPtyEnv(
    {
      CLAUDE_CONFIG_DIR: '/Users/x/.claude-alt',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_USE_VERTEX: '1',
      ...LIVE_SESSION_MARKERS
    },
    '/bin', undefined, 'darwin'
  );
  assert.equal(env.CLAUDE_CONFIG_DIR, '/Users/x/.claude-alt');
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'oauth');
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, '1');
  assert.equal(env.CLAUDE_CODE_USE_VERTEX, '1');
  assert.ok(!('CLAUDE_CODE_SESSION_ID' in env), 'keep-list must not weaken the strip');
});

test('a model-backend credential is inherited; an unrelated name is not', () => {
  // This test used to assert that CLAUDES_HOUSE survived, because the rule was
  // a denylist and anything unnamed rode along. The rule is now an allowlist,
  // so the expectation is inverted on purpose: the provider credential the
  // agent needs to run gets through, and a name nobody vouched for does not.
  const env = buildPtyEnv({ CLAUDES_HOUSE: 'blue', ANTHROPIC_API_KEY: 'k' }, '/bin', undefined, 'darwin');
  assert.equal(env.ANTHROPIC_API_KEY, 'k');
  assert.ok(!('CLAUDES_HOUSE' in env), 'an unlisted name must not reach an agent');
});

/**
 * The point of the allowlist: an agent reads untrusted text (repo contents,
 * issue bodies, web pages) and runs unsandboxed. Under the old denylist it did
 * that holding every secret in the operator's shell. These are the names that
 * cost the most if a prompt injection reaches them.
 */
const OPERATOR_SECRETS = {
  AWS_ACCESS_KEY_ID: 'AKIA-real',
  AWS_SECRET_ACCESS_KEY: 'shhh',
  GITHUB_TOKEN: 'ghp_real',
  GH_TOKEN: 'ghp_also_real',
  STRIPE_SECRET_KEY: 'sk_live_x',
  DATABASE_URL: 'postgres://user:pw@host/db',
  NPM_TOKEN: 'npm_x',
  SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
  CLOUDFLARE_API_TOKEN: 'cf_x',
  TELEGRAM_BOT_TOKEN: 'tg_x'
};

test('operator secrets in the parent shell do not reach an agent PTY', () => {
  const env = buildPtyEnv({ HOME: '/Users/x', ...OPERATOR_SECRETS }, '/bin', undefined, 'darwin');
  for (const k of Object.keys(OPERATOR_SECRETS)) {
    assert.ok(!(k in env), `${k} must not reach an agent that reads untrusted input`);
  }
  assert.equal(env.HOME, '/Users/x', 'shell essentials still land');
});

test('a credential invented after this code was written is not inherited', () => {
  // The property a denylist cannot have: no edit here is needed for a new
  // secret to be excluded, because exclusion is the default.
  const env = buildPtyEnv({ SOME_FUTURE_VENDOR_API_KEY: 'x' }, '/bin', undefined, 'darwin');
  assert.ok(!('SOME_FUTURE_VENDOR_API_KEY' in env));
});

test('shell, proxy, TLS and toolchain essentials are inherited', () => {
  const env = buildPtyEnv(
    {
      HOME: '/Users/x', SHELL: '/bin/zsh', TMPDIR: '/tmp/x', LOGNAME: 'x',
      HTTPS_PROXY: 'http://proxy:8080', NO_PROXY: 'localhost',
      NODE_EXTRA_CA_CERTS: '/etc/ca.pem', NVM_DIR: '/Users/x/.nvm',
      LC_NUMERIC: 'en_IE.UTF-8'
    },
    '/bin', undefined, 'darwin'
  );
  assert.equal(env.SHELL, '/bin/zsh');
  assert.equal(env.TMPDIR, '/tmp/x');
  assert.equal(env.HTTPS_PROXY, 'http://proxy:8080');
  assert.equal(env.NODE_EXTRA_CA_CERTS, '/etc/ca.pem');
  assert.equal(env.NVM_DIR, '/Users/x/.nvm');
  assert.equal(env.LC_NUMERIC, 'en_IE.UTF-8', 'the LC_* family carries no secret');
});

test('windows process-creation variables survive the filter', () => {
  const env = buildPtyEnv(
    { SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\system32\\cmd.exe', PATHEXT: '.EXE',
      USERPROFILE: 'C:\\Users\\x', APPDATA: 'C:\\Users\\x\\AppData\\Roaming' },
    'C:\\bin', undefined, 'win32'
  );
  assert.equal(env.SystemRoot, 'C:\\Windows');
  assert.equal(env.ComSpec, 'C:\\Windows\\system32\\cmd.exe');
  assert.equal(env.USERPROFILE, 'C:\\Users\\x');
  assert.equal(env.APPDATA, 'C:\\Users\\x\\AppData\\Roaming');
});

test('AWS credentials ride along ONLY when Bedrock is the declared backend', () => {
  const withoutFlag = buildPtyEnv(
    { AWS_ACCESS_KEY_ID: 'AKIA', AWS_SECRET_ACCESS_KEY: 's', AWS_REGION: 'eu-west-1' },
    '/bin', undefined, 'darwin'
  );
  assert.ok(!('AWS_ACCESS_KEY_ID' in withoutFlag), 'no declared backend means no cloud keys');
  assert.ok(!('AWS_REGION' in withoutFlag));

  const withFlag = buildPtyEnv(
    { CLAUDE_CODE_USE_BEDROCK: '1', AWS_ACCESS_KEY_ID: 'AKIA', AWS_SECRET_ACCESS_KEY: 's', AWS_REGION: 'eu-west-1' },
    '/bin', undefined, 'darwin'
  );
  assert.equal(withFlag.AWS_ACCESS_KEY_ID, 'AKIA', 'Bedrock selected: this IS the provider credential');
  assert.equal(withFlag.AWS_REGION, 'eu-west-1');

  // A flag switched off is not a declaration of intent.
  const flagOff = buildPtyEnv(
    { CLAUDE_CODE_USE_BEDROCK: '0', AWS_ACCESS_KEY_ID: 'AKIA' },
    '/bin', undefined, 'darwin'
  );
  assert.ok(!('AWS_ACCESS_KEY_ID' in flagOff));
});

test('Vertex credentials are gated on their own flag, not on Bedrock', () => {
  const bedrockOnly = buildPtyEnv(
    { CLAUDE_CODE_USE_BEDROCK: '1', GOOGLE_APPLICATION_CREDENTIALS: '/gcp.json' },
    '/bin', undefined, 'darwin'
  );
  assert.ok(!('GOOGLE_APPLICATION_CREDENTIALS' in bedrockOnly), 'one backend must not unlock another');

  const vertex = buildPtyEnv(
    { CLAUDE_CODE_USE_VERTEX: 'true', GOOGLE_APPLICATION_CREDENTIALS: '/gcp.json' },
    '/bin', undefined, 'darwin'
  );
  assert.equal(vertex.GOOGLE_APPLICATION_CREDENTIALS, '/gcp.json');
});

test('a secret the app never inherits can still be granted per agent', () => {
  // The escape hatch, and the audit trail: layer 3 is deliberate and explicit.
  const env = buildPtyEnv(
    { GITHUB_TOKEN: 'inherited' },
    '/bin',
    { GITHUB_TOKEN: 'granted-on-purpose' },
    'darwin'
  );
  assert.equal(env.GITHUB_TOKEN, 'granted-on-purpose');
});

test('per-agent env wins over the strip AND over the defaults', () => {
  const env = buildPtyEnv(
    LIVE_SESSION_MARKERS,
    '/bin',
    { CLAUDE_CODE_SESSION_ID: 'deliberate', TERM: 'vt100', AGENT_ID: 'a1' },
    'darwin'
  );
  // A marker set on purpose by the app (or a future per-agent env feature) is
  // NOT wiped — only the inherited layer is stripped.
  assert.equal(env.CLAUDE_CODE_SESSION_ID, 'deliberate');
  assert.equal(env.TERM, 'vt100');
  assert.equal(env.AGENT_ID, 'a1');
});

test('app defaults land: PATH, terminal identity, color', () => {
  const env = buildPtyEnv({ PATH: '/stale' }, '/resolved/bin', undefined, 'darwin');
  assert.equal(env.PATH, '/resolved/bin');
  assert.equal(env.TERM, 'xterm-256color');
  assert.equal(env.COLORTERM, 'truecolor');
  assert.equal(env.FORCE_COLOR, '1');
});

test('locale: UTF-8 defaults on darwin, the user\'s exported locale wins, win32 untouched', () => {
  const bare = buildPtyEnv({}, '/bin', undefined, 'darwin');
  assert.equal(bare.LANG, 'en_US.UTF-8');
  assert.equal(bare.LC_CTYPE, 'en_US.UTF-8');

  const exported = buildPtyEnv({ LANG: 'es_ES.UTF-8', LC_ALL: 'fr_FR.UTF-8' }, '/bin', undefined, 'linux');
  assert.equal(exported.LANG, 'es_ES.UTF-8');
  assert.equal(exported.LC_CTYPE, 'fr_FR.UTF-8');

  const win = buildPtyEnv({}, 'C:\\bin', undefined, 'win32');
  assert.ok(!('LANG' in win));
  assert.ok(!('LC_CTYPE' in win));
});
