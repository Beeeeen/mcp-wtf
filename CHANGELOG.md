# Changelog

All notable changes to mcp-wtf. This project follows [semantic versioning](https://semver.org/).

## 0.3.3

### Security

- **Reports could contain credentials.** Output from a server was quoted as it was, so a token or a connection string that the server printed ended up in the report, and so did credentials passed as arguments or inside a URL. This affects the diagnosis, `cost` and `test`, on screen and in `--json`, `--save`, `--json-out` and `--junit` files, in every earlier version. The README said a report could be posted without reading it; that was wrong. **If you shared or uploaded a report, check it and rotate any credential in it.**
- Credentials are now masked where results leave the engine, so the command line, saved files, the library and the editor extension are all covered. The values from your configs are masked wherever they appear, and more kinds of credentials are recognised in text that comes from elsewhere.
- A config that does not parse is reported by line number. The parser's message quoted the text around the mistake.
- A mistyped option is reported without its value.

### Changed

- `diagnoseServer`, `diagnoseAll`, `weighServer`, `weighAll` and `run` return results that are already masked, including the `spec` in them. Keep your own copy of a spec if you need to launch it again.
- `createRedactor` is exported for masking other text with what a config knows.

## 0.3.2

- Python servers written for version 1 of the `mcp` package crash when 2.x is installed. The diagnosis said their dependencies were not installed; it now names the version mismatch and gives the pin for `uvx`, `uv` or `pip`.

## 0.3.1

- On Windows with Node 24, the report no longer starts with a Node deprecation warning.
- The README is shorter. The full reference for `cost`, `test`, remote servers and log files is in `docs/`.

## 0.3.0

One package instead of three. **context-xray** is now `mcp-wtf cost` and **@beeeeen/mcp-probe** is now `mcp-wtf test`, with the same flags, exit codes and JSON reports. `mcp-wtf` on its own still diagnoses, exactly as before. Both GitHub Actions moved here too, under `actions/budget` and `actions/test`.

### Security

- **context-xray wrote credentials into its reports.** `--json` and `--save` included the `env` and `headers` values from your MCP config, despite the README saying they were never printed. This affects every published version (0.1.0 to 0.2.1) and context-budget-action, which always saves a report. `mcp-wtf cost` masks them. If you committed, cached or uploaded one of those reports, rotate the credentials in it.

### Fixed by sharing one config reader

- `cost` and `test` accept comments and trailing commas in configs. context-xray silently skipped such a file, and mcp-probe refused it.
- `cost` says which config it skipped when one does not parse.
- `test --config` reads every supported host's format, not just `mcpServers` and `servers`.
- The diagnosis also reads Codex CLI's `config.toml`.
- `--version` reported an older release than the one installed, in all three packages.

## 0.2.0

The first release that answers "why won't it connect" for servers that are not a local process.

### Remote servers (HTTP, streamable HTTP, SSE)

`--url`, and any `url` / `serverUrl` / `httpUrl` entry in a config, now gets a real MCP `initialize` over the wire, and the response is classified rather than reduced to "failed to connect":

- **Connection level** — DNS resolution failure, connection refused, connect timeout, connection reset, `certificate has expired`, self-signed and untrusted-issuer chains, hostname mismatch, `https://` pointed at a plain-HTTP port, and an unusable URL caught before a socket is opened.
- **Response level** — `401` (with and without credentials), `401` advertising OAuth protected-resource metadata (the client must run the OAuth flow; a token in a config cannot substitute), `403`, `404` (with `/mcp` and `/sse` suffix hints), `405`/`406` (streamable HTTP vs HTTP+SSE confusion, confirmed by a `GET` that returns an event stream), `3xx` redirects reported with their `Location`, `429`, `5xx`, HTML pages, non-JSON bodies, JSON-RPC errors, and JSON that is not MCP.
- A healthy endpoint reports the server's name and version, and says so: the problem is client-side.

### Log-file mode

`--logs` reads the host's own MCP log files — auto-discovered under `%APPDATA%\Claude\logs`, `~/Library/Logs/Claude` or `~/.config/Claude/logs` — and runs the failure signatures over the last 200 lines of each.

- Findings are attributed to the server each line names, so the interleaved shared `mcp.log` is usable, and rotated files fold back into one entry per server.
- Repeated identical findings are collapsed; mirrored JSON-RPC traffic is never read as evidence; a symptom ("and then it disconnected") is dropped once something explains it, and is only a warning on its own, because quitting the host writes the same line.
- New signatures: Docker daemon not running, `spawn … ENOENT` as the host phrases it, host-side JSON parse failures (which mean stdout pollution, not a server exception), unexpected transport close, and `ModuleNotFoundError` for Python servers.

### More hosts

Configs are now also read from **Gemini CLI** (`~/.gemini/settings.json`, including `httpUrl`), **Cline**, **Roo Code** (both in the VS Code `globalStorage`), and **Zed** (`context_servers`, including the `{path, args, env}` command form) — on all three OS layouts.

Config files are parsed as JSONC: comments and trailing commas are what these files actually contain, and calling them "not valid JSON" was a confident, wrong diagnosis.

### Also

- Secrets are redacted from every string borrowed from a log file or an HTTP response, and `--json` no longer prints `env` and `headers` values for credential-shaped keys.
- `info` findings no longer downgrade a healthy verdict to a warning.
- An `env` value that is not a string is dropped instead of breaking a later check.
- The same remote URL configured with different headers is no longer merged into one server.

## 0.1.0

Initial release. Finds every stdio MCP server configured in Claude Desktop, Claude Code, Cursor, Windsurf and VS Code, launches each one the way the host would, and explains what went wrong: unparseable configs, arguments baked into `command`, commands missing from `PATH`, placeholder API keys, missing modules and packages, ports in use, rejected credentials, stdout pollution, and handshakes that never complete.
