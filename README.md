# Lintel

A personal automation tool: when something happens in one app, do these steps in
other apps. It runs on Cloudflare's free plan, so no computer has to stay on.

- [Set it up and try it](docs/PHASE-1.md), step by step, no programming needed
- [The plan](docs/PLAN.md): how it works, what comes in which phase, and the risks

Phase 1 of 7 is built: Run now, Webhook, Filter, HTTP Request, automatic retries,
history and sign-in.

## For whoever works on the code

```bash
npm install
npm run check        # types
npm test             # acceptance tests, inside Cloudflare's own runtime
npm run test:crash   # really kills the server in the middle of a run
npm run dev          # needs a .dev.vars file, see .dev.vars.example
```

To add an app, add a folder in `connectors/` with an `index.ts` that exports
`defineConnector({ ... })`. `connectors/filter` is a small example. The build finds
the folder by itself, the screens draw its boxes, and the engine stays untouched.
A test fails if the engine ever mentions a connector by name.
