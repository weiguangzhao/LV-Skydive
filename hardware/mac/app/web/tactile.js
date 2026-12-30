import { en } from './lang.js'
const $ = (selector) => document.querySelector(selector)

// Display only. The station sends JPEGs of |v - v_start|, not the three vector
// components. Estimate the change in that magnitude and keep the source intact.
export function createRightTare({ getState, videoReady, getFrame, showError }) {
  const action = $('#zero-right'),
    prompt = $('#zero-prompt'),
    start = $('#zero-start')
  const count = 15,
    size = 60,
    pixels = size * size
  const tips = []
  const offscreen = document.createElement('canvas')
  offscreen.width = offscreen.height = size
  const decoder = offscreen.getContext('2d', { willReadFrequently: true })
  if (!decoder) return null
  let mode = 'idle',
    timeout = 0
  const text = (a, b) => (en ? a : b)
  // RGB lookup in station order, generated with OpenCV COLORMAP_TURBO (0…255).
  const colors = new Uint8Array([
    48, 18, 59, 50, 21, 67, 51, 24, 74, 52, 27, 81, 53, 30, 88, 54, 33, 95, 55, 36, 102, 56, 39, 109, 57,
    42, 115, 58, 45, 121, 59, 47, 128, 60, 50, 134, 61, 53, 139, 62, 56, 145, 63, 59, 151, 63, 62, 156,
    64, 64, 162, 65, 67, 167, 65, 70, 172, 66, 73, 177, 66, 75, 181, 67, 78, 186, 68, 81, 191, 68, 84,
    195, 68, 86, 199, 69, 89, 203, 69, 92, 207, 69, 94, 211, 70, 97, 214, 70, 100, 218, 70, 102, 221, 70,
    105, 224, 70, 107, 227, 71, 110, 230, 71, 113, 233, 71, 115, 235, 71, 118, 238, 71, 120, 240, 71,
    123, 242, 70, 125, 244, 70, 128, 246, 70, 130, 248, 70, 133, 250, 70, 135, 251, 69, 138, 252, 69,
    140, 253, 68, 143, 254, 67, 145, 254, 66, 148, 255, 65, 150, 255, 64, 153, 255, 62, 155, 254, 61,
    158, 254, 59, 160, 253, 58, 163, 252, 56, 165, 251, 55, 168, 250, 53, 171, 248, 51, 173, 247, 49,
    175, 245, 47, 178, 244, 46, 180, 242, 44, 183, 240, 42, 185, 238, 40, 188, 235, 39, 190, 233, 37,
    192, 231, 35, 195, 228, 34, 197, 226, 32, 199, 223, 31, 201, 221, 30, 203, 218, 28, 205, 216, 27,
    208, 213, 26, 210, 210, 26, 212, 208, 25, 213, 205, 24, 215, 202, 24, 217, 200, 24, 219, 197, 24,
    221, 194, 24, 222, 192, 24, 224, 189, 25, 226, 187, 25, 227, 185, 26, 228, 182, 28, 230, 180, 29,
    231, 178, 31, 233, 175, 32, 234, 172, 34, 235, 170, 37, 236, 167, 39, 238, 164, 42, 239, 161, 44,
    240, 158, 47, 241, 155, 50, 242, 152, 53, 243, 148, 56, 244, 145, 60, 245, 142, 63, 246, 138, 67,
    247, 135, 70, 248, 132, 74, 248, 128, 78, 249, 125, 82, 250, 122, 85, 250, 118, 89, 251, 115, 93,
    252, 111, 97, 252, 108, 101, 253, 105, 105, 253, 102, 109, 254, 98, 113, 254, 95, 117, 254, 92, 121,
    254, 89, 125, 255, 86, 128, 255, 83, 132, 255, 81, 136, 255, 78, 139, 255, 75, 143, 255, 73, 146,
    255, 71, 150, 254, 68, 153, 254, 66, 156, 254, 64, 159, 253, 63, 161, 253, 61, 164, 252, 60, 167,
    252, 58, 169, 251, 57, 172, 251, 56, 175, 250, 55, 177, 249, 54, 180, 248, 54, 183, 247, 53, 185,
    246, 53, 188, 245, 52, 190, 244, 52, 193, 243, 52, 195, 241, 52, 198, 240, 52, 200, 239, 52, 203,
    237, 52, 205, 236, 52, 208, 234, 52, 210, 233, 53, 212, 231, 53, 215, 229, 53, 217, 228, 54, 219,
    226, 54, 221, 224, 55, 223, 223, 55, 225, 221, 55, 227, 219, 56, 229, 217, 56, 231, 215, 57, 233,
    213, 57, 235, 211, 57, 236, 209, 58, 238, 207, 58, 239, 205, 58, 241, 203, 58, 242, 201, 58, 244,
    199, 58, 245, 197, 58, 246, 195, 58, 247, 193, 58, 248, 190, 57, 249, 188, 57, 250, 186, 57, 251,
    184, 56, 251, 182, 55, 252, 179, 54, 252, 177, 54, 253, 174, 53, 253, 172, 52, 254, 169, 51, 254,
    167, 50, 254, 164, 49, 254, 161, 48, 254, 158, 47, 254, 155, 45, 254, 153, 44, 254, 150, 43, 254,
    147, 42, 254, 144, 41, 253, 141, 39, 253, 138, 38, 252, 135, 37, 252, 132, 35, 251, 129, 34, 251,
    126, 33, 250, 123, 31, 249, 120, 30, 249, 117, 29, 248, 114, 28, 247, 111, 26, 246, 108, 25, 245,
    105, 24, 244, 102, 23, 243, 99, 21, 242, 96, 20, 241, 93, 19, 240, 91, 18, 239, 88, 17, 237, 85, 16,
    236, 83, 15, 235, 80, 14, 234, 78, 13, 232, 75, 12, 231, 73, 12, 229, 71, 11, 228, 69, 10, 226, 67,
    10, 225, 65, 9, 223, 63, 8, 221, 61, 8, 220, 59, 7, 218, 57, 7, 216, 55, 6, 214, 53, 6, 212, 51, 5,
    210, 49, 5, 208, 47, 5, 206, 45, 4, 204, 43, 4, 202, 42, 4, 200, 40, 3, 197, 38, 3, 195, 37, 3, 193,
    35, 2, 190, 33, 2, 188, 32, 2, 185, 30, 2, 183, 29, 2, 180, 27, 1, 178, 26, 1, 175, 24, 1, 172, 23,
    1, 169, 22, 1, 167, 20, 1, 164, 19, 1, 161, 18, 1, 158, 16, 1, 155, 15, 1, 152, 14, 1, 149, 13, 1,
    146, 11, 1, 142, 10, 1, 139, 9, 2, 136, 8, 2, 133, 7, 2, 129, 6, 2, 126, 5, 2, 122, 4, 3,
  ])
  const cache = new Int16Array(64 ** 3).fill(-1)
  function magnitude(r, g, b) {
    // Quantized RGB cache keeps the per-frame work small after JPEG decoding.
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2)
    if (cache[key] >= 0) return cache[key]
    r = (r & 252) + 1.5
    g = (g & 252) + 1.5
    b = (b & 252) + 1.5
    let best = Infinity,
      index = 0
    for (let i = 0; i < 256; i++) {
      const j = 3 * i
      const d = (r - colors[j]) ** 2 + (g - colors[j + 1]) ** 2 + (b - colors[j + 2]) ** 2
      if (d < best) {
        best = d
        index = i
      }
    }
    return (cache[key] = index)
  }
  function live() {
    const state = getState()
    return (
      videoReady() &&
      state?.devices.right.hand.online &&
      tips.length === 5 &&
      tips.every((t) => state.cameras[t.name]?.live && Date.now() - t.last < 2000)
    )
  }
  function ready() {
    const state = getState()
    return (
      live() &&
      !state.active &&
      state.phase !== 'homing' &&
      !state.devices.right.hand.busy &&
      !document.hidden &&
      !$('#no-tac-info').checked
    )
  }
  function update() {
    const applied = mode === 'zeroed',
      sampling = mode === 'sampling'
    const n = sampling ? Math.min(...tips.map((t) => t.samples.length)) : 0
    const label = applied
      ? text('Restore R', '恢复原图')
      : sampling
        ? text('Cancel ', '取消 ') + n + '/' + count
        : text('Zero R', '右手归零')
    if (action.textContent !== label) action.textContent = label
    action.dataset.state = mode
    action.disabled = mode === 'idle' && !ready()
    action.title = applied
      ? text(
          'Clear the display zero and restore the original right-hand images',
          '清除显示零位，恢复右手原图'
        )
      : sampling
        ? text('Cancel capture', '取消采集')
        : action.disabled
          ? text('Requires standby and five live right fingertips', '需要待激活状态和五路在线右手触觉')
          : text('Zero the right-hand display only', '仅对右手热图进行显示归零')
    action.setAttribute('aria-expanded', String(mode === 'confirm'))
    prompt.hidden = mode !== 'confirm'
  }
  function reset(reason) {
    clearTimeout(timeout)
    mode = 'idle'
    for (const t of tips) {
      t.samples = []
      t.base = null
      t.box.classList.remove('zeroed')
    }
    update()
    if (reason) showError(reason)
  }
  function check() {
    if (mode === 'zeroed' && !live())
      return reset(text('Touch stream lost. Display zero cleared.', '触觉流断开，已清除显示零位。'))
    if ((mode === 'sampling' || mode === 'confirm') && !ready())
      return reset(
        text(
          'Right-hand capture cancelled. Check standby and fingertip feeds.',
          '已取消归零，请检查待激活状态和右手触觉。'
        )
      )
    if (action.disabled !== (mode === 'idle' && !ready())) update()
  }
  function draw(t) {
    const image = t.output
    const rgb = image.data
    for (let i = 0, j = 0; i < pixels; i++, j += 4) {
      // A magnitude can fall as well as rise. Preserve changes in both directions.
      const v = Math.abs(t.current[i] - t.base[i])
      const k = 3 * v
      rgb[j] = colors[k]
      rgb[j + 1] = colors[k + 1]
      rgb[j + 2] = colors[k + 2]
      rgb[j + 3] = 255
    }
    t.ctx.putImageData(image, 0, 0)
  }
  function finish() {
    const values = new Uint8Array(count)
    for (const t of tips) {
      t.base = new Uint8Array(pixels)
      for (let i = 0; i < pixels; i++) {
        for (let k = 0; k < count; k++) values[k] = t.samples[k][i]
        values.sort()
        t.base[i] = values[count >> 1]
      }
      t.samples = []
    }
    clearTimeout(timeout)
    for (const t of tips) draw(t)
    for (const t of tips) t.box.classList.add('zeroed')
    mode = 'zeroed'
    update()
  }
  function read(t) {
    if (t.img.naturalWidth !== size || t.img.naturalHeight !== size) {
      t.last = 0
      if (mode !== 'idle')
        reset(text('Unexpected fingertip size. Showing originals.', '触觉尺寸不匹配，已恢复原图。'))
      return
    }
    t.last = Date.now()
    if (mode === 'idle' || mode === 'confirm') return
    const now = performance.now()
    if (mode === 'sampling' && (t.samples.length === count || now - t.stamp < 125)) return
    if (mode === 'sampling' && !ready()) return check()
    decoder.drawImage(t.img, 0, 0)
    const rgb = decoder.getImageData(0, 0, size, size).data
    for (let i = 0, j = 0; i < pixels; i++, j += 4)
      t.current[i] = magnitude(rgb[j], rgb[j + 1], rgb[j + 2])
    if (mode === 'zeroed') return draw(t)
    t.samples.push(t.current.slice())
    t.stamp = now
    if (tips.every((x) => x.samples.length === count)) finish()
    else update()
  }
  function attach() {
    for (let i = 0; i < 5; i++) {
      const name = 'right.tip' + i
      const f = getFrame(name)
      if (!f) continue
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      canvas.className = 'right-delta'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', f.title + text(' · estimated change', ' · 估计变化'))
      const t = {
        ...f,
        name,
        canvas,
        last: 0,
        samples: [],
        current: new Uint8Array(pixels),
        ctx: canvas.getContext('2d'),
        output: new ImageData(size, size),
      }
      tips.push(t)
      f.box.insertBefore(canvas, f.img.nextSibling)
      f.img.onload = () => {
        try {
          read(t)
        } catch (e) {
          console.warn('Tactile display', e)
          reset(text('Cannot decode touch. Showing originals.', '触觉热图解码失败，已恢复原图。'))
        }
      }
      f.img.onerror = () => {
        t.last = 0
        check()
      }
    }
    update()
  }
  function detach() {
    for (const t of tips) t.img.onload = t.img.onerror = null
    tips.length = 0
    reset()
  }
  action.onclick = () => {
    if (mode !== 'idle') return reset()
    if (!ready()) return
    mode = 'confirm'
    update()
    $('#zero-cancel').focus({ preventScroll: true })
  }
  $('#zero-cancel').onclick = () => {
    reset()
    action.focus({ preventScroll: true })
  }
  start.onclick = () => {
    if (mode !== 'confirm' || !ready()) return reset()
    for (const t of tips) t.stamp = performance.now()
    mode = 'sampling'
    timeout = setTimeout(
      () => reset(text('Incomplete samples. Showing originals.', '采样不完整，已恢复原图。')),
      10000
    )
    update()
    action.focus({ preventScroll: true })
  }
  document.addEventListener('pointerdown', (e) => {
    if (mode === 'confirm' && !prompt.contains(e.target) && e.target !== action) reset()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (mode === 'confirm' || mode === 'sampling')) reset()
  })
  document.addEventListener('visibilitychange', check)
  $('#no-tac-info').addEventListener('change', check)
  return { attach, detach, check, reset }
}
