import type { Action, Connector, Trigger } from '#connector-kit'

export function findAction(connectors: Connector[], connector: string, action: string): Action | undefined {
  const found = connectors.find((c) => c.key === connector)
  return found && Object.hasOwn(found.actions, action) ? found.actions[action] : undefined
}

export function findTrigger(connectors: Connector[], connector: string, trigger: string): Trigger | undefined {
  const found = connectors.find((c) => c.key === connector)
  return found && Object.hasOwn(found.triggers, trigger) ? found.triggers[trigger] : undefined
}
