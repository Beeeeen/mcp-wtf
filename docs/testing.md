[← mcp-wtf](../README.md)

# Testing a server you are building: `mcp-wtf test`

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

## Usage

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

## In CI

```yaml
- uses: Beeeeen/mcp-wtf/actions/test@v0.4.0
  with:
    command: node build/index.js
    strict: true
```

Failures become inline annotations, and a table lands in the job summary. Outputs `failures`, `warnings` and `report` for later steps.

Or without the action:

```yaml
- run: npx mcp-wtf test --junit results.xml -- node build/index.js
```

## What gets checked

**Protocol conformance** — the handshake returns a usable `protocolVersion` and `serverInfo`; declared capabilities are actually implemented *and return the right shape*; unknown methods produce `-32601` rather than a crash or a fake success; `ping` answers; an older `protocolVersion` does not take the process down.

**Tool schemas** — names are unique and host-compatible; descriptions exist and are not `TODO`; `inputSchema` is a real JSON Schema rooted at `type: object`; `required` never names a field that is missing from `properties`; parameters carry descriptions; and the whole tool list is measured in tokens, because it is re-sent on *every* request and nothing else tells you what that costs.

**Robustness** — unknown tool names are rejected; omitting required arguments does not silently execute the tool anyway; wrongly typed arguments are not coerced into a wrong answer; malformed JSON-RPC on the wire does not wedge or kill the read loop; tool results are not large enough to evict the conversation.

**Transport hygiene** — stdout carries only JSON-RPC; stderr has no unhandled exceptions; the process is still alive at the end.

Every check has a stable dotted id (`schema.input_schema.orphan_required`), so `--skip` and `--only` work at any granularity, and a finding you have decided to live with can be silenced precisely.

## Your tools are not invoked unless you ask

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
