import { describe, expect, it } from 'vitest'
import { deviceName } from '../../apps/web/src/device.ts'

const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

describe('the name of a device', () => {
  it('is the same on a phone that shows the desktop site', () => {
    expect(deviceName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', true, true)).toBe('Android phone, Chrome')
    expect(deviceName(LINUX, true, true)).toBe('Android phone, Chrome')
    expect(deviceName(MAC, true, false)).toBe('iPad, Safari')
  })

  it('stays a computer on a computer, also with a touch screen', () => {
    expect(deviceName(PC, true, false)).toBe('Windows computer, Chrome')
    expect(deviceName(LINUX, true, false)).toBe('Computer, Chrome')
    expect(deviceName(LINUX)).toBe('Computer, Chrome')
    expect(deviceName(MAC)).toBe('Mac, Safari')
  })
})
