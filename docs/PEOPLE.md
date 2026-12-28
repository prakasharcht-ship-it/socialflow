# Accounts for other people

You can invite people into your Lintel. Each of them gets an account of their own, with
their own workflows, connections, history, settings and AI apps. They can not see yours,
and not each other's.

## Invite somebody

1. Open **Settings**, then **Invite and manage people**.
2. Write their name and choose **Make a link**.
3. Send them the link yourself, for example by WhatsApp or email.

The link works once and for 7 days. They open it, choose **Open my account**, and save the
sign-in code that they see. Lintel shows this code only once, and you never see it.
You get an alert when they have joined.

To try it yourself first, open the link in a private window. Otherwise you change from your
own account to the new one in that browser.

## What they need

Their own accounts at the apps they want to use. They connect them under **Connections**,
with the same guides that you had. An easy start is a free Buffer account with an API key.
Nobody can use a connection of somebody else.

## What everybody shares

Lintel runs on the free plan of your Cloudflare account. So everybody you invite has a part:

| | For each person | All invited people together |
| --- | --- | --- |
| Actions in a month | 300, and you can change it | |
| Workflows that are switched on | 5 | |
| AI in a day | about 20 texts | 60% of what is free |
| Steps in a day | 600 | 60% of what is free |

At least 40% of the AI and the steps is always yours, and your workflows go first. If somebody
used up their part, their workflows wait and go on by themselves. Nothing costs money by itself.
There is room for 10 people.

## Later

Under **Settings**, then **Invite and manage people**, then **Change** at a name:

- **They lost their code** makes a new link. The old code works until they use the link.
- **Pause** signs them out, and nothing of theirs runs. **Let them go on** ends the pause.
  Posts from the time of the pause are not sent afterwards.
- **Remove** deletes everything of theirs, at once and for good. What they have already posted
  in other apps stays there.

People can also make a new code or delete their account themselves, in their own settings.

## What you can see, and what they should know

You see their names, when they were last here, how many workflows are on and how many actions
they used. Lintel does not show you their workflows. But it runs in your Cloudflare account, so
you could technically read what is stored. The invitation and the privacy page say so openly.
Invite only people who trust you, and treat their data as you want yours to be treated.

## What this is not yet

- Nobody can sign up without a link from you.
- Everybody needs apps or keys of their own at Meta, LinkedIn, Google and so on. For one shared
  app, these companies first want to check your business.
- The free plan is made for a few people, not for hundreds.

## For the technically curious

A link and a code are random (256 and 160 bits). The database holds only their fingerprints.
The secret of the link stands after the `#`, so it is in no log. Every query is tied to the
owner of the data. One test goes through every address of Lintel as a second person who
knows all the ids of the first one. Each answer has to be the same as for an id that does not
exist, and nothing of the first person may change.
