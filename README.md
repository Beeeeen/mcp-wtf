# mcp-wtf

**Your MCP server won't connect. Find out why in 10 seconds.**

[![CI](https://github.com/Beeeeen/mcp-wtf/actions/workflows/ci.yml/badge.svg)](https://github.com/Beeeeen/mcp-wtf/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/mcp-wtf.svg)](https://www.npmjs.com/package/mcp-wtf)
[![license](https://img.shields.io/npm/l/mcp-wtf.svg)](./LICENSE)

```bash
npx mcp-wtf
```

The host says *"MCP server failed to connect"*, or *"disconnected"*, or nothing at all — the server just isn't there. There are **17,000 GitHub issues** with that exact complaint, because the host throws away the one thing that would explain it: the server's dying words.

mcp-wtf finds every MCP server configured in Claude Desktop, Claude Code, Cursor, Windsurf, VS Code, Cline, Roo Code, Gemini CLI, Codex CLI and Zed, actually launches each one the way the host would — or opens a real connection to it, if it is a remote server — keeps everything the host discards, and tells you exactly what is wrong, with the fix:

```
  mcp-wtf  5 of 7 MCP servers are broken -- here is exactly why
  2 configs searched

  DEAD  github  Claude Desktop
        x env.GITHUB_PERSONAL_ACCESS_TOKEN is still the placeholder "YOUR_TOKEN_HERE".
          fix: Put the real value into the "env" block of this server in
               claude_desktop_config.json.

  DEAD  crashy  Claude Code
        x The server crashed because a module is missing: left-pad.
          fix: Its dependencies are not installed. If this is your own server, run
               npm install in its directory.
          Error: Cannot find module 'left-pad'

  DEAD  pasted-cmd  Cursor
        x The command is "npx -y @modelcontextprotocol/server-memory" -- arguments
          are baked into the command string.
          fix: Split it: {"command": "npx", "args": ["-y","@modelcontextprotocol/server-memory"]}

  DEAD  py-tools  Claude Desktop
        x Command not found: "uvx". This produces the classic "spawn uvx ENOENT" error.
          fix: uv is not on the PATH this process sees. Use the absolute path to uvx
               (run `which uvx` / `where uvx`), or install uv system-wide.

  DEAD  linear  Cursor
        x The endpoint returned 401 Unauthorized and points at OAuth protected-resource
          metadata (https://mcp.linear.app/.well-known/oauth-protected-resource).
          fix: This server wants a full OAuth flow, not a token pasted into a config.

  WARN  noisy  Claude Desktop, 1 tool, 1ms
        ! The handshake succeeded, but the server wrote 2 non-JSON lines to stdout.
          Some hosts survive this; others disconnect at random.
          fix: Logs belong on stderr. This is the most common cause of
               "works sometimes, disconnects randomly".
          > [INFO] server booting...

   OK   filesystem  Claude Desktop, 14 tools, 240ms

  ----------------------------------------------------------------
  5 broken  |  1 with warnings  |  1 healthy   4.1s
```

No install, no config, no account, zero dependencies. The same package answers two more questions:

| | |
|---|---|
| `npx mcp-wtf` | Why won't it connect? |
| [`npx mcp-wtf cost`](#what-your-servers-cost-mcp-wtf-cost) | How many context-window tokens do my servers add to every request? |
| [`npx mcp-wtf test`](#testing-a-server-you-are-building-mcp-wtf-test) | Will the server I am building break its users? |

---

## What it catches

**Config problems** — the config file itself isn't valid JSON (every server in it is invisible until fixed, and no host tells you); arguments pasted into the `command` string; a `cwd` that doesn't exist; duplicate entries across hosts.

**The classic PATH trap** — `spawn npx ENOENT`. GUI-launched apps on macOS and Windows get a much shorter `PATH` than your terminal, so `npx`, `uvx` and `docker` work in your shell and fail inside the host. mcp-wtf resolves the command exactly the way the OS launcher will (including `PATHEXT` on Windows) and tells you what to paste instead.

**Placeholder credentials** — `YOUR_TOKEN_HERE`, `<your-key>`, `xxx`, `changeme`, `${input:...}`, or an empty `*_TOKEN`. Copied from a README, never replaced, and the server fails with an error the host never shows you.

**Startup crashes, decoded** — missing node modules (`Cannot find module`), packages that don't exist on npm or PyPI, ports already in use from a zombie session, rejected API keys, referenced paths that don't exist, unhandled exceptions. Each stderr signature maps to a plain-language diagnosis, and the raw stderr is quoted underneath.

**stdout pollution** — the server logs to stdout, which *is* the protocol channel on stdio transport. This is the answer to "it works sometimes and then randomly disconnects", and no client library will ever show it to you, because they all silently discard bytes they can't parse. mcp-wtf keeps them.

**Not-actually-MCP** — the command starts an HTTP server, or the wrong entrypoint, or something that waits forever on input. Diagnosed instead of hanging.

**Remote servers** — DNS that doesn't resolve, refused connections, expired certificates, `401 Unauthorized`, OAuth-protected resources, 404 paths, an SSE URL given to a streamable-HTTP client, redirects nobody follows, and web pages pretending to be endpoints. See below.

**What already went wrong** — the failures sitting in your host's log files, classified, with the line quoted. See below.

## Remote servers

```bash
npx mcp-wtf --url https://mcp.example.com/mcp
npx mcp-wtf --url https://mcp.example.com/mcp --header "Authorization: Bearer $TOKEN"
```

A remote server gives a client exactly one HTTP response and nothing else, so the host's *"failed to connect"* covers a dozen unrelated causes. mcp-wtf performs a real MCP `initialize` over the wire and reads the status line, the headers and the body:

```
  DEAD  https://mcp.example.com/sse  command line
        x The endpoint returned 405 Method Not Allowed to the handshake POST -- something
          is there, but it does not accept the POST that streamable HTTP is made of.
          fix: A GET to this same URL returns text/event-stream, so this is the older
               HTTP+SSE transport. Configure it as an SSE server ("type": "sse") rather
               than streamable HTTP, or ask the operator for the streamable-HTTP path.
          HTTP 405 Method Not Allowed  |  content-type: text/plain
```

It separates, by name: **DNS resolution failure**, **connection refused**, **connect timeout**, **`certificate has expired`**, self-signed and untrusted-issuer certificates, hostname mismatch, `https://` pointed at a plain-HTTP port, **`401 Unauthorized`** with and without credentials, **OAuth protected-resource metadata** (`/.well-known/oauth-protected-resource` — the client has to run the OAuth flow; no token pasted into a config will do), **403 Forbidden**, **404** (wrong path — try a `/mcp` or `/sse` suffix), **405/406** (right server, wrong transport kind), **3xx redirects** (reported with the `Location`, because most MCP clients do not follow them on the handshake POST), **429**, **5xx**, **HTML pages**, JSON that isn't JSON-RPC, and JSON-RPC that isn't MCP.

And when the endpoint is fine, it says so — with the server's name and version — because that is also an answer: the problem is on the client side.

Header values are never printed. A `--header` you pass, and a token a 401 body echoes back at you, are both redacted before anything is written out.

## Log-file mode

```bash
npx mcp-wtf --logs                       # find the host's logs and read them
npx mcp-wtf --logs ~/Library/Logs/Claude/mcp-server-github.log
```

Relaunching a server explains why it is broken *now*. It cannot explain why it dropped out at 4pm yesterday, and it cannot help when the failure only happens inside the host — a different `PATH`, a different working directory, a token the GUI has and your terminal does not. The host wrote all of that down and then never showed it to anyone.

mcp-wtf reads the last 200 lines of every MCP log it can find (`%APPDATA%\Claude\logs` on Windows, `~/Library/Logs/Claude` on macOS, `~/.config/Claude/logs` on Linux), runs the same signatures over them, attributes every line to the server it names — including the interleaved shared `mcp.log` — and folds rotated files back into one entry per server:

```
  mcp-wtf  2 of 8 servers failed in the logs -- here is what the host wrote down
  11 log files read

  DEAD  postgres  Claude Desktop log
        x The server is launched through Docker, and the Docker daemon was not running.
          fix: Start Docker Desktop before the host, or the server dies on every launch.
          > docker: error during connect: open //./pipe/dockerDesktopLinuxEngine: The
            system cannot find the file specified.

  DEAD  mermaid  Claude Desktop log
        x The host failed to parse what the server sent on stdout -- the server is
          printing non-JSON onto the protocol channel.
          fix: Logs belong on stderr. On stdio transport stdout IS the protocol.
          > [error] [mermaid] Unexpected token 'S', "STDIO MCP "... is not valid JSON
```

Repeated identical findings are collapsed, the mirrored JSON-RPC traffic is skipped (tool arguments are not evidence), and *"and then it disconnected"* is dropped as soon as something explains why. Quoted lines are redacted: anything token-shaped, anything after `Authorization:`, `api_key=` and friends.

## Usage

```bash
npx mcp-wtf                      # diagnose everything configured on this machine
npx mcp-wtf --server github      # just one server
npx mcp-wtf --config ./mcp.json  # one specific config file
npx mcp-wtf -- node build/index.js       # a server not configured anywhere yet
npx mcp-wtf --url http://localhost:3000/mcp
npx mcp-wtf --url https://mcp.example.com/mcp --header "Authorization: Bearer $TOKEN"
npx mcp-wtf --logs               # classify what already failed, from the host's logs
```

`--json` for scripts. Exit codes: `0` all healthy, `1` something is broken, `2` could not run.

## Where it looks

| Host | Config |
| --- | --- |
| Claude Desktop | `claude_desktop_config.json` |
| Claude Code | `~/.claude.json`, `./.mcp.json` |
| Cursor | `~/.cursor/mcp.json`, `./.cursor/mcp.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| VS Code | `mcp.json` (user and workspace) |
| Cline | `globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json` |
| Roo Code | `globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json` |
| Gemini CLI | `~/.gemini/settings.json`, `./.gemini/settings.json` |
| Codex CLI | `~/.codex/config.toml` |
| Zed | `settings.json` (`context_servers`, including the `{path, args, env}` command form) |

All three OS layouts, and the JSONC these files are actually written in — comments and trailing commas are not a broken config, whatever `JSON.parse` thinks.

## The errors this explains

If you searched for one of these and landed here, that is the point:

`MCP server failed to connect` · `Server disconnected` · `MCP error -32000: Connection closed` ·
`Server transport closed unexpectedly, this is likely due to the process exiting early` ·
`spawn npx ENOENT` · `spawn uvx ENOENT` · `spawn docker ENOENT` ·
`Error: Cannot find module` · `ERR_MODULE_NOT_FOUND` · `ModuleNotFoundError: No module named` ·
`Unexpected token < in JSON at position 0` · `Unexpected token 'I', "[INFO]..." is not valid JSON` ·
`Unexpected non-whitespace character after JSON` ·
`401 Unauthorized MCP` · `403 Forbidden` · `WWW-Authenticate` · `oauth-protected-resource` ·
`405 Method Not Allowed` · `406 Not Acceptable` · `404 Not Found` ·
`fetch failed` · `ECONNREFUSED` · `ENOTFOUND` · `ETIMEDOUT` ·
`certificate has expired` · `self signed certificate in certificate chain` ·
`unable to verify the first certificate` · `ERR_TLS_CERT_ALTNAME_INVALID` ·
`EADDRINUSE: address already in use` ·
`docker: error during connect` · `Cannot connect to the Docker daemon` ·
`MCP error -32001: Request timed out` · `it works in my terminal but not in Claude`

## Safety

- mcp-wtf launches your servers exactly as configured, performs the MCP handshake, lists their tools, and shuts them down. **It never invokes a tool.**
- Env values from your configs are passed to the servers they belong to and are **never printed** — reports name the offending *key*, never the value. The same goes for `headers` on a remote server, in `--json` output too.
- Log lines and HTTP response bodies are quoted back at you **redacted**: values after `Authorization:` / `api_key=` / `*_TOKEN=`, and anything shaped like a token (`ghp_…`, `sk-…`, `xox…`, JWTs, long hex and base64 runs). A report is safe to paste into a bug report without reading it first.
- Nothing is uploaded anywhere. The only network traffic is to the MCP endpoints you asked it to check.

## What your servers cost: `mcp-wtf cost`

Every MCP server you configure injects its full tool catalog into **every request** your agent makes. So do your CLAUDE.md, your rules files and your skills listing. This weighs all of it:

```
  mcp-wtf cost  your MCP servers add ~14,443 tokens to every request
  1 config searched, 4 servers found, 4 measured

  rank  server                host               tools    tokens  share
  #1    github                Claude Code           26    ~5,123    35%  ######............
  #2    playwright            Claude Code           24    ~4,785    33%  ######............
  #3    filesystem            Claude Desktop        14    ~2,333    16%  ###...............
  #4    everything            Claude Desktop        16    ~2,202    15%  ###...............

  github  github-mcp-server v0.6.2  26 tools, connected in 3523ms
         513 tok  create_pull_request_review                desc 8, schema 482
         326 tok  list_pull_requests                        desc 10, schema 296
         292 tok  create_pull_request                       desc 11, schema 259
       3,992 tok  … 23 more tools

  playwright  Playwright v1.63.0  24 tools, connected in 3900ms
         429 tok  browser_take_screenshot                   desc 31, schema 376
         324 tok  browser_fill_form                         desc 6, schema 297
       4,032 tok  … 22 more tools

  agent files  instruction files your editors and CLIs load on their own
      ~2,412 tok  CLAUDE.md (project)                 Claude Code
        ~713 tok  .cursor/rules/style.mdc             Cursor
         ~91 tok  skills listing (global)             Claude Code -- 4 skills; bodies load on demand

  ------------------------------------------------------------------------
  ~17,659 tokens on every request (MCP ~14,443 + agent files ~3,216) = 8.8% of a 200,000 context window, before you type a word
  at 200 requests/day and $3.00/MTok input: ~$318/month of uncached input spend

  ! over 10% of the window goes to tool definitions -- disable the servers
    you are not using today
```

### Usage

```bash
# find and weigh everything configured on this machine
npx mcp-wtf cost

# just one host's config, or one server
npx mcp-wtf cost --config ~/.claude.json
npx mcp-wtf cost --server github,playwright

# weigh a server that is not configured anywhere yet
npx mcp-wtf cost -- npx -y @playwright/mcp@latest
npx mcp-wtf cost --url http://localhost:3000/mcp
```

| flag | |
|---|---|
| `--precise` | exact counts via the free Anthropic `count_tokens` API (needs `ANTHROPIC_API_KEY`) |
| `--json` | machine-readable report |
| `--save <file>` | also write the JSON report to a file (a baseline for `--diff`) |
| `--diff <file>` | compare against a saved report: what got heavier, what changed |
| `--budget <tokens>` | exit 3 when the per-request total exceeds the budget — the CI gate |
| `--no-static` | skip the instruction-file weighing |
| `--requests-per-day <n>` | volume assumption for the cost line (default 200) |
| `--price <usd>` | $/MTok input for the cost line (default 3.00) |
| `--top <n>` | tools listed per server (default 3) |
| `--timeout <ms>` | per-server timeout (default 15000) |

### The other half of the bill: agent files

MCP servers are not the only thing riding along on every request. The instruction files your hosts load on their own — `CLAUDE.md` (global and project), `CLAUDE.local.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.cursor/rules/*.mdc`, `.windsurfrules`, `.github/copilot-instructions.md` — are weighed and added to the total. Cursor rules scoped by globs (or left to the agent) are listed but kept **out** of the every-request total, because that is how they actually load.

Claude Code **skills** bill in two parts, and the report keeps them honest: every skill's name + description line sits in the listing on every request (counted), while the `SKILL.md` body only loads when the skill is invoked (shown as "load on demand", not counted).

### CI: put a number on it and keep it there

```bash
# fail the build when the per-request context bill crosses 8,000 tokens
npx mcp-wtf cost --budget 8000

# save a baseline on main, diff against it in the PR
npx mcp-wtf cost --save .xray-baseline.json
npx mcp-wtf cost --diff .xray-baseline.json
```

`--diff` tells you exactly what moved: servers added or removed, tools that appeared, disappeared, or got heavier, instruction files that grew. Exit codes are CI-friendly: `0` all measured, `1` some servers failed, `2` usage error, `3` over budget.

Or as an action, with the report in the job summary:

```yaml
- uses: Beeeeen/mcp-wtf/actions/budget@v0.3.0
  with:
    budget: 8000   # max context-window tokens per request
```

It takes `config`, `baseline`, `precise` and `version`, and outputs `total` and `report`.

### Exact numbers

By default the token counts are estimates from a tokenizer-calibrated character model (JSON weighs heavier than prose, and is marked `~`). For exact numbers:

```bash
ANTHROPIC_API_KEY=sk-... npx mcp-wtf cost --precise
```

This uses the Anthropic [count_tokens](https://docs.anthropic.com/en/api/messages-count-tokens) endpoint, which is free of charge. Only the tool definitions being counted are sent — never your conversation, never your files.

## Testing a server you are building: `mcp-wtf test`

```bash
npx mcp-wtf test -- node build/index.js
```

Conformance and robustness checks for CI, over stdio or HTTP.

```
  mcp-wtf test  bad-fixture
  node server.js  |  protocol 2025-06-18

  protocol conformance
    WARN  initialize returns serverInfo.version
          "bad-fixture" reports no version.
    PASS  Declared "tools" capability answers tools/list            5 tools
    FAIL  Declared "resources" capability answers resources/list
          resources/list returned no "resources" array.
    FAIL  Unknown method returns -32601
          Server answered a method that does not exist with a success result.

  tool schemas
    FAIL  Tool name is host-compatible (search files)
          "search files" contains characters hosts reject.
    FAIL  Tool names are unique (dup)
          "dup" is listed 2 times.
    FAIL  Tool has a description (mystery)
          No description.
    FAIL  required fields exist in properties (search files)
          required lists "directory", which is not in properties.
    PASS  Tool list does not dominate the context window            ~189 tokens across 5 tools

  robustness
    FAIL  Calling a tool that does not exist is rejected
          An unknown tool name returned a success result.
    FAIL  Missing required arguments are rejected (delete_everything)
          Ran with none of its 1 required argument and reported success.

  transport hygiene
    FAIL  stdout carries only JSON-RPC
          1 non-JSON line written to stdout.

  ----------------------------------------------------------------
  11 failed  |  8 warnings  |  9 passed  |  1 skipped   0.42s
```

### Usage

```bash
# stdio server
npx mcp-wtf test -- node build/index.js
npx mcp-wtf test -- npx -y @modelcontextprotocol/server-filesystem /tmp

# streamable HTTP
npx mcp-wtf test --url http://localhost:3000/mcp

# a server you already have configured
npx mcp-wtf test --config ~/.claude.json --server github
```

`--config` reads both the `mcpServers` shape (Claude Desktop, Claude Code, Cursor) and the `servers` shape (VS Code), so you can probe a server without retyping how it launches.

Its own flags come first; everything after `--` is the server's command line, untouched.

| flag | |
|---|---|
| `--strict` | treat warnings as failures |
| `--json` / `--json-out <file>` | machine-readable report |
| `--junit <file>` | JUnit XML for CI test reporting |
| `--only` / `--skip` | select checks by id or group |
| `--verbose` | expand the explanation for warnings |
| `--timeout <ms>` | per-request timeout (default 10000) |
| `--call-tools` | invoke tools — see below |

Exit codes: `0` clean · `1` findings · `2` could not run.

### In CI

```yaml
- uses: Beeeeen/mcp-wtf/actions/test@v0.3.0
  with:
    command: node build/index.js
    strict: true
```

Failures become inline annotations, and a table lands in the job summary. Outputs `failures`, `warnings` and `report` for later steps.

Or without the action:

```yaml
- run: npx mcp-wtf test --junit results.xml -- node build/index.js
```

### What gets checked

**Protocol conformance** — the handshake returns a usable `protocolVersion` and `serverInfo`; declared capabilities are actually implemented *and return the right shape*; unknown methods produce `-32601` rather than a crash or a fake success; `ping` answers; an older `protocolVersion` does not take the process down.

**Tool schemas** — names are unique and host-compatible; descriptions exist and are not `TODO`; `inputSchema` is a real JSON Schema rooted at `type: object`; `required` never names a field that is missing from `properties`; parameters carry descriptions; and the whole tool list is measured in tokens, because it is re-sent on *every* request and nothing else tells you what that costs.

**Robustness** — unknown tool names are rejected; omitting required arguments does not silently execute the tool anyway; wrongly typed arguments are not coerced into a wrong answer; malformed JSON-RPC on the wire does not wedge or kill the read loop; tool results are not large enough to evict the conversation.

**Transport hygiene** — stdout carries only JSON-RPC; stderr has no unhandled exceptions; the process is still alive at the end.

Every check has a stable dotted id (`schema.input_schema.orphan_required`), so `--skip` and `--only` work at any granularity, and a finding you have decided to live with can be silenced precisely.

### Your tools are not invoked unless you ask

**mcp-wtf test does not invoke your tools unless you ask it to.**

The default run only ever calls tools with *invalid* arguments — missing required fields, wrong types. A correct server rejects those at validation, before any side effect, and that rejection is exactly what is being measured. A server that performs work anyway is the bug being reported.

To measure real responses, opt in explicitly:

```bash
npx mcp-wtf test --safe-tool list_directory -- node server.js   # just this one
npx mcp-wtf test --call-tools -- node server.js                 # all of them
```

There is a `delete_everything` tool in the test fixtures for a reason.

## Programmatic use

```ts
import { discover, diagnoseAll } from 'mcp-wtf'
import { weighAll } from 'mcp-wtf/cost'
import { run, exitCodeFor } from 'mcp-wtf/test'
```

## Coming from context-xray or mcp-probe

Both were folded into this package in 0.3.0. The flags, exit codes and JSON reports are the same, except that credentials are now masked.

| before | now |
|---|---|
| `npx context-xray` | `npx mcp-wtf cost` |
| `npx @beeeeen/mcp-probe` | `npx mcp-wtf test` |
| `uses: Beeeeen/context-budget-action@v0` | `uses: Beeeeen/mcp-wtf/actions/budget@v0.3.0` |
| `uses: Beeeeen/mcp-probe@v0` | `uses: Beeeeen/mcp-wtf/actions/test@v0.3.0` |

Two file names changed in the actions: the reports are now `mcp-cost-report.json` and `mcp-wtf-test-report.json`. **If you saved or uploaded a context-xray report, read the [changelog](./CHANGELOG.md)**: it could contain credentials from your config.

## Newsletter

**[Agent Receipts](https://receipts.yangjiawei.com)** — weekly, first-hand numbers from building and shipping tools like this one: what I measured, what broke, and what I got wrong. [Subscribe](https://receipts.yangjiawei.com/subscribe).

## License

MIT
