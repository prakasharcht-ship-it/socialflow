# Phase 4: build your own workflows

You need about 25 minutes for the tests. It still costs nothing, and you need no new
account. Your Instagram to LinkedIn workflow keeps running the whole time.

**Never paste a key, token or password in a chat.** Type them only in Lintel, in the
boxes that show dots.

## What is new

- **You see the whole workflow as a drawing.** Tap a part to change it. Below the
  drawing you add, copy, move and delete steps.
- **Drafts.** Every change is saved right away as a draft. What runs stays as it is until
  you press **Publish**.
- **Tap to insert data.** Next to the boxes is a list of what earlier steps found, with
  real values from your own posts. Tap one to put it into the box.
- **Test one step.** Try a single step without starting the workflow. Lintel warns you
  first if the test would really send or post something.
- **Versions.** Every published version is kept. You can go back to an old one.
- **Folders** on the first page, and an on/off switch in every workflow.

## Part A. Get the new version

1. In Cloudflare, open **Workers & Pages > lintel**, and look at the newest build.
2. Wait until it is green.
3. Open Lintel, on the same address as before, and reload the page.

**Check:** every workflow in the list now shows its apps as a small beam. Open
**Instagram to LinkedIn**. It still says "On", and tells you when it looks again.

If the build is red, copy the last 20 lines of its log and send them to me. The log
does not contain your keys. Your old version keeps running until a build is green.

## Part B. Try it

On a phone, the part that you open covers the screen, and **Done** closes it. On a
computer it opens below the drawing, and the button is called **Close**.

### Test 1. Change your real workflow without risk

1. Open **Instagram to LinkedIn**, and tap **AI text** in the drawing.
2. At the end of "What to do", type `End with a question.`
3. Choose **Test this step**, and wait a few seconds.

   **You should see:** "It worked", with a new text for your last post. It ends with a
   question. Nothing was posted.
4. Close the part.

   **You should see:** a bar at the bottom. It says "Saved as a draft", and which version
   keeps running.
5. Choose **Throw away**. If you like the new text better, choose **Publish** instead.

**Check:** at the top it said "On" the whole time.

### Test 2. The warning before something real

1. In the same workflow, tap **Buffer**, the last step.
2. Choose **Test this step**.

   **You should see:** "This is not a rehearsal", and what would really happen.
3. Choose **Cancel**.

**You should see:** nothing new in Buffer. With **Yes, do it** it would really create the
post.

### Test 3. Build a workflow yourself

It gives you an idea for a post every Monday morning, and waits for your OK.

1. On the first page, choose **New workflow**, then **An empty workflow**.
2. Under "What starts it?", choose **At a set time**.
3. Under "How often", choose **Every week**. Check that it says Monday and 09:00.

   **You should see:** the next times that it will run.
4. Close the part. In the drawing, tap **Add a step**, and choose **Write or change
   text**.
5. In "What to do", paste:

   ```
   Give me one idea for my next Instagram post. Say in two sentences what to photograph and what to write.
   ```

   Leave "Text to work with" empty. The AI needs no other text for this.
6. Choose **Test this step**.

   **You should see:** "It worked", and an idea.
7. Close the part, tap **Add a step** again, and choose **Wait for my OK**.
8. Tap into the box "Text to show". On a computer, tap **text** in the list on the right,
   under "AI text". On a phone, choose **Insert data** above the box first.

   **You should see:** a small label in the box that says where the text comes from.
9. Close the part. Tap the name "New workflow" at the top, and type `Idea for Monday`.
10. Choose **Publish**, and then **Switch it on**.
11. Choose **Run now**, and then **Start it now**.

**You should see:** "This waits for your OK", with an idea. Choose **Approve**, and it
says "Done". The next one comes on Monday.

### Test 4. Go back to an old version

1. Open **Workflows**, then `Idea for Monday`, and tap **AI text**. Change something in
   "What to do", close the part, and choose **Publish**. That is version 2.
2. Choose **Versions**. Next to "Version 1", choose **Open as draft**.
3. Tap **AI text**. Your first text is back.
4. Close the part, and choose **Publish**.

**You should see:** "Version 3 is published". Nothing is ever lost: version 2 is still in
the list.

### Test 5. A folder

1. In the same workflow, choose **Settings**. Under "Folder", choose **New folder…**
2. Give it a name, and choose **Make the folder**.
3. Go back to **All workflows**.

**You should see:** your workflow in its folder. A folder only sorts the page. It changes
nothing about what runs.

When you do not want `Idea for Monday` any more, turn its switch off, or delete it under
**Settings**.

## Good to know

- **To put a step in between,** tap the **+** between two parts of the drawing. To copy,
  move or delete a step, tap it and use the buttons under its name. After deleting, you
  can choose **Undo**.
- **Where the example data comes from** is written above it: from your last run, from
  your test, or made up. For a real example, tap the first part of the drawing and choose
  **Look now**. That only looks and starts nothing.
- **Made-up data is never really sent.** If a step would post it, Lintel stops the test
  and tells you which earlier step to test first.
- **Run now uses the published version,** not your draft, and does every step for real.
- **A test is not a run.** It does not appear in History.
- **Each test of the AI uses a little of the free amount for the day.** How much is used
  is at the bottom of the tab **Connections**.
- **A run that is already under way** or waits for your tap keeps the version that it
  started with, also when you publish a new one.
- **For your own web address:** tap **Webhook** and choose **Catch an example**. The next
  thing that you send there within 10 minutes becomes the example.

## If something goes wrong

| Lintel says | Do this |
| --- | --- |
| Something is still missing | Choose **Show what is missing**. It opens the part and says what to fill in |
| … is not available here | The step uses data from a step that comes after it. Move the step, or pick other data |
| This workflow was changed somewhere else | It is open in two tabs. Choose **Reload**, and go on in one of them |
| Nobody knows if it arrived | Look in the other app first. Test again only if nothing arrived |
| The chosen account no longer exists | Open the step and choose another account |

## What has already been tested

| The brief says it works when | How it was tested |
| --- | --- |
| Editing a draft does not change the live workflow | Automatic test, and by clicking through it on a phone and a computer screen |
| You are warned before a test that really sends or posts | Automatic test, also with a double tap and with a lost answer. One yes is never used twice |
| Every published version is kept, and an old one can come back | Automatic test, and by clicking |
| Two open tabs can not overwrite each other | Automatic test, and with two real tabs |
| A connector can be added without touching the engine | Automatic test |
| Your workflows, history and waiting posts survive the update | The version of Phase 3 was really started, a post waited for its tap, and then it was updated to this one. The post was approved after that and went out once |

Every test above was also done exactly as written, on both screen sizes, with stand-ins
for Instagram, Buffer and the AI.

**Not tested yet:** this version on Cloudflare itself, and the new test button with the
real Instagram, Buffer and AI. Tests 1 to 3 do that.

## What can still go wrong

1. **A test with "Yes, do it" is real.** If "When" says "Right away", the post is public a
   moment later. For a try, choose **Only save it as a draft in Buffer** first.
2. **Old examples.** The list shows the values of the last run or test. If an app changes
   its answers, test the step again.
3. **Publishing another start begins anew.** If you change which account or list a
   workflow looks at, everything that is already there counts as old.
4. **Branches, waiting times and loops do not exist yet.** A workflow is one straight line
   of steps for now. The rest comes in Phase 5.
5. **You are still not told outside Lintel that something waits.** That comes in Phase 6.
6. **More processing on Cloudflare.** The free plan allows 10 ms for each piece of work.
   The new pages ask the database simple questions, so it should fit, but only Cloudflare
   can tell. Look at **Workers & Pages > lintel > Metrics**, at CPU time.
