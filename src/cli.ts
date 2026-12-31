#!/usr/bin/env node
/**
 * One binary, three questions. Only the first argument selects a command, and
 * anything else falls through to the diagnosis, so every pre-0.3 invocation
 * (`mcp-wtf`, `mcp-wtf --logs`, `mcp-wtf -- node server.js`) means what it did.
 */
const COMMANDS = {
  doctor: () => import('./doctor-cli.js'),
  cost: () => import('./cost/cli.js'),
  test: () => import('./probe/cli.js'),
}

const argv = process.argv.slice(2)
const named = argv[0] !== undefined && Object.hasOwn(COMMANDS, argv[0])
const command = (named ? argv[0] : 'doctor') as keyof typeof COMMANDS

try {
  const { main } = await COMMANDS[command]()
  await main(named ? argv.slice(1) : argv)
} catch (e) {
  const { redactSecrets } = await import('./redact.js')
  process.stderr.write(`mcp-wtf: internal error: ${redactSecrets((e as Error).stack ?? String(e))}\n`)
  process.exit(2)
}

export {}
