import assert from 'node:assert/strict'
import test from 'node:test'
import '../app/web/hand/SkydiveRig.js'
import '../app/web/hand/kinematics.js'
import '../app/web/hand/wave-model.js'

globalThis.window = globalThis
globalThis.document = { documentElement: { lang: 'en' } }
const { makePreview } = await import('../app/web/preview.js')

test('preview reports simulation and only the eight rendered views', () => {
  const { info, state } = makePreview(() => {})
  assert.equal(info.mode, 'sim')
  assert.equal(info.channels.length, 8)
  assert(info.channels.every((name) => /\.(color|depth)$/.test(name)))
  assert(Object.values(state.cameras).every((camera) => !camera.live))
  for (const side of Object.values(state.devices)) {
    assert.equal(side.arm.actual.length, 7)
    assert.equal(side.hand.actual.length, 22)
  }
})

test('a partial joint edit is gated by enable and stays on the selected device', () => {
  let tick
  globalThis.requestAnimationFrame = (callback) => {
    tick = callback
    return 1
  }
  const { send, state } = makePreview(() => {})
  const before = structuredClone(state.devices)
  const edit = { op: 'pose', side: 'left', kind: 'arm', values: [5, ...Array(6).fill(null)] }
  send(edit)
  assert.deepEqual(state.devices, before)
  send({ op: 'activate', on: true })
  send(edit)
  assert.deepEqual(state.devices.left.arm.actual, before.left.arm.actual)
  tick(performance.now() + 2000)
  assert.deepEqual(state.devices.left.arm.actual, [5, ...before.left.arm.actual.slice(1)])
  assert.deepEqual(state.devices.left.hand, before.left.hand)
  assert.deepEqual(state.devices.right, before.right)
  send({ op: 'activate', on: false })
  send({ ...edit, values: Array(7).fill(0) })
  assert.equal(state.devices.left.arm.actual[0], 5)
})
