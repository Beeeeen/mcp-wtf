[← mcp-wtf](../README.md)

# Remote servers and log files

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

A credential in a `--header` or in the URL is masked before anything is written out, including where the server echoes it back at you.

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

Repeated identical findings are collapsed, the mirrored JSON-RPC traffic is skipped (tool arguments are not evidence), and *"and then it disconnected"* is dropped as soon as something explains why. Quoted lines are masked: the credentials in your MCP configs, anything token-shaped, anything after `Authorization:`, `api_key=` and friends. Read them before you share them; a log can contain secrets that look like ordinary text.
