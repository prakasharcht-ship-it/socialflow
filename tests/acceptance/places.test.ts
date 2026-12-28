import { describe, expect, it } from 'vitest'
import { EACH, OTHERWISE, type Branch, type StepDefinition } from '#shared'
import { copyOf, linesFor, linesOf, lostIn, moveTo, partOf, putAt, readPart, siblings, tidy, without, withoutAsking } from '../../apps/web/src/editor/places.ts'

const branches = (step: StepDefinition): Branch[] =>
  step.connector === 'loop'
    ? [{ key: EACH, name: 'For each item' }]
    : step.connector === 'paths'
      ? [...((step.input['branches'] ?? []) as string[]).map((key) => ({ key, name: key.toUpperCase() })), { key: OTHERWISE, name: 'Otherwise' }]
      : []
const step = (key: string, connector = 'http-request', input: StepDefinition['input'] = {}, inside?: [string, string]): StepDefinition => ({
  key,
  connector,
  action: 'x',
  input,
  ...(inside ? { inside: { step: inside[0], branch: inside[1] } } : {}),
})
const keys = (steps: StepDefinition[]) => steps.map((s) => s.key).join(' ')

/** 1, then branches: a (2 in it, and a loop with 1 step), otherwise (1), then one more at the end. */
const STEPS = [
  step('step1'),
  step('step2', 'paths', { branches: ['a', 'b'] }),
  step('step3', 'http-request', { text: '{{step1.x}}' }, ['step2', 'a']),
  step('step4', 'loop', { list: '{{step3.list}}' }, ['step2', 'a']),
  step('step5', 'http-request', { text: '{{step4.item}} {{ step1.x }} {{trigger.y}}' }, ['step4', EACH]),
  step('step6', 'http-request', {}, ['step2', OTHERWISE]),
  step('step7'),
]

describe('Where a step goes in the editor', () => {
  it('has a name for every place, and knows it again', () => {
    for (const place of [
      { inside: undefined, before: null },
      { inside: undefined, before: 'step7' },
      { inside: { step: 'step2', branch: 'b' }, before: null },
      { inside: { step: 'step4', branch: EACH }, before: 'step5' },
    ])
      expect(readPart(partOf(place), STEPS)).toEqual(place)
    expect(readPart('step3', STEPS)).toBeNull()
    expect(readPart('add-before-step99', STEPS)).toBeNull()
  })

  it('puts a new step where you tapped, in reading order', () => {
    expect(keys(putAt(STEPS, { inside: undefined, before: null }, [step('new')], branches))).toBe('step1 step2 step3 step4 step5 step6 step7 new')
    expect(keys(putAt(STEPS, { inside: { step: 'step2', branch: 'a' }, before: null }, [step('new')], branches))).toBe('step1 step2 step3 step4 step5 new step6 step7')
    expect(keys(putAt(STEPS, { inside: { step: 'step2', branch: 'b' }, before: null }, [step('new')], branches))).toBe('step1 step2 step3 step4 step5 new step6 step7')
    const inLoop = putAt(STEPS, { inside: { step: 'step4', branch: EACH }, before: 'step5' }, [step('new')], branches)
    expect(keys(inLoop)).toBe('step1 step2 step3 step4 new step5 step6 step7')
    expect(inLoop[4]!.inside).toEqual({ step: 'step4', branch: EACH })
  })

  it('moves a step with everything in it, but never into itself', () => {
    const moved = moveTo(STEPS, 'step4', { inside: undefined, before: null }, branches)
    expect(keys(moved)).toBe('step1 step2 step3 step6 step7 step4 step5')
    expect(moved.find((s) => s.key === 'step4')!.inside).toBeUndefined()
    expect(moved.find((s) => s.key === 'step5')!.inside).toEqual({ step: 'step4', branch: EACH })
    const names = linesFor(STEPS, STEPS[1]!, branches).map((line) => line.name)
    expect(names).toEqual([])
    expect(linesFor(STEPS, STEPS[3]!, branches).map((line) => line.name)).toEqual(['The main line', 'If “B”', 'Otherwise'])
  })

  it('deletes and copies a step with everything in it', () => {
    expect(keys(without(STEPS, 'step2'))).toBe('step1 step7')
    let last = 7
    const copies = copyOf(STEPS, 'step4', () => `step${++last}`)
    expect(keys(copies)).toBe('step8 step9')
    expect(copies[1]!.inside).toEqual({ step: 'step8', branch: EACH })
    // Inside the copy, the data comes from the copy. Everything else stays as it was.
    expect(copies[1]!.input).toEqual({ text: '{{step8.item}} {{ step1.x }} {{trigger.y}}' })
    expect(copies[0]!.input).toEqual({ list: '{{step3.list}}' })
  })

  it('knows which steps lose their place when a branch goes away', () => {
    const changed = STEPS.map((s) => (s.key === 'step2' ? { ...s, input: { branches: ['b'] } } : s))
    expect(keys(lostIn(changed, branches))).toBe('step3 step4 step5')
    expect(lostIn(STEPS, branches)).toEqual([])
    expect(keys(tidy([STEPS[6]!, STEPS[4]!, STEPS[1]!, STEPS[5]!, STEPS[3]!, STEPS[2]!, STEPS[0]!], branches))).toBe('step7 step2 step4 step5 step3 step6 step1')
  })

  it('names every line, and the neighbours of a step', () => {
    expect(linesOf(STEPS, branches).map(({ mark, name }) => `${mark ?? '-'} ${name}`)).toEqual(['- The main line', '2 If “A”', '2 If “B”', '2 Otherwise', '4 For each item'])
    expect(keys(siblings(STEPS, STEPS[2]!))).toBe('step3 step4')
    expect(keys(siblings(STEPS, STEPS[0]!))).toBe('step1 step2 step7')
  })
})

describe('Deleting a step that asks you', () => {
  it('lets the next steps have what it would have shown', () => {
    const ask = step('step2', 'approval', { text: 'New: {{step1.text}}\n“{{trigger.title}}”', pictures: '{{trigger.pictures}}', video: '{{trigger.video}}' })
    const steps = [step('step1'), ask, step('step3', 'buffer', { text: '{{step2.text}} #new', pictures: '{{ step2.pictures }}', video: '{{step2.video}}', cells: { Text: '{{step2.text}}' } }), step('step4', 'gmail', { text: '{{step2.approved}} {{step22.text}}' })]
    const left = withoutAsking(steps, ask, { text: 'text', pictures: 'pictures', video: 'video', most: 'most' })
    expect(keys(left)).toBe('step1 step3 step4')
    expect(left[1]!.input).toEqual({ text: 'New: {{step1.text}}\n“{{trigger.title}}” #new', pictures: '{{trigger.pictures}}', video: '{{trigger.video}}', cells: { Text: 'New: {{step1.text}}\n“{{trigger.title}}”' } })
    expect(left[2]!.input).toEqual({ text: '{{step2.approved}} {{step22.text}}' })
  })
})
