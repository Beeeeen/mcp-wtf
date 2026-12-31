export interface ToolDef {
  name: string
  description?: string
  inputSchema?: JsonSchema
  outputSchema?: JsonSchema
  annotations?: Record<string, unknown>
  title?: string
}

export interface JsonSchema {
  type?: string | string[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema | JsonSchema[]
  enum?: unknown[]
  const?: unknown
  description?: string
  additionalProperties?: boolean | JsonSchema
  [k: string]: unknown
}

/**
 * One MCP server as found in a host config file (or given on the CLI). `log`
 * is a server we only know from a host's log file: there is nothing to launch,
 * just failures already recorded against its name.
 */
export interface ServerSpec {
  name: string
  kind: 'stdio' | 'http' | 'log'
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
  headers?: Record<string, string>
  sources: string[]
  unlaunchable?: string
  /** Only found in a config inside the current folder, which someone else may have written. */
  project?: boolean
  /** Where its host starts it when the config has no `cwd`. */
  defaultCwd?: string
}

/** `skipped`: found in the current folder's config and not started. */
export type Verdict = 'healthy' | 'broken' | 'warning' | 'skipped'

export interface Finding {
  /** Stable dotted id, e.g. `cmd.not_found`. */
  code: string
  severity: 'fatal' | 'warn' | 'info'
  /** What is wrong, in one plain-language sentence. */
  message: string
  /** What to do about it, concretely, naming the file to edit when known. */
  fix?: string
  /** Raw evidence: the stderr tail, the offending line, the resolved path. */
  detail?: string
}

export interface Diagnosis {
  spec: ServerSpec
  verdict: Verdict
  findings: Finding[]
  /** Populated when the handshake succeeded. */
  serverInfo?: { name?: string; version?: string } | null
  toolCount?: number
  connectMs?: number
}

export interface WtfOptions {
  timeoutMs: number
  concurrency: number
  /** Also start and contact servers marked `project`. */
  project?: boolean
  /** Where to start servers that have no working directory of their own. */
  cwd?: string
}

export interface WtfReport {
  diagnoses: Diagnosis[]
  configsSearched: string[]
  /** Config files that exist but could not be parsed, with the parse error. */
  configErrors: Array<{ path: string; error: string }>
  /** Set in --logs mode: what was read instead of configs. */
  mode?: 'config' | 'logs'
  logsScanned?: string[]
  healthy: number
  broken: number
  warnings: number
  /** Servers from the current folder's configs, listed and not started. */
  skipped?: number
  durationMs: number
}
