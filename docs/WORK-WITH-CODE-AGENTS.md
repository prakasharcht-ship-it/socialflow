# Let code agents and other AI apps work in Lintel

Not only Claude can work in Lintel. Any app or code agent can that speaks the Model Context
Protocol, short MCP. That is a common language between AI apps and other programs, and
most code agents have it built in. It costs nothing in Lintel. Your code agent may cost
something, as always.

**Never paste a key, token or password in a chat,** also not here. No agent ever needs one
for Lintel. You say yes on the page of Lintel itself.

| Agent | Tested with the real program |
| --- | --- |
| **Claude Code** | Yes |
| **Codex** (from ChatGPT) | Yes |
| **OpenCode** | Yes |
| **Gemini CLI** | Yes |
| **Any agent that only takes a command** | Yes, with the free bridge `mcp-remote` |
| **Claude** on the web and phone | Has its [own guide](WORK-WITH-CLAUDE.md) |
| **ChatGPT on the web, Cursor, VS Code** | No, only its way to ask was tested |

## Part A. Connect it

1. In Lintel, open **Settings** and go to **AI apps**.
2. Under **Which app**, choose your agent.
3. Choose **Copy line**. Open the terminal where you use the agent, paste the line, and press
   Enter.
4. Lintel opens in your browser and asks "… wants to work in Lintel". Choose **Allow**.

**Check:** the browser says that it worked, and the agent stands in the list under
**Settings > AI apps**.

On Windows, use **PowerShell** or **Terminal**, not the old Command Prompt.

## Part B. Try it

Start your agent as always, and write:

> Look into Lintel. Which workflows do I have, and are they on?

It asks whether it may use Lintel. Allow it. **You should see** the same workflows as on the
first page of Lintel.

What an agent can do, and more examples, stand in the [guide for Claude](WORK-WITH-CLAUDE.md).
All of them can do the same.

## Good to know

- **Say yes only to what you started yourself.** A program on your computer gives itself its
  name, and Lintel can not check that. That is why the page says so.
- **The answer stays on your computer.** Lintel gives access only to Claude, to ChatGPT, or to a
  program on the device where you said yes. A link from a stranger can not let them in.
- **"May only look"** in the list makes an agent read, and nothing else.
- **Remove it at any time** in the same list. It works at once.
- **Up to ten apps** can be in the list. If there are more, the one that was away longest has to
  ask again. The same after 90 days without a visit.

## If something goes wrong

| What you see | Do this |
| --- | --- |
| "command not found" or "is not recognized" | The agent is not installed on this computer, or you are in the wrong window. Use the terminal where you normally start it |
| No page opens | The terminal shows a long address that starts with your Lintel. Copy it into your browser |
| "Something is missing in the address of this page" | Close the page, and start again with the line from the settings |
| "Lintel does not know the app that asks" | The app wants the answer on a web site that Lintel does not know. Use the program on your computer instead, or tell me which app it is |
| The agent says that Lintel is already there | Good, then only sign in again: `codex mcp login lintel`, `claude mcp login lintel` or `opencode mcp auth lintel` |
| The browser can not open the page after **Allow** | You said yes on another device than the one with the agent. Do both on the same computer |

## What has already been tested

| It works when | How it was tested |
| --- | --- |
| Codex, OpenCode, Claude Code, Gemini CLI and `mcp-remote` connect | By hand on a local copy, with the real programs and a real browser |
| Codex and OpenCode see all 23 tools and can use them | The same, with a pretend AI model |
| Nobody else can come in | Automatic test with made-up programs, look-alike addresses, hidden signs in names, stolen codes, and answers that should go to another web site |
| Strangers can not fill up your free storage | Automatic test. Lintel stores nothing about a program before you say yes |

There are 610 automatic tests, and all of them pass.

## What can still go wrong

1. **Your own Lintel was not tried with them yet,** only a copy of it. Your first try is the real
   test.
2. **Agents change often.** If a line no longer works, send me the message in the terminal, but no
   key or password.
3. **A text from outside can try to trick an agent.** Read what it wants to do before you allow it.

## Sources

- [Codex](https://github.com/openai/codex), [OpenCode](https://github.com/sst/opencode),
  [Gemini CLI](https://github.com/google-gemini/gemini-cli),
  [Claude Code](https://code.claude.com/docs/en/mcp) and
  [mcp-remote](https://www.npmjs.com/package/mcp-remote)
- [Model Context Protocol](https://modelcontextprotocol.io/specification/latest)
