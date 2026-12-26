import { checkRules, defineConnector, describeRule, firstThatFails, rows, ruleFields } from '#connector-kit'

export default defineConnector({
  key: 'filter',
  name: 'Filter',
  icon: '▽',
  version: '1.1.0',
  description: 'Continues only if your rules match.',
  triggers: {},
  actions: {
    onlyIf: {
      name: 'Continue only if',
      description: 'If the rules do not match, the run stops here. In a loop, only this round stops. That is not an error.',
      fields: ruleFields('Continue when'),
      sample: { passed: true },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => (rows(input, 'rules').length === 0 ? ['Add at least one rule.'] : []),
      run: async (input) => {
        if (checkRules(input)) return { do: 'next', output: { passed: true } }
        const failed = firstThatFails(input)
        return { do: 'stop', output: { passed: false }, because: failed ? `This rule did not match: ${describeRule(failed)}.` : 'No rule matched.' }
      },
    },
  },
})
