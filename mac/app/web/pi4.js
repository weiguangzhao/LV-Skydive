// Independent read-only viewer. Neither poses nor points enter the control channel.
import { en } from './lang.js'
const $ = (s) => document.querySelector(s)
const text = (english, chinese) => (en ? english : chinese)
const panel = $('#cloud-panel'),
  canvas = $('#cloud-canvas'),
  stamp = $('#cloud-stamp')
const badge = $('#cloud-state'),
  message = $('#cloud-notice'),
  retry = $('#cloud-retry')
const inputs = $('#cloud-inputs')
inputs.value = '2'
const direction = $('#cloud-view'),
  hold = $('#cloud-hold')
const scene = $('.scene'),
  tabs = [$('#twin-tab'), $('#cloud-tab')]
let selected = false,
  frozen = false,
  running = false,
  timer = 0,
  epoch = 0
let renderer,
  last = null,
  working = false,
  failed = false,
  requested = 0
// Regions are in the normalized display frame, never in robot coordinates.
const quality = $('#cloud-quality'),
  aim = $('#cloud-aim')
let picking = false,
  region = null
quality.value = 'hd'
tabs[1].hidden = false
function controls() {
  aim.hidden = quality.value === 'standard'
  aim.disabled = !last && !region
  aim.setAttribute('aria-pressed', String(picking || !!region))
  aim.textContent = picking
    ? text('Cancel', '取消')
    : region
      ? text('Auto', '恢复自动')
      : text('Pick', '选区')
  aim.title = region
    ? text('Clear the fixed area and use automatic sampling', '清除固定选区，自动取样')
    : text('Select a point to prioritize its neighborhood', '选取一点，优先保留周围细节')
  canvas.classList.toggle('picking', picking)
}
function endPick() {
  picking = false
  controls()
  if (last) updateStamp()
}
function pick(e) {
  const point = renderer?.pick(e.clientX, e.clientY)
  if (!point) {
    badge.textContent = text('No point here · Pick a visible surface', '此处没有点，请点选可见表面')
    return
  }
  region = point
  endPick()
  renderer.reset()
  setHold(false)
}
aim.onclick = () => {
  if (region) {
    region = null
    renderer?.reset()
    setHold(false)
  } else if (picking) {
    endPick()
    if (!frozen) request()
  } else if (last) {
    picking = true
    epoch++
    clearTimeout(timer)
    controls()
    updateStamp()
  }
}
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && picking) {
      e.stopImmediatePropagation()
      aim.click()
    }
  },
  true
)
controls()
const problems = {
  memory: text('Not enough GPU memory. Choose Hands or Standard.', 'GPU 显存不足，请选手部优先或标准。'),
  wrists: text(
    'Both wrists are required for four views. Select 2 external to continue.',
    '四路重建需要两个腕部画面。可切回双外置继续。'
  ),
  cameras: text('Both external RGB views are required.', '需要两台外置相机的 RGB 画面。'),
  video: text('Video unavailable on the station.', '工位视频暂不可用。'),
  model: text(
    'π⁴ could not load on the station. Check GPU availability.',
    '工位无法载入 π⁴，请检查显卡状态。'
  ),
  busy: text(
    'GPU busy. Switch the other session to Digital twin. Retrying…',
    'GPU 忙，请将另一会话切回数字孪生。正在自动重试…'
  ),
  geometry: text('No valid reconstruction. Check the camera views.', '重建结果无效，请检查相机画面。'),
  timeout: text('Reconstruction timed out.', '重建超时。'),
  webgl: text('3D rendering unavailable. Check WebGL.', '无法显示三维画面，请检查 WebGL。'),
  unavailable: text('π⁴ unavailable. Check the station connection.', 'π⁴ 暂不可用，请检查工位连接。'),
}

function parse(buffer, mode) {
  const view = new DataView(buffer)
  const detail = mode !== 'standard',
    start = detail ? 24 : 20,
    stride = detail ? 9 : 8
  if (buffer.byteLength < start || view.getUint32(0) !== (detail ? 0x50493444 : 0x50493443))
    throw Error('geometry')
  const count = view.getUint32(4, true),
    views = view.getUint32(8, true),
    time = view.getFloat64(12, true)
  if (
    buffer.byteLength !== count * stride + start ||
    count < 1 ||
    count > 68000 ||
    views < 2 ||
    views > 4 ||
    !Number.isFinite(time)
  )
    throw Error('geometry')
  const xyz = new Float32Array(count * 3),
    rgb = new Uint8Array(count * 3)
  const sizes = new Float32Array(count)
  let reach = detail ? view.getFloat32(20, true) : 0
  if (detail && !(reach >= 0.69 && reach <= 1.66)) throw Error('geometry')
  for (let i = 0; i < count; i++) {
    const off = start + i * stride,
      k = 3 * i
    const x = view.getInt16(off, true) / 1000,
      y = view.getInt16(off + 2, true) / 1000,
      z = view.getInt16(off + 4, true) / 1000
    xyz[k] = x
    xyz[k + 1] = y
    xyz[k + 2] = z
    if (!detail) reach = Math.max(reach, x / 0.65, -x / 0.62, y / 0.81)
    sizes[i] = detail ? view.getUint8(off + 8) * 0.0001 : 0.0115
    const color = view.getUint16(off + 6, true)
    rgb[k] = Math.round(((color >> 11) * 255) / 31)
    rgb[k + 1] = Math.round((((color >> 5) & 63) * 255) / 63)
    rgb[k + 2] = Math.round(((color & 31) * 255) / 31)
  }
  if (!(reach > 0.1 && reach < 5)) throw Error('geometry')
  return { xyz, rgb, sizes, reach, views, time, count, detail }
}

function viewer(T) {
  const gl = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  const world = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 20)
  const material = new T.ShaderMaterial({
    uniforms: { size: { value: 3 }, minimum: { value: 2.3 } },
    vertexShader: `attribute vec3 tint; attribute float diameter; uniform float minimum;
      varying vec3 c;
      uniform float size;
      void main(){
        c=tint;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=clamp(diameter*size,minimum,16.);
      }`,
    fragmentShader: `varying vec3 c;
      void main(){
        vec2 v=gl_PointCoord-0.5;
        if(dot(v,v)>.25)discard;
        gl_FragColor=vec4(c,1.);
      }`,
  })
  const cloud = new T.Points(new T.BufferGeometry(), material)
  cloud.frustumCulled = false
  world.add(cloud)
  let yaw = 0.4,
    pitch = 0.38,
    zoom = 1,
    panX = 0,
    panY = 0,
    drag,
    frame = 0
  function draw() {
    frame = 0
    const w = panel.clientWidth,
      h = panel.clientHeight
    if (!w || !h || !selected || !cloud.geometry.attributes.position) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.round(w * dpr),
      height = Math.round(h * dpr)
    if (canvas.width !== width || canvas.height !== height) gl.setSize(width, height, false)
    const aspect = w / h
    const span = Math.max(1.56, aspect * 1.24) / zoom
    const dx = panX * span,
      dy = (panY * span) / aspect
    camera.left = -span / 2 - dx
    camera.right = span / 2 - dx
    camera.top = span / (2 * aspect) + dy
    camera.bottom = -span / (2 * aspect) + dy
    const focus = region ? new T.Vector3(...region) : new T.Vector3(0.015, 0.265, 0.155)
    camera.position
      .copy(focus)
      .add(
        new T.Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          -Math.cos(yaw) * Math.cos(pitch),
          Math.sin(pitch)
        ).multiplyScalar(4)
      )
    camera.up.set(0, 0, 1)
    camera.lookAt(focus)
    camera.updateProjectionMatrix()
    material.uniforms.size.value = width / span
    gl.render(world, camera)
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function reset() {
    const top = direction.value === 'top',
      side = direction.value === 'side'
    yaw = top ? 0 : side ? Math.PI / 2 : 0.4
    pitch = top ? 1.5706 : side ? 0.12 : 0.38
    zoom = region ? 2.5 : 1
    panX = 0
    panY = 0
    schedule()
  }
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return
    if (picking) {
      pick(e)
      return
    }
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, pan: e.shiftKey }
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y
    if (drag.pan) {
      panX += x / canvas.clientWidth
      panY += y / canvas.clientHeight
    } else {
      yaw -= x * 0.009
      pitch = Math.max(-1.56, Math.min(1.5706, pitch + y * 0.009))
    }
    drag.x = e.clientX
    drag.y = e.clientY
    schedule()
  }
  canvas.onlostpointercapture = () => {
    drag = null
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    const next = Math.max(0.45, Math.min(8, zoom * Math.exp(-e.deltaY * 0.0016)))
    const r = canvas.getBoundingClientRect(),
      f = next / zoom
    panX = panX * f + ((e.clientX - r.left) / r.width - 0.5) * (1 - f)
    panY = panY * f + ((e.clientY - r.top) / r.height - 0.5) * (1 - f)
    zoom = next
    schedule()
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.ondblclick = reset
  canvas.title = text(
    'Drag to orbit · Scroll to zoom · Shift + drag to pan',
    '拖动旋转 · 滚轮缩放 · Shift 加拖动平移'
  )
  new ResizeObserver(schedule).observe(panel)
  canvas.addEventListener('webglcontextrestored', schedule)
  function nearest(x, y) {
    const rect = canvas.getBoundingClientRect(),
      point = new T.Vector3()
    const pos = cloud.geometry.attributes.position,
      scale = cloud.scale.x
    const matrix = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    let best = Infinity,
      hit
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos, i).multiplyScalar(scale).applyMatrix4(matrix)
      const dx = ((point.x + 1) * rect.width) / 2 + rect.left - x
      const dy = ((1 - point.y) * rect.height) / 2 + rect.top - y
      const r = dx * dx + dy * dy
      if (r > 14 * 14 || Math.abs(point.z) > 1) continue
      const score = Math.max(0, r - 9) + point.z * 25
      if (score < best) {
        best = score
        hit = [pos.getX(i) * scale, pos.getY(i) * scale, pos.getZ(i) * scale]
      }
    }
    return hit
  }
  return {
    reset,
    pick: nearest,
    show(data) {
      const points = new T.BufferGeometry()
      points.setAttribute('diameter', new T.BufferAttribute(data.sizes, 1))
      material.uniforms.minimum.value = data.detail ? 1.8 : 2.3
      points.setAttribute('position', new T.BufferAttribute(data.xyz, 3))
      points.setAttribute('tint', new T.BufferAttribute(data.rgb, 3, true))
      cloud.geometry.dispose()
      cloud.geometry = points
      cloud.scale.setScalar(1 / data.reach)
      draw()
    },
  }
}

function notice(label, canRetry = false) {
  message.hidden = !label
  badge.dataset.tone = canRetry || frozen ? 'warn' : 'ok'
  message.querySelector('span').textContent = label
  retry.hidden = !canRetry
}
function updateStamp() {
  if (!selected || !last) return
  if (picking) {
    badge.textContent = text('Pick a surface · Esc to cancel', '点选表面 · Esc 取消')
    badge.dataset.tone = 'warn'
    return
  }
  const clock = new Date(last.time * 1000).toTimeString().slice(0, 8)
  const status = frozen ? text('Frozen', '已定格') : text('Estimated', '估计值')
  const age = (performance.now() - last.arrived) / 1000
  const stale = !frozen && age > 5
  badge.textContent =
    (stale ? text('Delayed', '更新延迟') : status) +
    ' · ' +
    last.views +
    ' RGB' +
    (region ? text(' · Fixed area', ' · 固定选区') : '') +
    ' · ' +
    text('Uncalibrated', '未标定')
  badge.dataset.tone = stale || frozen ? 'warn' : 'ok'
  const rate = last.intervals.length
    ? (1000 * last.intervals.length) / last.intervals.reduce((a, b) => a + b, 0)
    : 0
  stamp.textContent =
    text('Station ', '工位 ') +
    clock +
    ' · ' +
    last.count.toLocaleString(en ? 'en-US' : 'zh-CN') +
    text(' pts', ' 点') +
    (!frozen && !stale && rate > 0 ? ' · ' + rate.toFixed(2) + ' Hz' : '') +
    (stale
      ? text(' · ' + Math.floor(age) + ' s since update', ' · ' + Math.floor(age) + ' 秒未更新')
      : '')
}
async function request() {
  clearTimeout(timer)
  if (!running || working || frozen || failed || picking) return
  const token = epoch,
    views = inputs.value,
    mode = quality.value
  working = true
  requested = performance.now()
  // At most one round trip in flight. No additional wait on a good frame.
  let delay = 0
  try {
    if (!last) {
      badge.textContent = text('π⁴ · Ubuntu', 'π⁴ · 工位')
      notice(text('Reconstructing on the station…', '正在工位上重建…'))
    }
    const headers = { 'X-Skydive-View': 'pi4', 'X-Skydive-Cameras': views }
    headers['X-Skydive-Quality'] = mode
    if (region) headers['X-Skydive-Focus'] = region.map((v) => v.toFixed(5)).join(',')
    const response = await fetch('/pi4/cloud', {
      method: 'POST',
      headers,
      cache: 'no-store',
    })
    if (!response.ok) throw Error(response.status === 503 ? await response.text() : 'unavailable')
    const buffer = await response.arrayBuffer()
    if (token !== epoch) return
    const data = parse(buffer, mode)
    if (data.views !== Number(views)) throw Error('geometry')
    for (let i = 0; i < 100 && !window.THREE && token === epoch; i++)
      await new Promise((done) => setTimeout(done, 100))
    if (token !== epoch) return
    try {
      if (!renderer) {
        renderer = viewer(window.THREE)
        renderer.reset()
      }
      renderer.show(data)
    } catch (err) {
      console.warn(err)
      throw Error('webgl')
    }
    canvas.style.visibility = 'visible'
    const arrived = performance.now()
    const intervals = last ? [...last.intervals.slice(-4), arrived - last.arrived] : []
    last = { views: data.views, time: data.time, count: data.count, arrived, intervals }
    controls()
    notice('')
    updateStamp()
    hold.disabled = false
  } catch (err) {
    if (token !== epoch) return
    const code = err.message
    failed = code !== 'busy'
    delay = 4500
    if (!failed && last) return
    last = null
    stamp.textContent = ''
    canvas.style.visibility = 'hidden'
    hold.disabled = true
    controls()
    badge.textContent = failed ? text('No cloud', '暂无点云') : 'π⁴'
    notice(problems[code] || problems.unavailable, failed)
  } finally {
    working = false
    if (running && !picking && !frozen && !failed)
      timer = setTimeout(request, token === epoch ? delay : 0)
  }
}
function sync() {
  const enabled = selected && !document.hidden && !$('#no-digital-twin').checked
  if (enabled === running) return
  running = enabled
  epoch++
  clearTimeout(timer)
  if (!running) {
    endPick()
    if (!frozen) {
      canvas.style.visibility = 'hidden'
      last = null
      stamp.textContent = ''
    }
  } else {
    failed = false
    if (!frozen) request()
    else updateStamp()
  }
}
function setHold(flag) {
  picking = false
  frozen = flag
  hold.classList.toggle('on', flag)
  hold.setAttribute('aria-pressed', String(flag))
  hold.textContent = flag ? text('Resume', '继续') : text('Freeze', '定格')
  epoch++
  clearTimeout(timer)
  if (!flag) {
    last = null
    canvas.style.visibility = 'hidden'
    hold.disabled = true
    stamp.textContent = ''
  }
  controls()
  updateStamp()
  if (running && !flag) request()
}
function choose(next) {
  if (next === selected) return
  selected = next
  tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(Boolean(i) === selected)))
  panel.hidden = !next
  scene.classList.toggle('show-cloud', next)
  $('#camera').parentElement.hidden = next
  $('.cloud-views').hidden = !next
  hold.hidden = false
  if (!next) {
    sync()
    setHold(false)
  } else {
    hold.disabled = true
    sync()
  }
}
inputs.onchange = quality.onchange = () => {
  if (region) {
    region = null
    renderer?.reset()
  }
  // Keep the current orbit. Discard late replies, even if the old view was frozen.
  failed = false
  notice(text('Updating reconstruction…', '正在切换重建模式…'))
  badge.textContent = text('Switching…', '切换中…')
  setHold(false)
}
tabs[0].onclick = () => choose(false)
tabs[1].onclick = () => choose(true)
hold.onclick = () => setHold(!frozen)
retry.onclick = () => {
  failed = false
  request()
}
direction.onchange = () => renderer?.reset()
$('#view').addEventListener('click', () => {
  if (selected) {
    direction.value = 'oblique'
    renderer?.reset()
  }
})
$('#no-digital-twin').addEventListener('change', sync)
document.addEventListener('visibilitychange', sync)
setInterval(() => {
  if (running && last) updateStamp()
  else if (running && !picking && working && performance.now() - requested > 5000)
    notice(text('Loading π⁴ on the GPU…', '正在加载 π⁴，首次重建需要一些时间…'))
}, 1000)

if (location.hash === '#pi4') choose(true)
