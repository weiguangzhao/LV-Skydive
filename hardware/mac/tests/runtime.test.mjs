import test from 'node:test'
import assert from 'node:assert/strict'

// Each import models a new page without opening a network connection.
async function loadPage(url, forcedPreview = false) {
  const attrs = new Set(forcedPreview ? ['data-offline'] : [])
  globalThis.document = {
    documentElement: {
      hasAttribute: (key) => attrs.has(key),
      setAttribute: (key) => attrs.add(key),
    },
  }
  globalThis.location = new URL(url)
  globalThis.WebSocket = class {
    constructor(endpoint) {
      this.url = endpoint.href
    }
  }
  const module = await import('../app/web/runtime.js?case=' + encodeURIComponent(url) + forcedPreview)
  return { ...module, attrs }
}

test('the default page cannot open a station socket', async () => {
  const page = await loadPage('https://example.invalid/index_en.html#pi4')
  assert.equal(page.localPreview, true)
  assert(page.attrs.has('data-offline'))
  assert.throws(() => page.stationSocket('/control'))
  assert.throws(() => page.stationSocket('/video'))
})

test('host-enforced offline mode takes precedence', async () => {
  const page = await loadPage('https://example.invalid/?station=1', true)
  assert.equal(page.localPreview, true)
  assert.throws(() => page.stationSocket('/control'))
})

test('station mode only opens the two same-origin channels', async () => {
  for (const [http, ws] of [
    ['http', 'ws'],
    ['https', 'wss'],
  ]) {
    const page = await loadPage(http + '://example.invalid:8123/index.html?station=1')
    assert.equal(page.localPreview, false)
    for (const path of ['/control', '/video']) {
      assert.equal(page.stationSocket(path).url, ws + '://example.invalid:8123' + path)
    }
    assert.throws(() => page.stationSocket('//other.invalid/control'))
    assert.throws(() => page.stationSocket('/other'))
  }
})
