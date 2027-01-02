import type { ConnectorInfo, StepDefinition, WorkflowDefinition } from '#shared'

/** One way to start, or one thing to do. */
export interface Part {
  app: ConnectorInfo
  /** Such as `telegram.newMessage`. */
  key: string
  name: string
}

/** Small workflow of two apps. The text that the AI wrote, or that you said yes to, is already in the right box. */
export function definitionOf(from: Part, to: Part, { withAi, withOk }: { withAi: boolean; withOk: boolean }): WorkflowDefinition {
  const [trigger, action] = [from.key.split('.')[1]!, to.key.split('.')[1]!]
  const isCheck = from.app.triggers.find((one) => one.key === trigger)!.kind === 'check'
  const steps: StepDefinition[] = []
  const add = (step: Omit<StepDefinition, 'key'>) => steps.push({ key: `step${steps.length + 1}`, ...step })
  const before = () => (steps.length > 0 ? `{{${steps.at(-1)!.key}.text}}` : '')
  if (withAi) add({ connector: 'ai-text', action: 'write', input: { task: '', text: '', answers: [{ name: 'text', what: 'The finished text' }] } })
  if (withOk) add({ connector: 'approval', action: 'ask', input: { text: before(), pictures: '' } })
  const box = to.app.actions.find((one) => one.key === action)!.fields.find((field) => field.type === 'longText')
  add({ connector: to.app.key, action, input: box && before() !== '' ? { [box.key]: before() } : {} })
  return { trigger: { connector: from.app.key, trigger, ...(isCheck ? { every: 15 } : {}), input: {} }, steps }
}

/** What an account with an invitation can use. The page about the cost says it, and a test compares it with what the engine allows. */
export const PART_OF_EACH = { actions: 300, switchedOn: 5 }
