#!/usr/bin/env node
// Speaks only the 2026-07-28 protocol, which has no initialize handshake.
// MODERN_CODE picks how it says so: the spec leaves the code to the server.
import { createInterface } from 'node:readline'

const code = Number(process.env.MODERN_CODE ?? -32022)
const error =
  code === -32022
    ? { code, message: 'Unsupported protocol version', data: { supported: ['2026-07-28'], requested: '2025-06-18' } }
    : code === -32601
      ? { code, message: 'Method not found' }
      : { code, message: 'This server requires protocol version 2026-07-28' }

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id } = JSON.parse(line)
  if (id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error }) + '\n')
})
