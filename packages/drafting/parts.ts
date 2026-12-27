import type { Action, Connector, Trigger } from '#connector-kit'

/** A way to start, or a thing that a step can do. */
export interface Part<P extends Trigger | Action = Trigger | Action> {
  /** Its name for the AI: the key of the app, a dot, and its own key. */
  id: string
  app: Connector
  key: string
  part: P
}

export interface Offer {
  starts: Part<Trigger>[]
  steps: Part<Action>[]
}

/** What the AI answers if nothing in the list can start it. */
export const NONE = 'none'

/** Everything that a workflow for this wish can be made of. */
export function offerFor(connectors: Connector[], wish: string): Offer {
  const apps = connectors.filter(({ onlyIfSaid }) => !onlyIfSaid || onlyIfSaid.test(wish))
  return {
    starts: apps.flatMap((app) => Object.entries(app.triggers).map(([key, part]) => ({ id: `${app.key}.${key}`, app, key, part }))),
    steps: apps.flatMap((app) => {
      // Lintel puts these in by itself, exactly where they are needed.
      const again = [...Object.values(app.triggers), ...Object.values(app.actions)].map((part) => part.fades?.again)
      return Object.entries(app.actions).flatMap(([key, part]) => (again.includes(key) ? [] : [{ id: `${app.key}.${key}`, app, key, part }]))
    }),
  }
}

/** Apps that people often ask for. */
const WELL_KNOWN = [
  ...['Airtable', 'Asana', 'Behance', 'Canva', 'Discord', 'Dropbox', 'Facebook', 'Google Calendar', 'Google Docs', 'Google Drive', 'HubSpot', 'Mailchimp', 'Microsoft Teams', 'Notion', 'OneDrive'],
  ...['Outlook', 'PayPal', 'Pinterest', 'Reddit', 'Shopify', 'Slack', 'Snapchat', 'Spotify', 'Stripe', 'Telegram', 'TikTok', 'Trello', 'WhatsApp', 'YouTube', 'Zoom'],
]

/** Apps that the wish names and Lintel does not have. This does not depend on what the AI says about them. */
export function unknownApps(connectors: Connector[], wish: string): string[] {
  const known = connectors.flatMap(namesOf).map((name) => name.toLowerCase())
  return namedIn(wish, WELL_KNOWN).filter((name) => !known.includes(name.toLowerCase()))
}

/** Apps that the wish names and Lintel has, but the draft does not use them. `about` is all that stands in its boxes, where such a word can also be, as in a column "Email". */
export function unusedApps(connectors: Connector[], wish: string, used: string[], about: string): string[] {
  const handled = connectors.filter(({ key }) => used.includes(key)).flatMap(namesOf).map((name) => name.toLowerCase())
  return connectors
    .filter(({ key }) => !used.includes(key))
    .flatMap((app) => namedIn(wish, namesOf(app)).find((name) => !handled.includes(name.toLowerCase()) && namedIn(about, [name]).length === 0) ?? [])
}

/** What people call this app, and what it reaches. */
export const namesOf = ({ name, reaches = [] }: Connector): string[] => [name, ...reaches]

export function namedIn(text: string, names: string[]): string[] {
  const words = inWords(text)
  return names.filter((name) => words.includes(inWords(name)))
}

/** Only the words, without capital letters and signs. The only place for this pattern, because it takes a computer long to get it ready. */
export const plainWords = (text: string): string => text.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()

/** With a space around each word, so that only whole ones are found. */
const inWords = (text: string): string => ` ${plainWords(text)} `
