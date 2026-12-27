# The check after Phase 7

All seven phases were finished. Then Lintel was checked from top to bottom, first the part
that you do not see, then every screen on a phone, a tablet and a computer. This page says
what was found, what is new for you, and how to try it.

You do not have to set up anything. The update comes by itself.

## What is new for you

| Where | What |
| --- | --- |
| **Settings > Sign-ins and changes** | A list of who signed in, on which device, and what was changed. If a sign-in was not you, you see it here |
| **Settings > Sign out on every device** | For a lost phone. Every phone and computer needs the sign-in code again. Your workflows and connections stay as they are |
| **The first page, under "Needs you"** | It says so if Lintel's clock stopped, so that a silent stop does not go unnoticed for days |
| **Web addresses of your workflows** | If more than 100 requests come within 5 minutes, the rest waits for you. Two apps that answer each other forever can no longer use up your free amounts |
| **Failed runs** | They show the sentence of the app, such as "Not found", and no longer computer signs |
| **Browser tabs** | Each one has the name of its screen |

## What was repaired without you seeing it

- **A tap counts once.** If the internet was gone at the moment you tapped **Start it now**,
  a second tap could start a second run. Now Lintel knows that it is the same tap.
- **Keys stay with their app.** If an app sends Lintel on to another website, only four
  harmless lines go along. Before, only the known key lines were taken out.
- **Without internet, screens try again by themselves.** Before, some stayed on "Opening"
  until you loaded the page again.
- **Small buttons are easier to hit.** The switch, the plus signs and the links at the top
  now react in an area of at least 44 by 44 points, as phone makers advise.
- **Keyboard and screen readers** start at the top of each new screen, and reach the row of
  pictures in an approval.
- **Old addresses** lead to a page that says what happened and where to go next.

## Try it

**Test 1: the list.** Open **Settings** and go to **Sign-ins and changes**. You should see
what you did last. The names of devices appear from your next sign-in on.

**Test 2: sign out everywhere.** Do this only if you have your sign-in code at hand.

1. Open Lintel on your phone and on your computer.
2. On the computer, go to **Settings**, tap **Sign out on every device** and confirm.
3. Both should ask for the sign-in code. The phone does so as soon as you tap something.
4. Sign in again on both, and switch alerts on again under **Settings > Alerts**.

## What was left as it is

- **No limit for guessing the sign-in code.** Lintel only accepts codes of 32 signs or more.
  Nobody can guess a random code of that length, however often they try.
- **No dark colours.** Nothing is broken without them. They can be added if you want them.

## What has been tested

| It works when | How it was tested |
| --- | --- |
| Signing out everywhere ends every sign-in | Automatic test, and by hand with two browsers |
| A lost answer does not start a second run | Automatic test, and by hand with the internet cut at that moment |
| A flood of requests is stopped, and nothing is lost | Automatic test, and by hand |
| A stopped clock is told | Automatic test |
| Your workflows, history, waiting posts and your sign-in survive the update | The version that you used before was really started, a post waited for its tap, and then it was updated to this one |
| Every screen can be used by everybody | An automatic scan of 19 screens on a phone and a computer, and by hand with only the keyboard |
| It is quick on a slow phone | Measured with a slow mobile connection: 2 seconds for the first visit, 1 second after that |

There are 534 automatic tests, and all of them pass.

## What can still go wrong

1. **Signing out everywhere also stops the alerts** until you switch them on again on each
   device. If you forget it, Lintel waits for your tap and you do not notice.
2. **More than 100 real requests in 5 minutes wait too.** Lintel cannot know whether they are
   a mistake. It asks you, and you tap **Start them all**.
3. **If all of Cloudflare stops, Lintel cannot tell you.** The note about the clock appears
   when you open Lintel, not on your phone.
4. **A real screen reader was not used.** The scan and the keyboard test find most problems,
   but not all.
