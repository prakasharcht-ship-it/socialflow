export function deviceName(agent: string, isTouch = false, isSmall = false): string {
  const device = /iPhone/.test(agent)
    ? 'iPhone'
    : /iPad/.test(agent) || (isTouch && /Mac OS/.test(agent))
      ? 'iPad'
      : /Android/.test(agent) || (isTouch && isSmall && /Linux/.test(agent))
        ? /Mobile/.test(agent) || isSmall
          ? 'Android phone'
          : 'Android tablet'
        : /Windows/.test(agent)
          ? 'Windows computer'
          : /Mac OS/.test(agent)
            ? 'Mac'
            : 'Computer'
  const browser = /Edg/.test(agent) ? 'Edge' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /OPR/.test(agent) ? 'Opera' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : ''
  return browser ? `${device}, ${browser}` : device
}
