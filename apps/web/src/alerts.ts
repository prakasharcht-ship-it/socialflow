import type { Settings } from '#shared'
import { deviceName } from './device.ts'
import { api } from './lib.ts'

/** Whether alerts come to this phone or computer, or what is in the way. */
export type AlertState = 'on' | 'off' | 'refused' | 'needs home screen' | 'not possible'

export async function readAlertState({ pushKey, devices }: Settings): Promise<{ state: AlertState; id: string | null }> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    // An iPhone or iPad allows it only for a website that was added to the Home Screen.
    const isTab = (navigator as { standalone?: boolean }).standalone === false
    return { state: isTab ? 'needs home screen' : 'not possible', id: null }
  }
  if (Notification.permission === 'denied') return { state: 'refused', id: null }
  const found = await subscription()
  const id = found && isFor(found, pushKey) ? await fingerprint(found.endpoint) : null
  const isOn = Notification.permission === 'granted' && devices.some((device) => device.id === id)
  return { state: isOn ? 'on' : 'off', id }
}

/** Has to be called right after a tap, because browsers ask for permission only then. */
export async function switchAlertsOn(pushKey: string): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Your browser did not get permission to show alerts.')
  await navigator.serviceWorker.register('/sw.js')
  const { pushManager } = await navigator.serviceWorker.ready
  let found = await pushManager.getSubscription()
  if (found && !isFor(found, pushKey)) {
    await found.unsubscribe()
    found = null
  }
  try {
    found ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(pushKey) })
  } catch {
    throw new Error('The browser could not switch alerts on. Check your internet connection and try again. Private windows do not allow them.')
  }
  const { endpoint, keys } = found.toJSON()
  await api('POST', '/devices', { endpoint, p256dh: keys?.['p256dh'], auth: keys?.['auth'], name: thisDevice() })
}

export async function switchAlertsOff(id: string): Promise<void> {
  await api('DELETE', `/devices/${id}`)
  await stopHere()
}

/** Only in this browser. For when the server has forgotten this device already. */
export async function stopHere(): Promise<void> {
  if ('serviceWorker' in navigator) await (await subscription())?.unsubscribe()
}

/** After you signed out, this device should show nothing about your workflows any more. */
export async function forgetThisDevice(): Promise<void> {
  const found = 'serviceWorker' in navigator ? await subscription() : null
  if (found) await switchAlertsOff(await fingerprint(found.endpoint))
}

const subscription = async () => (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager?.getSubscription()) ?? null

function isFor(found: PushSubscription, pushKey: string): boolean {
  const key = found.options.applicationServerKey
  return key !== null && String(new Uint8Array(key)) === String(fromBase64Url(pushKey))
}

async function fingerprint(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (letter) => letter.charCodeAt(0))
}

/** A phone that shows the “desktop site” calls itself a computer. Its small touch screen gives it away. */
export function thisDevice(): string {
  return deviceName(navigator.userAgent, navigator.maxTouchPoints > 1, Math.min(screen.width, screen.height) < 600)
}
