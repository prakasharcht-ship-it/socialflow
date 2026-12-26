/** Some browsers still use old names for these cities. */
const NEW_NAMES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
}
export const newName = (zone: string) => NEW_NAMES[zone] ?? zone
export const ownTimeZone = () => newName(Intl.DateTimeFormat().resolvedOptions().timeZone)
