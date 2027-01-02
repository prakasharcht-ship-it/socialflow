# Phase 1: set up Lintel and try it

You need about 20 minutes, a browser and a GitHub account. It costs nothing.

**Never paste a code, key or password in a chat.** This page always tells you where
it belongs.

## Part A. Put Lintel online

### 1. Make a Cloudflare account

1. Open <https://dash.cloudflare.com/sign-up> and make an account. Stay on the Free
   plan. If it offers a domain or a paid plan, skip that.
2. Confirm your email address.

### 2. Connect the code

1. In Cloudflare, open **Workers & Pages** in the menu on the left.
2. Choose **Create application**, then **GitHub**.
3. Sign in to GitHub when it asks. Give Cloudflare access to **only the
   `socialflow` repository**.
4. Choose `socialflow` in the list.
5. Fill in these boxes. Leave everything else as it is.

   | Box | Type exactly this |
   | --- | --- |
   | Name | `lintel` |
   | Git branch | `claude/stoic-ramanujan-k26qnm` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |

   The box for the name may already say something else, such as `socialflow`. Both work. The
   guides say `lintel`, so open the name that you have.

   If you do not see a box for the branch, go on. You can check it afterwards in
   **Settings > Build**.
6. Choose **Save and Deploy**, and wait a few minutes.

**Check:** the build ends with a green "Success". If it is red, go to step 3. If it
is green, skip to step 4.

### 3. Only if the build failed

This is the step most likely to need your help. Cloudflare makes a key for the
build by itself, and its instructions say that this key may change Workers, but do
not mention databases or queues. Lintel needs one of each.

1. Click your profile picture at the top right, then **My Profile**, then **API
   Tokens**.
2. Find the token that was made for Workers Builds. Open its three-dot menu and
   choose **Edit**.
3. Under Permissions, choose **Add more** twice, and set:
   - `Account` / `D1` / `Edit`
   - `Account` / `Queues` / `Edit`
4. Choose **Continue to summary**, then **Update token**. Do not copy the token
   anywhere. You do not need it.
5. Go back to **Workers & Pages > lintel**, open the failed build and choose
   **Retry build**.

If it is still red, copy the last 20 lines of the build log and send them to me.
The log does not contain your keys.

### 4. Make your sign-in code

1. In **Workers & Pages > lintel**, find the address that ends in `workers.dev` and
   open it.
2. Lintel says "One thing left: your sign-in code" and shows a new code. Choose
   **Copy code**.
3. Save that code in your password manager. It is the only key to Lintel.
4. In another tab, go to **Workers & Pages > lintel > Settings**. Under **Variables
   and Secrets**, choose **Add**. The **Build** part has a list with nearly the same name.
   Lintel can not read that one.
5. Set:
   - Type: **Secret**
   - Variable name: `SIGN_IN_CODE`
   - Value: paste the code
6. Choose **Deploy**.
7. Go back to the Lintel tab and choose **I did this, check again**. Sign in with
   the code.

**Check:** you see "No workflows yet".

**On your phone:** open the same address and sign in. In the browser menu, choose
"Add to Home Screen". Lintel then opens like an app.

## Part B. Try it

Do these in order. Each one proves something different.

### Test 1. Watch a run happen

1. Choose **A small example**. It opens as a draft, so nothing can start yet.
2. Close the part that is open, with **Close** on a computer or **Done** on a phone.
3. Choose **Publish**, then **Run now**, and then **Start it now**.

**You should see:** "This waits for your OK" after a few seconds, with a sentence that
welcomes Asha. The free AI of Cloudflare wrote it. Choose **Approve**, and it says "Done".
Tap a part to see its "Data in" and "Data out".

### Test 2. Start it from outside

1. Go back to **Workflows**. Choose **New workflow**, then **Start with an empty one**.
2. Choose **When data arrives at my web address**, and close the part.
3. Tap **Add a step**, and choose **Continue only if**. Tap into the box "This", and
   type `{{trigger.body.name}}`. Under "Test", choose **has any value**. Close the part.
4. Tap **Add a step** again, and choose **Send a request**. Fill in:

   | Box | Fill in |
   | --- | --- |
   | What to do | Send or create something (POST) |
   | Web address | `https://postman-echo.com/post` |
   | JSON | `{"message": "Hello {{trigger.body.name}}"}` |
   | If it is not clear whether it arrived | Send it again (it might happen twice) |

5. Close the part. Choose **Publish**, and then **Switch it on**.
6. Tap **Webhook**, and choose **Copy address**. Paste it in a new browser tab, add
   `?name=Ravi` at the end, and press Enter.
7. Open **History** in Lintel.

**You should see:** a new run that says "Done". Open it and tap **HTTP Request**. Under
"Data out" you find the message "Hello Ravi". It went to a public test website and came
back.

### Test 3. The filter says no

1. Open the same address again, but without `?name=Ravi`.

**You should see:** a run that says "Stopped as planned". HTTP Request says "Not
reached", so nothing was sent.

### Test 4. An app that is down

1. Open the workflow and tap **HTTP Request**.
2. Change "What to do" to **Read something (GET)**, and the web address to
   `https://postman-echo.com/status/503`. This address always pretends to be broken.
3. Close the part. Choose **Publish**, then **Run now**, and then **Start it now**.

**You should see:** "Will try again", with the time of the next try. Lintel tries
after about 1, 5, 30 and 120 minutes and then gives up. You can press **Stop**.

### Test 5. The safety lock

1. Open the workflow and tap **HTTP Request**. Change the web address to
   `http://192.168.1.1`, and choose **Test this step**.

**You should see:** "It did not work", because this is a private address. Choose **Throw
away** afterwards. To get the workflow of test 2 back, open **Versions**, and choose
**Open as draft** next to version 1.

## What has already been tested

| The brief says it works when | How it was tested |
| --- | --- |
| Webhook, Filter and HTTP Request run within seconds, and stop when the filter says no | Automatic test with the real code, database and queue, on a test computer |
| Stopping the server in the middle does not repeat a finished step | The server was really killed in the middle of a step, three times, in three different situations |
| An app that is down for 10 minutes causes retries, then success | Automatic test with a clock that runs faster |
| An app can be added without touching the engine | Automatic test with a made-up app |
| Changing a workflow does not change runs that already started | Automatic test |

**Not tested yet:** Lintel on Cloudflare itself. That needs your account, so Part A
is the first real test. The public test website could not be reached from the test
computer either.

## What can still go wrong

1. **The first build fails** because of missing permissions. Step 3 fixes that.
2. **Processing time.** The free plan allows 10 ms for each piece of work. On the
   test computer a whole run used about 14 ms, divided over two pieces of work,
   with the database included. That should fit, but only Cloudflare can tell. After
   your tests, look at **Workers & Pages > lintel > Metrics**, at CPU time. If it
   often gets close to 10 ms, tell me.
3. **A post that may or may not have arrived.** Nobody can solve this completely.
   Lintel stops and asks you, unless you choose "Send it again" for that step. The
   workflow of test 2 uses "Send it again", because a double test message does no harm.
4. **A run can fail without you seeing it.** Look in History, or switch on the alerts of
   [Phase 6](PHASE-6.md).
5. **Do not type passwords or keys in a step.** Lintel refuses the usual ones, but it
   can not recognise every one. Save them under **Connections**, where they are
   encrypted. That is new in [Phase 2](PHASE-2.md).
6. **History shows what was sent.** The data of every run is kept for 30 days and
   then deleted.
7. **Anyone with a webhook address can start that workflow.** Do not paste it in
   WhatsApp or a chat: many apps open a link by themselves to show a preview, and
   that also starts a run. If an address leaks, choose **Make a new address**.
8. **Loops through another app.** Lintel refuses to call itself. It does not yet
   notice a loop that goes through a different app.

## If you lose the sign-in code

Make a new one: change `SIGN_IN_CODE` in Cloudflare under **Settings > Variables and
Secrets**. Use at least 32 random characters. This also signs out every device, and
you have to enter the keys of your connections again.
