import type { ServerSpec } from '../types.js'

export type { JsonSchema, ServerSpec, ToolDef } from '../types.js'

/** The token weight of a single tool definition, as the host serialises it. */
export interface ToolWeight {
  name: string
  /** Whole definition: name + description + inputSchema. */
  tokens: number
  descriptionTokens: number
  schemaTokens: number
}

export interface ServerWeight {
  spec: ServerSpec
  ok: boolean
  /** Why the measurement failed, when it did. */
  error?: string
  /** Not started, because it comes from a config in the current folder. */
  skipped?: boolean
  connectMs?: number
  serverInfo?: { name?: string; version?: string } | null
  protocolVersion?: string | null
  tools: ToolWeight[]
  toolCount: number
  resourceCount: number
  promptCount: number
  /** Sum of all tool-definition tokens: the per-request tax this server charges. */
  toolTokens: number
  /** Tokens in the server's `instructions` string, which hosts also inject. */
  instructionTokens: number
  /** toolTokens + instructionTokens. */
  taxTokens: number
  /** 'estimate' (chars-based) or 'counted' (Anthropic count_tokens). */
  method: 'estimate' | 'counted'
}

export interface XrayOptions {
  timeoutMs: number
  /** Use the Anthropic count_tokens API when a key is available. */
  precise: boolean
  apiKey?: string
  /** Assumed requests per day for the cost projection. */
  requestsPerDay: number
  /** $ per million input tokens for the cost projection. */
  pricePerMTok: number
  /** How many tools to show per server in the report. */
  top: number
  concurrency: number
  /** Also start and contact servers marked `project`. */
  project?: boolean
  /** Where to start servers that have no working directory of their own. */
  cwd?: string
}

/**
 * One instruction file an agent host loads into context on its own — CLAUDE.md,
 * .cursorrules, AGENTS.md, the skills listing. The other half of the bill.
 */
export interface StaticFile {
  path: string
  /** Display name, e.g. "CLAUDE.md (project)". */
  label: string
  /** Which host reads it: "Claude Code", "Cursor", ... */
  host: string
  kind: 'instructions' | 'rules' | 'skills-listing'
  tokens: number
  /**
   * False when the file only loads conditionally (glob-scoped Cursor rules,
   * agent-requested rules). Conditional files are reported but kept out of the
   * every-request total.
   */
  alwaysLoaded: boolean
  /** Extra context, e.g. "12 skills; bodies ~8,400 tok load on demand". */
  note?: string
}

export interface XrayReport {
  servers: ServerWeight[]
  /** Sum of taxTokens across servers that measured OK. */
  totalTaxTokens: number
  /** Instruction files found on this machine / project. */
  staticFiles: StaticFile[]
  /** Sum of tokens across always-loaded static files. */
  staticTokens: number
  /** totalTaxTokens + staticTokens: the whole per-request context bill. */
  grandTotalTokens: number
  method: 'estimate' | 'counted' | 'mixed'
  options: Pick<XrayOptions, 'requestsPerDay' | 'pricePerMTok'>
  configsSearched: string[]
  durationMs: number
  /** Report format version, for --diff across versions. */
  xrayVersion: string
}

/** What changed between two reports (--diff). */
export interface ServerDelta {
  name: string
  change: 'added' | 'removed' | 'changed'
  beforeTokens: number
  afterTokens: number
  beforeTools: number
  afterTools: number
  /** Tool names present on only one side, or whose weight moved. */
  toolNotes: string[]
}

export interface XrayDiff {
  beforeTotal: number
  afterTotal: number
  beforeStatic: number
  afterStatic: number
  beforeGrand: number
  afterGrand: number
  servers: ServerDelta[]
  staticNotes: string[]
}
