// Static hosting stays in preview mode. A host can also enforce it with data-offline.
const root = document.documentElement
const stationRequested = new URLSearchParams(location.search).get('station') === '1'
export const localPreview = root.hasAttribute('data-offline') || !stationRequested
if (localPreview) root.setAttribute('data-offline', '')

export function stationSocket(path) {
  if (localPreview || !['/control', '/video'].includes(path)) {
    throw new Error('Station connection unavailable')
  }
  const url = new URL(path, location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return new WebSocket(url)
}
