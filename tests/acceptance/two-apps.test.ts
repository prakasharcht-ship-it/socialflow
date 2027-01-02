import { beforeAll, describe, expect, it } from 'vitest'
import { SHARE } from '#engine'
import type { ConnectorInfo } from '#shared'
import { api } from '../../apps/api/api.ts'
import { checkDefinition } from '../../apps/api/workflows.ts'
import { TEMPLATES, templatesWith } from '../../apps/web/src/templates.ts'
import { definitionOf, PART_OF_EACH, type Part } from '../../apps/web/src/twoApps.ts'
import { World } from '../helpers.ts'

let world: World
let connectors: ConnectorInfo[]
beforeAll(async () => {
  world = await World.create()
  connectors = await (await api.request('/api/connectors')).json()
})

const partsOf = (app: ConnectorInfo, list: { key: string; name: string }[]): Part[] => list.map(({ key, name }) => ({ app, key: `${app.key}.${key}`, name }))

describe('Two apps together', () => {
  it('every choice becomes a workflow in which only your own things are missing', async () => {
    const apps = connectors.filter(({ facts }) => facts !== null)
    const starts = [...apps, ...connectors.filter(({ key }) => ['schedule', 'webhook', 'manual'].includes(key))].flatMap((app) => partsOf(app, app.triggers))
    const ends = apps.flatMap((app) => partsOf(app, app.actions))
    expect(starts.length).toBeGreaterThan(6)
    expect(ends.length).toBeGreaterThan(12)
    const words = new Set<string>()
    for (const choice of [{ withAi: false, withOk: false }, { withAi: true, withOk: true }, { withAi: false, withOk: true }]) {
      const pairs = [...starts.map((from) => [from, ends[0]!] as const), ...ends.map((to) => [starts[0]!, to] as const)]
      for (const [from, to] of pairs) for (const { text } of await checkDefinition(world.deps, 'owner', null, definitionOf(from, to, choice))) words.add(text)
    }
    // Nothing may point to data that is not there, or to a part that does not exist.
    for (const text of words) expect(text).not.toMatch(/\{\{|does not exist|no longer|not know|comes later/i)
    expect([...words].join('\n')).toContain('is empty')
  })

  it('the text goes from the AI over your OK into the box of the app', () => {
    const at = (app: string, kind: 'triggers' | 'actions', key: string) => {
      const info = connectors.find((one) => one.key === app)!
      return partsOf(info, info[kind]).find((part) => part.key === `${app}.${key}`)!
    }
    const { trigger, steps } = definitionOf(at('google-sheets', 'triggers', 'newRow'), at('slack', 'actions', 'send'), { withAi: true, withOk: true })
    expect(trigger).toEqual({ connector: 'google-sheets', trigger: 'newRow', every: 15, input: {} })
    expect(steps.map(({ key, connector, input }) => [key, connector, input['text']])).toEqual([['step1', 'ai-text', ''], ['step2', 'approval', '{{step1.text}}'], ['step3', 'slack', '{{step2.text}}']])
  })

  it('every app that has a page is really there, and has its templates', () => {
    for (const app of connectors.filter(({ facts }) => facts !== null)) expect(['social', 'messages', 'lists', 'web']).toContain(app.facts!.kind)
    expect(templatesWith('telegram').length).toBeGreaterThan(2)
    expect(templatesWith('instagram', 'telegram').map(({ key }) => key)).toEqual(['post-in-telegram'])
    expect(templatesWith()).toHaveLength(TEMPLATES.length)
  })

  it('the page about the cost says what an account really has', () => {
    expect(PART_OF_EACH).toEqual({ actions: SHARE.actions, switchedOn: SHARE.switchedOn })
  })
})
