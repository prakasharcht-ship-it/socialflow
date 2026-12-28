import { useId, useState, type ReactNode } from 'react'
import { CopyBox } from '../parts.tsx'

interface AppToConnect {
  name: string
  /** What you copy. Made with the address of this Lintel. */
  copy?: { label: string; button: string; text: (address: string) => string }
  steps: ReactNode[]
  note?: string
}

const site = (href: string, words: string) => (
  <a href={href} target="_blank" rel="noopener">
    {words}
  </a>
)

const LINE = { label: 'The line for your terminal', button: 'Copy line' }
const IN_TERMINAL = 'Open the terminal where you use it, paste the line, and press Enter.'
const ALLOW = 'Lintel opens in your browser and asks you. Choose “Allow”.'

const APPS: Record<string, AppToConnect> = {
  claude: {
    name: 'Claude',
    steps: [
      'Copy the address above.',
      <>Open {site('https://claude.ai/customize/connectors', 'the connectors of Claude')} in your browser. Choose “Add”, then “Add custom connector”.</>,
      'Paste the address, go on to the end, and connect it.',
      'Lintel opens and asks you. Choose “Allow”.',
    ],
  },
  claudeCode: {
    name: 'Claude Code',
    copy: { ...LINE, text: (address) => `claude mcp add --transport http --scope user lintel ${address}; claude mcp login lintel` },
    steps: ['Copy the line above.', IN_TERMINAL, ALLOW],
  },
  codex: {
    name: 'Codex from ChatGPT',
    copy: { ...LINE, text: (address) => `codex mcp add lintel --url ${address}` },
    steps: ['Copy the line above.', IN_TERMINAL, ALLOW],
  },
  openCode: {
    name: 'OpenCode',
    copy: { ...LINE, text: (address) => `opencode mcp add lintel --url ${address}; opencode mcp auth lintel` },
    steps: ['Copy the line above.', IN_TERMINAL, ALLOW],
  },
  gemini: {
    name: 'Gemini CLI',
    copy: { ...LINE, text: (address) => `gemini mcp add --scope user --transport http lintel ${address}` },
    steps: ['Copy the line above.', IN_TERMINAL, 'Start Gemini, write /mcp auth lintel, and press Enter.', ALLOW],
  },
  chatGpt: {
    name: 'ChatGPT on the web',
    steps: [
      'Copy the address above.',
      <>Open {site('https://chatgpt.com', 'ChatGPT')} in your browser, then its settings. Look for the apps or connectors, and switch on the developer mode there.</>,
      'Create a new app, paste the address, and choose OAuth as the sign-in.',
      'Lintel opens and asks you. Choose “Allow”.',
    ],
    note: 'ChatGPT has this only in some plans. If you do not find it, use Codex.',
  },
  editor: {
    name: 'Cursor or VS Code',
    copy: { label: 'What goes into the settings file', button: 'Copy text', text: (address) => `{ "mcpServers": { "lintel": { "url": "${address}" } } }` },
    steps: [
      'In Cursor, open the settings and look for MCP. Choose to add a new server, paste the text above into the file that opens, and save it.',
      'In VS Code, press Ctrl, Shift and P, and write “MCP: Add Server”. Choose HTTP, and enter only the address that stands in the text above.',
      'Choose to connect or to sign in. Lintel opens and asks you. Choose “Allow”.',
    ],
  },
  other: {
    name: 'Another app or agent',
    steps: ['If it asks for the address of an MCP server, copy the one above, and choose OAuth if it asks how to sign in.', 'If it only takes a command, use the line below. It needs Node.js.', 'Lintel opens and asks you. Choose “Allow”.'],
  },
}

/** How to bring in one more app. Each of them wants it in its own way. */
export function ConnectApp({ address }: { address: string }) {
  const id = useId()
  const [chosen, setChosen] = useState('claude')
  const { name, copy, steps, note } = APPS[chosen]!
  return (
    <>
      <div className="field">
        <label className="label" htmlFor={id}>
          Which app
        </label>
        <select id={id} value={chosen} onChange={(e) => setChosen(e.target.value)}>
          {Object.entries(APPS).map(([key, app]) => (
            <option key={key} value={key}>
              {app.name}
            </option>
          ))}
        </select>
      </div>
      <CopyBox key={chosen} label={copy?.label ?? `Address of Lintel for ${chosen === 'other' ? 'any app' : name}`} value={copy?.text(address) ?? address} copy={copy?.button ?? 'Copy address'} help="It is no secret. Whoever uses it still needs your OK here." />
      <ol className="how">
        {steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      {chosen === 'other' && <CopyBox label="The command" value={`npx -y mcp-remote ${address}`} copy="Copy line" help="A free bridge that many agents can use." />}
      {note && <p className="help">{note}</p>}
    </>
  )
}
