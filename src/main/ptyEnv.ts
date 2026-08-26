/**
 * Environment construction for agent PTYs, as a pure function so the layering
 * is testable off-process (the same trick `buildMissingCliScript` uses for its
 * `platform` parameter).
 *
 * The layering rule, bottom to top:
 *   1. an ALLOWLISTED subset of the inherited environment
 *   2. the app's own defaults (PATH, terminal identity, locale)
 *   3. per-agent values (`opts.env`) — always win, even over the filter below
 *
 * ─── Why an allowlist ────────────────────────────────────────────────────────
 *
 * This used to be a denylist: inherit EVERYTHING, then strip names matching
 * /^CLAUDE(CODE|_)/. That defends the one thing it was written for (see the
 * transcript-saving note below) and nothing else. An agent spawned here reads
 * untrusted input by design - repository contents, issue text, web pages - and
 * runs unsandboxed with a shell. Under a denylist it also held every secret in
 * the operator's shell: cloud keys, GitHub tokens, database URLs, payment keys,
 * anything a dotfile ever exported. Prompt injection in a README was enough to
 * exfiltrate all of it, and nothing in the old rule even slowed that down.
 *
 * A denylist here can only ever enumerate the secrets we already thought of.
 * The allowlist inverts the default: a variable reaches an agent because it was
 * named, or it does not reach the agent. New credential in the operator's
 * shell? Not inherited, no code change needed. That is the whole point.
 *
 * Two consequences worth stating plainly, because they are the cost:
 *   - An agent that genuinely needs a credential now needs it passed
 *     deliberately via per-agent env (layer 3), which is the audit trail we
 *     want anyway.
 *   - GITHUB_TOKEN and GH_TOKEN are deliberately NOT inherited. An agent
 *     holding one can push to any repo the operator can, which is precisely the
 *     blast radius this change exists to shrink. Grant it per agent when a job
 *     really needs to open a PR.
 */

/**
 * The app is often launched from INSIDE a Claude Code session (`npm run dev`
 * typed into a claude terminal), so that session's identity markers arrive via
 * `process.env` and would flow into every agent CLI. CLAUDE_CODE_CHILD_SESSION
 * makes the agent believe it is a child session and silently DISABLES
 * transcript saving ("Transcript saving is off — inherited
 * CLAUDE_CODE_CHILD_SESSION marker"), which breaks --resume for every agent of
 * that run: their sessions never reach disk (bit us live 2026-08-16/17 — no
 * worker transcript ever existed). The session id, pid, messaging socket+token,
 * effort, execpath and entrypoint likewise all describe the PARENT session,
 * never a fresh agent.
 *
 * The allowlist already excludes all of these by construction. This explicit
 * strip stays anyway, as a second line: it means a name added to the allowlist
 * in the future cannot re-open the transcript bug by accident, and it keeps the
 * original defect pinned by a rule that names it.
 */
const CLAUDE_MARKER_RE = /^CLAUDE(CODE|_)/;

/**
 * Configuration, not identity: these share the prefix but are the OPERATOR's
 * own choices — where the CLI keeps its config, how it authenticates, which
 * backend serves it. An operator who exported them wants agents to see them,
 * and stripping them breaks agents in exactly the quiet way the strip above
 * exists to prevent. Everything session-scoped stays out of this list.
 */
const CLAUDE_CONFIG_KEEP = new Set([
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX'
]);

/**
 * Shell and OS essentials. Without these a child process misbehaves in ways
 * that look like application bugs rather than a missing variable: no HOME means
 * no tool config resolves, no TMPDIR means writes land somewhere unexpected,
 * and on Windows a missing SystemRoot breaks process creation outright.
 */
const BASE_ALLOW = new Set([
  // POSIX
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'PWD', 'TMPDIR', 'TZ', 'LANG', 'DISPLAY',
  // Terminal identity (the app sets its own below; inheriting is harmless)
  'TERM', 'COLORTERM',
  // Windows: process creation and path resolution genuinely depend on these
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS',
  'OS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER',
  'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'TEMP', 'TMP',
  // Network reachability. An agent behind a corporate proxy is offline without
  // these, and they carry no secret beyond the proxy address itself.
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  // TLS trust roots. Custom CAs are a fleet reality; omitting these turns every
  // HTTPS call into an opaque certificate error.
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
  // Toolchain locations the agent's own subprocesses resolve against.
  'NVM_DIR', 'VOLTA_HOME', 'ASDF_DIR', 'PYENV_ROOT', 'RBENV_ROOT',
  'GOPATH', 'GOROOT', 'CARGO_HOME', 'RUSTUP_HOME',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR',
  // Opt-out signal the operator set on purpose; agents should honour it too.
  'DO_NOT_TRACK'
]);

/**
 * Provider credentials for the model backends this harness can actually drive.
 *
 * These ARE secrets, and they are inherited on purpose: they are the agent's
 * own reason for being able to run, and withholding them means no agent starts.
 * Every name here was taken from what the app itself reads (provider config,
 * groq, crush) rather than guessed, so the list stays as short as the feature
 * set demands. A credential for anything that is NOT a model backend does not
 * belong here.
 */
const PROVIDER_ALLOW = new Set([
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GOOGLE_OAUTH_TOKEN',
  'GROQ_API_KEY',
  'DEEPSEEK_API_KEY',
  'CRUSH_PROXY_BASE_URL', 'UPSTREAM_BASE_URL'
]);

/**
 * Cloud credentials that are ONLY inherited when the operator has explicitly
 * selected that cloud as the model backend.
 *
 * Bedrock and Vertex authenticate with general-purpose cloud credentials, so
 * the same variable is either "the agent's provider credential" or "the keys to
 * the operator's entire AWS account", depending purely on intent. The flag is
 * that intent, declared by the operator. No flag, no inheritance.
 */
const BACKEND_GATED_ALLOW: ReadonlyArray<{ flag: string; names: readonly string[] }> = [
  {
    flag: 'CLAUDE_CODE_USE_BEDROCK',
    names: [
      'AWS_REGION', 'AWS_DEFAULT_REGION', 'AWS_PROFILE',
      'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN',
      'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE'
    ]
  },
  {
    flag: 'CLAUDE_CODE_USE_VERTEX',
    names: [
      'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT',
      'CLOUD_ML_REGION', 'ANTHROPIC_VERTEX_PROJECT_ID'
    ]
  }
];

/** Locale beyond LANG: the LC_* family is inherited wholesale, it carries no secret. */
const LOCALE_RE = /^LC_[A-Z_]+$/;

/** True when the operator set the flag to something meaningful, not "0"/"false"/"". */
function flagOn(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim().toLowerCase();
  return v !== '' && v !== '0' && v !== 'false' && v !== 'no';
}

/**
 * Decide whether one inherited variable reaches an agent PTY.
 * Exported so the allowlist can be tested directly, name by name.
 */
export function isInheritable(name: string, parentEnv: NodeJS.ProcessEnv): boolean {
  // The original defect, pinned: a session marker never rides along, even if
  // some future edit adds one of these names to a list above.
  if (CLAUDE_MARKER_RE.test(name) && !CLAUDE_CONFIG_KEEP.has(name)) return false;
  if (CLAUDE_CONFIG_KEEP.has(name)) return true;
  if (BASE_ALLOW.has(name)) return true;
  if (PROVIDER_ALLOW.has(name)) return true;
  if (LOCALE_RE.test(name)) return true;
  for (const { flag, names } of BACKEND_GATED_ALLOW) {
    if (names.includes(name) && flagOn(parentEnv[flag])) return true;
  }
  return false;
}

export function buildPtyEnv(
  parentEnv: NodeJS.ProcessEnv,
  userPath: string,
  agentEnv?: Record<string, string>,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  // Layer 1 — inherit only what is named. Only this layer is filtered: a value
  // set deliberately via `agentEnv` below survives, so per-agent environment
  // overrides (and future per-agent env features) cannot be silently dropped.
  const inherited: Record<string, string> = {};
  for (const [k, v] of Object.entries(parentEnv)) {
    if (v === undefined) continue;
    if (!isInheritable(k, parentEnv)) continue;
    inherited[k] = v;
  }
  return {
    ...inherited,
    PATH: userPath,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    // Help apps that look for a real interactive shell
    FORCE_COLOR: '1',
    // A Finder/Dock-launched Electron app inherits NO locale from launchd
    // (`launchctl getenv LANG` is empty), so without this every child runs in
    // the C/POSIX locale — where macOS's CoreFoundation default text encoding
    // is Mac OS Roman (__CF_USER_TEXT_ENCODING=<uid>:0:0). Any locale-sensitive
    // tool an agent runs then decodes UTF-8 as MacRoman and paints mojibake
    // into the grid ("—" → "‚Äî"), which copy faithfully reproduces. This
    // terminal IS UTF-8 (xterm.js + Unicode11), so say so.
    //
    // LC_CTYPE only, deliberately: it is the character-encoding category. Using
    // LC_ALL would also override collation and date formatting for every user
    // who never exported a locale. A locale the user really did export wins.
    ...(platform === 'win32'
      ? {}
      : {
          LANG: parentEnv.LANG ?? 'en_US.UTF-8',
          LC_CTYPE:
            parentEnv.LC_ALL ?? parentEnv.LC_CTYPE ?? parentEnv.LANG ?? 'en_US.UTF-8'
        }),
    // Per-agent hive identity (AGENT_ID, HIVE_ROOT, …) when provided.
    ...(agentEnv ?? {})
  };
}
