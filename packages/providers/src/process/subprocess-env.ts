/**
 * The environment handed to an agent CLI. The desktop app's own environment can carry unrelated
 * secrets (cloud credentials, tokens), and an agent with shell access could read them, so only
 * named essentials pass through: system and locale variables, proxy and TLS settings, and the
 * agent's own configuration prefixes. Unknown variables are dropped by default.
 */
const ALLOWED_NAMES: ReadonlySet<string> = new Set(
  [
    'PATH',
    'HOME',
    'SHELL',
    'USER',
    'LOGNAME',
    'TERM',
    'COLORTERM',
    'TZ',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LANGUAGE',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'NODE_EXTRA_CA_CERTS',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'SYSTEMROOT',
    'SYSTEMDRIVE',
    'WINDIR',
    'PATHEXT',
    'COMSPEC',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'USERNAME',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'PROGRAMDATA',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS',
    'OS',
  ].map((name) => name.toUpperCase()),
);

const ALLOWED_PREFIXES: readonly string[] = ['ANTHROPIC_', 'CLAUDE_', 'LC_', 'XDG_'];

export function isAllowedEnvVar(name: string): boolean {
  const upper = name.toUpperCase();
  return ALLOWED_NAMES.has(upper) || ALLOWED_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

/**
 * API credentials that make the CLI bill an API account instead of the subscription it is signed
 * in with. A key exported in a shell profile would otherwise win over the login without anyone
 * noticing, so they pass only with an explicit opt-in.
 */
const API_CREDENTIAL_NAMES: ReadonlySet<string> = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
]);

export interface SubprocessEnvOptions {
  readonly overrides?: Readonly<Record<string, string>>;
  /** Forward `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`. Off unless the user opts in. */
  readonly allowApiCredentials?: boolean;
}

export function buildSubprocessEnv(
  parent: NodeJS.ProcessEnv,
  options: SubprocessEnvOptions = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parent)) {
    if (value === undefined || !isAllowedEnvVar(key)) continue;
    if (options.allowApiCredentials !== true && API_CREDENTIAL_NAMES.has(key.toUpperCase())) {
      continue;
    }
    out[key] = value;
  }
  return { ...out, ...options.overrides };
}
