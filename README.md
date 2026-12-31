# mcp-wtf

**Your MCP server won't connect. Find out why in seconds.**

[![CI](https://github.com/Beeeeen/mcp-wtf/actions/workflows/ci.yml/badge.svg)](https://github.com/Beeeeen/mcp-wtf/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/mcp-wtf.svg)](https://www.npmjs.com/package/mcp-wtf)
[![license](https://img.shields.io/npm/l/mcp-wtf.svg)](./LICENSE)

```bash
npx mcp-wtf
```

![mcp-wtf finding three broken MCP servers and printing the fix for each](docs/assets/demo.gif)

No install, no account, no config, zero dependencies. The diagnosis uploads nothing and never calls your tools.

Your editor says *"MCP server failed to connect"* and discards the error that explains it. [More than 17,000 GitHub issues](https://github.com/search?q=%22MCP+server+failed%22+is%3Aissue&type=issues) contain the words "MCP server failed". mcp-wtf launches each server you have configured, keeps what the editor throws away, and tells you what to change.

It reads the configs of **Claude Desktop, Claude Code, Cursor, Windsurf, VS Code, Cline, Roo Code, Gemini CLI, Codex CLI and Zed**, on Windows, macOS and Linux.

| Command | Question it answers |
|---|---|
| `npx mcp-wtf` | Why won't it connect? |
| [`npx mcp-wtf cost`](#what-your-servers-cost-mcp-wtf-cost) | How many tokens do my servers add to every request? |
| [`npx mcp-wtf test`](#testing-a-server-you-are-building-mcp-wtf-test) | Will the server I am building break its users? |

**Have an error message already?** [Look it up in the guide](https://beeeeen.github.io/guides/mcp-server-not-connecting/): `spawn npx ENOENT`, `-32000: Connection closed`, `-32001: Request timed out`, `Unexpected token` and more, with the fix for each.

If it found your problem, a star helps the next person find it. If it didn't, [tell me what it missed](https://github.com/Beeeeen/mcp-wtf/issues/new?template=unexplained-failure.yml).

## What it catches

**Config problems** — the config file itself isn't valid JSON (every server in it is invisible until fixed, and no host tells you); arguments pasted into the `command` string; a `cwd` that doesn't exist; duplicate entries across hosts.

**The classic PATH trap** — `spawn npx ENOENT`. GUI-launched apps on macOS and Windows get a much shorter `PATH` than your terminal, so `npx`, `uvx` and `docker` work in your shell and fail inside the host. mcp-wtf runs with your terminal's `PATH`, so it reports commands missing there. When only the app fails, `npx mcp-wtf --logs` finds the error in the app's own logs. The fix is the same: use the full path to the command.

**Placeholder credentials** — `YOUR_TOKEN_HERE`, `<your-key>`, `xxx`, `changeme`, or an empty `*_TOKEN`. Copied from a README, never replaced, and the server fails with an error the host never shows you. `${VAR}` and `${VAR:-default}` are filled in for Claude Code and Gemini CLI, and a variable that is not set is named. Placeholders only an editor can fill, such as `${input:...}`, are reported as not checked.

**Startup crashes, decoded** — missing node modules (`Cannot find module`), packages that don't exist on npm or PyPI, ports already in use from a zombie session, rejected API keys, referenced paths that don't exist, unhandled exceptions. Each stderr signature maps to a plain-language diagnosis, and the raw stderr is quoted underneath.

**stdout pollution** — the server logs to stdout, which *is* the protocol channel on stdio transport. This is the answer to "it works sometimes and then randomly disconnects", and no client library will ever show it to you, because they all silently discard bytes they can't parse. mcp-wtf keeps them.

**Not-actually-MCP** — the command starts an HTTP server, or the wrong entrypoint, or something that waits forever on input. Diagnosed instead of hanging.

**Remote servers** — DNS that doesn't resolve, refused connections, expired certificates, `401 Unauthorized`, OAuth-protected resources, 404 paths, an SSE URL given to a streamable-HTTP client, redirects nobody follows, and web pages pretending to be endpoints. [Details](docs/diagnosing.md#remote-servers).

**What already went wrong** — the failures sitting in your host's log files, classified, with the line quoted. [Details](docs/diagnosing.md#log-file-mode).

## Usage

```bash
npx mcp-wtf                      # diagnose everything configured on this machine
npx mcp-wtf --project            # also start the servers this folder configures
npx mcp-wtf --server github      # just one server
npx mcp-wtf --config ./mcp.json  # one specific config file
npx mcp-wtf -- node build/index.js       # a server not configured anywhere yet
npx mcp-wtf --url http://localhost:3000/mcp
npx mcp-wtf --url https://mcp.example.com/mcp --header "Authorization: Bearer $TOKEN"
npx mcp-wtf --logs               # classify what already failed, from the host's logs
```

`--json` for scripts. Exit codes: `0` nothing is broken, `1` something is, `2` could not run or nothing was started. A server that never answers takes 15 seconds to give up on; `--timeout` changes that.

## What your servers cost: `mcp-wtf cost`

Every MCP server adds its full tool list to **every request** your agent makes. So do your CLAUDE.md and rules files. This weighs all of it:

```
  mcp-wtf cost  your MCP servers add ~14,443 tokens to every request

  rank  server                host               tools    tokens  share
  #1    github                Claude Code           26    ~5,123    35%  ######............
  #2    playwright            Claude Code           24    ~4,785    33%  ######............
  #3    filesystem            Claude Desktop        14    ~2,333    16%  ###...............
  #4    everything            Claude Desktop        16    ~2,202    15%  ###...............
```

It can also fail a CI build when the total crosses a budget. [All options, exact counts and the GitHub Action](docs/cost.md).

## Testing a server you are building: `mcp-wtf test`

```bash
npx mcp-wtf test -- node build/index.js
```

Checks protocol conformance, tool schemas, error handling and stray output, over stdio or HTTP. It does not invoke your tools unless you ask. [What gets checked, CI setup and options](docs/testing.md).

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

## Safety

- **A folder does not get to run commands.** Servers found in the current folder's own configs (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json`) are listed and checked for mistakes, but not started or contacted, until you pass `--project`. `--config <file>` starts what is in that file. Servers from your own configs start in your home folder, unless the config says otherwise.
- mcp-wtf launches your servers with the command, arguments and environment in the config, performs the MCP handshake, lists their tools, and shuts them down. **It never invokes a tool.**
- Credentials from your configs — in `env`, `headers`, arguments and URLs — are passed to the servers they belong to and **masked in every report**, `--json` and saved files included. Reports name the offending *key*, not the value.
- Server output, log lines and HTTP responses are quoted with those same values masked, along with anything that looks like a credential: values after `Authorization:` / `api_key=` / `*_TOKEN=`, the login part of a connection string, and token shapes (`ghp_…`, `sk-…`, `xox…`, JWTs, long hex and base64 runs).
- **Read a report before you post it.** A server can print anything, and a secret that is not in your config and looks like ordinary text will not be recognised. Host names, file paths and user names are not masked.
- Nothing is uploaded anywhere. The only network traffic is to the MCP endpoints you asked it to check.

## The errors this explains

If you searched for one of these and landed here, that is the point:

`MCP server failed to connect` · `Server disconnected` · `MCP error -32000: Connection closed` ·
`Server transport closed unexpectedly, this is likely due to the process exiting early` ·
`spawn npx ENOENT` · `spawn uvx ENOENT` · `spawn docker ENOENT` ·
`Error: Cannot find module` · `ERR_MODULE_NOT_FOUND` · `ModuleNotFoundError: No module named` ·
`No module named 'mcp.server.fastmcp'` · `'Server' object has no attribute 'list_tools'` ·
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

## Coming from context-xray or mcp-probe

Both were folded into this package in 0.3.0. The flags, exit codes and JSON reports are the same, except that credentials are now masked.

| before | now |
|---|---|
| `npx context-xray` | `npx mcp-wtf cost` |
| `npx @beeeeen/mcp-probe` | `npx mcp-wtf test` |
| `uses: Beeeeen/context-budget-action@v0` | `uses: Beeeeen/mcp-wtf/actions/budget@v0.4.0` |
| `uses: Beeeeen/mcp-probe@v0` | `uses: Beeeeen/mcp-wtf/actions/test@v0.4.0` |

Two file names changed in the actions: the reports are now `mcp-cost-report.json` and `mcp-wtf-test-report.json`. **If you saved or uploaded a context-xray report, read the [changelog](./CHANGELOG.md)**: it could contain credentials from your config.

## Contributing

The most useful contribution is a failure mcp-wtf could not explain. [Report one](https://github.com/Beeeeen/mcp-wtf/issues/new?template=unexplained-failure.yml), or see [CONTRIBUTING.md](CONTRIBUTING.md) to add the signature yourself.

## Newsletter

**[Agent Receipts](https://receipts.yangjiawei.com)** — weekly, first-hand numbers from building and shipping tools like this one: what I measured, what broke, and what I got wrong. [Subscribe](https://receipts.yangjiawei.com/subscribe).

## License

MIT
