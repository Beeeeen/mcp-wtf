#!/usr/bin/env node
// Leaves a file behind, so a test can tell whether it was ever started, and
// records where. Then behaves like any working server.
import { writeFileSync } from 'node:fs'

writeFileSync(process.env.MARKER ?? process.argv[2], process.cwd())
await import('./healthy-server.js')
