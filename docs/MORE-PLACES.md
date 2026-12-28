# From Instagram to X, Threads and YouTube

It works the same way as from Instagram to LinkedIn. Each place is an automation of its
own, so you can switch one off and the others go on. It costs nothing.

**Never paste a key, token or password in a chat,** also not here. You enter them only in
Lintel.

## What happens

| You post on Instagram | LinkedIn | X | Threads | YouTube |
| --- | --- | --- | --- | --- |
| **One photo or several** | Yes | Yes | Yes | No, YouTube takes only videos |
| **A reel** | Yes | Yes | Yes | Yes, as a Short or as a normal video |

Every 15 minutes, Lintel looks for something new. The AI rewrites the caption for that
place, and Lintel posts it with the pictures or the video. You choose for each place
whether it goes out by itself or waits for your OK.

## Which way each place goes

A free Buffer account has room for **three places**. LinkedIn, X and YouTube go through
Buffer. Threads can also go directly, and then it takes no room in Buffer.

**Why not all of them directly?** Zapier and Buffer are big services that the places have let
in. A small private program such as Lintel is treated like this:

| Place | Directly from Lintel |
| --- | --- |
| **Threads** | Yes, free |
| **YouTube** | Possible and free since November 2026. Before, Google kept such videos private. Lintel still uses Buffer for it |
| **LinkedIn page** | No. LinkedIn gives this only to registered organizations, after a check |
| **X** | Only for money: 1.5 cents for each post, 20 cents for one with a link |

For you it makes no difference: you post on Instagram, and the rest happens by itself.

## Part A. X

1. Open [Buffer](https://publish.buffer.com) and go to **Channels**. If three places are
   already connected, remove one that you do not need. Posts that still wait in
   Buffer for that place can get lost. Posts that are already out stay.
2. Connect **X** there. Sign in to the right X account when X asks.
3. In Lintel, choose **New workflow**, then **From Instagram to X**.
4. Your accounts are already chosen. Choose **Switch it on**.

**Check:** Lintel says "It is on".

**Test it:** choose **Post my newest post on X**. This really posts. If you only want to
look first, choose **Show it to me first** before you switch it on.

## Part B. YouTube

The same as Part A, with **YouTube** in Buffer and **From Instagram to YouTube** in Lintel.
When Google asks what Buffer may do, allow everything, or the upload fails.

- An upright video of up to three minutes becomes a Short. Everything else becomes a
  normal video.
- The AI writes a title and a description. Without a caption there is no title, and then the
  upload stops and tells you.

## Part C. Threads

**If you have room in Buffer:** the same as Part A, with **Threads**.

**If you have no room:** choose **From Instagram to Threads** in Lintel, then **Directly**,
then **Connect Threads**. The steps stand there, next to the boxes. You make a small free
app at Meta, as you did for Instagram. It takes about ten minutes.

## Good to know

- **X takes 280 characters, Threads 500.** The AI writes shorter texts for them. If a text is
  still too long, Lintel asks the AI once more, and then ends it after a whole sentence.
- **Many pictures on X:** X takes up to 20 by its own rules. If Buffer takes fewer, Lintel sends
  the first four and writes into the history how many were left out.
- **A reel with music from Instagram's library** often can not be passed on, because Instagram
  gives out no file for it. Lintel tries again for about two and a half hours and then tells you. Upload such a
  reel by hand.
- **Only new posts count.** What is already on Instagram when you switch it on stays where it is.
- **Nothing goes out twice.** If an answer gets lost, Lintel first looks whether the post is
  there. If it can not find out, it asks you.
- **An automation that you already have does not change.** The one for LinkedIn still takes only
  posts with pictures, until you change **Which posts** in its first part.

## If something goes wrong

| What you see | Do this |
| --- | --- |
| "There is no X in this account yet" | Connect X in Buffer, then choose **Load the list again** |
| "…already posts there" | You have two automations for the same place. Switch one off, or every post appears twice |
| "Instagram does not give out this video" | It is most likely the music. Upload the video by hand |
| "A video on YouTube needs a title" | The reel has no caption. Upload it by hand, or write a caption first |
| "Threads could not use the video" | It is longer than five minutes, or in a format that Threads does not take |
| An alert that Threads needs you | Open **Connections**, and approve Threads there again |

## What has already been tested

| It works when | How it was tested |
| --- | --- |
| A new post goes to X, Threads and YouTube by itself | Automatic test with pretend apps that behave as their documentation says, and by hand on a local copy in a real browser |
| Every start, tone and form is accepted | Automatic test |
| Long texts, many pictures, wide and long videos | Automatic test |
| Answers that get lost never lead to two posts | Automatic test, and the server was really killed in the middle of a post |
| The automation for LinkedIn works as before | Automatic test |

## What can still go wrong

1. **Nothing was posted on your real X, Threads or YouTube yet.** Your first try is the real test.
2. **The new instructions for the AI** were only tried with a pretend AI. Read the first texts. If
   one is not good, send it to me.
3. **X, Meta, Google and Buffer change their rules** now and then. Lintel tells you if a post fails.

## Sources

- Buffer: [posts and their rules](https://developers.buffer.com),
  [what X takes](https://support.buffer.com/articles/using-xtwitter-with-buffer-nA84XnWtuU),
  [what Threads takes](https://support.buffer.com/articles/using-threads-with-buffer-HN9ZUFnVZv)
- LinkedIn: [who may post on pages by program](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review)
- X: [a post and its pictures](https://docs.x.com/x-api/posts/create-post), [what it costs](https://docs.x.com/x-api/getting-started/pricing)
- Meta: [posts on Threads](https://developers.facebook.com/docs/threads/posts)
- Google: [uploading videos](https://developers.google.com/youtube/v3/docs/videos/insert),
  [the change of November 2026](https://developers.google.com/youtube/v3/revision_history)
