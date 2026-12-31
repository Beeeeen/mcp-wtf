# Contributing

The most useful thing you can send is a failure mcp-wtf did not explain.

## Report one

Open an issue with the *Unexplained failure* form. Reports mask the credentials they can recognise, which is not all of them: read yours before posting it.

## Add a signature

1. Reproduce the failure as a small server in `fixtures/`. It should fail the same way the real one does.
2. Teach the engine to recognise it. Crash output is classified in `src/diagnose.ts`, log lines in `src/logs.ts`, HTTP responses in `src/remote.ts`.
3. Add a test in `test/` for the finding, and one showing that a healthy server does not trigger it.

A finding must say what is wrong and what to change. If the cause is a guess, the message should say so.

## Run it

```bash
npm install
npm test
node dist/cli.js
```

There are no runtime dependencies, and pull requests should keep it that way.
