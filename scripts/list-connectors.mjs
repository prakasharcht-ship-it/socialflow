// Writes the list of connectors by looking at the folders in connectors/.
// This is why adding an app never needs a change to the engine.
import { readdirSync, existsSync, writeFileSync } from 'node:fs'

const root = new URL('../connectors/', import.meta.url)
const folders = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/index.ts`, root)))
  .map((entry) => entry.name)
  .sort()

const lines = [
  '// Written by scripts/list-connectors.mjs. Do not edit.',
  "import type { Connector } from '#connector-kit'",
  ...folders.map((name, i) => `import c${i} from './${name}/index.ts'`),
  '',
  `export const connectors: Connector[] = [${folders.map((_, i) => `c${i}`).join(', ')}]`,
  '',
]
writeFileSync(new URL('registry.generated.ts', root), lines.join('\n'))
console.log(`Connectors: ${folders.join(', ')}`)
