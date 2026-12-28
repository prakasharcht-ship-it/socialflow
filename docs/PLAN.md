# Lintel: the plan

Status: **approved. All 7 phases are built**, see [set it up](PHASE-1.md), and what
Phase [2](PHASE-2.md), [3](PHASE-3.md), [4](PHASE-4.md), [5](PHASE-5.md),
[6](PHASE-6.md) and [7](PHASE-7.md) add.
Limits and prices were read from the official pages on 26 December 2026.

Lintel is a personal automation tool: "when this happens in app A, do these
steps in apps B, C and D". It runs in the cloud, so no computer has to stay on.

## 1. Decisions

| Question | Answer |
| --- | --- |
| Build order | The real automation first, the visual editor after it |
| Web domain | None. Use the free `workers.dev` address |
| AI service | Cloudflare Workers AI, free daily allowance |
| Posting | Wait for a tap on Approve before anything goes public |
| Name | Lintel |

## 2. How a run moves through the system

```
 STARTS A RUN
 +------------+  +------------+  +-------------+  +-------------+
 | Run now    |  | Webhook    |  | Schedule    |  | Timed check |
 | button     |  | address    |  | 9:00 daily  |  | every 15 min|
 +-----+------+  +-----+------+  +------+------+  +------+------+
       |               |                |                |
       +---------------+--------+-------+----------------+
                                v
                      +-------------------+   yes
                      | Seen this before? |--------> ignore it
                      +---------+---------+
                                | no
                                v
              +-----------------------------------+
              | DATABASE: save the item's key and |
              | the new run together, or neither  |
              +-----------------+-----------------+
                                v
                      +-------------------+
          +---------->|  QUEUE: next step |
          |           +---------+---------+
          |                     v
          |           +-------------------+      +------------------+
          |           | WORKER: do 1 step |----->| Outside app      |
          |           | save its result   |<-----| Buffer, AI, ...  |
          |           +---------+---------+      +------------------+
          |                     |
          |      +--------------+---------------+-----------------+
          |      v              v               v                 v
          |  more steps     temporary       waiting for       last step
          |      |          error           a tap or time         |
          +------+              |               |                 v
          ^                     v               v              HISTORY
          |              wake-up time saved in the database
          +--------------- the minute tick finds it and continues
```

The parts:

- **Screens** (React): what you see and tap.
- **API** (Cloudflare Worker): the reception desk. Checks who you are, saves changes.
- **Minute tick** (one Cron Trigger): an alarm clock. Every minute it looks for
  schedules, timed checks, retries and delays that are due.
- **Queue**: the list of steps waiting for their turn.
- **Engine** (Cloudflare Worker): takes one step, does it, saves the result.
- **Connectors**: one folder per app. The engine never contains anything about a
  particular app.
- **Database** (D1): the memory. If everything stops, the engine continues from here.

## 3. Does it fit the free plan?

Yes, for personal use, with the design choices in the last column.

| Free limit | Allowed | What it means here | Design choice |
| --- | --- | --- | --- |
| Processing time | 10 ms per piece of work. Waiting for other apps is not counted | The tightest limit | One app step per piece of work, or ten that ask nobody outside, such as Formatter and Paths. No password checking, which is slow on purpose. Measured on a test computer, database included: about 14 ms for a whole run over two pieces of work, and 10 to 12 ms for a minute tick with one look at a list. At most 3 lists are looked at per tick |
| Outgoing requests | 50 per piece of work | Enough for one step | Buffer fetches the pictures itself, so a post with 20 of them takes about 22 requests |
| Queue | 10,000 operations a day. One step uses about 3 | About 3,300 app steps a day | Timed checks do not use the queue. 10 workflows checking every 5 minutes would use 8,640 of the 10,000 by themselves |
| Queue memory | 24 hours, fixed | A message left longer is deleted | Delays and approvals wait in the database, never in the queue |
| Database writes | 100,000 rows a day | About 10,000 steps a day, estimating 10 rows each | Few indexes, writes grouped together |
| Database size | 500 MB per database | History is what fills it | Old run data is deleted, 30 days by default |
| Timers | 5 | Only 1 is needed | One minute tick serves every workflow |
| Requests | 100,000 a day | The tick uses 1,440 | No change needed |
| AI | 10,000 Neurons a day | Roughly 75 to 150 captions a day on the larger open models | Show usage in the app |

Free limits reset at 00:00 UTC, which is 5:30 in the morning in India.

If the 10 ms limit is too tight, the fix is Cloudflare's paid plan at a minimum of
$5 a month. The code stays the same.

## 4. Folder structure

```
lintel/
  apps/
    api/            reception desk, webhooks, minute tick, queue worker
    web/            the screens (React)
  packages/
    engine/         runs steps, retries, duplicate check. Knows no app names
    connector-kit/  the definition every connector must follow, and OAuth 2
    shared/         types used everywhere
  connectors/
    manual/  webhook/  http-request/  filter/          Phase 1
    schedule/                                          Phase 2
    instagram/  ai-text/  approval/  buffer/           Phase 3
    paths/  loop/  delay/  formatter/  storage/
    another-workflow/                                  Phase 5
    rss/  google-sheets/  gmail/  google/              Phase 6
  database/
    migrations/     numbered changes to the tables
  tests/
    acceptance/     one test for each "it works when" line in the brief
  docs/
```

Adding an app means adding one folder in `connectors/`. A list of connectors is
generated when the project is built, so the engine is not edited. A test fails if
engine code mentions a connector by name.

## 5. Database tables

Every workflow and run carries an owner, so nobody can see what belongs to somebody else. Tables are
added in the phase that needs them. Lintel creates and updates them by itself.

| Table | Holds | Change from the brief |
| --- | --- | --- |
| `users` | Who can sign in, since when a sign-in counts, a fingerprint of the code, their part of the free plan, and whether they are paused | The second part signs out every device at once |
| `invitations` | Links that let one person in, once, as fingerprints | New |
| `step_use` | Steps in a day for each person who was invited | New |
| `connections` | Linked accounts, encrypted keys, when to renew them, state | Adds "needs approval" and "needs reconnecting" |
| `folders` | Groups of workflows | New |
| `workflows` | Name, folder, on/off, draft, which version is live | |
| `workflow_versions` | A frozen copy of the trigger and all steps | Replaces the separate `steps` table. A published version can never change by accident |
| `trigger_state` | Next time, last look, what it found, what went wrong, webhook address | |
| `examples` | Real data from the last test of a step, to pick from while editing | New |
| `real_tests` | Tests that really sent something | New. The database refuses the same yes twice |
| `seen_items` | Keys of items already handled | The database itself refuses the same key twice |
| `runs` | One row per run: status, version, wake-up time, why it is on hold | Replaces the `delays` table. A delay is a wake-up time on the run |
| `run_steps` | Input, output, status, time and attempts of every step. Also what waits for a tap | The database refuses the same step twice in one run. Each round of a loop has rows of its own. No separate table for approvals is needed |
| `ai_use` | How much of the free AI was used, per day | New |
| `usage` | Actions of each workflow, per month | |
| `queue_use` | How much of the free queue was used, per day | New |
| `devices` | Phones and computers that get alerts. How to reach them is encrypted | New |
| `alerts` | What you were told, so that you are told only once | New |
| `storage` | Small values remembered between runs | |
| `rate_limits` | How much of each app's allowance is used | New |
| `usage` | Successful actions per workflow and month | |
| `audit_log` | Who signed in and changed what, and when. Kept for a year | |
| `settings` | A few values about Lintel itself, such as its own address and when its clock last rang | New. Used to refuse calling itself, and to notice a stopped clock |

**The duplicate check.** The item's key and its run are saved as one database
batch. D1 undoes the whole batch if any part fails, so there is never a key without
a run or a run without a key. Sending the run to the queue happens just after. If
the tool stops between the two, the minute tick finds the unsent run and sends it.

**The key to the connections.** Keys, passwords and tokens are locked with AES-GCM
before they are saved. The key for that is made from the sign-in code, which only
Cloudflare's secret storage holds. So there is one secret to keep, and a copy of the
database alone is of no use. The price: after a change of the sign-in code, every
connection has to be entered again. Lintel notices this and says so.

**Where a sign-in may go.** Every connection has a list of sites. The engine adds the
sign-in to a request only if it goes to one of them, over https, also after a
redirect. Everything that an app answers is searched for the secrets before it is
saved.

## 6. What a connector defines

| Part | Example: Buffer |
| --- | --- |
| Identity | Name, icon, version, base address `https://api.buffer.com` |
| Sign-in | API key |
| Test call | Ask for my account. If it answers, the key works |
| Triggers | None at first |
| Actions | Create post |
| Searches | Find a post, used to check before trying again |
| Input fields | Channel (live dropdown), text (long text), images (list), when to post |
| Dependent fields | "Date" appears only if "when" is "at a time" |
| Output fields and sample | Post ID, status, link, with example values |
| Limits | 150 requests per 15 minutes, 600 per day, 1,000 per channel per 30 days |
| Paging | How to ask for the next page |
| Error messages | "Buffer's free plan holds 10 scheduled posts per channel. Wait for one to publish." |
| Repeat safety | Can the app recognise a repeated request? If not, which search to use first |

The last row is an addition to the brief. Every action that posts or creates
something must answer it, or the project does not build.

## 7. Accounts and monthly cost

| Account | Needed in | Cost | Notes |
| --- | --- | --- | --- |
| GitHub | Now | 0 | Already in place |
| Cloudflare | Phase 1 | 0 | Runs everything, including the AI step |
| Meta developer app | Phase 3 | 0 | Standard Access is enough for your own account. No app review |
| Instagram professional account | Phase 3 | 0 | Must be Business or Creator, not Personal |
| Buffer | Phase 3 | 0 | 3 channels, 10 scheduled posts per channel |
| Google Cloud | Phase 6 | 0 | Only for Google Sheets and for email with Gmail, and you can leave it out. A project "for personal use", because Google ends sign-ins of others after 7 days in "Testing". Cloudflare's own email needs a domain, so Gmail is used instead |
| LinkedIn developer app | Not in the first version | 0 | See section 9 |

**Expected total: 0 a month.** Worst case for one person: $5 a month for
Cloudflare's paid plan.

**Signing in to Lintel.** One long random sign-in code, made for you and stored as a
Cloudflare secret. Cloudflare Access is a good alternative with a free plan, but
its setup asks for payment details (it does not charge them), so it is optional.

## 8. The three biggest risks

1. **Posting twice.** Lintel can promise "only once" inside its own database. It
   cannot promise it inside another app. If Buffer accepts a post and the connection
   drops before the answer arrives, Lintel does not know. Plan: mark the step as
   started before sending, look in Buffer before trying again, and if it is still
   unclear, hold the run and ask.
2. **Outside apps change or expire.** Some sign-ins last hours or weeks and must be
   renewed before that, or you have to connect again. APIs and free plans change too.
   Plan: renew weekly, warn early, keep each app in its own folder.
3. **The size of the project.** The brief describes a very large product. The danger
   is a half-finished editor and nothing that works. Plan: your real automation runs
   at the end of Phase 3, and every phase ends with something usable.

## 9. Left out of the first version

- **A separate LinkedIn connector.** LinkedIn sign-ins last 60 days, and automatic
  renewal is only for approved partners, so you would reconnect by hand every two
  months. Buffer's free plan also supports personal profiles, so it can cover both.
- **Reels and videos.** Images and image carousels first.
- **Instant Instagram trigger.** Meta's webhook examples cover comments, mentions and
  messages, not your own new posts. A timed check every 15 minutes is used instead.
- **Code steps.** They come later or when needed. Other people can have accounts now, see [PEOPLE.md](PEOPLE.md).

## 10. Phases

Work stops after each phase until it is approved.

| Phase | Builds | You can then |
| --- | --- | --- |
| 1 | Engine, Run now, Webhook, HTTP Request, simple Filter, saved steps, retries, plain history, sign-in | Send a signal and watch a run happen |
| 2 | Schedule, timed checks, duplicate check, connections with API keys and OAuth | Run something at 9:00 India time, once |
| 3 | Instagram, AI text, Approval, Buffer, simple setup form | **Post from Instagram to your LinkedIn page after one tap** |
| 4 | Editor with drafts, versions, tap-to-insert data, step tests | Build new automations without help |
| 5 | Paths, Formatter, Delay, Loop, Storage, Sub-workflow | Build automations with branches and waits |
| 6 | Google Sheets, RSS, Email, templates, usage limits, alerts | Connect more apps |
| 7 | Describe an automation in words and review the draft | |

Signed webhooks and webhooks that register themselves need an app that offers them.
They come with the first connector that does.

Two changes from the brief, besides the new order: a simple Filter moves into
Phase 1, because the first acceptance test needs it, and Approval moves into
Phase 3.

## Sources

- Cloudflare: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
  [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
  [Queues limits](https://developers.cloudflare.com/queues/platform/limits/),
  [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/),
  [D1 limits](https://developers.cloudflare.com/d1/platform/limits/),
  [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/),
  [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/),
  [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/),
  [Email limits](https://developers.cloudflare.com/email-service/platform/limits/),
  [Zero Trust setup](https://developers.cloudflare.com/cloudflare-one/setup/)
- Buffer: [API limits](https://developers.buffer.com/guides/api-limits.md),
  [pricing](https://buffer.com/pricing.md),
  [hosting media](https://developers.buffer.com/guides/hosting-media.html)
- Meta: [Instagram Platform overview](https://developers.facebook.com/documentation/instagram-platform/overview),
  [signing in](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login),
  [webhook examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples)
- LinkedIn: [token renewal](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens)
- Google: [OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)
- Zapier: [duplicate check](https://docs.zapier.com/integrations/build/deduplication)
