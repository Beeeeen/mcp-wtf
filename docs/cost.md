[← mcp-wtf](../README.md)

# What your servers cost: `mcp-wtf cost`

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

## Usage

```bash
# find and weigh everything you have configured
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
| `--project` | also start the servers configured in the current folder; without it they are listed and not counted |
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

## The other half of the bill: agent files

MCP servers are not the only thing riding along on every request. The instruction files your hosts load on their own — `CLAUDE.md` (global and project), `CLAUDE.local.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.cursor/rules/*.mdc`, `.windsurfrules`, `.github/copilot-instructions.md` — are weighed and added to the total. Cursor rules scoped by globs (or left to the agent) are listed but kept **out** of the every-request total, because that is how they actually load.

Claude Code **skills** bill in two parts, and the report keeps them honest: every skill's name + description line sits in the listing on every request (counted), while the `SKILL.md` body only loads when the skill is invoked (shown as "load on demand", not counted).

## CI: put a number on it and keep it there

```bash
# fail the build when the per-request context bill crosses 8,000 tokens
npx mcp-wtf cost --project --budget 8000

# save a baseline on main, diff against it in the PR
npx mcp-wtf cost --project --save .xray-baseline.json
npx mcp-wtf cost --project --diff .xray-baseline.json
```

`--diff` tells you exactly what moved: servers added or removed, tools that appeared, disappeared, or got heavier, instruction files that grew. Exit codes are CI-friendly: `0` all measured, `1` some servers failed or were not started, `2` usage error, `3` over budget.

Or as an action, with the report in the job summary:

```yaml
- uses: Beeeeen/mcp-wtf/actions/budget@v0.4.0
  with:
    budget: 8000   # max context-window tokens per request
```

Without a `config` it starts the servers the repository configures, so use it on repositories whose config you trust. It takes `config`, `baseline`, `precise` and `version`, and outputs `total` and `report`.

## Exact numbers

By default the token counts are estimates from a tokenizer-calibrated character model (JSON weighs heavier than prose, and is marked `~`). For exact numbers:

```bash
ANTHROPIC_API_KEY=sk-... npx mcp-wtf cost --precise
```

This uses the Anthropic [count_tokens](https://docs.anthropic.com/en/api/messages-count-tokens) endpoint, which is free of charge. Only the tool definitions being counted are sent — never your conversation, never your files.
