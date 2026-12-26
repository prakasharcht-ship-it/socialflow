# Phase 2: schedules, timed checks and connections

You need about 20 minutes for tests 1 to 3. Test 4 is optional. It still costs
nothing.

**Never paste a key, token or password in a chat.** Type them only in Lintel, in the
boxes that show dots.

## What is new

- **At a set time.** A workflow starts by itself every hour, day, week or month. You
  choose the time zone.
- **When a web list has a new item.** Lintel reads a list on the internet every few
  minutes and starts one run for each new item. It never handles the same item twice.
- **Connections.** A new tab where you save sign-ins to other apps: an API key, a user
  name and password, a session token, or an approval on the app's own page (OAuth 2).
  Lintel encrypts them. History, logs and error messages show "(hidden)" instead.
- **Needs you.** A yellow box on the first screen. It appears when an account stopped
  working, when a list can not be read, or when more than 100 new items came at once.

## Part A. Get the new version

Cloudflare builds the new version by itself when the code on GitHub changes. Your
workflows, history and sign-in code stay as they are.

1. In Cloudflare, open **Workers & Pages > lintel**, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.

**Check:** there are now three tabs at the bottom: Workflows, **Connections** and
History. Your old workflow is still there.

If there is no new build, open **Settings > Build** and check that the branch is
`claude/stoic-ramanujan-k26qnm`. If the build is red, copy the last 20 lines of its log
and send them to me. The log does not contain your keys.

## Part B. Try it

### Test 1. Start by itself, at a time that you choose

1. Choose **New workflow**, then **Start with an empty one**.
2. Under "What starts it?", choose **At a set time**.
3. Under "How often", choose **Every hour**.
4. Look at a clock and add 3 minutes. Type only the minutes in "Minutes past the hour".
   If it is 16:20, type `23`.
5. Check that "Time zone" says **Kolkata**. That is the name of Indian time.
6. Close the part. Tap **Add a step**, and choose **Send a request**. Fill in:

   | Box | Fill in |
   | --- | --- |
   | What to do | Send or create something (POST) |
   | Web address | `https://postman-echo.com/post` |
   | JSON | `{"message": "Good morning. It is {{trigger.time}}."}` |

7. Close the part. Tap the name "New workflow" at the top, and type `Good morning`.
8. Choose **Publish**, and then **Switch it on**.

**You should see:** "It runs next today" with your time. Wait for it, with Lintel
closed if you like, then open **History**. There is one new run, and it says "Done".
It can start up to a minute late.

Now make it real. Open the workflow again and tap **Schedule**. Change "How often" to
**Every day** and "At what time" to **09:00**. Under the time you see the next three
times that it will run. Close the part, and choose **Publish**. Look in History
tomorrow: one run, not two.

Turn the switch **Off** when you do not want it any more.

### Test 2. Notice something new

This uses a public list of earthquakes from the United States Geological Survey.
Small ones happen many times a day, so you do not have to wait long.

1. Choose **New workflow**, then **Start with an empty one**.
2. Under "What starts it?", choose **When a web list has a new item**.
3. In "Web address of the list", paste
   `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson`
4. Choose **Look now**. Lintel says that the answer itself is not a list, and that
   there is a list at `features`.
5. Type `features` in "Where the list is", and choose **Look now** again.

   **You should see:** how many items there are, the newest first. Tap **All its data**
   to see one.
6. Under "How often to look", choose **Every 5 minutes**.
7. Close the part. Tap **Add a step**, choose **Send a request**, and fill in:

   | Box | Fill in |
   | --- | --- |
   | What to do | Send or create something (POST) |
   | Web address | `https://postman-echo.com/post` |
   | JSON | `{"message": "{{trigger.item.properties.title}}"}` |

8. Close the part. Name the workflow `New earthquakes`.
9. Choose **Publish**, and then **Switch it on**.

**You should see:** no runs at first. Everything that was already in the list counts
as old. Come back after half an hour. Each new earthquake made exactly one run, and
the workflow shows when Lintel looked last. In a quiet half hour there may be none
yet.

Turn the switch **Off** when you are done.

### Test 3. Save a sign-in

This uses a test account that is public, so it is safe to try.

1. Open the tab **Connections** and choose **Add a connection**, or **Add one**.
2. Fill in:

   | Box | Fill in |
   | --- | --- |
   | App | HTTP Request |
   | How to sign in | User name and password |
   | Name | `Test account` |
   | Site of the API | `postman-echo.com` |
   | User name | `postman` |
   | Password | `wrong` |
   | Address for a test | `https://postman-echo.com/basic-auth` |

3. Choose **Save connection**.

   **You should see:** "The app did not accept the sign-in (401)". Nothing was saved.
4. Change the password to `password`, and save again.

   **You should see:** "Works".
5. Open your workflow `Good morning` and tap **HTTP Request**. Under "Account", choose
   **Test account**.
6. Choose **Test this step**, and then **Yes, do it**. Look at what it gives to the next
   steps.

**You should see:** the test website repeats everything it received, also the sign-in.
Lintel shows "(hidden)" in its place.

When you are done, choose **Throw away** in the workflow. Then you can delete the
connection.

### Test 4. Approve on the app's own page (optional)

This is how most big apps work. You use your GitHub account, and Lintel never sees
your GitHub password.

1. In Lintel, open **Connections** and choose **Add one**, or **Add a connection**.
   Under "App", choose **HTTP Request**. Under "How to sign in", choose **Approve on
   the app's own page (OAuth 2)**.
2. Under "Return address", choose **Copy address**.
3. In another tab, open GitHub. Go to **Settings > Developer settings > OAuth Apps**,
   and choose **New OAuth App** or **Register a new application**.
4. Fill in:

   | Box on GitHub | Fill in |
   | --- | --- |
   | Application name | `Lintel` |
   | Homepage URL | The address of your Lintel |
   | Authorization callback URL | Paste the return address |

5. Choose **Register application**, then **Generate a new client secret**.
6. Back in Lintel, fill in:

   | Box in Lintel | Fill in |
   | --- | --- |
   | Name | `GitHub` |
   | Site of the API | `api.github.com` |
   | Address of the approval page | `https://github.com/login/oauth/authorize` |
   | Token address | `https://github.com/login/oauth/access_token` |
   | Client ID | Copy it from GitHub |
   | Client secret | Copy it from GitHub |
   | Permissions (scope) | Leave it empty. Lintel may then only read what is public |
   | Address for a test | `https://api.github.com/user` |

7. Choose **Save, then approve**, then **Get the approval page**, then **Approve on
   github.com**.
8. Approve on the page of GitHub.

**You should see:** "GitHub is connected". The first tab changes to "Works" by itself.

To undo it, delete the connection in Lintel, and delete the OAuth app on GitHub.

## Good to know

- **A list has to be in JSON**, a format for data. Normal web pages do not work.
  Lintel does not read web pages meant for people.
- **Pick "Every 15 minutes" or slower** if you do not need 5. Many apps limit how
  often you may ask.
- **One key for each app is enough.** Several workflows can use the same connection.
  You can also save two accounts of the same app under different names.
- **If an account stops working,** Lintel does not lose anything. Its runs wait. When
  you enter the new key, they go on by themselves from the step where they stopped.

## If you change your sign-in code

The sign-in code is also the key that locks your connections. After a change, Lintel
can not read them any more, and each one says "Needs you". Open each connection,
type its key or password again, and save. For an OAuth 2 connection, type the client
secret again and approve again. Workflows and history stay.

## What has already been tested

| The brief says it works when | How it was tested |
| --- | --- |
| A schedule at 9:00 India time runs once a day, not twice | Automatic test with a clock that runs faster, also when the clock rings double and after a stop of several days. Also once with the real clock |
| Switching on a trigger with 50 old items runs nothing. One new item runs once | Automatic test, also when saving stops halfway |
| More than 100 new items at once wait for you | Automatic test, and by hand on a phone-size screen |
| Keys never appear in logs, history or error messages | Automatic test that searches the whole database for the key, also in its changed forms |
| Sign-ins are renewed before they end, or marked "Needs you" | Automatic test, also with many runs needing it at the same moment |
| An app can be added without touching the engine | Automatic test |
| Your Phase 1 workflows and history survive the update | Automatic test that starts from a Phase 1 database |

**Not tested yet:** the new version on Cloudflare itself, and the real websites in the
four tests. The test computer could not reach them, so copies stood in for them.

## What can still go wrong

1. **The three real websites can change.** Then a test fails and nothing is wrong with
   your Lintel. Send me what it says.
2. **Large lists.** The free plan allows 10 ms of processing for each piece of work.
   On the test computer, one look at a list of 30 to 300 items used about 10 to 12 ms.
   That includes the database and the test server, which do not count at Cloudflare. So
   it should fit, but only Cloudflare can tell. Look at **Workers & Pages > lintel >
   Metrics**, at CPU time. If Cloudflare cuts a look off halfway, the yellow box says
   so. Then ask the app for fewer items.
3. **A list that moves too fast.** If more items appear between two looks than the
   list holds, Lintel never sees the oldest ones. Look more often, or ask the app for
   a longer list.
4. **More than one page.** Lintel reads only the first page of a list for now. The
   apps that get their own connector will be able to read more pages.
5. **Late starts.** Cloudflare rings once a minute, so a start can be up to a minute
   late. If Lintel was down at 9:00, it starts one run as soon as it is back, not one
   for each time that it missed.
6. **Apps that answer strangely.** The four ways to sign in are standards, but some
   apps do them differently. Those get their own connector.
7. **You can miss that something needs you.** "Needs you" shows when you open Lintel.
   Switch on the alerts of [Phase 6](PHASE-6.md).
8. **Your sign-in code opens everything,** now also your connections. Keep it only in
   your password manager.
