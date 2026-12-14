/** The URL parser handles IDNA, IPv6, default ports and case normalization. */
export function normalizeOrigin(url: string): string {
  let page: URL
  try {
    page = new URL(url)
  } catch {
    throw new Error('This page has no valid web address.')
  }
  const host = page.hostname.replace(/\.+$/, '')
  if (
    (page.protocol !== 'https:' && page.protocol !== 'http:') ||
    !host || host.includes('*') ||
    host === 'chromewebstore.google.com' ||
    (host === 'chrome.google.com' && /^\/webstore(?:\/|$)/i.test(page.pathname))
  ) {
    throw new Error('CSS cannot be applied here. Open a regular HTTP or HTTPS page.')
  }
  return page.origin
}

/** The grant covers the host across ports. Rule keys always retain the origin's port. */
export function hostPattern(origin: string): string {
  const { protocol, hostname } = new URL(normalizeOrigin(origin))
  return protocol + '//' + hostname + '/*'
}
