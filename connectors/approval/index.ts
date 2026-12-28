import { defineConnector, pictures, StepError, text } from '#connector-kit'
import type { Review } from '#shared'

const LONGEST_TEXT = 50_000
const MOST_PICTURES = 50

export default defineConnector({
  key: 'approval',
  name: 'Approval',
  icon: '✓',
  version: '1.0.0',
  description: 'Waits until you have looked at something and tapped.',
  triggers: {},
  actions: {
    ask: {
      name: 'Wait for my OK',
      description: 'The run waits here. You find it on the first page of Lintel, where you can change the text, approve it or say no. After no, nothing more happens.',
      fields: [
        { key: 'text', label: 'Text to show', type: 'longText', help: 'You can still change it before you approve. The next steps get the text as you left it.' },
        { key: 'pictures', label: 'Pictures to show', type: 'pictures' },
        { key: 'video', label: 'Video to show', type: 'text', placeholder: 'https://', help: 'The web address of a video. You get a link to watch it.' },
        { key: 'most', label: 'Most characters', type: 'number', help: 'Lintel counts while you type, and does not let a longer text pass.' },
      ],
      sample: { approved: true, text: 'The text as you approved it', pictures: [{ url: 'https://example.com/1.jpg', alt: '' }], video: '', changed: false },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      asks: { text: 'text', pictures: 'pictures', video: 'video', most: 'most' },
      problems: (input) => {
        const most = input['most']
        if (most === undefined || most === null || most === '' || /\{\{/.test(String(most))) return []
        return Number.isInteger(Number(most)) && Number(most) > 0 ? [] : ['“Most characters” has to be a whole number.']
      },
      run: async (input) => {
        const video = text(input, 'video').trim()
        const show: Review = { text: text(input, 'text'), pictures: pictures(input, 'pictures'), ...(video === '' ? {} : { video }), most: Number(input['most']) > 0 ? Number(input['most']) : null }
        if (show.text === '' && show.pictures.length === 0 && video === '') throw new StepError('badData', 'There is nothing to show: no text and no picture.')
        // It becomes a link that you press.
        if (video !== '' && !(URL.canParse(video) && new URL(video).protocol === 'https:')) throw new StepError('badData', 'The address of the video has to start with https://.')
        if (show.text.length > LONGEST_TEXT) throw new StepError('badData', `The text has ${show.text.length} characters. That is too much to look at.`)
        if (show.pictures.length > MOST_PICTURES) throw new StepError('badData', `There are ${show.pictures.length} pictures. The most is ${MOST_PICTURES}.`)
        return { do: 'wait', show }
      },
    },
  },
})
