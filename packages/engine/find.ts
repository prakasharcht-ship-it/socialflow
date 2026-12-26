import type { Action, Connector, SignIn, Trigger } from '#connector-kit'

export function findAction(connectors: Connector[], connector: string, action: string): Action | undefined {
  const found = connectors.find((c) => c.key === connector)
  return found && Object.hasOwn(found.actions, action) ? found.actions[action] : undefined
}

export function findTrigger(connectors: Connector[], connector: string, trigger: string): Trigger | undefined {
  const found = connectors.find((c) => c.key === connector)
  return found && Object.hasOwn(found.triggers, trigger) ? found.triggers[trigger] : undefined
}

export function findSignIn(connectors: Connector[], connector: string, signIn: string): SignIn | undefined {
  const ways = connectors.find((c) => c.key === connector)?.signIns
  return ways && Object.hasOwn(ways, signIn) ? ways[signIn] : undefined
}
