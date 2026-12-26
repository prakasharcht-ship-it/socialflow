import type { ConnectorInfo } from '#shared'

interface Props<Part> {
  connectors: ConnectorInfo[]
  parts: (connector: ConnectorInfo) => Part[]
  onPick: (connector: ConnectorInfo, part: Part) => void
}

/** Every app with what it can do. A new connector appears here by itself. */
export function Chooser<Part extends { key: string; name: string; description: string }>({ connectors, parts, onPick }: Props<Part>) {
  return (
    <ul className="choices">
      {connectors.flatMap((connector) =>
        parts(connector).map((part) => (
          <li key={`${connector.key}/${part.key}`}>
            <button className="choice" onClick={() => onPick(connector, part)}>
              <span className="icon" aria-hidden="true">
                {connector.icon}
              </span>
              <b>{part.name}</b>
              <span className="choice-app">{connector.name}</span>
              <span className="help">{part.description}</span>
            </button>
          </li>
        )),
      )}
    </ul>
  )
}
