import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { discover } from '../dist/discover.js'
import { VERSION } from '../dist/version.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name) => join(root, 'fixtures', name)
const cli = (...args) => spawnSync(process.execPath, [join(root, 'dist', 'cli.js'), ...args], { encoding: 'utf8' })
const config = (text, name = 'c.json') => {
  const path = join(mkdtempSync(join(tmpdir(), 'wtf-')), name)
  writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text))
  return path
}

test('every command reports the version in package.json', () => {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(VERSION, version)
  for (const args of [[], ['doctor'], ['cost'], ['test']]) {
    assert.equal(cli(...args, '--version').stdout.trim(), version)
  }
})

test('without a command word the diagnosis runs, as it did before the merge', () => {
  const direct = ['--json', '--', process.execPath, fixture('healthy-server.js')]
  for (const args of [direct, ['doctor', ...direct]]) {
    const r = cli(...args)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).healthy, 1)
  }
})

test('test: passes a conforming server, fails a broken one, exits 2 on usage errors', () => {
  assert.equal(cli('test', '--strict', '--', process.execPath, fixture('good-server.js')).status, 0)
  assert.equal(cli('test', '--', process.execPath, fixture('bad-server.js')).status, 1)
  assert.equal(cli('test', '--nonsense').status, 2)
})

test('test --config picks a server by name, and lists them when it cannot', () => {
  const server = { command: process.execPath, args: [fixture('good-server.js')] }
  // JSONC on purpose: the standalone mcp-probe rejected comments.
  const path = config(`{ // two servers\n "mcpServers": ${JSON.stringify({ one: server, two: server })} }`)
  assert.equal(cli('test', '--config', path, '--server', 'two').status, 0)
  const ambiguous = cli('test', '--config', path)
  assert.equal(ambiguous.status, 2)
  assert.match(ambiguous.stderr, /one, two/)
  assert.match(cli('test', '--config', path, '--server', 'nope').stderr, /No server named "nope"/)
})

test('cost never writes a credential to --json or --save', () => {
  const secret = 'hunter2-not-token-shaped'
  const path = config({
    mcpServers: {
      a: { command: process.execPath, args: [fixture('light-server.js')], env: { API_TOKEN: secret, LOG_LEVEL: 'debug' } },
    },
  })
  const saved = join(dirname(path), 'saved.json')
  const r = cli('cost', '--config', path, '--json', '--save', saved)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!r.stdout.includes(secret))
  assert.ok(!readFileSync(saved, 'utf8').includes(secret))
  assert.equal(JSON.parse(r.stdout).servers[0].spec.env.LOG_LEVEL, 'debug')
})

test('cost says so when it has to skip a config that does not parse', () => {
  const r = cli('cost', '--config', config('{ "mcpServers": '))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /skipped .* not valid JSON/)
})

test('all commands read Codex CLI TOML', () => {
  const path = config('[mcp_servers.demo]\ncommand = "node"\nargs = ["server.js"]\n', 'config.toml')
  const { specs, configErrors } = discover(path)
  assert.deepEqual(configErrors, [])
  assert.deepEqual([specs[0].name, specs[0].command, specs[0].args], ['demo', 'node', ['server.js']])
})
