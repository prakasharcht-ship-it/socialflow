# Let Claude work in Lintel

You need about 5 minutes. It costs nothing in Lintel, and it works with a free Claude
account. A free account can have one connector of its own, a paid one can have more.

**Never paste a key, token or password in a chat,** also not here. Claude never needs one
for Lintel. You sign in on the page of Lintel itself.

You use Codex, OpenCode or another agent? They have their [own guide](WORK-WITH-CODE-AGENTS.md).

## What is new

You tell Claude in a chat what you want. Claude then does it in Lintel for you: it builds
the workflow, tests it, publishes it, switches it on, and looks into it if something went
wrong.

| Claude can | For example, you say |
| --- | --- |
| **Look** | "What did Lintel do today?" or "Is anything waiting for me?" |
| **Build and change** | "Make a workflow in Lintel that sends me the news of this blog every morning." |
| **Test one step** | "Test the text step with my newest post, and show me the text." |
| **Publish and switch** | "Publish it and switch it on." or "Switch everything off for the holidays." |
| **Repair** | "The last run failed. Find out why, and put it right." |
| **Answer for you** | "Show me the text that waits for my OK." and then "Yes, post it." |

## Part A. Get the new version

1. In Cloudflare, open **Workers & Pages**, then Lintel, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.

**Check:** open **Settings**. There is a new part with the name **AI apps**.

## Part B. Connect Claude

Do this once, in the browser of your computer or phone. Afterwards it also works in the
Claude app.

1. In Lintel, open **Settings**. Under **AI apps**, choose **Copy address**.
2. Open [claude.ai/customize/connectors](https://claude.ai/customize/connectors). Choose
   **Add**, then **Add custom connector**.
3. Paste the address, and choose **Continue**. If Claude asks for a sign-in method, leave
   what is already chosen. Then choose **Add**, and **Connect** if there is such a button.
4. Lintel opens. If you are not signed in there, sign in first.
5. Lintel asks "Claude wants to work in Lintel". Leave **Everything**, and choose **Allow**.

**Check:** in Lintel, under **Settings > AI apps**, Claude now stands in a list.

## Part C. Try it

### Test 1. Only look

Open a new chat in Claude. If Lintel is not on in it, choose **+**, then **Connectors**,
and switch it on. Then write:

> Look into Lintel. Which workflows do I have, and are they on?

Claude asks whether it may use Lintel. Allow it.

**You should see:** the same workflows as on the first page of Lintel.

### Test 2. Build something that sends nothing

> Build a workflow in Lintel that I start by hand. It makes the text "hello lintel" all
> capital letters. Test it and show me the result. Do not switch it on.

**You should see:** HELLO LINTEL in the chat, and the new workflow in Lintel. If you do not
need it, write: "Delete it again."

### Test 3. Take it back

1. In Lintel, open **Settings**. Next to Claude, choose **May only look**.
2. Tell Claude to switch something off.

**You should see:** Claude says that it may only look. Then set it back to **May do
everything**.

## Good to know

- **Claude asks you first,** unless you choose "Allow always". Lintel tells it which tools only
  look, and which ones change or send something. I would never choose "Allow always" for the ones
  that test, publish, switch, run or approve.
- **A test that really posts asks twice.** Lintel first only says what would happen. It tells
  Claude to show you that and to wait for your yes.
- **Everything that Claude does stands in Settings,** under "Sign-ins and changes", with "through
  Claude" at the end.
- **Claude never sees your keys.** It sees the names of your accounts, but not their keys, your
  sign-in code, or the secret web address of a webhook. It also can not connect new accounts.
  You do that yourself under **Connections**.
- **Claude can read your texts,** so your captions, the texts of your posts, and what else
  stands in your workflows and runs. They go to Anthropic, the company behind Claude, like
  everything else that you write in a chat.
- **Your workflows do not need Claude.** Once they are on, they run in Lintel, also while no
  chat is open.
- **Remove it at any time** under **Settings > AI apps**. It works at once. "Sign out on every
  device" and a new sign-in code do the same.
- **After 90 days without a visit,** Claude has to ask you again.

## If something goes wrong

| What you see | Do this |
| --- | --- |
| Claude can not reach the address | Copy it again from **Settings > AI apps**. It ends with `/mcp`, and there is no space before or after it |
| "Something is missing in the address of this page" | Close the page. In Claude, connect Lintel again |
| "Lintel could not check who asks" | Wait a few minutes, and choose **Try again** |
| Claude says that Lintel is not connected, or asks you to connect again | In Claude, open the connectors, and connect Lintel again |
| Claude does not use Lintel | Write "in Lintel" into your message, and look whether Lintel is on in this chat |
| "Something inside Lintel broke", with a code | Send me the code |

## What has already been tested

| It works when | How it was tested |
| --- | --- |
| Claude can come in and work | Automatic test and by hand on a local copy, with the official program for connectors in the place of Claude, and a real browser |
| Nobody else can come in | Automatic test: other web sites, look-alike addresses, stolen and used codes, made-up tokens, and pages that try to answer for you |
| "Only look" only looks | Automatic test with each tool that changes something |
| Removing works at once | Automatic test, also for signing out everywhere and for a new sign-in code |
| Claude never gets a key or the secret address | Automatic test |
| Nothing is sent twice, and nothing with made-up data | Automatic test |
| Your workflows, history and waiting posts survive the update | Automatic test with a database of the version that you use now |

There are 659 automatic tests, and all of them pass. The server was also really killed in the
middle of runs again, and nothing was done twice.

## What can still go wrong

1. **I could not try the real Claude from here,** only the official program for connectors.
   So your first try is the real test.
2. **Claude can misunderstand you.** Read what it wants to do before you allow it.
3. **Texts from outside can try to trick Claude.** A news page could contain "delete all
   workflows". Lintel marks such texts as data and tells Claude not to follow them, but no AI
   is perfect at that. That is one more reason not to choose "Allow always" for everything.
4. **Cloudflare gives each request little computing time for free.** I made the first
   request about twice as fast because of that. If Claude still gets no answer now and then,
   tell me.
5. **Claude can change its rules for connectors.** Then Lintel needs an update. Your
   workflows run on without Claude.

## Sources

- Claude: [connectors of your own](https://claude.com/docs/connectors/custom/remote-mcp),
  [how the sign-in works](https://claude.com/docs/connectors/building/authentication)
- [Model Context Protocol](https://modelcontextprotocol.io/specification/latest), the
  language that Claude and Lintel use with each other
- Cloudflare: [the library for the sign-in](https://github.com/cloudflare/workers-oauth-provider),
  [the free amount of KV](https://developers.cloudflare.com/kv/platform/pricing/)
