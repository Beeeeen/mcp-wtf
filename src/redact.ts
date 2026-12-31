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
  /^(?:keys?|auth|oauth|authorization|authentication|pass|pw|pwd|pat|creds?|dsn|cookies?|jwt|bearer|session|sessionid|sid|sig|signature|sas|salt|seed|mnemonic|pin|[a-z]{3,}key)$/
const SECRET_PART = /token(?!iz)|secret|passw|passphrase|apikey|accesskey|accountkey|privatekey|credential/

/** `TOKEN_FILE`, `AUTH_TYPE`, `KeyError`: about a credential, and useful to read. */
const DESCRIBES =
  /^(?:file|path|dir|directory|url|uri|endpoint|host|hostname|port|type|mode|method|name|enabled|disabled|required|timeout|ttl|region|scheme|sock|socket|count|limit|length|size|expiry|expires|error|exception)$/

/** `foreign_key`, `cache-key`: keys that open nothing. */
const ORDINARY_KEY = /^(?:foreign|primary|public|sort|partition|cache|unique|composite|index|registry|hot|lookup)$/

function isCredentialName(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((w) => w.replace(/\d+$/, ''))
    .filter(Boolean)
  const last = words[words.length - 1]
  if (last === undefined || DESCRIBES.test(last)) return false
  if (/^keys?$/.test(last) && words.length > 1 && ORDINARY_KEY.test(words[words.length - 2]!)) return false
  return words.some((w) => SECRET_WORD.test(w) || SECRET_PART.test(w)) || SECRET_PART.test(words.join(''))
}

/** Never a credential, whatever it is assigned to. */
const PLACEHOLDER_VALUE =
  /^(?:(?:[A-Za-z-]+\s+)?<[^<>]*>?|\*+|\.{3}|\$\{[^}]*\}?|null|undefined|none|nil|nan|true|false)$/i
const VARIABLE = /^(?:[A-Za-z-]+\s+)?(?:\$[A-Z_][A-Z0-9_]*|%[A-Z_][A-Z0-9_]*%)$/

/** After a colon or a flag, the next word may be the explanation instead. */
const EXPLANATION =
  /^(?:yes|no|on|off|missing|required|requires?|invalid|expired|revoked|malformed|empty|unset|unknown|unauthorized|forbidden|denied|permission|disabled|wrong|incorrect|bad|too|not|is|isn't|was|are|and|or|in|at|to|for|from|of|must|should|cannot|can't|can|could|couldn't|does|doesn't|did|didn't|has|have|with|without|needs?|provided|please|set|check|see|use|using|unable|unexpected|already|option|flag|argument|value|field|header|error|failed|failure|parse|parsing|expected|received|signature|verification|authentication|contains|takes|duplicate|started|input|key|token|read|write|string|number|object|array|integer|boolean|oauth2?|jwt|bearer|basic|the|a|an|this|that|your|[A-Za-z]*Error)$/i
const ERRNO = /^E(?:NOENT|ACCES|PERM|EXIST|ISDIR|NOTDIR|PIPE|INVAL|MFILE|AUTH|PROTO|TIMEDOUT|TIMEOUT|HOSTUNREACH|NETUNREACH|ADDRINUSE|CONN[A-Z]+|AI_AGAIN|NOTFOUND|401|403|404)$/

/** Letters and digits mixed in one long run: an id or a key, not a name. */
function looksOpaque(value: string, min = 12): boolean {
  return value.split(/[^A-Za-z0-9]+/).some((run) => run.length >= min && /[A-Za-z]/.test(run) && (run.match(/[0-9]/g) ?? []).length >= 2)
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

/** Colour codes would otherwise sit between a name and its value. */
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

const PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g

const URL_LIKE = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)([^\s"'<>`\\]+)/gi

/** `root:pw@tcp(db)/app`, `admin:pw@host/path`: a login with no scheme before it. */
const BARE_LOGIN = /(?<![\w./@:-])(?!(?:npm|file|git|node|jsr|workspace|https?):)([\w.-]+):([^\s:@/"'`<>]+)@(?=(?:tcp|unix)\(|(?!sha256:)[\w.-]+[:/])/gi

const AUTH_HEADER =
  /((?:proxy-)?authorization\\*["']?[ \t]*[:=][ \t]*\\*["']?)(?:((?:bearer|basic|token|digest|negotiate|apikey|api-key)[ \t]+)(\w+=\\*["'][^\r\n]*|[^\s"',;\\]+)|([^\s"',;\\[(]+(?:[ \t]+\\*["']?[^\s"',;\\]+)?))/gi

/** Quoted, a cookie ends at the quote; as a header line, at the end of it. */
const COOKIE_HEADER = /((?:set-)?cookie)(?:(\\*["'][ \t]*[:=][ \t]*\\*["'])([^"'\r\n\\]+)|([ \t]*[:=][ \t]*)([^\s"'[\\][^\r\n]*))/gi

const BEARER = /\b(bearer\s+)(?!\w+=["'\w])([A-Za-z0-9._~+/=-]{8,})/gi

/** `{"name": "DB_PASSWORD", "value": "..."}`, the same in YAML, and `<add key="ApiKey" value="..."/>`. */
const NAMED_VALUE = /\b(?:name|key)["']?\s*[:=]\s*["']?([\w.-]+)["']?[\s,;]+["']?value["']?\s*[:=]\s*/gi

/** `["--api-key", "..."]`, `(b'x-api-key', b'...')`. */
const QUOTED_PAIR = /["'](-{0,2}[\w.-]+)["']\s*,\s*(?=[bu]?["'][^-])/g

const XML_VALUE = /(<([A-Za-z][\w:.-]*)>)([^<>]+)(?=<\/\2>)/g

const USER_FLAG = /(?<=\s)(-u[ \t]*|--user[ =])([^\s:"']+):([^\s"']+)/g

/** A name and the separator after it. What follows is read by `valueAt`. */
const KEY = /(?<![\w.-])(-{0,2}\w[\w.-]*)\\*(?:["'`]|&quot;|&#34;)?[ \t]*(?:=>|:=|[:=])[ \t]*/g

const FLAG = /(?<![\w.-])(--?[A-Za-z][\w.-]*)[ \t]+(?=[^\s-])/g

/** `invalid token abc123`, `password is abc123`, a table row: only when the word after it cannot be a word. */
const LOOSE_VALUE = /(?<![\w-])([\w-]*(?:token|key|secret|password)[ \t]+(?:(?:is|to|\|)[ \t]+|for [\w.@-]+:[ \t]+)?["'`]?)([A-Za-z0-9_.~+/=-]{8,})/gi

/** A password with spaces in it, in a dump of the environment. */
const ENV_PASSWORD = /^((?:export )?[A-Z0-9_]{0,60}PASS[A-Z]{0,20}=)([^\s"'<](?=[^\n]* )[^\n=]+)$/gm

/** A URL inside a URL: `next=https%3A%2F%2Fh%2F%3Fapi_key%3D...`. */
const ENCODED_PAIR = /(?<![\w.-])([\w.-]+)%3D((?:(?!%26)[^&\s"'<>])+)/gi

const OAUTH_CODE = /([?&]code=)([^&\s"'<>]{8,})/gi

/** `mysql -psecret` and Oracle's `scott/secret@//host`. */
const MYSQL_FLAG = /((?<![\w-])(?:mysql|mariadb)[\w-]*[ \t][^\n]{0,200}?(?<=\s)-p)([^\s"']+)/g
const ORACLE_LOGIN = /(?<![\w$#/])([\w$#]+\/)([^\s@/"']+)(?=@\/\/)/g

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
  /\b(?:npm|hf|ntn|secret|gsk|whsec|figd|shpat|shpss|sbp|do[op]_v1)_[A-Za-z0-9_-]{16,}/g,
  /SG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // SendGrid
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.?[A-Za-z0-9_-]*/g, // JWT
  /(?<![A-Fa-f0-9]|sha256:)[A-Fa-f0-9]{32,}/g, // hex digests and hex-encoded keys
]

/** Long opaque runs: a token if it mixes cases and digits, a word if it does not. */
const OPAQUE_RUN = /[A-Za-z0-9+_=-]{28,}/g
const mixesEverything = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /[0-9]/.test(s)

/** Base64 has slashes in it, and so do paths; paths have shorter pieces. */
const BASE64_RUN = /(?<![A-Za-z0-9+/=._~:-])[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/=._-])/g

/**
 * Swap the content of a value for the mask, keeping whatever quotes it.
 * `loose` is for places where the next word may be prose rather than a value.
 */
function maskValue(value: string, onSecret?: OnSecret, loose = true): string {
  const open = /^\\*["'`]/.exec(value)?.[0] ?? ''
  const close = open && value.length > open.length && value.endsWith(open) ? open : ''
  let inner = value.slice(open.length, value.length - close.length)
  let rest = ''
  if (!open) {
    // `(token=abc)."` -- the closing punctuation belongs to the sentence.
    rest = /[)\]}"'`.,;:\\]*$/.exec(inner)![0]
    inner = inner.slice(0, inner.length - rest.length)
  }
  if (!/[A-Za-z0-9]/.test(inner) || PLACEHOLDER_VALUE.test(inner) || VARIABLE.test(inner)) return value
  if (loose && (EXPLANATION.test(inner) || ERRNO.test(inner))) return value
  onSecret?.(inner)
  return open + REDACTED + rest + close
}

/** Credentials in a URL: before the @, in the query, or as a path segment. */
function maskUrl(scheme: string, rest: string, onSecret?: OnSecret): string {
  const web = scheme === '' || /^(?:https?|wss?):/i.test(scheme)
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
    ? path.replace(/(?<=\/)[A-Za-z0-9_=%-]{16,}(?=\/|[,.;:)\]]*$)/g, (segment) => {
        if (!looksOpaque(segment) && !UUID.test(segment)) return segment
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

const QUOTED_VALUE = /(\\+)"(?:(?!(?<!\\)\1")[^\n])*(?:(?<!\\)\1"|$)|"(?:[^"\\\n]|\\.)*(?:"|$)|'(?:[^'\\\n]|\\.)*(?:'|$)|`[^`\n]*(?:`|$)/my
const LIST_VALUE = /[[(]\s*[bu]?(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')(?:\s*,\s*[bu]?(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'))*/y
const YAML_BLOCK = /[|>][+-]?[ \t]*\n(?:[ \t]+[^\n]*(?:\n|$))+/y
const WRAPPER = /(?:Some\(|\[[ \t]*|\([ \t]*|[bru]{1,2}(?=["']))+/y
/** Google app passwords are shown, and pasted, in four groups of four. */
const APP_PASSWORD = /[a-z]{4} [a-z]{4} [a-z]{4} [a-z]{4}(?![a-z])/y
const REST_OF_LINE = /[^\n]+/y
/** `password:` with its value alone on the next line. */
const NEXT_LINE = /\r?\n[ \t]+(?![A-Z0-9_]+[ \t]*(?:\n|$))[^\s:-][^\s:]*(?=[ \t]*(?:\r?\n|$))/y
const QUERY_VALUE = /[^\s"'`&#]+/y
const BARE_VALUE = /(?:(?:bearer|basic|token|bot)[ \t]+)?\S+/iy

function matchAt(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? null
}

/** Mask whatever value starts at `at`. Returns the replacement and its length. */
function valueAt(text: string, at: number, name: string, before: string, separator: string, onSecret?: OnSecret): { length: number; masked: string } {
  const loose = !separator.includes('=')
  const block = matchAt(YAML_BLOCK, text, at)
  if (block && loose) {
    const head = block.slice(0, block.indexOf('\n') + 1)
    for (const line of block.slice(head.length).split('\n')) if (line.trim()) onSecret?.(line.trim())
    return { length: block.length, masked: `${head}  ${REDACTED}${block.endsWith('\n') ? '\n' : ''}` }
  }
  const list = matchAt(LIST_VALUE, text, at)
  if (list) {
    const masked = list.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (v) => maskValue(v, onSecret, false))
    return { length: list.length, masked }
  }
  const below = loose && separator.includes(':') ? matchAt(NEXT_LINE, text, at) : null
  if (below) {
    const value = below.trimStart()
    return { length: below.length, masked: below.slice(0, below.length - value.length) + maskValue(value, onSecret) }
  }
  const wrapper = matchAt(WRAPPER, text, at) ?? ''
  const start = at + wrapper.length
  const quoted = matchAt(QUOTED_VALUE, text, start)
  if (quoted) return { length: wrapper.length + quoted.length, masked: wrapper + maskValue(quoted, onSecret, false) }

  const phrase = /mnemonic|seed|phrase/i.test(name) ? matchAt(REST_OF_LINE, text, start) : matchAt(APP_PASSWORD, text, start)
  const bare = phrase ?? matchAt(/[?&]/.test(before) ? QUERY_VALUE : BARE_VALUE, text, start)
  if (!bare) return { length: 0, masked: '' }
  // Counts: `max_tokens=4096`, `pass: 12`.
  if (/(?:tokens?|pass)$/i.test(name) && /^\d{1,9}[),;\]}]*$/.test(bare)) return { length: 0, masked: '' }
  // `"auth":{"pass":"x"}` in a config value: the parts turn up on their own.
  if (onSecret && bare.startsWith('{')) redactPatterns(bare.slice(1), onSecret)
  return { length: wrapper.length + bare.length, masked: wrapper + maskValue(bare, onSecret, loose) }
}

/** Mask the value after every name that `find` matches and that names a credential. */
function maskNamed(text: string, find: RegExp, onSecret?: OnSecret): string {
  let out = ''
  let done = 0
  find.lastIndex = 0
  for (let m = find.exec(text); m; m = find.exec(text)) {
    const at = m.index + m[0].length
    if (!isCredentialName(m[1]!)) continue
    const { length, masked } = valueAt(text, at, m[1]!, text[m.index - 1] ?? '', m[0].slice(m[0].indexOf(m[1]!) + m[1]!.length), onSecret)
    if (length === 0) continue
    out += text.slice(done, at) + masked
    done = at + length
    find.lastIndex = done
  }
  return out + text.slice(done)
}

function redactPatterns(text: string, onSecret?: OnSecret): string {
  const whole = (secret: string) => {
    onSecret?.(secret)
    return REDACTED
  }
  let out = redactUrls(text.replace(ANSI, '').replace(PEM, whole), onSecret)
  out = out.replace(BARE_LOGIN, (_m, user: string, secret: string) => `${user}:${whole(secret)}@`)
  out = out.replace(USER_FLAG, (_m, flag: string, user: string, secret: string) => `${flag}${user}:${whole(secret)}`)
  out = out.replace(AUTH_HEADER, (_m, key: string, scheme: string | undefined, known: string | undefined, other: string | undefined) =>
    known !== undefined ? `${key}${scheme}${maskValue(known, onSecret)}` : `${key}${other!.startsWith('<') ? other : maskValue(other!, onSecret)}`,
  )
  out = out.replace(COOKIE_HEADER, (_m, name: string, quoted: string | undefined, inside: string, sep: string, line: string) =>
    quoted !== undefined ? name + quoted + maskValue(inside, onSecret) : name + sep + maskValue(line, onSecret),
  )
  out = out.replace(BEARER, (m, scheme: string, value: string) =>
    /[0-9]/.test(value) || mixesEverything(value) || value.length >= 20 ? scheme + whole(value) : m,
  )
  out = out.replace(ENV_PASSWORD, (_m, lead: string, value: string) => lead + maskValue(value, onSecret, false))
  out = out.replace(MYSQL_FLAG, (_m, lead: string, value: string) => lead + whole(value))
  out = out.replace(ORACLE_LOGIN, (_m, lead: string, value: string) => lead + whole(value))
  out = out.replace(OAUTH_CODE, (_m, lead: string, value: string) => lead + whole(value))
  out = out.replace(ENCODED_PAIR, (m, name: string, value: string) => (isCredentialName(name) ? `${name}%3D${whole(value)}` : m))
  out = maskNamed(out, NAMED_VALUE, onSecret)
  out = maskNamed(out, QUOTED_PAIR, onSecret)
  out = out.replace(XML_VALUE, (m, tag: string, name: string, value: string) =>
    isCredentialName(name) ? tag + maskValue(value, onSecret, false) : m,
  )
  out = maskNamed(out, KEY, onSecret)
  out = maskNamed(out, FLAG, onSecret)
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
  /^(?:your[-_ ]?(?:[a-z0-9]+[-_ ])*(?:key|token|secret|password|value|name|id|url|here)|<[^>]*>|x{3,}|\.{3}|todo|changeme|change[-_ ]me|replace[-_ ]?this|sk-your.*|\$\{[^}]*\}|true|false|yes|no|none|null|undefined|on|off|enabled|disabled|debug|info|warn|error|basic|bearer|oauth2?|token|localhost|production|development|\d{1,5})$/i

/**
 * Default passwords double as ordinary words. Hunting for them would blank out
 * "server-postgres" everywhere, and a report that says "postgres" gives
 * nothing away.
 */
const DEFAULT_PASSWORD = /^(?:postgres|postgresql|mysql|redis|mongo|mongodb|root|admin|administrator|user|guest|test|testing|example|default|demo|secret|password)$/i

/** A path has pieces; `/kD93jsn2kfQpaLw8` only starts like one. */
const looksLikePath = (value: string) =>
  /^(?:~?[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/])[^+=\n]*$/.test(value) && /.[\\/]|\.\w{1,8}$/.test(value.slice(1)) && !looksOpaque(value)
const PLAIN_URL = /^[a-z][a-z0-9+.-]*:\/\/[^@\s]*$/i

/** The values worth hunting for in text, out of one value from a config. */
function secretsIn(value: string, onSecret: OnSecret): void {
  redactPatterns(value, onSecret) // the password of a URL, the token in a JSON blob
  const bare = value.trim()
  if (HARMLESS_VALUE.test(bare) || VARIABLE.test(bare) || looksLikePath(bare) || PLAIN_URL.test(bare)) return
  onSecret(bare)
  // `Bearer x`, `Bot x`: servers usually log the second half on its own.
  const [, scheme, token] = /^([A-Za-z][\w-]*)\s+(\S+)$/.exec(bare) ?? []
  if (token) onSecret(token)
  if (token && /^basic$/i.test(scheme!)) {
    const login = Buffer.from(token, 'base64').toString()
    if (login.includes(':')) onSecret(login.slice(login.indexOf(':') + 1))
  }
  // Servers log line by line, so a multi-line key has to match by the line.
  if (bare.includes('\n')) for (const line of bare.split(/\r?\n/)) if (line.trim().length >= 8) onSecret(line.trim())
}

/** Mask the arguments of a command line, where position is what gives a value away. */
function maskArgs(args: string[], onSecret?: OnSecret): string[] {
  const hit = (value: string) => {
    if (value === '' || HARMLESS_VALUE.test(value) || VARIABLE.test(value)) return value
    if (onSecret) secretsIn(value, onSecret)
    return REDACTED
  }
  const one = (arg: string, previous: string): string => {
    if (/^-{1,2}[A-Za-z][\w.-]*$/.test(previous) && isCredentialName(previous) && !arg.startsWith('--')) return hit(arg)
    if (/^(?:-u|--user)$/.test(previous)) {
      const login = /^([^:/\s]+:)([^/\s][\s\S]*)$/.exec(arg)
      if (login) return login[1] + hit(login[2]!)
    }
    // `--api-key=x`, `KEY=x`, `X-Api-Key: x`, and `--env=KEY=x` one level down.
    const pair = /^(-{0,2}[A-Za-z_][\w.-]*(?:=|:\s*))([\s\S]+)$/.exec(arg)
    if (pair && !pair[2]!.startsWith('//')) {
      if (isCredentialName(pair[1]!)) return pair[1] + hit(pair[2]!)
      if (pair[1]!.startsWith('-')) return pair[1] + one(pair[2]!, '')
    }
    if (/^[A-Za-z0-9_=+-]{16,}$/.test(arg) && looksOpaque(arg)) return hit(arg)
    return redactPatterns(arg, onSecret)
  }
  // A hand-edited config can hold a number where a string belongs.
  return args.map((arg, i) => one(String(arg), String(args[i - 1] ?? '')))
}

/** In a config, any hint of a credential in the name is enough. */
const CREDENTIAL_KEY = /(token|key|secret|password|credential|auth|cookie)/i
const isConfigSecret = (name: string) => CREDENTIAL_KEY.test(name) || isCredentialName(name)
const isHunted = (name: string) => isConfigSecret(name) && !DESCRIBES.test(name.toLowerCase().split(/[^a-z0-9]+/).pop()!)

function maskValues(record: Record<string, string> | undefined, text: (s: string) => string): Record<string, string> | undefined {
  if (!record) return record
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(record)) {
    out[key] = isConfigSecret(key) && String(value) !== '' ? REDACTED : typeof value === 'string' ? text(value) : value
  }
  return out
}

const entries = (record: Record<string, unknown> | undefined) =>
  Object.entries(record ?? {})
    .filter(([, value]) => ['string', 'number', 'bigint'].includes(typeof value))
    .map(([key, value]): [string, string] => [key, String(value)])

/** The url field is a URL even when its scheme is missing. */
const maskUrlField = (url: string) => {
  const [, scheme = '', rest = ''] = /^([a-z][a-z0-9+.-]*:\/\/)?([\s\S]*)$/i.exec(url)!
  return maskUrl(scheme, rest)
}

const withScheme = (url: string) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `http://${url}`)

function collectSecrets(sources: SecretSource[]): Set<string> {
  const found = new Set<string>()
  const add: OnSecret = (secret) => {
    const value = secret.trim()
    if (value.length < 4 || value.includes(REDACTED)) return
    if (!HARMLESS_VALUE.test(value) && !VARIABLE.test(value) && !DEFAULT_PASSWORD.test(value)) found.add(value)
  }
  for (const source of sources) {
    for (const [key, value] of [...entries(source.env), ...entries(source.headers)]) {
      if (isHunted(key)) secretsIn(value, add)
      else redactPatterns(value, add)
      if (/cookie/i.test(key)) for (const part of value.split(/;\s*/)) add(part.slice(part.indexOf('=') + 1))
    }
    maskArgs(source.args ?? [], add)
    // "command": "npx -y server --token x" is a mistake this tool diagnoses.
    if (source.command) {
      redactPatterns(source.command, add)
      maskArgs(source.command.split(/\s+/), add)
    }
    // Without a scheme it is a mistake too, and it gets quoted.
    if (source.url) redactPatterns(withScheme(source.url), add)
  }
  // Servers inherit this process's environment, and can print it.
  for (const [key, value] of Object.entries(process.env)) {
    if (value && value.length >= 8 && isCredentialName(key)) secretsIn(value, add)
  }
  return found
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The same value as it looks inside JSON, a URL, a web page, or a Basic header. */
function spellings(secret: string): string[] {
  const json = JSON.stringify(secret).slice(1, -1)
  const out = [
    secret,
    json,
    JSON.stringify(json).slice(1, -1),
    json.replace(/\//g, '\\/'),
    json.replace(/'/g, "\\'"),
    json.replace(/[&<>=+']/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`),
    secret.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  ]
  try {
    out.push(decodeURIComponent(secret))
  } catch {
    /* A stray % means it was not percent-encoded to begin with. */
  }
  try {
    const encoded = encodeURIComponent(secret)
    const form = encoded.replace(/%20/g, '+')
    for (const e of [encoded, form]) out.push(e, e.replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()))
  } catch {
    /* Half a surrogate pair; the other spellings still apply. */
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
  // One at a time: a single pattern for all of them has a size limit.
  const short = new Map(known.filter((s) => s.length < 8).map((s) => [s, new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(s)}(?![A-Za-z0-9])`, 'g')]))
  const maskKnown = (value: string): string => {
    let out = value
    for (const secret of known) {
      if (!out.includes(secret)) continue
      const pattern = short.get(secret)
      out = pattern ? out.replace(pattern, REDACTED) : out.split(secret).join(REDACTED)
    }
    return out
  }

  /** A length limit can cut a value in half, and half of it is still a leak. */
  const maskCut = (line: string): string => {
    if (line.length < 6) return line
    const begun = known.filter((secret) => secret.length > 6 && line.includes(secret.slice(0, 6)))
    if (begun.length === 0) return line
    let out = line
    for (const cut of [...line.matchAll(/["'`]?\s?(?:\.\.\.|…|\*{3,}|\[(?:\.\.\.|…|truncated)|\(truncated)|$/g)].reverse()) {
      const before = line.slice(0, cut.index)
      for (const secret of begun) {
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
    if (known.length > 0) out = maskKnown(out).split('\n').map(maskCut).join('\n')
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
    if (value.url) out.url = text(maskUrlField(value.url))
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
