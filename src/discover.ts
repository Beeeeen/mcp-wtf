import { readFileSync, existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseTomlSubset } from './toml.js'
import type { ServerSpec } from './types.js'

/** VS Code's per-user directory -- the root the extensions hang their state off. */
function vscodeUserDir(platform: string, home: string): string {
  if (platform === 'win32') return join(process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), 'Code', 'User')
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Code', 'User')
  return join(home, '.config', 'Code', 'User')
}

export interface ConfigPath {
  path: string
  host: string
  /** Belongs to the current folder rather than to the user. */
  project?: boolean
}

/**
 * Every place the well-known hosts keep their MCP configuration. Three shapes
 * exist in the wild: `mcpServers` (Claude Desktop, Claude Code, Cursor,
 * Windsurf, Gemini CLI, Cline, Roo Code), `servers` (VS Code) and
 * `context_servers` (Zed). Codex CLI is the odd one out with TOML.
 */
export function knownConfigPaths(platform = process.platform, home = homedir(), cwd = process.cwd()): ConfigPath[] {
  const paths: ConfigPath[] = []
  const push = (path: string, host: string) => paths.push({ path, host })
  const pushProject = (path: string, host: string) => paths.push({ path, host, project: true })

  if (platform === 'win32') {
    const appdata = process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming')
    push(join(appdata, 'Claude', 'claude_desktop_config.json'), 'Claude Desktop')
    push(join(appdata, 'Code', 'User', 'mcp.json'), 'VS Code')
    push(join(appdata, 'Zed', 'settings.json'), 'Zed')
  } else if (platform === 'darwin') {
    push(join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'), 'Claude Desktop')
    push(join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'), 'VS Code')
    push(join(home, '.config', 'zed', 'settings.json'), 'Zed')
  } else {
    push(join(home, '.config', 'Claude', 'claude_desktop_config.json'), 'Claude Desktop')
    push(join(home, '.config', 'Code', 'User', 'mcp.json'), 'VS Code')
    push(join(home, '.config', 'zed', 'settings.json'), 'Zed')
  }

  // The VS Code extensions keep their servers in globalStorage, not in the
  // editor's own config -- which is why "I configured it in Cline and nothing
  // else can see it" is not a bug.
  const vscode = vscodeUserDir(platform, home)
  push(join(vscode, 'globalStorage', 'saoudrizwan.claude-dev', 'settings', 'cline_mcp_settings.json'), 'Cline')
  push(join(vscode, 'globalStorage', 'rooveterinaryinc.roo-cline', 'settings', 'mcp_settings.json'), 'Roo Code')

  push(join(home, '.claude.json'), 'Claude Code')
  pushProject(join(cwd, '.mcp.json'), 'Claude Code (project)')
  push(join(home, '.cursor', 'mcp.json'), 'Cursor')
  pushProject(join(cwd, '.cursor', 'mcp.json'), 'Cursor (project)')
  push(join(home, '.codeium', 'windsurf', 'mcp_config.json'), 'Windsurf')
  push(join(home, '.gemini', 'settings.json'), 'Gemini CLI')
  pushProject(join(cwd, '.gemini', 'settings.json'), 'Gemini CLI (project)')
  push(join(home, '.codex', 'config.toml'), 'Codex CLI')
  pushProject(join(cwd, '.vscode', 'mcp.json'), 'VS Code (workspace)')
  return paths
}

/**
 * JSON.parse, but tolerant of what these files actually contain. VS Code's
 * mcp.json and Zed's settings.json are JSONC -- Zed ships a default settings
 * file that is nothing but comments -- and calling those "not valid JSON"
 * would be a confident, wrong diagnosis. Comments and trailing commas are
 * stripped; anything still broken is genuinely broken.
 */
export function parseJsonc(text: string): unknown {
  const json = blankComments(text)
  try {
    return JSON.parse(json)
  } catch (e) {
    throw new SyntaxError(describeParseError((e as Error).message, json))
  }
}

/**
 * Say where a config is broken without quoting it. The parser's own message
 * includes the text around the mistake, and in these files that is often the
 * line with the API key on it.
 */
function describeParseError(message: string, json: string): string {
  const quoted = /^(.*?),? (\.\.\.)?"([\s\S]*)"(?:\.\.\.)? is not valid JSON$/.exec(message)
  const what = (quoted ? quoted[1]! : message).replace(/(?: in JSON)?(?: at position \d+.*)?$/s, '')
  let offset = Number(/at position (\d+)/.exec(message)?.[1] ?? -1)
  if (quoted) {
    // No position in this form, but the excerpt is unique enough to find, and
    // the mistake is ten characters into it unless it starts the file.
    const start = json.indexOf(quoted[3]!)
    const token = /token '([\s\S]+)'$/.exec(what)?.[1]
    if (start !== -1) offset = token ? json.indexOf(token, start + (quoted[2] ? 10 : 0)) : start
  }
  const where = what.includes('JSON') ? what : `${what} in JSON`
  return offset < 0 ? where : `${where}, on line ${json.slice(0, offset).split('\n').length}`
}

/** Blanked rather than removed, so a parse error still points at the right line. */
function blankComments(text: string): string {
  const out: string[] = []
  let inString = false
  let escaped = false

  // Only ever drop a comma that a closing bracket makes illegal, and only
  // outside a string -- a blind regex would corrupt values like "a, }b".
  const dropTrailingComma = () => {
    let i = out.length - 1
    while (i >= 0 && /\s/.test(out[i]!)) i--
    if (i >= 0 && out[i] === ',') out[i] = ' '
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      out.push(ch)
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out.push(ch)
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out.push(' ')
        i++
      }
      out.push('\n')
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      for (; i < stop; i++) out.push(text[i] === '\n' ? '\n' : ' ')
      i--
      continue
    }
    if (ch === '}' || ch === ']') dropTrailingComma()
    out.push(ch)
  }
  return out.join('')
}

interface RawEntry {
  command?: unknown
  args?: unknown
  env?: unknown
  cwd?: unknown
  url?: unknown
  serverUrl?: unknown
  httpUrl?: unknown
  headers?: unknown
  type?: unknown
  disabled?: unknown
  enabled?: unknown
}

/**
 * Zed nests the launch under `command`: {"path": "npx", "args": [], "env": {}}.
 * Everyone else puts a bare string there. Both mean the same thing.
 */
function flatten(raw: RawEntry): { command: string | null; args: unknown; env: unknown } {
  if (raw.command && typeof raw.command === 'object' && !Array.isArray(raw.command)) {
    const nested = raw.command as { path?: unknown; args?: unknown; env?: unknown }
    return {
      command: typeof nested.path === 'string' ? nested.path : null,
      args: nested.args ?? raw.args,
      env: nested.env ?? raw.env,
    }
  }
  return { command: typeof raw.command === 'string' ? raw.command : null, args: raw.args, env: raw.env }
}

function toSpec(name: string, raw: RawEntry, source: string): ServerSpec | null {
  if (raw.disabled === true || raw.enabled === false) return null

  const sources = [source]
  const url =
    typeof raw.url === 'string'
      ? raw.url
      : typeof raw.serverUrl === 'string'
        ? raw.serverUrl
        : typeof raw.httpUrl === 'string' // Gemini CLI's name for streamable HTTP
          ? raw.httpUrl
          : null
  if (url) {
    // Whatever is not a string goes over the wire as one.
    const headers: Record<string, string> = {}
    if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
      for (const [key, value] of Object.entries(raw.headers)) {
        if (['string', 'number', 'boolean'].includes(typeof value)) headers[key] = String(value)
      }
    }
    return withPlaceholders({ name, kind: 'http', url, headers, sources }, [url, ...Object.values(headers)])
  }

  const flat = flatten(raw)
  if (!flat.command) return null

  const args = Array.isArray(flat.args) ? flat.args.filter((a): a is string => typeof a === 'string') : []
  // Hand-edited configs contain numbers and booleans where the launcher only
  // ever passes strings; keeping them would make later checks throw on a file
  // that is merely odd.
  const env: Record<string, string> = {}
  if (flat.env && typeof flat.env === 'object' && !Array.isArray(flat.env)) {
    for (const [key, value] of Object.entries(flat.env as Record<string, unknown>)) {
      if (typeof value === 'string') env[key] = value
    }
  }

  const spec: ServerSpec = {
    name,
    kind: 'stdio',
    command: flat.command,
    args,
    env,
    cwd: typeof raw.cwd === 'string' ? raw.cwd : undefined,
    sources,
  }

  return withPlaceholders(spec, [flat.command, ...args, ...Object.values(env), spec.cwd ?? ''])
}

/** `${input:apiKey}`, `${workspaceFolder}`: only the editor knows what these stand for. */
const EDITOR_PLACEHOLDER = /\$\{(?:(input|env|config|command):(?!-)[^}]*|workspaceFolder(?:Basename)?(?::[^}]*)?|userHome|pathSeparator|\/)\}/

/**
 * Servers with such a placeholder cannot be launched from here, but they
 * should still show up in the report rather than silently vanish.
 */
function withPlaceholders(spec: ServerSpec, values: string[]): ServerSpec {
  const found = values.map((value) => EDITOR_PLACEHOLDER.exec(value)).find(Boolean)
  if (found?.[1] === 'input') spec.unlaunchable = 'uses ${input:...} placeholders that need interactive values'
  else if (found) spec.unlaunchable = `uses ${found[1] ? `\${${found[1]}:...}` : found[0]}, which only the editor can fill in`
  return spec
}

/** Parse a config in whichever format its host writes. Throws when broken. */
function parseConfig(path: string): Record<string, unknown> {
  const text = readFileSync(path, 'utf8')
  return (path.endsWith('.toml') ? parseTomlSubset(text) : parseJsonc(text)) as Record<string, unknown>
}

/** Pull every server out of one config file. Returns [] when unreadable. */
export function readConfigFile(path: string, host: string): ServerSpec[] {
  let parsed: Record<string, unknown>
  try {
    parsed = parseConfig(path)
  } catch {
    return []
  }
  const out: ServerSpec[] = []
  const source = `${host} (${path})`

  const collect = (block: unknown, defaultCwd?: string) => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return
    for (const [name, entry] of Object.entries(block as Record<string, RawEntry>)) {
      const spec = toSpec(name, entry ?? {}, source)
      if (!spec) continue
      if (defaultCwd && spec.kind === 'stdio') spec.defaultCwd = defaultCwd
      out.push(spec)
    }
  }

  collect(parsed['mcpServers'])
  collect(parsed['servers'])
  collect(parsed['context_servers']) // Zed
  collect(parsed['mcp_servers']) // Codex CLI (TOML)

  // Claude Code also nests per-project servers under `projects`.
  const projects = parsed['projects']
  if (projects && typeof projects === 'object' && !Array.isArray(projects)) {
    for (const [dir, proj] of Object.entries(projects as Record<string, Record<string, unknown>>)) {
      collect(proj?.['mcpServers'], existsSync(dir) ? dir : undefined)
    }
  }
  return out
}

/**
 * Search every known location, merge duplicates (the same server configured
 * in several hosts is one server with several sources), and report which
 * config files were actually found -- and which exist but cannot be parsed,
 * because a malformed config is the diagnosis, not a thing to skip.
 */
export function discover(explicitConfig?: string): {
  specs: ServerSpec[]
  configsSearched: string[]
  configErrors: Array<{ path: string; error: string }>
} {
  const candidates: ConfigPath[] = explicitConfig
    ? [{ path: explicitConfig, host: 'config' }]
    : knownConfigPaths()

  const configsSearched: string[] = []
  const configErrors: Array<{ path: string; error: string }> = []
  const byIdentity = new Map<string, ServerSpec>()

  // In the home folder, the user's own config and the project's are one file.
  const seen = new Set<string>()

  for (const { path, host, project } of candidates) {
    if (!existsSync(path)) continue
    const file = realpathSync(path)
    if (seen.has(file)) continue
    seen.add(file)
    configsSearched.push(path)
    try {
      parseConfig(path)
    } catch (e) {
      configErrors.push({ path, error: (e as Error).message })
      continue
    }
    for (const spec of readConfigFile(path, host)) {
      // Identity is what would actually run, not the display name -- two hosts
      // pointing at the same command are one server. The environment is part
      // of what runs: the same command with a different env (one with a real
      // token, one with a placeholder) is a different server, and merging
      // them would silently drop one from the report.
      const envKey = JSON.stringify(Object.entries(spec.env ?? {}).sort())
      const headerKey = JSON.stringify(Object.entries(spec.headers ?? {}).sort())
      const identity =
        spec.kind === 'http'
          ? `http|${spec.url}|${headerKey}`
          : `stdio|${spec.command}|${(spec.args ?? []).join(' ')}|${envKey}|${spec.cwd ?? ''}`
      if (project) spec.project = true
      const existing = byIdentity.get(identity)
      if (!existing) {
        byIdentity.set(identity, spec)
        continue
      }
      existing.sources.push(...spec.sources)
      // Also in the user's own config: then it is theirs, wherever else it is.
      if (existing.project && !project) {
        delete existing.project
        if (spec.defaultCwd) existing.defaultCwd = spec.defaultCwd
      }
    }
  }
  return { specs: [...byIdentity.values()], configsSearched, configErrors }
}
