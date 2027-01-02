# Phase 6: alerts, more apps and your limits

You need about 20 minutes for parts A and B, and no new account. Part C connects Google.
It takes about 20 minutes more, and you can skip it if you need neither Google Sheets nor
email. Everything still costs nothing.

**Never paste a key, token or password in a chat.** Type them only in Lintel, in the
boxes that show dots.

## What is new

| New | What it does |
| --- | --- |
| **Alerts** | Your phone or computer tells you when something waits for your OK, when a run fails, when an account needs you, and before something free is used up |
| **News and blogs** | Starts a workflow when a blog or a website publishes something |
| **Google Sheets** | Adds a row, or starts a workflow when you add one |
| **Email with Gmail** | Sends an email from your own address. Lintel can not read your emails |
| **Ready-made workflows** | You begin with one that is nearly finished, and fill in your own details |
| **Usage** | Counts your actions, and shows how much of the free amount is used. You can set a limit for each month |
| **Search in the history** | Finds a run by any word in its data |
| **Settings** | Alerts, how long finished runs are kept, and signing out |

Lintel also looks after two things by itself now. It switches a workflow off when almost
all of its runs fail, and tells you why. And it deletes finished runs after 30 days, or
after as many days as you choose.

## Part A. Get the new version

1. In Cloudflare, open **Workers & Pages > lintel**, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.

**Check:** at the top (on a phone, at the bottom) there is a new tab **Usage**. Open
**Instagram to LinkedIn**. It looks as before and still says "On".

If the build is red, copy the last 20 lines of its log and send them to me. The log
does not contain your keys. Your old version keeps running until a build is green.

## Part B. Try it

None of these tests posts anything.

### Test 1. Alerts on your phone

1. **Only on an iPhone or iPad:** open Lintel in Safari, tap the Share button, and then
   **Add to Home Screen**. Open Lintel with its new icon, and sign in there. Apple shows
   alerts only this way, and only from iOS 16.4 on.
2. In Lintel, open **Settings**, at the top right.
3. Under "On this device", tap the switch. Your phone asks whether Lintel may send you
   notifications. Say yes.

   **You should see:** the word "On" next to the switch.
4. Choose **Send me a test**.

**You should see:** a message from Lintel within a few seconds. Tap it, and Lintel opens.

You can do the same on your computer, and on up to 5 devices together.

### Test 2. A ready-made workflow, and an alert that you can use

1. On the first page, choose **New workflow**, and then **Three ideas every Monday**.
2. The step **AI text** is open. In "What to do", replace `(write it here)` with one
   sentence about what you do. Close it.
3. Choose **Publish**, then **Run now**, and then **Start it now**.
4. Now lock your phone, and wait up to two minutes.

**You should see:** the alert "Three ideas every Monday: waiting for your OK". Tap it. It
opens the page with the three ideas. Choose **Approve**.

The workflow is still off, so it only runs when you say so. If you want new ideas every
Monday, switch it on.

### Test 3. The limit

1. Open the tab **Usage**.

   **You should see:** how many actions Lintel did this month. The AI text of test 2 is
   one of them. Below is what you used of the free amounts.
2. In "Most actions in a month", type the number of actions that you have now, and choose
   **Save**.

   **You should see:** "Your limit is reached."
3. Open **Three ideas every Monday**, choose **Run now**, and then **Start it now**.

   **You should see:** "Needs you", and a sentence that says that the limit is reached.
   Nothing is lost. The run only waits.
4. Choose **See the limit**, and then **Take the limit away**. If you want to keep a
   limit, type a higher number instead.
5. Open the run again, under **History**.

**You should see:** it goes on by itself, within a minute or two.

**Please do step 4 in any case.** As long as the limit is reached, your Instagram to
LinkedIn workflow waits too.

### Test 4. News from a website

1. Choose **New workflow**, and then **Share news from a website**.
2. In "Web address", type the address of a blog or a magazine that you like. If you have
   none at hand, take `https://buffer.com/resources/rss/`, the blog of Buffer.
3. Choose **Look now**.

   **You should see:** the newest articles. If Lintel says that it can not find the feed,
   try another website.
4. Close it. Tap **AI text**, and choose **Test this step**.

   **You should see:** a short post about the newest article. Read it as you would read
   the work of a new assistant. It only knows what the website put into its feed, and
   that is often just the first lines.

You can keep it as a draft, or delete it under **Settings** in the workflow. To use it,
tap **Buffer**, choose where it should go, publish it, and switch it on. Each post still
waits for your OK.

### Test 5. Find a run again

1. Open the tab **History**. In "Search", type a word from one of your posts.

**You should see:** only the runs that have this word somewhere in their data.

## Part C. Google Sheets and Gmail

You make a small project at Google that belongs only to you. Then nobody else has access
to it, and Google does not have to check anything. It is free. If Google offers you a free
trial and asks for a bank card, you do not need that. Close it.

Do this on a computer, and use a personal Google account. School and office accounts often
do not allow it.

### Step 1. Make the project

1. In Lintel, open **Connections**, and choose **Add one**. Under "App", choose **Email
   with Gmail**.
2. Below "Return address", choose **Copy address**. Leave this page open.
3. In a new tab, open
   `https://console.cloud.google.com/auth/overview/personal?clientType=web`. Sign in with
   the Google account that Lintel should use. What you make there works only for that one
   account, so look at the picture at the top right. If Google asks for your country and its
   terms, answer that first.
4. Under "Select Project", choose **Create a new project**. Name it `Lintel`.
5. As the name of the client, type `Lintel`. "Application type" has to be **Web
   application**, not "Desktop app".
6. Under "Authorized redirect URIs", choose **Add URI**, and paste the address from
   Lintel.
7. Agree to the User Data Policy, and choose **Continue**.

   **You should see:** a client ID and a client secret. **Leave this page open.** Google
   shows the secret only once, and you need it two times.

### Step 2. Switch on what Lintel uses

1. Open `https://console.cloud.google.com/apis/library/gmail.googleapis.com`. Check that
   **Lintel** is chosen at the top, and choose **Enable**.
2. Open `https://console.cloud.google.com/apis/library/sheets.googleapis.com`, and do the
   same.

### Step 3. Connect Gmail

1. Go back to Lintel. In "Name", type `My Gmail`. Copy the client ID and the client secret
   from Google into the two boxes.
2. Choose **Save, then approve**, then **Get the approval page**, and then **Approve on
   accounts.google.com**.
3. Choose the same Google account. If Google shows boxes to tick, tick all of them, and go
   on.

   **You should see:** "My Gmail is connected."
4. Open **Settings**. Under "By email", choose **To myself, through "My Gmail"**. Then
   choose **Send me a test**.

**You should see:** an email from yourself. From now on, alerts come there too. Choose "No
emails" if your phone is enough.

### Step 4. Connect Google Sheets

1. Open **Connections**, choose **Add one**, and under "App", **Google Sheets**.
2. Paste the same client ID and the same client secret. Then do the same as in step 3.

Now you can close Google's page with the secret.

### Test 6. A list of all your posts

1. Open `https://sheets.new`, with the same Google account. Name the new spreadsheet `My
   posts`. In the first row, type `Date`, `Text` and `Link` into the first three cells.
   Copy the address of the page.
2. In Lintel, choose **New workflow**, and then **A list of all your posts**.
3. The first part is open. If "Account" is empty, choose your Instagram account. Choose
   **Look now**.

   **You should see:** your newest posts. Close it.
4. Tap **Formatter**, and choose **Test this step**.

   **You should see:** the date of your newest post. Close it.
5. Tap **Google Sheets**. Paste the address into "Link of the spreadsheet". Under "Sheet",
   choose the name at the bottom of the spreadsheet. It is usually **Sheet1**.

   **You should see:** the three columns, each with what goes into it.
6. Choose **Test this step**, and then **Yes, do it**.

**You should see:** a new row in your spreadsheet, with your newest post. If you like it,
choose **Publish** and then **Switch it on**. From then on, each new post adds a row.

## Good to know

- **You are told once about each thing,** not every minute. If more than 3 things come at
  the same time, you get one message for all of them.
- **An alert comes within one or two minutes.** If your phone is off, it comes later, for
  up to 24 hours.
- **What counts as an action:** a step that worked in another app, such as a post, a row,
  an email or an AI text. Starts, filters, waiting and failed steps do not count.
- **At the limit, everything waits.** You are told at 80%, and again when it is reached.
  Runs go on when the next month begins, or when you raise the limit. If several runs work
  at the same moment, it can end one or two actions above the limit.
- **When Lintel switches a workflow off:** more than 20 runs in 7 days, and at least 95%
  of them failed. It stays off until you switch it on again.
- **A new row counts as soon as something is in the column that you choose** under "Column
  that is different in every row". Fill in that cell last.
- **Articles and rows from before you switch a workflow on start nothing.** Lintel only
  takes what is new.
- **If you remove Lintel from your phone,** alerts there stop by themselves.

## What each app costs, needs and allows

| App | Cost | Approval | Limits |
| --- | --- | --- | --- |
| News and blogs | Nothing | None. A feed is there for everybody | Only what the website puts into its feed |
| Google Sheets | Nothing | Your own Google project. Google does not check it | 60 readings and 60 changes a minute |
| Email with Gmail | Nothing | Your own Google project. Google does not check it | 500 emails a day, and 20 addresses for one email |
| Alerts | Nothing | You allow them once on each device | 5 devices |

You see the same in Lintel, for every app, under **Connections > See all apps**.

## If something goes wrong

| What you see | Do this |
| --- | --- |
| "This browser can not show alerts" | Use Chrome, Edge, Firefox or Safari in its newest version, and not a private window |
| "You once said no when the browser asked" | Tap the sign to the left of the web address, and allow notifications. Then reload the page |
| Alerts are on, but nothing comes | Look in the settings of your phone whether notifications are allowed for your browser or for Lintel, and whether a mode such as "Do not disturb" is on. Then choose **Send me a test** |
| Google: "redirect_uri_mismatch" | The return address at Google is not the one from Lintel. Copy it again. Google can take some minutes until a change works |
| Google: "client_user_mismatch" | The project was made with another Google account than the one you chose. Approve with the account of the project, or make a new project with the right account |
| Google: a warning that it has not verified the app | It is your own app, so you can go on. Choose **Advanced**, and then the link that leads to Lintel |
| "Google gave access for only 7 days" | The project is of another kind. Make a new one, exactly with the address in step 1 |
| "The Gmail API is not switched on in your Google project" | Open the link in the message. It leads to the right page of your own project. Press **Enable**, wait a few minutes, and choose **Test again** |
| "Google did not give the permission" | Approve again, and tick all boxes on Google's page |
| Google's first page looks different, or does not open | Take a picture of it and show it to me. Leave out the secret |
| The client secret is gone | Make a new secret for the same client, under **Clients** at Google. Then change it in Lintel under **Connections** |
| "The sheet has no column …" | The first row of the sheet was changed. Open the step in Lintel, and look at the columns |
| "This is not the link of a Google spreadsheet" | Open the spreadsheet in your browser, and copy the whole address |
| "This website does not let programs read it" | Take another website, or look for a link named RSS on it |

## What has already been tested

| The brief says it works when | How it was tested |
| --- | --- |
| You are told when a connection fails, and its runs wait | Automatic test. The run goes on after you connect again, and does nothing twice |
| A workflow that keeps failing is switched off | Automatic test. 20 runs are not enough, 21 are. One that also works now and then stays on |
| Only actions that worked are counted | Automatic test, with filters, failed steps and tries again |
| The monthly limit holds | Automatic test. The runs that waited went on after the limit was raised, and in the next month |
| Old runs are deleted after the days that you choose | Automatic test. What still runs or waits stays |
| Nothing is done twice when the server stops | The server was really killed, again in several places |
| Your workflows, history and waiting posts survive the update | The version that you use now was really started, a post waited for its tap, and then it was updated to this one. The post was approved after that and went out once |

There are 462 automatic tests, and all of them pass. Every test above was also done as
written, on both screen sizes, with stand-ins for the websites, Google, Instagram, Buffer,
the AI and the alerts. The part that reads feeds was also tried on four real websites, among
them the one in test 4.

All six tests above were then done on a real Lintel, with real alerts on a phone and the
real pages of Google.

## What can still go wrong

1. **Google's pages can look different from this guide.** Google changes them often, and
   the page for personal projects is new.
2. **An alert can come late or not at all.** Google and Apple bring it to your phone, and
   neither promises when. So look into Lintel now and then, or take the email too.
3. **Two rows that are exactly the same.** If the connection to Google breaks while a row
   is added, Lintel looks into the sheet first. If it still can not tell, it asks you.
4. **The AI can get an article wrong.** Read each post before you approve it, and open the
   article.
5. **Some websites do not let programs in,** or stop their feed one day. The check then
   fails, and Lintel tells you.
6. **The free amount is shared.** Many checks and long loops together can use up the free
   steps of a day. The tab Usage shows it, and you get an alert at 80%.

## Sources

- Google:
  [setup for personal use](https://developers.google.com/workspace/guides/configure-mcp-servers#quick-setup),
  [signing in](https://developers.google.com/identity/protocols/oauth2/web-server),
  [what Gmail allows](https://developers.google.com/workspace/gmail/api/auth/scopes),
  [limits of Gmail](https://support.google.com/mail/answer/22839),
  [limits of Google Sheets](https://developers.google.com/workspace/sheets/api/limits)
- Apple:
  [alerts from websites on the Home Screen](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
- Cloudflare: [why its own email needs a domain](https://developers.cloudflare.com/email-service/platform/limits/)
