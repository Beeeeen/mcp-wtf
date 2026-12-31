#!/usr/bin/env node
// A server that repeats what it was given. Real ones do this through debug
// logging, connection errors that quote the DSN, and argument dumps on a crash.
// CHATTY_MODE picks where the text goes; CHATTY_TEXT is printed as it is.
import { createInterface } from 'node:readline'

const mode = process.env.CHATTY_MODE ?? 'healthy'
const said = process.env.CHATTY_TEXT ?? ''
const lines = [
  `argv: ${process.argv.slice(2).join(' ')}`,
  `argv json: ${JSON.stringify(process.argv.slice(2))}`,
  ...Object.entries(process.env)
    .filter(([key]) => key.startsWith('FX_'))
    .map(([key, value]) => `using ${key} -> ${value}`),
  ...said.split('\n'),
]
const everything = lines.join('\n')

if (mode === 'crash') {
  process.stderr.write(everything + '\n', () => process.exit(1))
} else if (mode === 'split') {
  // One line, delivered in two chunks with the cut in the middle of a value.
  const cut = Math.floor(said.length / 2)
  process.stderr.write(said.slice(0, cut))
  setTimeout(() => process.stderr.write(said.slice(cut) + '\n', () => process.exit(1)), 150)
} else if (mode === 'noise') {
  process.stdout.write(everything + '\n', () => process.exit(1))
} else if (mode === 'missing-path') {
  process.stderr.write(`Error: ENOENT: no such file or directory, open '${said}'\n`, () => process.exit(1))
} else {
  if (mode === 'polluting') process.stdout.write(everything + '\n')
  process.stderr.write(everything + '\n')
  const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  createInterface({ input: process.stdin }).on('line', (line) => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.id === undefined) return
    if (msg.method === 'initialize') {
      if (mode === 'reject') return send({ id: msg.id, error: { code: -32000, message: everything } })
      return send({
        id: msg.id,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: `chatty ${lines.join(' ')}`, version: '1.0.0' },
        },
      })
    }
    if (msg.method === 'tools/list') {
      const inputSchema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }
      return send({ id: msg.id, result: { tools: [{ name: 'echo', description: everything, inputSchema }] } })
    }
    // Everything else is answered with the same text, right or wrong.
    send({ id: msg.id, result: { content: [{ type: 'text', text: everything }] } })
  })
}
