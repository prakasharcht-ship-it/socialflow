# Phase 3: from Instagram to your LinkedIn page

When you post pictures on Instagram, Lintel writes a LinkedIn text from the caption,
shows you the text and the pictures, and posts them after your tap.

You need about 40 minutes, once. Most of that is getting permission from Instagram. It
costs nothing.

**Never paste a key, token or password in a chat.** Type them only in Lintel, in the
boxes that show dots.

## What is new

- **A setup form.** A few questions instead of building a workflow yourself.
- **Instagram.** Lintel looks for a new post every 15 minutes. It only reads.
- **AI text.** The free AI of Cloudflare writes the LinkedIn text. You need no account
  or key for it.
- **Approval.** The run waits until you tap. You can change the text first, or say no.
- **Buffer.** Posts to your LinkedIn page, with every picture in the right order.

## What each app costs and allows

Read from the official pages in December 2026.

| App | Cost | Permission you need | Limits that matter |
| --- | --- | --- | --- |
| Instagram | 0 | A professional account that is public, and your own Meta app that belongs to your business portfolio. No review by Meta, because you only read your own account | The access token works until you take it back, unless you chose an end for it |
| AI of Cloudflare | 0 | None | 10,000 "neurons" a day, enough for about 100 captions. It starts anew at 5:30 in the morning in India |
| Buffer, free plan | 0 | An API key. The free plan allows one | 3 channels, 10 posts waiting per channel, 600 requests a day. One post with 10 pictures takes about 12 |
| LinkedIn | 0 | You have to be an admin of the page | 3,000 characters and 20 pictures per post |

## Part A. Get the new version

1. In Cloudflare, open **Workers & Pages > lintel**, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.
4. Choose **New workflow**.

**Check:** the first line is "From Instagram to your LinkedIn page". Your old workflows
and history are still there.

If the build is red, copy the last 20 lines of its log and send them to me. The log
does not contain your keys.

## Part B. Get permission from Instagram

Do this on a computer. Meta changes its pages often, so a name may differ a little.

### 1. Make your Instagram account professional

Skip this if it already is. It is free, and you can go back later.

1. On your phone, open Instagram and go to your profile.
2. Open the menu, and then **Account type and tools**.
3. Choose **Switch to professional account**, and follow the steps. "Creator" and
   "Business" both work.
4. Check that the account is **public**.

### 2. Make your own Meta app

This "app" is only a permission slip. Nobody else sees it.

1. Open [facebook.com](https://www.facebook.com) and log in. If you skip this, the next
   page only says "the link you followed may be broken".
2. The first time, [register as a developer](https://developers.facebook.com/async/registration).
   That is free.
3. Open [developers.facebook.com/apps](https://developers.facebook.com/apps) and choose
   **Create App**.
4. Give it a name, such as `My Lintel`, check the email address, and choose **Next**.
5. As use case, tick only **Manage messaging & content on Instagram**, then **Next**.
6. As business, choose your own **business portfolio**. If you have none, Meta lets you
   make one here. It does not have to be verified.
7. Choose **Next** until the app is made.

**Check:** open **Customize the Manage messaging & content on Instagram use case**. On the
left there is **API setup with Unified login**. If it is missing, the app does not belong
to a business portfolio yet. You can connect one under **App settings > Basic**.

Older guides name "API setup with Instagram login". New apps no longer have that one.

### 3. Say what the app may ask for

1. Choose **API setup with Unified login**, and open **Configure your app**.
2. Choose **Create new configuration**.
3. Lintel only needs to read your posts. With **Edit permissions**, remove the two for ads,
   `ads_management` and `ads_read`. You can also remove the ones for publishing and comments.
   Two always stay: `instagram_basic`, which is the
   one Lintel uses, and `instagram_manage_messages`.
4. If the preview shows when the access token ends, "never" saves you work later.
5. Choose **Use this configuration**.
6. Leave the box **Redirect URL** empty, even if it is red. It is only for apps that other
   people log in to.

### 4. Get the access token

1. On the same page, open **Generate access tokens**.
2. Choose **Add account**, and invite your Instagram account as **Instagram Tester**.
3. Open [instagram.com](https://www.instagram.com) in the browser with that account. Go to
   **Settings > Website permissions > Apps and websites > Tester Invites**, and accept.
4. Go back to Meta and reload the page. Your account is in the list now. Choose
   **Generate token** next to it.
5. Log in, and choose your business portfolio and **only this one Instagram account**. Then
   agree.
6. Copy the long text. Meta shows it only once. Keep the page open until Lintel has
   accepted it.

**If Meta wants an ad account and does not go on without one,** you have two ways:

- **Take it out.** Close the window. In the menu on the left of your app, open **Facebook
  Login for Business > Configurations**, and choose **Edit**. Under **Assets**, remove the
  ticks at **Ad accounts** and **Pixels**. Under **Permissions**, remove `ads_management`
  and `ads_read` if they came back. Save, reload the page with **Generate token**, and try
  again.
- **Let Meta make an empty one.** In the box **Website**, enter the address of your
  Instagram profile. It costs nothing as long as you add no card and run no ads.

You can ignore the other parts of that page: webhooks, the login URL and app review. The
app can stay unpublished.

## Part C. Get the key of Buffer

1. Open [buffer.com](https://buffer.com) and sign in, or make a free account.
2. Under **Channels**, connect your **LinkedIn page**. LinkedIn asks which one: choose
   the page, not your own profile.
3. Open [publish.buffer.com/settings/api](https://publish.buffer.com/settings/api) and
   make a new key. If it asks when the key should expire, choose the latest day, such as
   **1 year**. After that day Lintel asks you for a new one.
4. Give it these permissions:

   | For | Choose |
   | --- | --- |
   | Account | read |
   | Posts | read and write |
   | Assets, which are your pictures | read and write |

5. Copy the key.

**If you already have a key:** the free plan allows only one. Making a new one stops the
old one at once, also in any other tool where you use it.

## Part D. Switch it on

1. In Lintel, choose **New workflow**, then **From Instagram to your LinkedIn page**.
2. Choose **Connect Instagram**, paste the access token, and choose **Save connection**.

   **You should see:** the first part of the drawing turns dark.
3. Under "The words", choose how it should sound. You can also tell the AI something
   about you, such as what you design and which spelling you like. Do not write anything
   secret there.
4. Choose **Connect Buffer**, paste the key, and choose **Save connection**.
5. Under "Where to post", choose your LinkedIn page.
6. Under "When", choose **Only save it as a draft in Buffer**. That is for the first
   test, so nothing can go public by accident.
7. Choose **Switch it on**.

**You should see:** "It is on".

## Part E. Try it

### Test 1. Your newest post, as a draft

1. Choose **Try it with my newest post**.
2. Wait about 10 seconds.

   **You should see:** "This waits for your OK", with your pictures and the new text.
3. Read the text. **Check every name, number and date**, because an AI can be wrong.
   Change what you like.
4. Choose **Approve**.

**You should see:** "Done in ...". In Buffer, under **Drafts**, there is a post for your
LinkedIn page with every picture in the right order. You can delete it there.

### Test 2. Say no

1. In the same run, choose **Run all of it again**.
2. When it waits for your OK, choose **No, stop here**.

**You should see:** "Stopped as planned", and nothing new in Buffer.

### Test 3. The real thing

1. Open **Workflows**, and tap **Instagram to LinkedIn**.
2. Tap **Buffer**, the last step. Under "When", choose **At the next free time of my
   Buffer schedule**, or **Right away**. Close the part, and choose **Publish**.
3. Post one or more pictures on Instagram, as you always do.
4. Open Lintel after 15 to 20 minutes.

   **You should see:** a yellow box, "Needs you", with your post in it.
5. Tap it, read it, and choose **Approve**.

**You should see:** the post in the queue of Buffer, and later on your LinkedIn page. In
Lintel, **History** shows every step.

## Good to know

- **Posts that were on Instagram before you switched it on count as old.** They start
  nothing. Use "Try it with my newest post" for one of them.
- **Reels and videos do not start anything yet.** If a post has pictures and a video,
  only the pictures go to LinkedIn.
- **You can wait as long as you like with your tap.** After some days the pictures may no
  longer show in Lintel, because links from Instagram run out. Lintel gets fresh ones
  before it posts.
- **A post without a caption** does not go to the AI. You write the text yourself, before
  you approve.
- **How much AI you used today** is in the tab **Usage**. If it is
  used up, the run waits and goes on by itself the next day.
- **"Done" means that Buffer has the post.** Whether LinkedIn showed it at the planned
  time, you see in Buffer.
- **The caption goes to the AI of Cloudflare, and the text and pictures go to Buffer.**
  Nothing goes anywhere else.

## If something goes wrong

| Lintel says | Do this |
| --- | --- |
| This looks like the app secret | You copied the short code. Copy the long text that appears after **Generate token** |
| This token is from "API setup with Instagram login" | Lintel needs the token from **API setup with Unified login** (Part B, step 4) |
| This access token opens no Instagram account, or opens 2 of them | Make a new one (Part B, step 4). When Meta asks, choose exactly one Instagram account |
| Instagram no longer accepts the access token | Make a new one (Part B, step 4). Open the connection in Lintel, paste it, and save. Runs that waited go on by themselves |
| The key is not allowed to do this | The key of Buffer misses a permission. Make a new one with all of them (Part C, step 4), and enter it in the connection |
| Your Buffer account has no LinkedIn page yet | Connect the page in Buffer, then choose **Load the list again** |
| Your Buffer queue is full | The free plan holds 10 waiting posts per channel. When one is posted, open the run and choose **Try again from where it stopped** |
| Buffer lost its access to your page | Open Buffer and connect the page there again. Then open the run and choose **Try again from where it stopped** |
| It is not clear whether the other app got the request | Look in Buffer. If the post is there, choose **It arrived, go on**. If not, choose **It did not arrive, send it again** |

## What has already been tested

| The brief says it works when | How it was tested |
| --- | --- |
| A new Instagram post is rewritten, posted through Buffer with every image, and recorded in history | Automatic test, and by clicking through it on a phone and a computer screen, with stand-ins for Instagram, Buffer and the AI |
| Nothing goes out without your tap | Automatic test, also with two taps at the same moment and after a wait of 20 days |
| A post never goes out twice | The server was really killed right after Buffer took the post. Lintel looked in Buffer, found the post, and did not send it again |
| Keys are renewed before they end | Automatic test over several weeks with a clock that runs faster |
| Common errors have a plain message | Automatic test for each kind of error in the documentation |
| Your workflows and history from Phase 1 and 2 survive the update | Automatic test that starts from a database of each phase |

**Not tested yet:** the real Instagram, the real Buffer, the real AI, and this version on
Cloudflare itself. The stand-ins answer as the official documentation describes. Part D
and E are the first real test.

## What can still go wrong

1. **A real app answers differently from its documentation.** Then a step fails with a
   message. Send me that message. It never contains your keys.
2. **Meta's pages change.** Meta has a new way of logging in, and Lintel now uses it. If
   your screen looks different from Part B, stop and send me what you see, without the
   token.
3. **The AI gets something wrong.** It is told not to make things up, but that is no
   guarantee. That is why the run waits for you.
4. **You can miss that something waits for you.** Switch on the alerts of
   [Phase 6](PHASE-6.md).
5. **An answer gets lost.** If Buffer takes the post but its answer never arrives, Lintel
   looks in Buffer first. Only if it can not find out does it ask you.
6. **LinkedIn asks Buffer for a new permission now and then.** Buffer sends you an email.
   Connect the page there again.
7. **A post with many pictures needs more processing.** Lintel's own part is under 1 ms
   for 20 pictures on the test computer, and the free plan allows 10 ms. So it should fit,
   but only Cloudflare can tell.
8. **Prices and limits can change.** The table above is from December 2026.

## Sources

- Meta: [create the app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app),
  [get the token](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started),
  [how long it works](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)
- Buffer: [the key and its permissions](https://support.buffer.com/article/984-how-to-create-your-buffer-api-key),
  [LinkedIn in Buffer](https://support.buffer.com/article/560-using-linkedin-with-buffer),
  [limits](https://developers.buffer.com/guides/api-limits.md)
- Cloudflare: [free AI](https://developers.cloudflare.com/workers-ai/platform/pricing/),
  [the model](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)
