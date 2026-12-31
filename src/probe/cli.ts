import { existsSync, writeFileSync } from 'node:fs'
import { run, exitCodeFor, type TargetSpec } from './run.js'
import { renderTerminal } from './report/terminal.js'
import { renderJUnit } from './report/junit.js'
import { readConfigFile } from '../discover.js'
import { expandSpec } from '../expand.js'
import { VERSION } from '../version.js'
import type { RunOptions } from './types.js'

const HELP = `
  mcp-wtf test ${VERSION}
  Conformance and robustness tests for MCP servers. Built for CI.

  USAGE
    mcp-wtf test <command> [args...]        run a stdio server and probe it
    mcp-wtf test --url <url>               probe a streamable-HTTP server
    mcp-wtf test --config <file> --server <name>

  EXAMPLES
    mcp-wtf test node build/index.js
    mcp-wtf test -- npx -y @modelcontextprotocol/server-filesystem /tmp
    mcp-wtf test --url http://localhost:3000/mcp
    mcp-wtf test --config ~/.claude.json --server github
    mcp-wtf test --junit results.xml --strict -- node server.js

  OUTPUT
    --json                  machine-readable report on stdout
    --json-out <file>       write the JSON report to a file, keeping the
                            human-readable report on stdout
    --junit <file>          write JUnit XML (GitHub, GitLab, Jenkins, ...)
    --quiet                 suppress the terminal report
    --verbose               expand the explanation for warnings too

  SELECTION
    --only <id>             run only these checks; repeatable, prefix match
    --skip <id>             skip these checks; repeatable, prefix match
                            groups: protocol, schema, robustness, hygiene

  BEHAVIOUR
    --timeout <ms>          per-request timeout (default 10000)
    --strict                treat warnings as failures for the exit code
    --call-tools            invoke every tool with empty arguments.
                            OFF by default: mcp-wtf test never triggers a side
                            effect you did not ask for.
    --safe-tool <name>      invoke just this tool; repeatable
    --header <k:v>          extra HTTP header; repeatable (http only)
    --env <k=v>             extra environment variable; repeatable (stdio only)

  EXIT CODES
    0  no failures
    1  at least one failure (or a warning under --strict)
    2  could not run at all

  mcp-wtf test's own flags come first. Everything from the first non-flag argument
  (or from a bare "--") onward is the server's command line, passed through
  untouched, so a server flag can never collide with one of ours. Use "--"
  whenever the command itself starts with a dash.
`

interface Parsed {
  target: TargetSpec | null
  options: Partial<RunOptions>
  json: boolean
  jsonOut: string | null
  junit: string | null
  quiet: boolean
  verbose: boolean
  help: boolean
  version: boolean
  error?: string
}

function parseArgs(argv: string[]): Parsed {
  const out: Parsed = {
    target: null,
    options: {},
    json: false,
    jsonOut: null,
    junit: null,
    quiet: false,
    verbose: false,
    help: false,
    version: false,
  }
  const only: string[] = []
  const skip: string[] = []
  const safeTools: string[] = []
  const headers: Record<string, string> = {}
  const env: Record<string, string> = {}
  let url: string | null = null
  let configPath: string | null = null
  let serverName: string | null = null
  let command: string | null = null
  let commandArgs: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    // Once a command is known, the rest belongs to the server, untouched.
    if (command !== null) {
      commandArgs.push(arg)
      continue
    }
    // `--` ends our own flags: the next token is the command, whatever it
    // looks like. Needed when the command itself begins with a dash.
    if (arg === '--') {
      const rest = argv.slice(i + 1)
      if (rest.length === 0) return { ...out, error: '`--` must be followed by the server command' }
      command = rest[0]!
      commandArgs = rest.slice(1)
      break
    }
    const next = () => argv[++i]

    switch (arg) {
      case '-h':
      case '--help':
        out.help = true
        break
      case '-v':
      case '--version':
        out.version = true
        break
      case '--json':
        out.json = true
        break
      case '--quiet':
        out.quiet = true
        break
      case '--verbose':
        out.verbose = true
        break
      case '--strict':
        out.options.strict = true
        break
      case '--call-tools':
        out.options.callTools = true
        break
      case '--junit':
        out.junit = next() ?? null
        break
      case '--json-out':
        out.jsonOut = next() ?? null
        break
      case '--url':
        url = next() ?? null
        break
      case '--config':
        configPath = next() ?? null
        break
      case '--server':
        serverName = next() ?? null
        break
      case '--timeout': {
        const v = Number(next())
        if (!Number.isFinite(v) || v <= 0) return { ...out, error: '--timeout needs a positive number of milliseconds' }
        out.options.timeoutMs = v
        break
      }
      case '--only':
        only.push(...(next() ?? '').split(',').filter(Boolean))
        break
      case '--skip':
        skip.push(...(next() ?? '').split(',').filter(Boolean))
        break
      case '--safe-tool':
        safeTools.push(...(next() ?? '').split(',').filter(Boolean))
        break
      case '--header': {
        const raw = next() ?? ''
        const idx = raw.indexOf(':')
        if (idx < 1) return { ...out, error: '--header expects "Name: value", with a colon after the name' }
        headers[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim()
        break
      }
      case '--env': {
        const raw = next() ?? ''
        const idx = raw.indexOf('=')
        if (idx < 1) return { ...out, error: '--env expects "KEY=value", with an equals sign after the key' }
        env[raw.slice(0, idx)] = raw.slice(idx + 1)
        break
      }
      default:
        if (arg.startsWith('-')) return { ...out, error: `Unknown option "${arg.split('=')[0]}". Try --help.` }
        command = arg
    }
  }

  if (only.length) out.options.only = only
  if (skip.length) out.options.skip = skip
  if (safeTools.length) out.options.safeTools = safeTools

  if (configPath) {
    const resolved = resolveFromConfig(configPath, serverName)
    if ('error' in resolved) return { ...out, error: resolved.error }
    out.target = resolved.target
    if (Object.keys(env).length) out.target.env = { ...out.target.env, ...env }
    return out
  }
  if (url) {
    out.target = { kind: 'http', url, headers }
    return out
  }
  if (command) {
    out.target = { kind: 'stdio', command, args: commandArgs, env }
    return out
  }
  return out
}

/**
 * Read a server definition out of an existing MCP config file, so a user can
 * test a server they already run without retyping its command. Goes through the
 * same reader as the other commands, so every host's format works here too.
 */
function resolveFromConfig(path: string, name: string | null): { target: TargetSpec } | { error: string } {
  if (!existsSync(path)) return { error: `Could not read ${path}: no such file` }
  const specs = readConfigFile(path, 'config')
  if (specs.length === 0) return { error: `${path} defines no MCP servers that can be read.` }

  const names = specs.map((s) => s.name)
  if (!name && specs.length > 1) {
    return { error: `${path} defines ${specs.length} servers. Pick one with --server <name>: ${names.join(', ')}` }
  }
  const written = name ? specs.find((s) => s.name === name) : specs[0]
  if (!written) return { error: `No server named "${name}" in ${path}. Available: ${names.join(', ')}` }
  const { spec, unset } = expandSpec(written)
  if (unset.length > 0) return { error: `Server "${spec.name}" needs environment variables that are not set: ${unset.join(', ')}` }
  if (spec.unlaunchable) return { error: `Server "${spec.name}" cannot be launched: ${spec.unlaunchable}` }

  if (spec.kind === 'http') return { target: { kind: 'http', url: spec.url, headers: spec.headers } }
  return { target: { kind: 'stdio', command: spec.command, args: spec.args, env: spec.env, cwd: spec.cwd ?? spec.defaultCwd } }
}

export async function main(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv)

  if (parsed.help) {
    process.stdout.write(HELP)
    process.exit(0)
  }
  if (parsed.version) {
    process.stdout.write(VERSION + '\n')
    process.exit(0)
  }
  if (parsed.error) {
    process.stderr.write(`mcp-wtf test: ${parsed.error}\n`)
    process.exit(2)
  }
  if (!parsed.target) {
    process.stderr.write(HELP)
    process.exit(2)
  }

  const report = await run(parsed.target, parsed.options)

  if (parsed.junit) {
    try {
      writeFileSync(parsed.junit, renderJUnit(report), 'utf8')
    } catch (e) {
      process.stderr.write(`mcp-wtf test: could not write ${parsed.junit}: ${(e as Error).message}\n`)
    }
  }
  if (parsed.jsonOut) {
    try {
      writeFileSync(parsed.jsonOut, JSON.stringify(report, null, 2), 'utf8')
    } catch (e) {
      process.stderr.write(`mcp-wtf test: could not write ${parsed.jsonOut}: ${(e as Error).message}
`)
    }
  }
  if (parsed.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  } else if (!parsed.quiet) {
    process.stdout.write(renderTerminal(report, { verbose: parsed.verbose }))
  }

  // Nothing ran at all: distinguish "server is broken" from "could not start".
  if (report.results.length === 1 && report.results[0]?.id === 'connect' && report.results[0].status !== 'pass') {
    process.exit(2)
  }
  process.exit(exitCodeFor(report, parsed.options.strict ?? false))
}
