# Phase 7: describe it in your own words

You need about 15 minutes, and no new account. It still costs nothing.

**Never paste a key, token or password in a chat,** and do not write one into a description
either. They belong only under **Connections**.

## What is new

You write what should happen by itself, for example "When I post on Instagram, add it to my
sheet and send me an email." Lintel makes a draft from it, with the right start and the
steps. You look through it, change what you like, test each step and publish it yourself.

| Lintel | So that |
| --- | --- |
| **Never publishes by itself** | What you get is always a draft. Nothing runs before you publish it and switch it on |
| **Uses only what it really has** | It says what it left out. For example, it has no WhatsApp |
| **Shows what is still missing** | Those parts say "Not finished", as always in the editor |
| **Asks before anything is posted** | It puts an Approval step in front of each post. You can delete it |
| **Makes nothing up** | Web and email addresses that you did not write are left empty |

## Part A. Get the new version

1. In Cloudflare, open **Workers & Pages > lintel**, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.

**Check:** choose **New workflow**. At the top it says "What should happen by itself?", with
a large box below it. Your other workflows look as before, and those that were on still
say "On".

If the build is red, copy the last 20 lines of its log and send them to me. The log
does not contain your keys. Your old version keeps running until a build is green.

## Part B. Try it

None of these tests posts anything.

### Test 1. A draft from your words

1. Choose **New workflow**. Copy this into the box:

   > When I post on Instagram, rewrite the caption for LinkedIn in a warm tone and post it
   > there with the pictures. Then add the date and the text to my sheet.

2. Choose **Make a draft**. It takes a few seconds, and sometimes up to a minute.

   **You should see:** the editor with Instagram as the start, and then **AI text**,
   **Approval**, **Instagram** (it gets the pictures again after your OK), **Buffer** and
   **Google Sheets**.
3. Scroll down to "Look at this first".

   **You should see:** that Lintel put the Approval step in by itself.
4. Tap **AI text**, and read "What to do".

   **You should see:** what you asked for, in the words of the AI. Change it if you like.
5. Tap **Show what is missing**, and fill it in. It is usually the link of your sheet.
   Then look at the names of the columns. They have to be the same as in your sheet.

You do not have to publish it. To delete it, open **Settings** in the workflow.

### Test 2. Something that Lintel can not do

1. Choose **New workflow**, and write:

   > When I post on Instagram, send a WhatsApp message to my team and an email to me.

2. Choose **Make a draft**.

**You should see:** a workflow with the email, and "Not in this draft", with WhatsApp. If the
AI put a second email there in place of WhatsApp, delete that step.

### Test 3. Your own idea

1. Think of something that you do again and again, and describe it. Any language works, but
   English works best.
2. Compare the draft with what you meant. If it is far off, say it in shorter sentences:
   first what starts it, and then each step.

## What works well, and what does not

I tried 27 descriptions with a smaller AI of the same family as the one of Cloudflare. This
is what I saw:

| What you describe | How good the draft is |
| --- | --- |
| One start, and then one to three steps, such as "every Monday", "when a new article is there" or "when I post on Instagram" | **Works well.** Often only your sheet or an address is missing |
| A reminder at a fixed time | **Works well** |
| Everyday words, without any order or with typing mistakes | **Works**, but look for a step too many |
| Other languages. I tried German and Hindi | **The steps are right.** Texts and subjects of emails need more work from you |
| "If this, do that, otherwise something else" | **The branches are right, the rule often is not.** Check each rule |
| "For each picture" or "for each line" | **Sometimes a step is missing.** Lintel tells you if an app that you named is not in the draft |
| Something that Lintel can not do, with the name of an app, such as WhatsApp | **It says so,** and leaves it out |
| Something that Lintel can not do, without the name of an app, such as "order a pizza" or "answer my emails" | **Does not work.** Sometimes you get a draft that does something else. It does no harm, so delete it |
| Something very general, such as "automate my social media" | **Only a guess** |

## Good to know

- **Lintel asks the AI twice.** First, which steps are needed. Then, what goes into their
  boxes. After that, Lintel's own code checks every part of the answer. It takes out data
  that does not exist, and tells you where.
- **A description uses about 1% of the free AI amount of a day.** You see the amount under
  **Usage**. If it is used up, you can still start with an empty workflow or a ready-made
  one.
- **Your accounts are filled in** if you have only one for an app. Your LinkedIn page and
  the names of your columns are filled in if it is clear which one you mean.
- **"Send me an email" goes to your own address,** the one of your Gmail account in Lintel.
  The draft tells you so, and you can change it.
- **Emails need no OK** if you wrote the address into your description. If the addresses
  come from other data, for example from a form, Lintel asks you first.
- **After your OK, all later steps get the text as you approved it.** If you change a text,
  your sheet gets the changed one too.
- **If you delete the Approval step,** the post gets the text that you would have been
  shown. Then each post goes out by itself, so think twice.
- **Your description goes to the AI of Cloudflare,** the same one that writes your texts.
  It is kept with the draft until you choose **Hide this** or publish.
- **Descriptions can have up to 2000 characters.** Short ones work better.

## If something goes wrong

| What you see | Do this |
| --- | --- |
| "Lintel can not do this yet, so there is no draft" | Below it stands what is missing. Lintel only has the apps under **Connections > See all apps** |
| "There seems to be a password or a key in it" | Take it out. If it was only a long number or name, write it in another way |
| "The free AI amount of today is used up" | Wait until the time that it says, or take a ready-made workflow |
| "The AI of Cloudflare did not answer" | Try again in a minute. Your words are still in the box |
| "The boxes are still empty" | The steps are there, but the AI did not fill them in. Do it yourself, or describe it again |
| The draft is not what you meant | Delete it, and describe it in shorter sentences. Or change the steps yourself, that is often quicker |

## What has already been tested

| It works when | How it was tested |
| --- | --- |
| A description becomes a draft, and nothing runs | Automatic test |
| The whole way works | Automatic test: a description became a draft, was published, waited for the tap, and then posted once, with the pictures and a row in the sheet |
| Nothing is posted without your OK | Automatic test, also in branches, with two posts, and with an Approval step that the AI chose itself |
| Nonsense from the AI does no harm | Automatic test, with steps, data, choices and addresses that do not exist |
| Your workflows, history and waiting posts survive the update | The version that you use now was really started, a post waited for its tap, and then it was updated to this one |

There are 516 automatic tests, and all of them pass. Tests 1 and 2 above, and refused
descriptions, were also done on both screen sizes, with stand-ins for the AI, Instagram,
Buffer and Google. The server was also really killed in the middle of runs again, and
nothing was done twice.

## What can still go wrong

1. **The AI can misunderstand you.** The draft then looks right at first sight, but does
   something else. So open each part, and test each step, before you publish.
2. **I could not try the AI of Cloudflare itself from here.** I tried 27 descriptions with a
   smaller AI of the same family. The one of Cloudflare is larger and should do
   better, but only your tests show it.
3. **The names of the columns can be wrong** if Lintel could not look into your sheet yet.
   It tells you so in the draft.
4. **Cloudflare can stop offering this AI model one day.** Then descriptions and AI texts
   stop working until Lintel gets an update. Everything else goes on.
5. **The free amount is shared.** Many descriptions on one day leave less for the texts of
   your posts. Those then wait until the next day.

## Sources

- Cloudflare:
  [answers in a fixed form](https://developers.cloudflare.com/workers-ai/features/json-mode/),
  [prices and the free amount](https://developers.cloudflare.com/workers-ai/platform/pricing/),
  [the AI model](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)
