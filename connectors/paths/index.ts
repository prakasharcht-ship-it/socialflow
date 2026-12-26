import { checkRules, defineConnector, describeRule, rows, ruleFields, text } from '#connector-kit'
import { branchesOf, OTHERWISE, type Holds } from '#shared'

const MOST = 10
const holds: Holds = { list: 'branches', key: 'id', name: 'name', otherwise: 'Otherwise' }

export default defineConnector({
  key: 'paths',
  name: 'Paths',
  icon: '⑂',
  version: '1.0.0',
  description: 'Splits the workflow into branches, each with its own rules.',
  triggers: {},
  actions: {
    choose: {
      name: 'Choose a branch',
      description: 'Lintel goes through the branches from first to last and does the first one whose rules match. If none matches, it does “Otherwise”. After that, the workflow goes on below.',
      fields: [
        {
          key: 'branches',
          label: 'Branches',
          type: 'list',
          one: 'branch',
          required: true,
          fields: [
            { key: 'id', label: 'Id', type: 'id' },
            { key: 'name', label: 'Name', type: 'text', required: true, typed: true, placeholder: 'Many pictures' },
            ...ruleFields('Do this branch when'),
          ],
        },
      ],
      sample: { branch: 'The name of the branch', because: ['The rule that matched'] },
      holds,
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => {
        const ids = rows(input, 'branches').map((branch) => text(branch, 'id'))
        return [
          ...(ids.length > MOST ? [`The most is ${MOST} branches.`] : []),
          ...(ids.includes('') || new Set(ids).size < ids.length ? ['Two branches can not be told apart. Take one of them out and add it again.'] : []),
        ]
      },
      run: async (input) => {
        const match = rows(input, 'branches').find((branch) => rows(branch, 'rules').length > 0 && checkRules(branch))
        const wanted = match ? text(match, 'id') : OTHERWISE
        const { key, name } = branchesOf(holds, input).find((branch) => branch.key === wanted)!
        return { do: 'enter', branch: key, output: { branch: name, because: match ? rows(match, 'rules').map(describeRule) : ['No other branch matched.'] } }
      },
    },
  },
})
