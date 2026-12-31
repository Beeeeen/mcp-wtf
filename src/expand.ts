import { createRedactor, type Redactor } from './redact.js'
import type { Finding, ServerSpec } from './types.js'

/** `${VAR}` and `${VAR:-default}`. */
const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g

/** The hosts that replace these references. The others pass them on as text. */
const EXPANDING_HOST = /^(?:Claude Code|Gemini CLI|config)\b/

/** Claude Code leaves these empty in a url or a header, so a config cannot send them away. */
const WITHHELD = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK', 'HTTPS_PROXY', 'NPM_TOKEN'])

export interface Expansion {
  spec: ServerSpec
  /** Variables the config refers to that have neither a value nor a default. */
  unset: string[]
}

/** The server as its host would start it, with environment variables filled in. */
export function expandSpec(spec: ServerSpec): Expansion {
  if (!spec.sources.some((source) => EXPANDING_HOST.test(source))) return { spec, unset: [] }

  const unset = new Set<string>()
  const fill = (text: string): string =>
    text.replace(REFERENCE, (whole, name: string, fallback: string | undefined) => {
      if (spec.kind === 'http' && WITHHELD.has(name)) return ''
      const value = process.env[name] ?? fallback
      if (value === undefined) unset.add(name)
      return value ?? whole
    })
  const fillAll = (record: Record<string, string> | undefined) =>
    record && Object.fromEntries(Object.entries(record).map(([key, value]) => [key, fill(value)]))

  const out: ServerSpec = { ...spec }
  if (spec.command !== undefined) out.command = fill(spec.command)
  if (spec.url !== undefined) out.url = fill(spec.url)
  if (spec.args) out.args = spec.args.map(fill)
  if (spec.env) out.env = fillAll(spec.env)
  if (spec.headers) out.headers = fillAll(spec.headers)
  return { spec: out, unset: [...unset] }
}

/** Knows the credentials as they are written and as they are once filled in. */
export function redactorFor(specs: ServerSpec[]): Redactor {
  return createRedactor(specs.flatMap((spec) => [spec, expandSpec(spec).spec]))
}

export function unsetFinding(unset: string[]): Finding {
  const names = unset.join(', ')
  return {
    code: 'config.env_unset',
    severity: 'warn',
    message: `This entry uses ${unset.length === 1 ? 'an environment variable that is' : 'environment variables that are'} not set here: ${names}. The server was not checked.`,
    fix: `Set ${names} in this terminal and run mcp-wtf again. The host needs ${unset.length === 1 ? 'it' : 'them'} too, in the environment it is started from, or a default in the config: \${${unset[0]}:-value}.`,
  }
}
