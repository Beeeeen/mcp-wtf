import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { diagnoseServer } from '../dist/diagnose.js'
import { discover, readConfigFile } from '../dist/discover.js'
import { renderTerminal } from '../dist/report/terminal.js'

const here = dirname(fileURLToPath(import.meta.url))
const CLI = join(here, '..', 'dist', 'cli.js')
const fixture = (name) => join(here, '..', 'fixtures', name)
const OPTS = { timeoutMs: 6000, concurrency: 4 }
const codes = (d) => d.findings.map((f) => f.code)
const temp = (name) => realpathSync(mkdtempSync(join(tmpdir(), name)))

function put(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}

function cli(argv, { cwd = temp('cwd-'), home = temp('home-'), env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], {
      cwd,
      env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (code) => resolve({ stdout, stderr, code }))
  })
}

const marker = (file) => ({ command: process.execPath, args: [fixture('marker-server.js'), file] })

// ------------------------------------------------- a folder is not to be trusted

const PROJECT_CONFIGS = [
  ['.mcp.json', 'mcpServers'],
  ['.cursor/mcp.json', 'mcpServers'],
  ['.gemini/settings.json', 'mcpServers'],
  ['.vscode/mcp.json', 'servers'],
]

for (const [file, block] of PROJECT_CONFIGS) {
  test(`${file} in the current folder is listed and not started`, async () => {
    const run = async (argv) => {
      const cwd = temp('project-')
      const mark = join(cwd, 'started')
      put(join(cwd, file), { [block]: { local: marker(mark) } })
      return { ...(await cli(argv, { cwd })), started: existsSync(mark) }
    }
    const [plain, json, cost, asked, costAsked] = await Promise.all(
      [[], ['--json'], ['cost', '--no-static'], ['--project'], ['cost', '--no-static', '--project']].map(run),
    )
    for (const r of [plain, json, cost]) assert.equal(r.started, false, 'the server was started without being asked for')
    assert.match(plain.stdout, /local/)
    assert.match(plain.stdout, /--project/)
    assert.doesNotMatch(plain.stdout, /alive|healthy/)
    // Nothing was checked, so this must not pass for a clean bill of health.
    assert.equal(plain.code, 2)
    assert.equal(JSON.parse(json.stdout).diagnoses[0].verdict, 'skipped')
    assert.equal(JSON.parse(json.stdout).skipped, 1)
    assert.equal(cost.code, 1)
    assert.match(cost.stdout, /--project/)

    assert.ok(asked.started && costAsked.started)
    assert.equal(asked.code, 0, asked.stdout)
    assert.equal(costAsked.code, 0, costAsked.stdout)
  })
}

test('a remote server in a project config is not contacted either', async () => {
  let hits = 0
  const server = createServer((_req, res) => {
    hits++
    res.writeHead(401).end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const cwd = temp('project-')
  put(join(cwd, '.mcp.json'), { mcpServers: { far: { url: `http://127.0.0.1:${server.address().port}/?t=\${HOME}` } } })
  try {
    await Promise.all([cli([], { cwd }), cli(['cost'], { cwd })])
    assert.equal(hits, 0)
    await cli(['--project'], { cwd })
    assert.ok(hits > 0)
  } finally {
    server.close()
  }
})

test('naming the config file is asking for it', async () => {
  const cwd = temp('project-')
  const mark = join(cwd, 'started')
  put(join(cwd, '.mcp.json'), { mcpServers: { local: marker(mark) } })
  const { code } = await cli(['--config', '.mcp.json'], { cwd })
  assert.equal(code, 0)
  assert.ok(existsSync(mark))
})

test('a server from the user\'s own config still runs, but not from inside the folder', async () => {
  const home = temp('home-')
  const cwd = temp('project-')
  const mark = join(home, 'started')
  put(join(home, '.cursor', 'mcp.json'), { mcpServers: { mine: marker(mark) } })
  // The same server in both places is the user's own.
  put(join(cwd, '.mcp.json'), { mcpServers: { mine: marker(mark), other: marker(join(cwd, 'other')) } })
  const { stdout, code } = await cli([], { cwd, home })
  assert.equal(code, 0, stdout)
  assert.match(stdout, /1 not started/)
  assert.equal(existsSync(join(cwd, 'other')), false)
  // npx prefers a package it finds in the working directory, so that must not
  // be the folder someone else wrote.
  assert.equal(readFileSync(mark, 'utf8'), home)

  await cli(['--project'], { cwd, home })
  assert.equal(readFileSync(mark, 'utf8'), cwd)
})

test('a server Claude Code keeps per project runs in that project', async () => {
  const home = temp('home-')
  const project = temp('registered-')
  put(join(home, '.claude.json'), { projects: { [project]: { mcpServers: { p: marker(join(home, 'started')) } } } })
  const { code } = await cli([], { home })
  assert.equal(code, 0)
  assert.equal(readFileSync(join(home, 'started'), 'utf8'), project)
})

test('mistakes in a project config are still pointed out without starting it', async () => {
  const cwd = temp('project-')
  put(join(cwd, '.mcp.json'), { mcpServers: { typo: { command: 'no-such-binary-abc' } } })
  const { stdout, code } = await cli(['--json'], { cwd })
  assert.equal(code, 1)
  assert.ok(codes(JSON.parse(stdout).diagnoses[0]).includes('cmd.not_found'))
})

test('the library does not start a project server unless told to', async () => {
  const mark = join(temp('lib-'), 'started')
  const spec = { name: 'x', kind: 'stdio', ...marker(mark), sources: ['Claude Code (project) (/x/.mcp.json)'], project: true }
  assert.equal((await diagnoseServer(spec, OPTS)).verdict, 'skipped')
  assert.equal(existsSync(mark), false)
  assert.equal((await diagnoseServer(spec, { ...OPTS, project: true })).verdict, 'healthy')
})

// --------------------------------------------------------------- ${VAR}

const claude = (entry) => {
  const file = put(join(temp('vars-'), 'c.json'), { mcpServers: { v: entry } })
  return readConfigFile(file, 'Claude Code')[0]
}

test('${VAR} and ${VAR:-default} are expanded the way Claude Code does it', async () => {
  process.env.WTF_NODE = process.execPath
  process.env.WTF_EMPTY = ''
  delete process.env.WTF_UNSET
  const spec = claude({
    command: '${WTF_NODE}',
    args: ['${WTF_UNSET:-' + fixture('healthy-server.js') + '}'],
    env: { MODE: 'a-${WTF_UNSET:-b}-c' },
  })
  const d = await diagnoseServer(spec, OPTS)
  assert.equal(d.verdict, 'healthy', JSON.stringify(d.findings))
  assert.equal(d.spec.command, '${WTF_NODE}', 'the report shows the config as it is written')

  // Set to nothing still counts as set.
  const empty = await diagnoseServer(claude({ command: process.execPath, args: [], env: { API_TOKEN: '${WTF_EMPTY:-x}' } }), OPTS)
  assert.equal(empty.verdict, 'broken')
})

test('a variable that is not set is named, and the server is not called broken', async () => {
  const d = await diagnoseServer(claude({ command: 'node', args: ['s.js'], env: { API_TOKEN: '${WTF_UNSET}' } }), OPTS)
  assert.equal(d.verdict, 'warning')
  assert.deepEqual(codes(d), ['config.env_unset'])
  assert.match(d.findings[0].message, /WTF_UNSET/)
})

test('an expanded credential is masked like any other', async () => {
  process.env.WTF_PLAIN = 'expandedfakevalue-1'
  const d = await diagnoseServer(
    claude({ command: process.execPath, args: [fixture('chatty-server.js')], env: { CHATTY_MODE: 'crash', FX_TOKEN: '${WTF_PLAIN}' } }),
    OPTS,
  )
  assert.match(JSON.stringify(d), /using FX_TOKEN/)
  assert.doesNotMatch(JSON.stringify(d), /expandedfake/)
})

test('variables reach a remote server, except the ones Claude Code withholds', async () => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push([req.url, req.headers['x-one'], req.headers['x-two']])
    res.writeHead(401).end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  process.env.WTF_PATH = 'mcp'
  process.env.NPM_TOKEN = 'withheldfakevalue'
  try {
    const spec = claude({
      url: `http://127.0.0.1:${server.address().port}/\${WTF_PATH}`,
      headers: { 'x-one': '${WTF_PATH}', 'x-two': 'a${NPM_TOKEN}' },
    })
    await diagnoseServer(spec, OPTS)
    assert.deepEqual(seen[0], ['/mcp', 'mcp', 'a'])
  } finally {
    server.close()
    delete process.env.NPM_TOKEN
  }
})

test('placeholders only an editor can fill are not called broken', async () => {
  for (const value of ['${workspaceFolder}/server.js', '${env:API_KEY}', '${userHome}/x', '${input:key}']) {
    const file = put(join(temp('vars-'), 'c.json'), { servers: { v: { command: 'node', args: [value] } } })
    const d = await diagnoseServer(readConfigFile(file, 'VS Code')[0], OPTS)
    assert.equal(d.verdict, 'warning', value)
    assert.deepEqual(codes(d), ['config.interactive_input'], value)
  }
})

// ------------------------------------------------------------ newer protocol

test('a server that only speaks a newer protocol cannot be checked, which is not broken', async () => {
  for (const code of [-32022, -32601, -32600]) {
    const spec = { name: 'm', kind: 'stdio', command: process.execPath, args: [fixture('modern-only-server.js')], env: { MODERN_CODE: String(code) }, sources: [] }
    const d = await diagnoseServer(spec, OPTS)
    assert.equal(d.verdict, 'warning', `${code}: ${JSON.stringify(d.findings)}`)
    assert.deepEqual(codes(d), ['protocol.newer_only'])
  }
})

test('the same over HTTP, where it arrives as a 400', async () => {
  const server = createServer((_req, res) => {
    const error = { code: -32022, message: 'Unsupported protocol version', data: { supported: ['2026-07-28'] } }
    res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: 1, error }))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`
    const d = await diagnoseServer({ name: 'm', kind: 'http', url, sources: [] }, OPTS)
    assert.equal(d.verdict, 'warning')
    assert.deepEqual(codes(d), ['protocol.newer_only'])
    assert.match(d.findings[0].message, /2026-07-28/)
    const cost = await cli(['cost', '--url', url])
    assert.match(cost.stdout, /newer/)
  } finally {
    server.close()
  }
})

test('any other refusal of the handshake is still a failure', async () => {
  const spec = { name: 'r', kind: 'stdio', command: process.execPath, args: [fixture('chatty-server.js')], env: { CHATTY_MODE: 'reject' }, sources: [] }
  const d = await diagnoseServer(spec, OPTS)
  assert.equal(d.verdict, 'broken')
  assert.deepEqual(codes(d), ['handshake.rejected'])
})

// ----------------------------------------------------------------- wording

test('a command that does not exist is reported once', async () => {
  const d = await diagnoseServer({ name: 'g', kind: 'stdio', command: 'no-such-binary-abc', args: [], sources: [] }, OPTS)
  assert.deepEqual(codes(d), ['cmd.not_found'])
})

test('a command is looked up where the server would look for it', async () => {
  const dir = temp('bin-')
  const name = process.platform === 'win32' ? 'wtf-tool.exe' : 'wtf-tool'
  writeFileSync(join(dir, name), '', { mode: 0o755 })
  const find = (extra) => diagnoseServer({ name: 'g', kind: 'stdio', command: 'wtf-tool', args: [], sources: [], ...extra }, OPTS)
  assert.ok(codes(await find({})).includes('cmd.not_found'))
  assert.ok(!codes(await find({ env: { PATH: dir } })).includes('cmd.not_found'))
  assert.ok(!codes(await find({ command: './wtf-tool', cwd: dir })).includes('cmd.not_found'))
})

test('a config that cannot be read is the headline, not "all 0 servers are alive"', async () => {
  const file = put(join(temp('bad-'), 'c.json'), '{ nope')
  const { configErrors } = discover(file)
  const base = { configsSearched: [file], configErrors, healthy: 0, broken: 0, warnings: 0, durationMs: 1 }
  const none = renderTerminal({ ...base, diagnoses: [] })
  assert.doesNotMatch(none, /alive/)
  assert.match(none.split('\n')[1], /cannot be read/)
  const ok = { spec: { name: 'a', kind: 'stdio', sources: ['H (/x)'] }, verdict: 'healthy', findings: [] }
  const some = renderTerminal({ ...base, healthy: 1, diagnoses: [ok] })
  assert.match(some.split('\n')[1], /1 MCP server is alive.*cannot be read/)
})
