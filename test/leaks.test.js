import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { diagnoseAll, diagnoseServer, staticChecks } from '../dist/diagnose.js'
import { discover } from '../dist/discover.js'
import { diagnoseLogs } from '../dist/logs.js'
import { weighServer } from '../dist/cost/weigh.js'
import { run } from '../dist/probe/run.js'
import { createRedactor, redactSecrets } from '../dist/redact.js'

// A report is only useful if it can be shown to someone. Every value below is
// made up, and none of them may appear in anything mcp-wtf prints, saves or
// returns -- whole, cut short, or escaped.

const here = dirname(fileURLToPath(import.meta.url))
const CLI = join(here, '..', 'dist', 'cli.js')
const CHATTY = join(here, '..', 'fixtures', 'chatty-server.js')
const OPTS = { timeoutMs: 6000, concurrency: 4 }

/** Values that look like nothing in particular: only their position gives them away. */
const FAKE = {
  envToken: 'plainfaketokenvalue',
  envDb: 'dbfakepass77',
  envQuoted: 'fa"ke\\quoted value',
  argFlag: 'flagfakevalue-one',
  argEquals: 'equalsfakevalue-two',
  argHeader: 'headerfakevalue-three',
  argPair: 'pairfakevalue-four',
  argDb: 'argdbfakepass88',
}

/** Things only the server knows, so nothing in the config points at them. */
const SAID = {
  token: 'saidfaketoken-five',
  db: 'saiddbfakepass99',
  bearer: 'saidfakebearer-66',
  query: 'saidfakequery-seven',
  json: 'saidfakejson-eight',
}
const TEXT = [
  `API_TOKEN=${SAID.token}`,
  `connecting to postgres://admin:${SAID.db}@db.internal:5432/app`,
  `sent Authorization: Bearer ${SAID.bearer}`,
  `GET https://api.example.com/v1?api_key=${SAID.query}&page=2`,
  `options {"client_secret":"${SAID.json}","retries":3}`,
].join('\n')

const ALL = [...Object.values(FAKE), ...Object.values(SAID)]

const env = (mode) => ({
  CHATTY_MODE: mode,
  CHATTY_TEXT: TEXT,
  FX_API_TOKEN: FAKE.envToken,
  FX_DATABASE_URL: `postgres://admin:${FAKE.envDb}@db.internal:5432/app`,
  FX_SECRET: FAKE.envQuoted,
})
const args = [
  CHATTY,
  '--api-key',
  FAKE.argFlag,
  `--auth-token=${FAKE.argEquals}`,
  '--header',
  `X-Api-Key: ${FAKE.argHeader}`,
  '-e',
  `SERVICE_PASSWORD=${FAKE.argPair}`,
  `mysql://root:${FAKE.argDb}@localhost/app`,
]
const spec = (mode) => ({ name: 'chatty', kind: 'stdio', command: process.execPath, args, env: env(mode), sources: ['H (/tmp/c.json)'] })

/** Also catches values that were cut short, escaped or percent-encoded. */
function assertClean(output, label, values = ALL) {
  const text = typeof output === 'string' ? output : JSON.stringify(output)
  for (const value of values) {
    const forms = [value, value.slice(0, 10), JSON.stringify(value).slice(1, -1), encodeURIComponent(value)]
    for (const form of forms) {
      const at = text.indexOf(form)
      assert.equal(at, -1, `${label}: a credential got through: ...${text.slice(Math.max(0, at - 60), at + 60)}...`)
    }
  }
}

function config(mode) {
  const file = join(mkdtempSync(join(tmpdir(), 'leaks-')), 'c.json')
  const { command, args, env } = spec(mode)
  writeFileSync(file, JSON.stringify({ mcpServers: { chatty: { command, args, env } } }))
  return file
}

/** Asynchronous, because some of these talk to an HTTP server in this process. */
function cli(argv, extraEnv = {}) {
  const home = mkdtempSync(join(tmpdir(), 'home-'))
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], {
      cwd: home,
      env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, ...extraEnv },
    })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => resolve({ out, code }))
  })
}

/** Each case starts its own process, so there is no reason to wait in line. */
const each = (cases, check) => Promise.all(cases.map(check))

const MODES = ['crash', 'noise', 'reject', 'polluting', 'healthy']

// ----------------------------------------------------------------- diagnosis

for (const mode of MODES) {
  test(`diagnosis of a ${mode} server: terminal and --json are clean`, async () => {
    const file = config(mode)
    await each([[], ['--json']], async (flags) => {
      const { out } = await cli(['--config', file, ...flags])
      assert.match(out, /argv/, 'what the server printed has to be in the report for this to prove anything')
      assertClean(out, `${mode} ${flags}`)
    })
  })

  test(`cost and test on a ${mode} server are clean in every output`, async () => {
    const file = config(mode)
    const dir = dirname(file)
    const saved = join(dir, 'cost.json')
    const json = join(dir, 'test.json')
    const junit = join(dir, 'test.xml')
    const [cost, costJson, tested, testedJson] = await each(
      [
        ['cost', '--config', file, '--save', saved],
        ['cost', '--config', file, '--json'],
        ['test', '--config', file, '--verbose', '--json-out', json, '--junit', junit],
        ['test', '--config', file, '--json'],
      ],
      async (argv) => (await cli(argv)).out,
    )
    const outputs = {
      cost,
      'cost --json': costJson,
      test: tested,
      'test --json': testedJson,
      'cost --save': readFileSync(saved, 'utf8'),
      'test --json-out': readFileSync(json, 'utf8'),
      'test --junit': readFileSync(junit, 'utf8'),
    }
    assert.match(outputs['test --json'], /argv/, 'what the server printed has to be in the report')
    for (const [label, text] of Object.entries(outputs)) assertClean(text, `${mode} ${label}`)
  })
}

test('the library functions are clean too, not only the command line', async () => {
  await each(MODES, async (mode) => {
    assertClean(await diagnoseServer(spec(mode), OPTS), `diagnoseServer ${mode}`)
    assertClean(await diagnoseAll([spec(mode)], OPTS), `diagnoseAll ${mode}`)
    assertClean(await weighServer(spec(mode), { ...OPTS, precise: false }), `weighServer ${mode}`)
    const seen = []
    assertClean(await run(spec(mode), {}, { onResult: (r) => seen.push(r) }), `run ${mode}`)
    assertClean(seen, `run onResult ${mode}`)
  })
})

test('a value split across two stderr chunks is still recognised', async () => {
  const value = 'splitfakevalue-1234567890'
  const d = await diagnoseServer(
    { ...spec('split'), env: { CHATTY_MODE: 'split', CHATTY_TEXT: `FX_TOKEN is ${value}`, FX_TOKEN: value } },
    OPTS,
  )
  assertClean(d, 'split', [value])
  assert.doesNotMatch(JSON.stringify(d), /1234567890/)
})

test('a value inside a message mcp-wtf builds itself is masked', async () => {
  const d = await diagnoseServer(
    { ...spec('missing-path'), env: { CHATTY_MODE: 'missing-path', CHATTY_TEXT: `/srv/${FAKE.envToken}/x`, FX_TOKEN: FAKE.envToken } },
    OPTS,
  )
  assert.equal(d.findings[0].code, 'fs.path_missing')
  assertClean(d, 'missing-path', [FAKE.envToken])
})

test('a credential the server inherited from the shell is masked', async () => {
  const value = 'inheritedfakevalue-9'
  const file = join(mkdtempSync(join(tmpdir(), 'leaks-')), 'c.json')
  writeFileSync(file, JSON.stringify({ mcpServers: { chatty: { command: process.execPath, args: [CHATTY], env: { CHATTY_MODE: 'crash' } } } }))
  const { out } = await cli(['--config', file], { FX_SERVICE_TOKEN: value })
  assert.match(out, /using FX_SERVICE_TOKEN/)
  assertClean(out, 'inherited', [value])
})

test('a command given on the command line is masked in the name as well', async () => {
  await each([[], ['cost'], ['test']], async (command) => {
    const argv = [...command, '--json', '--', process.execPath, ...args]
    const { out } = await cli(argv, env('crash'))
    assert.match(out, /argv|api\.example\.com/)
    assertClean(out, argv.slice(0, 2).join(' '))
  })
})

test('arguments pasted into the command string are masked in the suggested fix', () => {
  const findings = staticChecks({ name: 'x', kind: 'stdio', command: `npx -y server --api-key ${FAKE.argFlag}`, args: [], sources: [] })
  assert.equal(findings[0].code, 'config.command_has_args')
  assert.match(findings[0].fix, /"--api-key"/)
  assertClean(findings, 'command_has_args', [FAKE.argFlag])
})

test('a mistyped option is reported without repeating its value', async () => {
  const value = 'mistypedfakevalue-1'
  const mistakes = [
    ['--header', value],
    [`--tokn=${value}`],
    ['cost', '--header', value],
    ['cost', `--tokn=${value}`],
    ['test', '--header', value],
    ['test', '--env', value],
    ['test', `--tokn=${value}`],
  ]
  await each(mistakes, async (argv) => {
    const { out, code } = await cli(argv)
    assert.equal(code, 2, argv.join(' '))
    assertClean(out, argv.join(' '), [value])
  })
})

test('a config that does not parse is located, not quoted', async () => {
  const value = 'brokenfakevalue-1'
  const dir = mkdtempSync(join(tmpdir(), 'leaks-'))
  const cases = {
    'unquoted.json': `{\n  "mcpServers": { "a": { "command": "node",\n    "env": { "K": ${value} } } }\n}`,
    'missing-comma.json': `{\n  "mcpServers": { "a": { "env": { "T": "${value}" "B": "x" } } }\n}`,
    'whole.json': value,
  }
  for (const [name, text] of Object.entries(cases)) {
    const file = join(dir, name)
    writeFileSync(file, text)
    const { configErrors } = discover(file)
    assert.equal(configErrors.length, 1, name)
    assertClean(configErrors, name, [value])
    await each([['--config', file], ['--config', file, '--json'], ['cost', '--config', file]], async (argv) => {
      assertClean((await cli(argv)).out, `${name} ${argv[0]}`, [value])
    })
  }
  assert.match(discover(join(dir, 'unquoted.json')).configErrors[0].error, /line 3/)
})

// -------------------------------------------------------------------- remote

test('a remote server that echoes the request does not leak it', async () => {
  const header = 'remotefakeheader-1'
  const query = 'remotefakequery-2'
  const user = 'remotefakeuser-33'
  const values = [header, query, 'remotefakepath-444']
  const reply = {
    401: (res, seen) => res.writeHead(401, { 'www-authenticate': `Bearer realm="${seen}"` }).end(`no: ${seen}`),
    302: (res, seen, url) => res.writeHead(302, { location: `http://127.0.0.1${url}` }).end(),
    404: (res, seen) => res.writeHead(404, { 'content-type': 'text/html' }).end(`<html><title>${seen}</title></html>`),
    500: (res, seen) => res.writeHead(500).end(`${'x'.repeat(200)} ${seen}`),
    200: (res, seen) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: seen } })),
  }
  const server = createServer((req, res) => {
    const status = req.url.match(/^\/s(\d+)/)[1]
    reply[status](res, `${req.headers['x-api-key']} ${req.url}`, req.url)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    for (const status of Object.keys(reply)) {
      const url = `http://127.0.0.1:${server.address().port}/s${status}/mcp?api_key=${query}`
      const argv = ['--url', url, '--header', `X-Api-Key: ${header}`]
      await each([[], ['--json'], ['cost'], ['cost', '--json'], ['test'], ['test', '--json']], async (pre) => {
        const { out } = await cli([...pre, ...argv])
        assert.match(out, /127\.0\.0\.1/)
        assertClean(out, `${status} ${pre.join(' ')}`, values)
      })
    }
  } finally {
    server.close()
  }
  await each([[], ['--json'], ['cost'], ['test']], async (pre) => {
    const { out } = await cli([...pre, '--url', `http://${user}:${query}@127.0.0.1:9/mcp`, '--timeout', '2000'])
    assertClean(out, `userinfo ${pre.join(' ')}`, [user, query])
  })
})

// ---------------------------------------------------------------------- logs

test('a host log is masked with what the configs know, not only by shape', async () => {
  const value = 'logfakevalue one'
  const dir = mkdtempSync(join(tmpdir(), 'leaks-'))
  writeFileSync(join(dir, 'mcp-server-x.log'), `2026-01-01 [x] [error] spawn ${SAID.token} ENOENT API_TOKEN=${SAID.token}\n2026-01-01 [x] [error] 401 for ${value}\n`)
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { x: { command: 'node', env: { X_TOKEN: value } } } }))
  for (const flags of [[], ['--json']]) {
    const { out } = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, '--logs', join(dir, 'mcp-server-x.log'), ...flags], {
        cwd: dir,
        env: { ...process.env, HOME: dir, USERPROFILE: dir, APPDATA: dir },
      })
      let out = ''
      child.stdout.on('data', (d) => (out += d))
      child.on('close', () => resolve({ out }))
    })
    assert.match(out, /401 for/)
    assertClean(out, `logs ${flags}`, [value])
  }
})

// ------------------------------------------------------------- config values

test('config values are found however they are named, written or echoed', () => {
  const v = 'fakevalue-77'
  const cases = [
    // [definition, what a server might print, what must not survive]
    ...['OPENAIKEY', 'AUTHKEY', 'MASTER_KEY1', 'OAUTH', 'GEMINI_KEY1', 'DB_PW', 'DB_PASS1', 'GITHUB_PAT2', 'DB_CREDS', 'SESSIONID'].map((k) => [
      { env: { [k]: v } },
      `got ${v}`,
      v,
    ]),
    [{ headers: { 'X-Authkey': v } }, `got ${v}`, v],
    [{ url: `127.0.0.1:9/mcp?key=${v}` }, `"127.0.0.1:9/mcp?key=${v}" is not a usable URL.`, v],
    [{ url: `admin:${v}@h.com/mcp` }, `got ${v}`, v],
    [{ env: { DB_PASSWORD: '$ecretfakepw' } }, 'still "$ecretfakepw"', 'ecretfakepw'],
    [{ env: { DB_PASSWORD: '/kD93jsn2kfQpaLw8' } }, 'got /kD93jsn2kfQpaLw8', 'kD93jsn2kf'],
    [{ env: { DB_PASSWORD: 'your-real-fake-pw' } }, 'got your-real-fake-pw', 'real-fake'],
    [{ args: [`--env=GITHUB_PAT=${v}`] }, `got ${v}`, v],
    [{ args: [`--header=X-Auth: ${v}`] }, `got ${v}`, v],
    [{ args: ['--pw', v] }, `got ${v}`, v],
    [{ args: ['--config', `{"auth":"${v}","port":1}`] }, `got ${v}`, v],
    [{ args: ['-c', `export GITHUB_PAT=${v}; exec node s.js`] }, `got ${v}`, v],
    [{ args: [`root:${v}@tcp(h:1)/db`] }, `got ${v}`, v],
    [{ args: ['-u', `me:${v}`] }, `got ${v}`, v],
    [{ headers: { Authorization: `Basic ${Buffer.from(`me:${v}`).toString('base64')}` } }, `got ${v}`, v],
    [{ headers: { Authorization: `Bot ${v}` } }, `got ${v}`, v],
    [{ headers: { Cookie: `a=1; sid=${v}` } }, `got ${v}`, v],
    [{ headers: { Authorization: 1234567890 } }, 'got 1234567890', '1234567890'],
  ]
  for (const [definition, line, secret] of cases) {
    const r = createRedactor([definition])
    for (const out of [r.text(line), JSON.stringify(r.spec(definition))]) {
      assert.ok(!out.includes(secret), `${JSON.stringify(definition)} -> ${out}`)
    }
  }
})

test('a known value is recognised in every spelling, and when it is cut short', () => {
  const v = '100%fake&p"w=z z/<k>'
  const r = createRedactor([{ env: { TOKEN: v } }])
  const url = encodeURIComponent(v)
  for (const out of [
    v,
    JSON.stringify({ a: v }),
    JSON.stringify(JSON.stringify({ a: v })),
    JSON.stringify(v).replaceAll('/', '\\/'),
    JSON.stringify(v).replace(/[&<>=]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`),
    url,
    url.toLowerCase().replace('fake', 'fake'),
    url.replaceAll('%20', '+'),
    v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    Buffer.from(v).toString('base64'),
  ].map((line) => r.text(`got ${line} end`))) assert.match(out, /^got \W*(?:\w+\W+)?<redacted>\W* end$/, out)

  const cut = createRedactor([{ env: { TOKEN: 'abcfakepassword' } }])
  for (const line of ["'abcfakepass'... 13 more characters", 'abcfakepas***', 'abcfakepas[...]', 'abcfakepas…']) {
    assert.doesNotMatch(cut.text(line), /abcfake/, line)
  }
})

test('masking by shape first must not break up a value the config knows', async () => {
  const value = 'ab,cdfakesecret'
  const dir = mkdtempSync(join(tmpdir(), 'leaks-'))
  const log = join(dir, 'mcp-server-x.log')
  writeFileSync(log, `2026-01-01 [x] [error] 401 unauthorized "password=${value}"\n`)
  const redactor = createRedactor([{ env: { Q_PASSWORD: value } }])
  assertClean(diagnoseLogs([log], undefined, redactor), 'logs', ['cdfakesecret'])

  const text = `"password=${value}" ${'x'.repeat(280)}`
  const report = await run({ ...spec('healthy'), args: [CHATTY], env: { CHATTY_TEXT: text, Q_PASSWORD: value } })
  assert.match(JSON.stringify(report), /password=/)
  assertClean(report, 'test', ['cdfakesecret'])
})

test('odd configs produce a report instead of a crash', async () => {
  const huge = { TOKEN: 'aB3'.repeat(20_000), PASSWORD: 'plainfakepw' }
  const r = createRedactor([{ env: huge }])
  assert.equal(r.text('got plainfakepw'), 'got <redacted>')
  assert.equal(r.text(`got ${huge.TOKEN}`), 'got <redacted>')

  const file = join(mkdtempSync(join(tmpdir(), 'leaks-')), 'c.json')
  writeFileSync(file, JSON.stringify({ mcpServers: { n: { url: 'http://127.0.0.1:9/mcp', headers: { 'X-Api-Key': 123456789, Off: null } } } }))
  const { out, code } = await cli(['--config', file, '--json'])
  assert.equal(code, 1, out)
  assertClean(out, 'numeric header', ['123456789'])

  const odd = { ...spec('healthy'), args: [CHATTY, 3000], env: { PORT: 3000, API_KEY: 123456 } }
  assert.equal(staticChecks(odd).length, 0)
  assertClean(createRedactor([odd]).spec(odd), 'numeric env', ['123456'])
})

test('masking stays fast on hostile text', () => {
  const r = createRedactor([{ env: { TOKEN: 'abcdefghij'.repeat(50) } }])
  const inputs = ['\n', ' ', 'a', '-', 'a:', 'a=', 'token ', 'token="', 'token=\\"', 'key:[', '--token ', '<token>', 'a:b@', 'aB3/', '"', "'name':", 'cookie:', 'http://a:'].map((s) =>
    s.repeat(Math.ceil(100_000 / s.length)),
  )
  for (const input of inputs) {
    const t0 = performance.now()
    r.text(input)
    const ms = performance.now() - t0
    assert.ok(ms < 2000, `${JSON.stringify(input.slice(0, 10))} took ${ms.toFixed(0)}ms`)
  }
})

// ------------------------------------------------------------------ patterns

test('credential shapes in free text', () => {
  const v = 'fakevalue-123'
  const long = 'aB3xY7zQ9mN2pL5kR8tW1vC4dF6gH0jS'
  for (const line of [
    `AWS_SECRET_ACCESS_KEY=${v}`,
    `DB_PASS=${v}`,
    `password=${v},ok`,
    `"password": "${v} and more ${v}"`,
    `{\\"token\\":\\"${v}\\"}`,
    `password: '${v}'`,
    `{ secretAccessKey: '${v}' }`,
    `Authorization: ApiKey ${v}`,
    `Authorization: ${v}`,
    `Cookie: a=1; sid=${v}`,
    `Set-Cookie: sid=${v}; Path=/`,
    `run with --token ${v} --verbose`,
    `run with --db-password="${v}"`,
    `invalid API key: ${v}`,
    `Bearer ${v} rejected`,
    `redis://:${v}@cache:6379`,
    `https://${v}@github.com/a/b.git`,
    `postgres://admin:p@ss/${v}@db/app`,
    `could not parse 'postgres://admin:${v}'`,
    `Server=db;User Id=sa;Password=${v};Encrypt=true`,
    `AccountName=a;AccountKey=${v}==;`,
    `https://hooks.example.com/services/x?sig=${v}&v=1`,
    `https://mcp.example.com/s/${long}/mcp`,
    `API_TOKEN=\x1b[32m${v}\x1b[0m`,
    `-----BEGIN PRIVATE KEY-----\n${v}\n-----END PRIVATE KEY-----`,
    `saw ${long}`,
    'DB_PASSWORD=elephantjungle-fakevalue-123',
    `{'password': b'${v}'}`,
    `[(b'x-api-key', b'${v}')]`,
    `{ 'x-api-key': [ '${v}' ] }`,
    `{ authorization: [ '${v}' ] }`,
    `root:${v}@tcp(127.0.0.1:3306)/app`,
    `{"auths":{"r.io":{"auth":"${v}"}}}`,
    ...['auth', 'jwt', 'session', 'sessionId', 'sid', 'signature', 'dsn', 'key', 'authKey', 'github_pat', 'dbPass', 'smtpPass'].map((k) => `{"${k}":"${v}"}`),
    ...['auth', 'jwt', 'dbPass'].map((k) => `{ ${k}: '${v}' }`),
    `{"name":"DB_PASSWORD","value":"${v}"}`,
    `password: |\n  ${v}\n  ${v}\nport: 1`,
    `<password>${v}</password>`,
    `password: Some("${v}")`,
    `["--api-key","${v}"]`,
    `"tokens":["${v}","${v}"]`,
    `password: p&${v}`,
    `[info] DB_PASSWORD=ab,${v}`,
    `Cookie: a="1"; sid=${v}`,
    `Authorization: Token token="${v}"`,
    `curl -u admin:${v} https://example.com`,
    `MNEMONIC=apple ${v} banana`,
    `//registry.example.com/:_auth=${v}`,
    `GET /v1?key=${v} 401`,
    `-----BEGIN PGP PRIVATE KEY BLOCK-----\n${v}\n-----END PGP PRIVATE KEY BLOCK-----`,
    `https://mcp.example.com/s/ab12cd34ef56gh78/${long}/mcp`,
  ]) {
    const out = redactSecrets(line)
    assert.ok(!out.includes(v) && !out.includes(long), `not redacted: ${line} -> ${out}`)
    assert.equal(redactSecrets(out), out, `not stable: ${out}`)
  }
})

test('values that only look like words or error codes are masked all the same', () => {
  assert.equal(redactSecrets('DB_PASSWORD=elephantjungle'), 'DB_PASSWORD=<redacted>')
  assert.equal(redactSecrets('GMAIL_APP_PASSWORD=abcd efgh ijkl mnop'), 'GMAIL_APP_PASSWORD=<redacted>')
  assert.equal(redactSecrets('password: elephant'), 'password: <redacted>')
  assert.equal(redactSecrets(`dapi${'0a1b'.repeat(8)}`), 'dapi<redacted>')
})

test('a default password does not blank out every word it is part of', async () => {
  const r = createRedactor([{ env: { DB_PASSWORD: 'postgres' }, args: ['postgres://postgres:postgres@localhost/app'] }])
  const line = "Cannot find module '@modelcontextprotocol/server-postgres'"
  assert.equal(r.text(line), line)
  assert.doesNotMatch(r.spec({ args: ['postgres://postgres:postgres@localhost/app'] }).args[0], /postgres@/)
})

test('text that explains a failure is left alone', () => {
  for (const line of [
    'env.API_TOKEN is empty.',
    'error: --api-key is required',
    'API_KEY=undefined',
    'Invalid API key: missing',
    'max_tokens=4096, input_tokens: 1234567',
    '{ pass: 12, fail: 0 }',
    'Bearer realm="mcp", error="invalid_token"',
    'www-authenticate: Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource"',
    'mcp-wtf --url https://example.com/mcp --header "Authorization: Bearer <token>"',
    '"headers": { "Authorization": "Bearer <token>" }',
    'password authentication failed for user "admin"',
    `SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON`,
    'GET https://registry.npmjs.org/@modelcontextprotocol%2fserver-github - Not found',
    'https://unpkg.com/some-package@1.2.3/index.js',
    'connect ECONNREFUSED http://localhost:3000/mcp',
    '/Users/me/.npm/_logs/2026-01-02T03_04_05_678Z-debug-0.log',
    "Error: ENOENT: no such file or directory, open '/Users/me/keys/token.json'",
    'mcp-wtf --url https://example.com/mcp --header "Authorization: Bearer $TOKEN"',
    'Cannot read token: ENOENT',
    'Invalid token: jwt malformed',
    'Token: revoked',
    'token: too short',
    'api_key: Field required',
    'Missing API key: please set OPENAI_API_KEY',
    'Error: secret: permission denied',
    'violates foreign_key: user_id',
    'Digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    'npm error notarget No matching version found for string-width@4.2.0/x',
    'docker.io/library/node:20@sha256:0123456789abcdef0123456789abcdef',
  ]) assert.equal(redactSecrets(line), line)
})

test('settings that are not credentials stay readable, and so do the paths', () => {
  const r = createRedactor([
    { env: { LOG_LEVEL: 'debug', AUTH_ENABLED: 'true', TOKEN_FILE: '/etc/app/token', KEY: 'abc' }, args: ['server.js', '--port', '3000', '--auth-type', 'oauth'] },
  ])
  const line = 'debug true oauth: cannot open /etc/app/token on port 3000 for abcdef'
  assert.equal(r.text(line), line)
  assert.deepEqual(r.spec({ args: ['server.js', '--port', '3000', '--auth-type', 'oauth'] }).args, ['server.js', '--port', '3000', '--auth-type', 'oauth'])
})

test('a value cut short by a length limit does not leave its first half behind', () => {
  const r = createRedactor([{ env: { TOKEN: 'abcdefghijklmnopqrstuvwxyz' } }])
  for (const line of ['got abcdefghijklm...', 'got abcdefghijklm', 'got abcdefghijklm ... (+90 chars)', 'got abcdefghijklm\nnext line']) {
    assert.doesNotMatch(r.text(line), /abcdef/, line)
  }
})

test('credentials in lists, nested formats and command lines are masked', () => {
  const secret = 'hunterfake77x'
  for (const line of [
    `argv ["server","--api-key","${secret}"]`,
    `argv ['server.py', '--api-key', '${secret}']`,
    `- name: DB_PASSWORD\n  value: ${secret}`,
    `password:\n  ${secret}`,
    `<add key="ApiKey" value="${secret}"/>`,
    `{"key":"API_TOKEN","value":"${secret}"}`,
    `DB_PASSWORD=correct horse ${secret} staple`,
    `sh: mysql -u root -p${secret} app`,
    `sqlplus scott/${secret}@//db:1521/x`,
    `Authorization: GenieKey "${secret}"`,
    `next=https%3A%2F%2Fh%2F%3Fapi_key%3D${secret}`,
    `grant_type=authorization_code&code=${secret}&client_id=a`,
    `password is ${secret}`,
    `GET https://example.com/s/${secret}x${secret}, failed`,
    `Password for admin: ${secret}`,
    `API_KEY    ${secret}`,
    `API_KEY | ${secret}`,
    `setting apiKey to "${secret}"`,
    `{\\"password\\":\\"ab\\\\\\"${secret}\\"}`,
    `&quot;password&quot;:&quot;${secret}&quot;`,
  ]) assert.ok(!redactSecrets(line).includes(secret), `${line}\n => ${redactSecrets(line)}`)

  const nested = createRedactor([{ env: { APP_CONFIG: '{"auth":{"pass":"abcfakexyz"}}' }, command: 'npx server --token "ab cdfakexyz"' }])
  assert.equal(nested.text('x abcfakexyz y'), 'x <redacted> y')
  assert.equal(nested.text('x ab cdfakexyz y'), 'x <redacted> y')
})

test('the name of a missing variable survives a Python traceback', () => {
  for (const line of [
    "KeyError: 'GITHUB_TOKEN'",
    'Missing credentials:\n  GITHUB_TOKEN',
    'token: expected string, received undefined',
    'Invalid token: signature verification failed',
    'tokenizer: cl100k_base',
    'required: ["path","repo"]',
  ]) assert.equal(redactSecrets(line), line)
})
