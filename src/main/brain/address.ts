/** A model that does not know an address makes one up: "youtube.com/@tawiy". Only what somebody has shown it may be opened. */
const TRACKING = /[?#].*$/

/** What to tell the model instead of opening it; null for the front page of a site and for every address that was seen. */
export function invented(tool: string, args: Record<string, unknown>, seen: string): string | null {
  if (tool !== 'browser.open' || typeof args['url'] !== 'string') return null
  const text = args['url'].trim()
  const full = /^https?:\/\//i.test(text) ? text : `https://${text}`
  if (!URL.canParse(full)) return null
  const { hostname, pathname } = new URL(full)
  if (pathname.length < 2) return null
  const known = seen.toLowerCase()
  const path = pathname.replace(/\/$/, '').toLowerCase()
  const plain = (() => { try { return decodeURIComponent(path) } catch { return path } })()
  if (known.includes(path) || known.includes(plain) || known.includes(text.replace(TRACKING, '').toLowerCase())) return null
  const site = /youtube\.com$|youtu\.be$/.test(hostname) ? 'browser_search with site youtube' : 'browser_search'
  return `Nobody gave you the address ${text}; you made it up. Nothing was opened. Find it with ${site}, in the words of the user, and open the result.`
}
