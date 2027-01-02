# Lintel

A personal automation tool: when something happens in one app, do these steps in
other apps. It runs on Cloudflare's free plan, so no computer has to stay on.

- [Set it up and try it](docs/PHASE-1.md), step by step, no programming needed
- [Schedules, timed checks and connections](docs/PHASE-2.md), what Phase 2 adds
- [From Instagram to your LinkedIn page](docs/PHASE-3.md), what Phase 3 adds
- [Build your own workflows](docs/PHASE-4.md), what Phase 4 adds
- [Branches, waits and loops](docs/PHASE-5.md), what Phase 5 adds
- [Alerts, more apps and your limits](docs/PHASE-6.md), what Phase 6 adds
- [Describe it in your own words](docs/PHASE-7.md), what Phase 7 adds
- [From Instagram to LinkedIn, X, Threads and YouTube](docs/MORE-PLACES.md), each as its own automation
- [Let Claude work in Lintel](docs/WORK-WITH-CLAUDE.md), from a chat, in your own words
- [Let code agents work in Lintel](docs/WORK-WITH-CODE-AGENTS.md), such as Codex, OpenCode and Claude Code
- [Telegram, Discord, Slack and Notion](docs/TEAMS.md), step by step
- [Accounts for other people](docs/PEOPLE.md), by invitation, each with everything of their own
- [The check after Phase 7](docs/CHECK.md), what was found and repaired
- [The plan](docs/PLAN.md): how it works, what comes in which phase, and the risks

All 7 phases are built: Run now, Webhook, Schedule, timed checks that never
handle an item twice, Filter, Paths, Loop, Delay, Formatter, Storage, workflows that use
each other, HTTP Request, Instagram, News and blogs, Google Sheets, Gmail, AI text,
Approval, Buffer (LinkedIn, X, Threads and YouTube), your own LinkedIn profile, Threads and YouTube directly, Telegram, Discord, Slack and Notion, encrypted
connections (API key, login, OAuth 2), automatic retries, a history that you can search, sign-in, alerts on phones and by email, a monthly limit,
a website that everybody can see, with 33 templates, a page for each app and for each two apps together, a Home with favorites and folders, an editor with drafts, versions, data to tap on and tests
of one step, drafts from a description in your own words, and a connector for Claude,
ChatGPT and code agents, so that you can build and run everything from a chat. You can
invite other people, and each of them gets an account of their own.

## For whoever works on the code

```bash
npm install
npm run check        # types
npm test             # acceptance tests, inside Cloudflare's own runtime
npm run test:crash   # really kills the server in the middle of runs
npm run dev          # needs a .dev.vars file, see .dev.vars.example
```

To add an app, add a folder in `connectors/` with an `index.ts` that exports
`defineConnector({ ... })`. `connectors/filter` is a small example. The build finds
the folder by itself, the screens draw its boxes, and the engine stays untouched.
A test fails if the engine ever mentions a connector by name.

Every action has to say with `really` whether a test of it sends or changes something.
It returns the sentence that warns you, or `null` if a test is harmless. An action
whose answers are named by the person who builds the workflow says so with `gives`, and
a box that takes no data from other steps has `typed: true`. `connectors/ai-text` uses
both.

A step can also steer the run. It says with `holds` that other steps lie in it, and
answers with what to do: go into a branch, repeat, wait, remember, or start another
workflow. `connectors/paths`, `loop`, `delay`, `storage` and `another-workflow` are only
that, so the engine does not know any of them by name either. An action that asks nobody
outside has `local: true`. Up to ten of those are done in one piece of work.

`apps/api/helpers` lets Claude and other AI apps in. `/mcp` speaks the Model Context
Protocol, and `sign-in.ts` is its OAuth 2.1 server, on top of
`@cloudflare/workers-oauth-provider`. `who.ts` decides who may ask and where the answer may
go: only to the web sites of Claude and ChatGPT, or to a program on the device of the person
who says yes. Programs without a proof on a web site introduce themselves first
(RFC 7591). Everything about them stands in the id that they get, so nothing is stored
before somebody says yes. The tools in
`helpers/tools` do nothing of their own: they call the same functions as the screens, for
the same owner, and take their texts about apps from the connectors. So a new connector can
be used by all of them without any change there. A tool says with `does` whether it looks,
changes something in Lintel, or acts outside of it.

Every function that reads or changes something takes the id of the person it works for, and
every query has it. `apps/api/people.ts` lets others in, and `packages/engine/shares.ts` says
how much of the free plan they can use. A new address in `apps/api/api.ts` is found by the
tests in `people.test.ts` by itself: they call it as somebody else, and nothing may come out.

`packages/drafting` turns a description into a draft. It asks the AI two questions, which
steps and what goes into their boxes, and then checks every part of the answer with code.
The AI chooses from what the connectors say about themselves, so a new app is offered
without any change there. An action whose result other people see says with `shows` what
that is, and then every draft asks for an OK before it. A start says with `tells` which of its
data say what is new, so that an AI step never gets nothing to write about.
