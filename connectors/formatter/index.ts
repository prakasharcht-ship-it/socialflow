import { defineConnector } from '#connector-kit'
import { changeDate } from './date.ts'
import { changeList } from './list.ts'
import { changeNumber } from './number.ts'
import { changeText } from './text.ts'
import { takeApart } from './take-apart.ts'

export default defineConnector({
  key: 'formatter',
  name: 'Formatter',
  icon: 'Aa',
  version: '1.0.0',
  description: 'Changes texts, numbers, dates and lists.',
  triggers: {},
  actions: { text: changeText, takeApart, number: changeNumber, date: changeDate, list: changeList },
})
