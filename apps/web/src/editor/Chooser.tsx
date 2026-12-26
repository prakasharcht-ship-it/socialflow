import type { ConnectorInfo } from '#shared'

interface Props<Part> {
  connectors: ConnectorInfo[]
  parts: (connector: ConnectorInfo) => Part[]
  onPick: (connector: ConnectorInfo, part: Part) => void
}

/** Every app with what it can do. A new connector appears here by itself. */
export function Chooser<Part extends { key: string; name: string; description: string }>({ connectors, parts, onPick }: Props<Part>) {
  const shown = connectors.filter((connector) => parts(connector).length > 0).toSorted((a, b) => a.name.localeCompare(b.name))
  // As long as every app can do only one thing, that says more than the name of the app.
  const byApp = shown.some((connector) => parts(connector).length > 1)
  return (
    <ul className="choices apps">
      {shown.map((connector) => {
        const list = parts(connector)
        const icon = (
          <span className="icon" aria-hidden="true">
            {connector.icon}
          </span>
        )
        if (list.length > 1) {
          return (
            <li key={connector.key} className="choice many">
              {icon}
              <b>{connector.name}</b>
              <span className="help">{connector.description}</span>
              <ul>
                {list.map((part) => (
                  <li key={part.key}>
                    <button onClick={() => onPick(connector, part)}>{part.name}</button>
                  </li>
                ))}
              </ul>
            </li>
          )
        }
        const [only] = list
        return (
          <li key={connector.key}>
            <button className="choice" onClick={() => onPick(connector, only!)}>
              {icon}
              <b>{byApp ? connector.name : only!.name}</b>
              <span className="choice-what">{byApp ? only!.name : connector.name}</span>
              <span className="help">{only!.description}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
