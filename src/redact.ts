/**
 * Everything mcp-wtf reports passes through here on its way out.
 *
 * Two sources of knowledge are combined. The config says what the credentials
 * are, so those exact values are masked wherever they turn up -- in a stack
 * trace, an argument dump, a URL a server echoes back. Everything else was
 * written by someone else and has to be recognised by its shape or by the name
 * next to it, which is a best effort: a bare password in the middle of a
 * sentence looks like any other word.
 *
 * It is applied where results leave the engine rather than where they are
 * printed, so the CLI, `--json`, the library and the editor extension all get
 * the same treatment.
 */

const REDACTED = '<redacted>'

/** The parts of a server definition that can hold a credential. */
export interface SecretSource {
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

type OnSecret = (secret: string) => void

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const SECRET_WORD =
  /^(?:keys?|auth|authorization|authentication|pass|pwd|pat|dsn|cookies?|jwt|bearer|session|sid|sig|signature|sas|salt|seed|mnemonic|pin)$/
const SECRET_PART = /token|secret|passw|passphrase|apikey|accesskey|accountkey|privatekey|credential/

/** `TOKEN_FILE`, `AUTH_TYPE`: about a credential, and useful to read. */
const DESCRIBES =
  /^(?:file|path|dir|directory|url|uri|endpoint|host|hostname|port|type|mode|method|name|enabled|disabled|required|timeout|ttl|region|scheme|sock|socket|count|limit|length|size|expiry|expires)$/

function isCredentialName(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  if (words.length === 0 || DESCRIBES.test(words[words.length - 1]!)) return false
  return words.some((w) => SECRET_WORD.test(w) || SECRET_PART.test(w)) || SECRET_PART.test(words.join(''))
}

/** Values that explain a failure rather than give anything away. */
const NOT_A_SECRET =
  /^(?:<[^<>]*>?|\*+|\.{3}|\$\{[^}]*\}?|\$[A-Z_]+|null|undefined|none|nil|nan|true|false|yes|no|on|off|missing|required|invalid|expired|empty|unset|not|is|was|are|and|or|in|at|to|for|from|must|should|cannot|can|could|has|have|with|needs?|requires?|provided|option|flag|argument|value|header|error|failed|oauth2?|bearer|basic|E[A-Z]{3,}|\w*Error)[.:]?$/i

/** Letters and digits mixed in one long run: an id or a key, not a name. */
function looksOpaque(value: string, min = 12): boolean {
  return value.split(/[^A-Za-z0-9]+/).some((run) => run.length >= min && /[A-Za-z]/.test(run) && (run.match(/[0-9]/g) ?? []).length >= 2)
}

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

/** Colour codes would otherwise sit between a name and its value. */
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

const PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g

const URL_LIKE = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)([^\s"'<>`\\]+)/gi

const AUTH_HEADER =
  /((?:proxy-)?authorization\\?["']?\s*[:=]\s*\\?["']?)(?:((?:bearer|basic|token|digest|negotiate|apikey|api-key)\s+)([^\s"',;\\]+)|([^\s"',;\\]+(?:[ \t]+[^\s"',;\\]+)?))/gi

const COOKIE_HEADER = /((?:set-)?cookie\\?["']?\s*[:=]\s*\\?["']?)([^\s"'\\][^"'\r\n\\]*)/gi

const BEARER = /\b(bearer\s+)(?!\w+=["'\w])([A-Za-z0-9._~+/=-]{8,})/gi

/** `DB_PASS=p&ss,word` at the start of a line is an env dump: take all of it. */
const ENV_LINE = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(=)([^\s"'].*)$/gm

const SECRET_NAME =
  '(?:api[ _-]?key|access[_-]?key|account[_-]?key|private[_-]?key|signing[_-]?key|encryption[_-]?key|secret|token|password|passwd|passphrase|(?<![A-Za-z])pass|pwd|credential|[_-]key)'
const QUOTED = '\\\\"(?:(?!\\\\")[^\\n])*(?:\\\\"|$)|"(?:[^"\\\\\\n]|\\\\.)*(?:"|$)|\'(?:[^\'\\\\\\n]|\\\\.)*(?:\'|$)|`[^`\\n]*(?:`|$)'

/** `api_key=...`, `"password": "..."`, `secretAccessKey: '...'`. */
const KEYED_VALUE = new RegExp(
  `(${SECRET_NAME}s?(?:AccessKey|Key|Value)?(?:[_.-][A-Za-z0-9_.-]{0,40})?)((?:\\\\?["'\`])?\\s*(?:=>|[:=])\\s*)(${QUOTED}|[^\\s"'\`,;&)\\]}\\\\]+)`,
  'gim',
)

/** `--token abc`. The `=` form is covered above for most names, not for all. */
const FLAG_VALUE = new RegExp(`(--?[A-Za-z][A-Za-z0-9_.-]{0,60})(=|[ \\t]+)(${QUOTED}|[^\\s"'\`-][^\\s"'\`]*)`, 'gm')

/** `invalid token abc123`: only when the word after it cannot be a word. */
const LOOSE_VALUE = /\b((?:token|key|secret|password)\s+["'`]?)([A-Za-z0-9_.~+/=-]{8,})/gi

/** Shapes that are a credential wherever they turn up, with no key to name them. */
const TOKEN_SHAPES: RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g, // GitHub
  /github_pat_[A-Za-z0-9_]{16,}/g,
  /glpat-[A-Za-z0-9_-]{16,}/g, // GitLab
  /sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic
  /\b[a-z]{2,6}_(?:live|test|api)_[A-Za-z0-9]{10,}/g, // Stripe, Linear
  /xox[abeprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /xapp-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, // AWS
  /AIza[A-Za-z0-9_-]{30,}/g, // Google
  /ya29\.[A-Za-z0-9_-]{10,}/g,
  /\b(?:npm|hf|ntn|secret|gsk|whsec|figd|shpat|sbp|dop_v1)_[A-Za-z0-9_-]{16,}/g,
  /SG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // SendGrid
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.?[A-Za-z0-9_-]*/g, // JWT
  /\b[A-Fa-f0-9]{32,}\b/g, // hex digests and hex-encoded keys
]

/** Long opaque runs: a token if it mixes cases and digits, a word if it does not. */
const OPAQUE_RUN = /[A-Za-z0-9+_=-]{28,}/g
const mixesEverything = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /[0-9]/.test(s)

/** Base64 has slashes in it, and so do paths; paths have shorter pieces. */
const BASE64_RUN = /(?<![A-Za-z0-9+/=._~:-])[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/=._-])/g

/** Swap the content of a value for the mask, keeping whatever quotes it. */
function maskValue(value: string, onSecret?: OnSecret): string {
  const open = /^\\?["'`]/.exec(value)?.[0] ?? ''
  const close = open && value.length > open.length && value.endsWith(open) ? open : ''
  const inner = value.slice(open.length, value.length - close.length)
  if (!/[A-Za-z0-9]/.test(inner) || NOT_A_SECRET.test(inner)) return value
  onSecret?.(inner)
  return open + REDACTED + close
}

/** Credentials in a URL: before the @, in the query, or as a path segment. */
function maskUrl(scheme: string, rest: string, onSecret?: OnSecret): string {
  const web = /^(?:https?|wss?):/i.test(scheme)
  let body = rest
  let head = ''

  const end = body.search(/[/?#]/)
  const authority = end === -1 ? body : body.slice(0, end)
  const port = authority.slice(authority.lastIndexOf(':') + 1)
  const oddPort = authority.includes(':') && !authority.startsWith('[') && !/^\d*$/.test(port)
  // An unescaped password can contain a slash or an @. Only a database URL, or
  // one whose "port" is not a number, is worth reading that generously: a
  // package URL has an innocent @ in its path.
  const at = !web || oddPort ? body.split(/[?#]/)[0]!.lastIndexOf('@') : authority.lastIndexOf('@')
  if (at !== -1) {
    const userinfo = body.slice(0, at)
    const colon = userinfo.indexOf(':')
    const secret = colon === -1 ? userinfo : userinfo.slice(colon + 1)
    onSecret?.(secret)
    if (colon > 0 && looksOpaque(userinfo.slice(0, colon))) onSecret?.(userinfo.slice(0, colon))
    head = `${REDACTED}@`
    body = body.slice(at + 1)
  } else if (oddPort && !/[${}]/.test(port)) {
    // Cut short before the @: everything after the colon is the password.
    const colon = authority.indexOf(':')
    onSecret?.(body.slice(colon + 1))
    return `${scheme}${body.slice(0, colon)}:${REDACTED}`
  }

  const [, path = '', query = ''] = /^([^?#]*)([\s\S]*)$/.exec(body)!
  const maskedPath = web
    ? path.replace(/(?<=\/)[A-Za-z0-9_=-]{20,}(?=\/|$)/g, (segment) => {
        if (!looksOpaque(segment)) return segment
        onSecret?.(segment)
        return REDACTED
      })
    : path
  const maskedQuery = query.replace(/([?&#;])([^=&#;]+)=([^&#;]*)/g, (whole, sep: string, key: string, value: string) => {
    if (value === '' || value === REDACTED) return whole
    if (!isCredentialName(key) && !/^(?:code|access)$/i.test(key) && !looksOpaque(value, 20)) return whole
    onSecret?.(value)
    return `${sep}${key}=${REDACTED}`
  })
  return scheme + head + maskedPath + maskedQuery
}

const redactUrls = (text: string, onSecret?: OnSecret) =>
  text.replace(URL_LIKE, (_m, scheme: string, rest: string) => maskUrl(scheme, rest, onSecret))

function redactPatterns(text: string, onSecret?: OnSecret): string {
  const whole = (secret: string) => {
    onSecret?.(secret)
    return REDACTED
  }
  let out = redactUrls(text.replace(ANSI, '').replace(PEM, whole), onSecret)
  out = out.replace(AUTH_HEADER, (_m, key: string, scheme: string | undefined, known: string | undefined, other: string | undefined) =>
    known !== undefined ? `${key}${scheme}${maskValue(known, onSecret)}` : `${key}${other!.startsWith('<') ? other : maskValue(other!, onSecret)}`,
  )
  out = out.replace(COOKIE_HEADER, (_m, key: string, value: string) => key + maskValue(value, onSecret))
  out = out.replace(BEARER, (m, scheme: string, value: string) =>
    /[0-9]/.test(value) || mixesEverything(value) || value.length >= 20 ? scheme + whole(value) : m,
  )
  out = out.replace(ENV_LINE, (m, lead: string, name: string, eq: string, value: string) => {
    // Several assignments on one line are left to the rule below.
    if (!isCredentialName(name) || /\s/.test(value)) return m
    return lead + name + eq + maskValue(value, onSecret)
  })
  out = out.replace(KEYED_VALUE, (m, key: string, sep: string, value: string) => {
    if (DESCRIBES.test(key.split(/[_.-]/).pop()!.toLowerCase())) return m
    if (/^(?:tokens?|pass)$/i.test(key) && /^\d{1,9}$/.test(value)) return m // a count, not a credential
    return key + sep + maskValue(value, onSecret)
  })
  out = out.replace(FLAG_VALUE, (m, flag: string, sep: string, value: string) =>
    isCredentialName(flag) ? flag + sep + maskValue(value, onSecret) : m,
  )
  out = out.replace(LOOSE_VALUE, (m, lead: string, value: string) =>
    /[0-9]/.test(value) && /[A-Za-z]/.test(value) ? lead + whole(value) : m,
  )
  for (const shape of TOKEN_SHAPES) out = out.replace(shape, whole)
  out = out.replace(OPAQUE_RUN, (run) =>
    mixesEverything(run) && run.split(/[_=+-]+/).some((part) => part.length >= 16) ? whole(run) : run,
  )
  out = out.replace(BASE64_RUN, (run) =>
    mixesEverything(run) && run.split('/').some((part) => part.length >= 20) ? whole(run) : run,
  )
  return out
}

/** Mask what can be recognised as a credential without knowing the config. */
export function redactSecrets(text: string): string {
  return redactPatterns(text)
}

/** Redact, collapse whitespace and clip -- the form used for quoted evidence. */
export function quoteLine(line: string, max = 200, redact: (text: string) => string = redactSecrets): string {
  const clean = redact(line).replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}...` : clean
}

// ---------------------------------------------------------------------------
// What the config knows
// ---------------------------------------------------------------------------

/** Placeholders are the diagnosis, and settings are not credentials. */
const HARMLESS_VALUE =
  /^(?:your[-_ ].*|<[^>]*>|x{3,}|\.{3}|todo|changeme|change[-_ ]me|replace[-_ ]?this|sk-your.*|\$\{.*\}|\$[A-Z_]+|%[A-Z_]+%|true|false|yes|no|none|null|undefined|on|off|enabled|disabled|debug|info|warn|error|basic|bearer|oauth2?|token|localhost|production|development|\d{1,5})$/i

const LOOKS_LIKE_PATH = /^(?:~?\/|\.{1,2}[\\/]|[A-Za-z]:[\\/])[^+=\n]*$/
const PLAIN_URL = /^[a-z][a-z0-9+.-]*:\/\/[^@\s]*$/i

/** The values worth hunting for in text, out of one value from a config. */
function secretsIn(value: string, onSecret: OnSecret): void {
  redactPatterns(value, onSecret) // the password of a URL, the token in a JSON blob
  const bare = value.trim().replace(/^(?:bearer|basic|token|apikey|api-key)\s+/i, '')
  if (HARMLESS_VALUE.test(bare) || LOOKS_LIKE_PATH.test(bare) || PLAIN_URL.test(bare)) return
  onSecret(bare)
  // Servers log line by line, so a multi-line key has to match by the line.
  if (bare.includes('\n')) for (const line of bare.split(/\r?\n/)) if (line.trim().length >= 8) onSecret(line.trim())
}

/** Mask the arguments of a command line, where position is what gives a value away. */
function maskArgs(args: string[], onSecret?: OnSecret): string[] {
  const hit = (value: string) => {
    if (value === '' || HARMLESS_VALUE.test(value)) return value
    if (onSecret) secretsIn(value, onSecret)
    return REDACTED
  }
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const previous = args[i - 1] ?? ''
    // `--api-key=x`, `KEY=x`, `X-Api-Key: x`
    const pair = /^(-{0,2}[A-Za-z_][\w.-]*(?:=|:\s*))([\s\S]+)$/.exec(arg)
    if (/^-{1,2}[A-Za-z][\w.-]*$/.test(previous) && isCredentialName(previous) && !arg.startsWith('--')) out.push(hit(arg))
    else if (/^(?:-u|--user)$/.test(previous) && /^[^:/\s]+:[^/\s]/.test(arg)) out.push(hit(arg))
    else if (pair && isCredentialName(pair[1]!) && !pair[2]!.startsWith('//')) out.push(pair[1] + hit(pair[2]!))
    else if (/^[A-Za-z0-9_=+-]{16,}$/.test(arg) && looksOpaque(arg)) out.push(hit(arg))
    else out.push(redactPatterns(arg, onSecret))
  }
  return out
}

/** The env and header names that were masked before isCredentialName existed. */
const CREDENTIAL_KEY = /(token|key|secret|password|credential|auth|cookie)/i

function maskValues(record: Record<string, string> | undefined, text: (s: string) => string): Record<string, string> | undefined {
  if (!record) return record
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(record)) {
    const secret = CREDENTIAL_KEY.test(key) || isCredentialName(key)
    out[key] = typeof value !== 'string' ? value : secret && value !== '' ? REDACTED : text(value)
  }
  return out
}

/** A hand-edited config can hold a number or an object where a string belongs. */
const strings = (record: Record<string, unknown> | undefined) =>
  Object.entries(record ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string')

function collectSecrets(sources: SecretSource[]): Set<string> {
  const found = new Set<string>()
  const add: OnSecret = (secret) => {
    const value = secret.trim()
    if (value.length >= 4 && !value.includes(REDACTED) && !HARMLESS_VALUE.test(value)) found.add(value)
  }
  for (const source of sources) {
    for (const [key, value] of [...strings(source.env), ...strings(source.headers)]) {
      if (isCredentialName(key)) secretsIn(value, add)
      else redactPatterns(value, add)
    }
    maskArgs(source.args ?? [], add)
    // "command": "npx -y server --token x" is a mistake this tool diagnoses.
    if (source.command) maskArgs(source.command.split(/\s+/), add)
    if (source.url) redactPatterns(source.url, add)
  }
  // Servers inherit this process's environment, and can print it.
  for (const [key, value] of Object.entries(process.env)) {
    if (value && value.length >= 8 && isCredentialName(key)) secretsIn(value, add)
  }
  return found
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The same value as it looks inside JSON, a URL, or a Basic header. */
function spellings(secret: string): string[] {
  const out = [secret, JSON.stringify(secret).slice(1, -1)]
  try {
    out.push(encodeURIComponent(secret), decodeURIComponent(secret))
  } catch {
    /* Not percent-encoded after all. */
  }
  if (secret.length >= 8) out.push(Buffer.from(secret).toString('base64'))
  return out.filter((s) => s.length >= 4)
}

export interface Redactor {
  /** Mask one string. */
  text(value: string): string
  /** Mask a list of lines, including a value that spans several of them. */
  lines(values: string[]): string[]
  /** Mask every string inside a plain object, leaving its shape alone. */
  deep<T>(value: T): T
  /** Mask a server definition. */
  spec<T extends SecretSource>(spec: T): T
}

/** A redactor that knows the credentials of the given servers. */
export function createRedactor(sources: SecretSource[] = []): Redactor {
  const known = [...new Set([...collectSecrets(sources)].flatMap(spellings))].sort((a, b) => b.length - a.length)
  // Short values are only masked as whole words, or "test" would eat "latest".
  const pattern = known.length
    ? new RegExp(known.map((s) => (s.length < 8 ? `(?<![A-Za-z0-9])${escapeRegExp(s)}(?![A-Za-z0-9])` : escapeRegExp(s))).join('|'), 'g')
    : null

  /** A length limit can cut a value in half, and half of it is still a leak. */
  const maskCut = (line: string): string => {
    let out = line
    for (const cut of [...line.matchAll(/\s?(?:\.\.\.|…)|$/g)].reverse()) {
      const before = line.slice(0, cut.index)
      for (const secret of known) {
        let size = Math.min(secret.length - 1, before.length)
        while (size >= 6 && !before.endsWith(secret.slice(0, size))) size--
        if (size < 6) continue
        out = before.slice(0, before.length - size) + REDACTED + out.slice(cut.index)
        break
      }
    }
    return out
  }

  const text = (value: string): string => {
    // URLs first, while the user name still has its password next to it.
    let out = redactUrls(value.replace(ANSI, ''))
    if (pattern) {
      out = out.replace(pattern, REDACTED)
      out = out.split('\n').map(maskCut).join('\n')
    }
    return redactPatterns(out)
  }

  const lines = (values: string[]): string[] => (values.length === 0 ? [] : text(values.join('\n')).split('\n'))

  const deep = <T>(value: T): T => {
    if (typeof value === 'string') return text(value) as T
    if (Array.isArray(value)) return value.map(deep) as T
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)])) as T
    }
    return value
  }

  const spec = <T extends SecretSource>(value: T): T => {
    const out = { ...value }
    if (value.args) out.args = maskArgs(value.args).map(text)
    if (value.command) out.command = text(value.command)
    if (value.url) out.url = text(value.url)
    if (value.env) out.env = maskValues(value.env, text)
    if (value.headers) out.headers = maskValues(value.headers, text)
    const named = out as T & { name?: unknown }
    if (typeof named.name === 'string') named.name = text(named.name)
    return out
  }

  return { text, lines, deep, spec }
}

/** Mask one result and the server definition it carries. */
export function redactSpecSecrets<T extends { spec: SecretSource }>(result: T, redactor: Redactor = createRedactor([result.spec])): T {
  const { spec, ...rest } = result
  return { ...redactor.deep(rest), spec: redactor.spec(spec) } as unknown as T
}
