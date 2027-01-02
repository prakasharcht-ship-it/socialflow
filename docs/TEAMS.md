# Telegram, Discord, Slack and Notion

Four apps that need no approval from anybody. Each of them is free, and connecting one takes a
few minutes. Start with Telegram: it is the quickest to try.

**Never send a token or a webhook address to anybody, and never into a chat.** They belong only
into the box in Lintel.

## Telegram, for your first try

1. In Lintel, open **Connections**, choose **New connection**, then **Telegram**. The steps stand
   there, next to the box.
2. Open [BotFather](https://t.me/BotFather) in Telegram, press **Start**, and send `/newbot`.
   Give your bot a name. BotFather answers with a long token.
3. Paste the token into the box in Lintel, and save.
4. Open your new bot in Telegram, press **Start**, and write "Hello" to it.
5. In Lintel, open **Templates**, then **Messages and teams**, and take **Send an idea, get a caption**.
   Switch it on, and write an idea to your bot.

**Check:** within about five minutes your bot answers with a caption.

## Discord

You need a server of your own, or the permission **Manage Webhooks** on it.

1. On a computer, open the settings of the server, then **Integrations**, then **Create Webhook**.
2. Choose the channel, and press **Copy Webhook URL**.
3. In Lintel, connect **Discord**, and paste the address.

## Slack

1. Open [your Slack apps](https://api.slack.com/apps), press **Create New App**, and choose **From scratch**.
2. Open **Incoming Webhooks**, switch it on, press **Add New Webhook to Workspace**, and choose the channel.
3. In Lintel, connect **Slack**, and paste the address.

## Notion

1. Open [the developer page of Notion](https://app.notion.com/developers), choose **New connection**,
   then **API token**.
2. On **Content access**, choose **Edit access**, and tick the database that Lintel should use.
3. On **Configuration**, copy the token. In Lintel, connect **Notion**, and paste it.

## Good to know

- **Testing a connection sends nothing.** You only see something in the app when a workflow runs.
- **Nothing goes out twice.** If the answer of Telegram, Discord or Slack gets lost, Lintel asks you,
  because these three do not let it look. In Notion it looks for the page itself.
- **Nobody is called by accident.** An "@everyone" in a text stays a plain word in Discord and Slack.
- **Pictures in Slack** are shown from where they are. Those from Instagram disappear there after some
  days. Discord and Notion keep their own copy.
- **Each connection to Discord and Slack writes into one channel.** For a second channel, make a second
  connection.
- **Everybody who finds your Telegram bot can write to it.** If only your own messages should count,
  choose your chat in the first part of the workflow.

## If something goes wrong

| What you see | Do this |
| --- | --- |
| The list of chats in Telegram is empty | Write something to your bot, or in the group, and choose **Load the list again** |
| The database is missing in Notion | Open it in Notion, choose **•••**, then **Connections**, and add your connection |
| "This channel is a forum" | Choose a normal text channel for the webhook in Discord |
| "…no longer in Discord" or "…no longer in Slack" | The webhook was deleted. Make a new one, and enter it under **Connections** |

## What was tested, and what was not

Everything above has automatic tests with pretend versions of the four apps, which answer as the
official documentation says. **No message was sent to a real Telegram, Discord, Slack or Notion yet.**
Your first try is the real test.

## Sources

- Telegram: [Bot API](https://core.telegram.org/bots/api), [limits](https://core.telegram.org/bots/faq)
- Discord: [webhooks](https://docs.discord.com/developers/resources/webhook),
  [rate limits](https://docs.discord.com/developers/topics/rate-limits)
- Slack: [incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/),
  [rate limits](https://docs.slack.dev/apis/web-api/rate-limits/)
- Notion: [internal connections](https://developers.notion.com/guides/connections-and-tokens/internal-connections),
  [request limits](https://developers.notion.com/reference/request-limits)
