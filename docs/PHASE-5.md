# Phase 5: branches, waits and loops

You need about 25 minutes for the tests. It still costs nothing, and you need no new
account. Your Instagram to LinkedIn workflow keeps running the whole time, also while a
post waits for your OK.

**Never paste a key, token or password in a chat.** Type them only in Lintel, in the
boxes that show dots.

## What is new

| Step | What it does | For example |
| --- | --- | --- |
| **Paths** | Goes one way or another | More than 3 pictures: write a long text. Otherwise: a short one |
| **Loop** | Does the same steps for each item in a list | Write a line about every picture of a post |
| **Delay** | Waits for some time, until a date, or until the next Monday at 9 | Post on LinkedIn two days after Instagram |
| **Formatter** | Changes texts, numbers, dates and lists | Take the hashtags out of a text |
| **Storage** | Remembers something from one run to the next | Count your posts, and do something special at every tenth |
| **Another workflow** | Uses one workflow as a step in another | Keep your text rules in one place, and use them everywhere |

The drawing shows branches and loops as smaller beams below the step that they belong
to. The history looks the same way: it shows which branch was taken, and every round of a
loop.

## Part A. Get the new version

1. In Cloudflare, open **Workers & Pages > lintel**, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.

**Check:** open **Instagram to LinkedIn**. It looks as before, still says "On", and tells
you when it looks again.

If the build is red, copy the last 20 lines of its log and send them to me. The log
does not contain your keys. Your old version keeps running until a build is green.

## Part B. Try it

On a computer, an open step has the button **Close**, and the data to tap is on the
right. On a phone, the button is called **Done**, and **Insert data** above a box shows
the data. Everything else is the same.

None of these tests posts anything.

### Test 1. A branch and a memory

This workflow counts how often it ran. At the second time, it asks for your OK.

1. On the first page, choose **New workflow**, then **An empty workflow**.
2. Choose **When I press Run now**, and close the part.
3. Tap **Add a step**, and choose **Count**. It is under "Storage". In "Name", type
   `runs`. Close it.
4. Tap **Add a step**, and choose **Choose a branch**, under "Paths".
   - In "Name", type `Second time`.
   - Tap into "This", and then tap **value**, under "Storage".
   - Under "Test", choose **is exactly**.
   - In "Compare with", type `2`.
5. Close it.

   **You should see:** two smaller lines below, If "Second time" and Otherwise.
6. In the line If "Second time", tap **Add a step**, and choose **Wait for my OK**. In
   "Text to show", type `This is the second time.` Close it.
7. Tap the name "New workflow" at the top, type `Count my runs`, and choose **Publish**.
8. Choose **Run now**, and then **Start it now**.

   **You should see:** "Done". Paths says "Otherwise".
9. Choose **Run all of it again**.

**You should see:** "This waits for your OK", with your text. Choose **Approve**.

### Test 2. The same for each item in a list

1. Make another empty workflow that starts with **When I press Run now**.
2. Tap **Add a step**, and choose **For each item**, under "Loop". In "Go through this
   list", type these three lines:

   ```
   Kitchen
   Garden
   Stairs
   ```
3. Close it. In the line "For each item", tap **Add a step**, and choose **Write or
   change text**.
4. In "What to do", type `Write one sentence about this part of a house: `. Then tap
   **item** in the data, under "Loop". Close it.
5. Tap the last **Add a step**, at the very bottom, and choose **Work with a list**, under
   "Formatter".
   - Tap into "List", and then tap **results**, under "Loop".
   - In "Take only this part of each item", type `text`.
   - Under "In the text, put between the items", choose **A new line**.
6. Close it. Tap **Add a step** at the very bottom, and choose **Wait for my OK**. Tap into
   "Text to show", and then tap **text**, under "Formatter". Close it.
7. Name it `Three sentences`, publish it, and run it.

**You should see:** three sentences that wait for your OK. Below, under "Loop", are the
three rounds: Kitchen, Garden and Stairs. Tap one to see what happened in it.

### Test 3. A wait

1. Open `Count my runs`. Tap the last **Add a step**, at the very bottom, and choose
   **Wait for some time**, under "Delay". Set it to `2` and **Minutes**. Close it.
2. Publish it, and run it.

   **You should see:** "Delayed", and when it goes on.
3. Close Lintel completely. Open it again after three minutes, and look under **History**.

**You should see:** "Done". Nobody had to stay on the page. When you do not want to wait,
choose **Go on now**.

### Test 4. A workflow that you can use in others

1. Make an empty workflow. This time, choose **When another workflow uses this one**.
2. Under "What it is given", choose **Add one**. In "Name", type `text`. In "Example",
   type `Our new library opens on Monday. #architecture`. Close it.
3. Tap **Add a step**, and choose **Change a text**, under "Formatter".
   - Tap into "Text", and then tap **text**, under "Another workflow".
   - Under "What to do", choose **Take out the hashtags**.
4. Choose **Test this step**.

   **You should see:** "It worked", and your example without the hashtag.
5. Close it, name it `My text rules`, and publish it.
6. Make another empty workflow that starts with **When I press Run now**. Tap **Add a
   step**, and choose **Use another workflow**.
   - Under "Workflow", choose **My text rules**.
   - A box "text" appears. Type `A house with a garden. #house`. Close it.
7. Name it `Try my rules`, publish it, and run it.

**You should see:** "Done". Open "Another workflow" below. "Data out" says "A house with a
garden."

### Test 5. A branch in your real workflow, as a draft

Posts with more than 3 pictures get a long text, all others a short one. You only prepare
it. Nothing changes until you publish it.

1. Open **Instagram to LinkedIn**. Tap the **+** between Instagram and AI text, and choose
   **Choose a branch**.
   - In "Name", type `Many pictures`.
   - Tap into "This", and then tap **pictures**, under "Instagram". Not one single
     picture, but the row that says how many there are.
   - Under "Test", choose **is more than**. In "Compare with", type `3`.
2. Choose **Test this step**.

   **You should see:** into which branch your last post would go, and why. Close it.
3. Tap **AI text**, choose **Move to another place**, and then **If "Many pictures"**.
4. In the same step, choose **Copy**. Close it.
5. Tap the second **AI text**, choose **Move to another place**, and then **Otherwise**. At
   the end of "What to do", type `Write at most two sentences.` Close it.
6. Tap **Approval**. In "Text to show" there is a label for the first AI text already. Tap
   behind it, and then tap **text** under the second "AI text".

   **You should see:** two labels next to each other. Only one of the two texts is written
   in each run, and the other one stays empty. So you always get the right one.
7. Close it. Choose **Publish** if you want to keep it, or **Throw away** if not.

**Check:** at the top it said "On" the whole time.

You can delete the four small workflows after the tests, under **Settings** in each.

## Good to know

- **Paths takes the first branch that fits.** After it, the workflow goes on with the main
  line at the bottom. If nothing fits, it takes "Otherwise", which can stay empty.
- **A "no" only ends the round that it belongs to.** If a Filter in a loop does not let an
  item through, or you say no to it, the loop goes on with the next item. Outside of a
  loop, it ends the run.
- **An error in a loop stops at that item.** After you put it right, **Try again** goes on
  exactly there. What was already done is not done again. You can also choose **Skip this
  one and go on with the next**.
- **For "LinkedIn two days after Instagram",** put the Delay right behind Approval, before
  "Get a post again". The addresses of Instagram's pictures only work for a while, so they
  have to be fresh when Buffer gets them.
- **What a workflow remembers** is under **Settings** in that workflow. You can delete it
  there. A test never changes it.
- **You can switch a workflow off during a wait.** What is already waiting still goes on.
  To end it, open the run and choose **Stop**.
- **A reusable workflow has no switch.** It runs when another one uses it. The other one
  waits for it, also if it waits for your OK.

The limits: 10 branches in one Paths, 100 rounds in one loop, 1,000 steps in one run,
366 days for one wait, and 5 workflows that use each other in a row. They keep one mistake
from using up the free amount for the day.

## If something goes wrong

| Lintel says | Do this |
| --- | --- |
| Put at least one step into it | Add a step in one of the smaller lines below Paths or Loop |
| A number next to "left out", in the data of a loop | The list was longer than "Most rounds" in the loop. Set it higher, up to 100 |
| Too many workflows call each other | One of them comes back to the one where it began. Take that step out |
| Nobody knows if it arrived | Look in the other app first. Then choose what is true, and it goes on from there |
| It waits although the time is over | Lintel looks once a minute. Reload the page after a minute |

## What has already been tested

| The brief says it works when | How it was tested |
| --- | --- |
| Nothing is done twice when the server stops | The server was really killed, six times in different places. In the middle of a loop with three items, there were three posts at the end. Not two, and not four |
| It goes on from the last saved step | Same test. It stayed in the same round and the same branch |
| A wait does not need a running program | The time is saved in the database. Automatic tests, and by clicking |
| A run keeps the version that it started with | Automatic test, also when the workflow is changed during a wait |
| A workflow can not start itself without end | Automatic test, also with two that use each other |
| A connector can be added without touching the engine | Automatic test. The six new steps are ordinary connectors |
| Your workflows, history and waiting posts survive the update | The version that you use now was really started, a post waited for its tap, and then it was updated to this one. The post was approved after that and went out once |

There are 400 automatic tests, and all of them pass. Every test above was also done exactly
as written, on both screen sizes, with stand-ins for Instagram, Buffer and the AI.

**Not tested yet:** this version on Cloudflare itself, and a wait of several days.

## What can still go wrong

1. **A loop can use a lot of the free amount.** Each step that asks another app counts,
   and the free plan allows about 3,300 of them a day. 100 rounds with an AI text can use
   up the free AI for the day. Begin with short lists.
2. **A loop that really sends, really sends each time.** Put **Wait for my OK** before it
   as long as you are not sure.
3. **A picture can be too old after a wait.** See "LinkedIn two days after Instagram"
   above.
4. **A post that you delete on Instagram during a wait** can not be fetched any more. The
   run then stops with an error, and nothing is posted.
5. **You are still not told outside Lintel that something waits.** That comes in Phase 6.
