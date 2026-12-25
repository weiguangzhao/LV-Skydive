import { en, message } from './lang.js'
import { createPlot } from './joint-plot.js'
import { createRightTare } from './tactile.js'
import { localPreview, stationSocket } from './runtime.js'
const $ = (selector) => document.querySelector(selector)
const sides = ['left', 'right'],
  fingers = en ? ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] : ['拇', '食', '中', '无名', '小']
const names = en
  ? { left: 'Left ', right: 'Right ', arm: 'arm', hand: 'hand' }
  : { left: '左', right: '右', arm: '臂', hand: '手' }
const cameraNames = en
  ? { scene: 'Scene 1', scene2: 'Scene 2', left: 'Left wrist', right: 'Right wrist' }
  : { scene: '第三视角 1', scene2: '第三视角 2', left: '左腕', right: '右腕' }
const cameraOrder = [
  'scene.color',
  'scene.depth',
  'left.color',
  'left.depth',
  'scene2.color',
  'scene2.depth',
  'right.color',
  'right.depth',
]
const modes = en
  ? {
      sim: localPreview ? 'Offline preview' : 'Simulation',
      cameras: 'Live sensors · Sim motion',
      real: 'Live hardware',
    }
  : { sim: localPreview ? '本机离线预览' : '工位模拟', cameras: '实景 · 模拟控制', real: '工位 · 真机' }
let simulator
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const charts = {},
  frames = []
let cameraCount = 0
let socket,
  video,
  info,
  state,
  twin,
  drag,
  connected = false,
  notice,
  loading = false,
  preview = false,
  lastPose
function send(msg) {
  if (localPreview) {
    simulator?.send(msg)
    return
  }
  if (connected && socket.readyState === 1)
    socket.send(JSON.stringify({ ...msg, generation: state?.generation }))
}
function showError(text) {
  $('#error').textContent = message(text)
  clearTimeout(notice)
  notice = setTimeout(() => ($('#error').textContent = ''), 7000)
}
function expand(el) {
  const old = $('.large')
  old?.classList.remove('large')
  document.body.classList.toggle('expanded', !!el && old !== el)
  if (el && old !== el) el.classList.add('large')
}
function loadFile(name) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.onload = resolve
    script.onerror = () => reject(new Error(name))
    script.src = 'hand/' + name + '.js'
    document.head.append(script)
  })
}
async function loadTwin() {
  if (loading || twin || (localPreview && !simulator) || $('#no-digital-twin').checked) return
  loading = true
  try {
    const files = localPreview
      ? ['three.min', 'SkydiveMeshes', 'wave-scene']
      : ['three.min', 'SkydiveRig', 'SkydiveMeshes', 'kinematics', 'wave-model', 'wave-scene']
    for (const file of files) await loadFile(file)
    const brackets = {}
    await Promise.all(
      sides.map(async (side) => {
        const r = await fetch('hand/' + side + '.stl')
        if (!r.ok) throw Error(side + ' STL ' + r.status)
        brackets[side] = await r.arrayBuffer()
      })
    )
    if (!localPreview) $('#rig').style.visibility = 'hidden'
    twin = window.WaveViewer(
      $('#rig'),
      (hit) => choose(hit.side, hit.link === undefined ? 'hand' : 'arm'),
      brackets
    )
    setView()
    $('#render-note').hidden = true
    paint()
    if (localPreview) simulator.mount(brackets, frames)
  } catch (e) {
    $('#render-note').textContent =
      (en ? 'Model failed to load · ' : '模型加载失败 · ') + message(e.message)
    console.error(e)
  } finally {
    loading = false
  }
}
function setView() {
  if (!twin) return
  const v = $('#camera').value
  twin.view(sides.includes(v) ? 'single' : v === 'top' ? 'arms' : v, v)
  twin.reset()
  if (v === 'top') twin.overhead()
}
$('#camera').onchange = setView
$('#view').onclick = () => {
  if (!$('.scene').classList.contains('show-cloud')) setView()
}
$('#pose').onclick = () => {
  preview = !preview
  $('#pose').textContent = preview
    ? en
      ? 'Target'
      : '目标'
    : localPreview
      ? en
        ? 'Simulated'
        : '模拟'
      : en
        ? 'Actual'
        : '实际'
  $('#pose').classList.toggle('on', preview)
  paint()
}
function updateTwin() {
  if (!twin || $('#no-digital-twin').checked) return
  const pose = { left: {}, right: {} }
  const offline = []
  for (const s of sides)
    for (const k of ['arm', 'hand']) {
      const d = state.devices[s][k]
      const values = preview ? d.target : d.actual
      if (!connected || !d.online || !values?.length) offline.push(names[s] + names[k])
      // Draft targets belong to the chart only. The twin follows the selected feedback stream.
      if (values?.length) pose[s][k] = values
    }
  // Keep missing feedback distinct from the illustrative startup pose.
  $('#rig').style.visibility = offline.length ? 'hidden' : ''
  if (offline.length) {
    $('.scene-note').textContent =
      offline.join(en ? ', ' : '、') + (en ? ' · Feedback unavailable' : ' · 暂无反馈')
    return
  }
  $('.scene-note').textContent = en
    ? (preview ? 'Target' : localPreview ? 'Simulated' : 'Actual') + ' · Drag to rotate / Scroll to zoom'
    : (preview ? '目标姿态' : localPreview ? '模拟姿态' : '实测姿态') + ' · 拖动旋转 / 滚轮缩放'
  const signature = JSON.stringify(pose)
  if (signature !== lastPose) {
    twin.update(pose)
    lastPose = signature
  }
}
for (const id of ['no-tac-info', 'no-digital-twin']) {
  const box = $('#' + id)
  box.checked = !localPreview && sessionStorage.getItem(id) === '1'
  if (localPreview && id === 'no-tac-info') {
    box.checked = true
    box.parentElement.hidden = true
  }
  const apply = () => document.body.classList.toggle(id, box.checked)
  apply()
  box.onchange = () => {
    expand(null)
    apply()
    sessionStorage.setItem(id, box.checked ? '1' : '0')
    loadTwin()
    paint()
  }
}
if (!localPreview) loadTwin()
function cancelDrag() {
  drag = null
  paint()
}
$('.zoom').onclick = () => expand($('.scene'))
window.addEventListener('blur', () => {
  if (drag) cancelDrag()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    expand(null)
    cancelDrag()
  }
})
$('#home').onclick = () => resetDevice()
$('#toggle').onclick = () => {
  cancelDrag()
  send({ op: 'activate', on: !state.active })
}
$('#off').onclick = () => {
  cancelDrag()
  send({ op: 'disable' })
}
function reconnectArm(side) {
  if (!connected || !state.devices[side].arm.canReconnect) return
  cancelDrag()
  const name = names[side] + names.arm
  const prompt = en
    ? 'Reconnect ' +
      name +
      '? Clear the fault at the robot and activate FCI first. Franky sets default collision thresholds. No motion will be sent.'
    : '重连' + name + '？请先在现场解除保护并激活 FCI。Franky 会写入默认碰撞阈值，重连不会发送运动指令。'
  if (info.mode !== 'real' || confirm(prompt)) send({ op: 'reconnect', side, kind: 'arm' })
}
function resetDevice(side, kind) {
  cancelDrag()
  const device = side ? names[side] + names[kind] : en ? 'both arms' : '双臂'
  if (
    info.mode !== 'real' ||
    confirm(
      en
        ? 'Reset ' + device + '? Check the motion area and hand load first.'
        : '确认复位' + device + '？请核对运动空间和手部负载。'
    )
  )
    send({ op: 'home', side, kind })
}
function available(s, k) {
  return connected && state.active && state.devices[s][k].ready
}
function choose(side, kind) {
  const panel = charts[side + kind]?.panel
  if (!panel) return
  panel.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  panel.animate([{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: 'none' }], 900)
}
function buildChart(side, kind) {
  const hand = kind === 'hand'
  const panel = charts[side + kind].panel
  panel.classList.toggle('hand', hand)
  panel.innerHTML =
    '<header><strong>' +
    names[side] +
    names[kind] +
    ' · ' +
    (hand ? 22 : 7) +
    '</strong>' +
    '<span class="meta"></span><span class="status"></span><button class="reset">' +
    (en ? 'Reset' : names[side] + names[kind] + '复位') +
    '</button>' +
    '<button class="enlarge" title="放大关节画板"><svg><use href="#expand"/></svg></button></header>' +
    '<div class="chart-key"><span><i></i>实际</span><span><i class="target"></i>目标</span>' +
    '<span><i class="bound"></i>关节范围</span><span class="units">角度 °</span></div>' +
    '<div class="axes"></div>'
  if (en) {
    panel.querySelector('.enlarge').title = 'Expand joint chart'
    panel.querySelector('.chart-key').innerHTML =
      '<span><i></i>Actual</span><span><i class="target"></i>Target</span><span><i class="bound"></i>Limits</span><span class="units">Angle °</span>'
  }
  if (!hand) {
    const button = document.createElement('button')
    button.className = 'reconnect'
    button.hidden = true
    button.textContent = en ? 'Reconnect' : names[side] + '臂重连'
    button.onclick = () => reconnectArm(side)
    panel.querySelector('.reset').after(button)
  }
  panel.querySelector('.reset').onclick = () => resetDevice(side, kind)
  panel.querySelector('.enlarge').onclick = () => expand(panel)
  const container = panel.querySelector('.axes')
  const limits = info[kind + 'Limits']
  const axes = limits.map((range, i) => buildAxis(side, kind, i, range))
  const plot = createPlot(
    container,
    hand,
    side === 'right',
    limits,
    axes.map((a) => a.track)
  )
  charts[side + kind] = { panel, axes, plot, status: panel.querySelector('.status') }
}
function buildAxis(side, kind, i, [min, max]) {
  const track = document.createElement('div')
  track.className = 'axis track'
  const name =
    kind === 'hand' ? fingers[windowFinger(i)] + (en ? ' · ' : '指 · ') + info.names[i] : 'J' + (i + 1)
  track.setAttribute('aria-label', name + ' · ' + min + '° ～ ' + max + '°')
  function valueAt(y) {
    const r = track.getBoundingClientRect()
    const plot = charts[side + kind].plot
    const x = clamp(plot.max - ((y - r.top) * (plot.max - plot.min)) / r.height, min, max)
    return clamp(Math.round(x * 10) / 10, min, max)
  }
  function own(e) {
    return drag?.track === track && drag.id === e.pointerId
  }
  track.onpointerdown = (e) => {
    if (e.button !== 0 || drag || !available(side, kind)) return
    e.preventDefault()
    track.setPointerCapture(e.pointerId)
    drag = {
      side,
      kind,
      i,
      id: e.pointerId,
      track,
      values: Array(charts[side + kind].axes.length).fill(null),
      x: e.clientX,
      y: e.clientY,
      column: i,
      anchorY: e.clientY,
    }
    drag.values[i] = valueAt(e.clientY)
    paint()
  }
  track.onpointermove = (e) => {
    if (!own(e)) return
    for (const sample of e.getCoalescedEvents?.() || []) sampleStroke(sample)
    sampleStroke(e)
    paint()
  }
  track.onpointerup = (e) => {
    if (!own(e)) return
    sampleStroke(e)
    const { values } = drag
    drag = null
    if (available(side, kind)) {
      send({ op: 'pose', side, kind, values })
    }
    paint()
  }
  track.onpointercancel = track.onlostpointercapture = (e) => {
    if (own(e)) cancelDrag()
  }
  return { track, valueAt }
}
// Pointer capture keeps a horizontal stroke in its original chart. Sample
// skipped tracks at the intersection of the stroke and each joint rail.
function sampleStroke(e) {
  const { axes } = charts[drag.side + drag.kind]
  const x = e.clientX,
    y = e.clientY

  const rects = axes.map((a) => a.track.getBoundingClientRect())
  const hit =
    x < rects[0].left
      ? 0
      : x > rects.at(-1).right
        ? axes.length - 1
        : rects.findIndex((r) => x >= r.left && x <= r.right)
  if (hit < 0) return
  const prev = drag.column
  const railX = (j) => rects[j].left + rects[j].width / 2
  const crossing = (j) => {
    if (x === drag.x) return null
    const t = (railX(j) - drag.x) / (x - drag.x)
    return t >= 0 && t <= 1 ? drag.y + t * (y - drag.y) : null
  }
  // While drawing diagonally, keep the angle at the rail, not the
  // angle at the far edge of its column. Vertical edits replace it.
  if (hit !== prev) {
    drag.values[prev] = axes[prev].valueAt(crossing(prev) ?? drag.anchorY)
    const step = Math.sign(hit - prev)
    for (let j = prev + step; j !== hit; j += step) {
      drag.values[j] = axes[j].valueAt(crossing(j) ?? y)
    }
    drag.column = hit
    drag.anchorY = crossing(hit) ?? y
  } else if (x === drag.x && y !== drag.y) {
    drag.anchorY = y
  } else {
    drag.anchorY = crossing(hit) ?? drag.anchorY
  }
  drag.values[hit] = axes[hit].valueAt(y)
  drag.x = x
  drag.y = y
}
function windowFinger(i) {
  return i < 5 ? 0 : i < 9 ? 1 : i < 13 ? 2 : i < 17 ? 3 : 4
}
function layout() {
  for (const chart of Object.values(charts)) chart.plot.dispose()
  $('#controls').replaceChildren()
  for (const s of sides)
    for (const k of ['arm', 'hand']) {
      const panel = document.createElement('section')
      panel.className = 'panel arm ' + s
      $('#controls').append(panel)
      panel.dataset.kind = k
      charts[s + k] = { panel }
      buildChart(s, k)
    }
  $('#mode').textContent = modes[info.mode]
  $('#mode').dataset.mode = info.mode
  const dualScene = info.channels.includes('scene2.color')
  $('#feeds').classList.toggle('dual-scene', dualScene)
  $('#range').textContent = localPreview
    ? en
      ? 'Rendered from the 3D model'
      : '场景及腕部均为模型渲染'
    : info.depthRanges?.scene
      ? (en ? (dualScene ? 'Scenes ' : 'Scene ') : '场景 ') +
        info.depthRanges.scene.join('–') +
        (en ? ' m · Wrists ' : ' m · 腕部 ') +
        info.depth.join('–') +
        ' m'
      : (en ? 'Depth ' : '深度 ') + info.depth.join('–') + ' m'
  $('#scale').textContent = localPreview ? '' : info.scale + (en ? ' · rel.' : ' · 相对值')
  rightTare?.detach()
  // Map the wire IDs by name. IDs 6–15 remain reserved for the ten fingertips.
  if (frames.length) {
    for (const f of frames) if (f.url) URL.revokeObjectURL(f.url)
    frames.length = 0
    $('#feeds').replaceChildren()
    $('#pads').replaceChildren()
  }
  cameraCount = 0
  info.channels.forEach((name, i) => {
    const [side, view] = name.split('.')
    const camera = !view.startsWith('tip')
    const finger = camera ? null : Number(view.slice(3))
    const title = camera
      ? cameraNames[side] + ' · ' + (view === 'color' ? 'RGB' : en ? 'Depth' : '深度')
      : names[side] + fingers[finger] + (en ? '' : '指')
    const label = camera
      ? title
      : en
        ? title.replace('Left ', 'L ').replace('Right ', 'R ')
        : title.replace(/指$/, '')
    const box = document.createElement('figure')
    const img = document.createElement('img')
    img.alt = title
    const caption = document.createElement('figcaption')
    caption.textContent = label
    box.append(img, caption)
    if (camera) {
      cameraCount++
      box.style.order = dualScene ? cameraOrder.indexOf(name) : Math.floor(i / 2) + (i % 2) * 3
      const range = info.depthRanges?.[side]
      if (view === 'depth' && range) box.dataset.range = ' · ' + range.join('–') + ' m'
    } else box.style.order = finger * 2 + (side === 'right' ? 1 : 0)
    box.onclick = () => expand(box)
    $(camera ? '#feeds' : '#pads').append(box)
    frames.push({ box, img, camera, title })
  })
  if (!localPreview && !rightTare && info.channels.includes('right.tip0') && $('#zero-right'))
    rightTare = createRightTare({
      getState: () => state,
      videoReady: () => connected && video?.readyState === WebSocket.OPEN,
      getFrame: (name) => frames[info.channels.indexOf(name)],
      showError,
    })
  rightTare?.attach()
}
function paint() {
  if (!state || !info) return
  if (drag && !available(drag.side, drag.kind)) drag = null
  const { phase, devices, active } = state
  const homing = phase === 'homing'
  $('#home').disabled = !connected || homing || !sides.every((s) => devices[s].arm.ready)
  $('#off').disabled = !connected
  $('#toggle').disabled = !connected || homing
  $('#toggle span').textContent = en
    ? active
      ? 'Pause input'
      : 'Enable control'
    : active
      ? '暂停输入'
      : '激活控制'
  $('#led').classList.toggle('up', connected)
  $('#phase').textContent = en
    ? !connected
      ? 'Disconnected'
      : homing
        ? 'Resetting'
        : active
          ? 'Enabled'
          : 'Standby'
    : !connected
      ? '连接已断开'
      : homing
        ? '复位中'
        : active
          ? '已激活'
          : '待激活'
  const warnings = []
  for (const s of sides)
    for (const k of ['arm', 'hand']) {
      const { panel, axes, status } = charts[s + k],
        d = devices[s][k]
      if (d.issue || d.status.includes('未到位'))
        warnings.push(names[s] + names[k] + ' ' + message(d.status))
      panel.querySelector('.meta').textContent =
        k === 'arm' ? info.sides[s] : d.address.split(' ')[0] || 'Wave SE'
      const reset = panel.querySelector('.reset')
      reset.disabled = !connected || homing || !d.ready
      if (k === 'arm') {
        const retry = panel.querySelector('.reconnect')
        const failed = d.canReconnect !== undefined && !!d.issue
        reset.hidden = failed || d.status === '重连中'
        retry.hidden = !reset.hidden
        retry.disabled = !connected || homing || !d.canReconnect
        if (failed && d.canReconnect)
          warnings.push(
            en ? 'Clear the fault, activate FCI, then reconnect' : '现场解除保护并激活 FCI 后，点击重连'
          )
      }
      status.textContent = en
        ? !connected
          ? 'Offline'
          : d.issue
            ? 'Fault'
            : message(d.status)
        : !connected
          ? '已断开'
          : d.issue
            ? d.status.length <= 12
              ? d.status
              : '设备异常'
            : d.status
      status.title = message(d.status) + ' ' + d.address
      status.className = 'status ' + (connected && d.online ? 'up' : 'bad')
      panel.classList.toggle('active', active && connected)
      const activeDrag = drag?.side === s && drag.kind === k ? drag : null
      const draft = activeDrag?.values
      const goal = d.online ? d.target.map((v, i) => draft?.[i] ?? v) : []
      const actual = d.online ? d.actual : []
      const disabled = String(!available(s, k))
      axes.forEach(({ track }, i) => {
        track.classList.toggle('drag', draft?.[i] != null)
        track.setAttribute('aria-disabled', disabled)
      })
      charts[s + k].plot.update({ actual, goal, draft, selected: activeDrag?.column ?? -1 })
    }
  $('#hint').textContent = en
    ? !connected
      ? 'Reconnecting · Sent commands may still execute'
      : warnings.length
        ? warnings.join(' / ')
        : homing
          ? 'Enable control again after reset'
          : active
            ? 'Click or drag across joints. Release to send. Esc cancels. Wait for the device to reach its target before editing again.'
            : 'No reset required · Pausing input does not stop motion'
    : !connected
      ? '正在重连 · 断开页面不会停止已发动作'
      : warnings.length
        ? warnings.join(' / ')
        : homing
          ? '复位结束后请重新激活'
          : active
            ? '点击或横划关节，松开发送 · Esc 取消草稿 · 同一设备到位后可继续操作'
            : '激活无需复位 · 暂停输入不停止已有动作'
  let live = 0
  info.channels.forEach((name, i) => {
    const cam = state.cameras[name],
      f = frames[i]
    const ok = connected && cam?.live && (localPreview || Date.now() - (f.time || 0) < 2000)
    f.box.classList.toggle('live', ok)
    f.box.title = localPreview
      ? i % 2
        ? en
          ? 'Model depth · Yellow is near, blue is far'
          : '模型深度示意 · 近黄远蓝'
        : en
          ? 'Virtual camera'
          : '虚拟相机'
      : message(cam?.error) || f.title + (f.box.dataset.range || '')
    if (f.camera && ok) live++
  })
  rightTare?.check()
  $('#online').textContent = localPreview ? (en ? 'Virtual' : '虚拟视角') : live + ' / ' + cameraCount
  updateTwin()
}
function stream() {
  video?.close()
  const channel = (video = stationSocket('/video'))
  channel.onopen = () => channel.send('next')
  channel.onmessage = (e) => {
    if (channel !== video) return
    if (typeof e.data === 'string') {
      setTimeout(() => {
        if (channel.readyState === 1) channel.send('next')
      }, 42)
      return
    }
    e.data
      .slice(0, 1)
      .arrayBuffer()
      .then((buf) => {
        const f = frames[new Uint8Array(buf)[0]]
        if (!f || channel !== video) return
        if (f.url) URL.revokeObjectURL(f.url)
        f.img.src = f.url = URL.createObjectURL(e.data.slice(1, undefined, 'image/jpeg'))
        f.time = Date.now()
      })
  }
  channel.onclose = () => {
    if (channel !== video) return
    rightTare?.reset()
    setTimeout(() => {
      if (connected && channel === video) stream()
    }, 1500)
  }
}
function connect() {
  socket = stationSocket('/control')
  socket.onmessage = (e) => {
    const data = JSON.parse(e.data)
    if (data.info) {
      state = null
      info = data.info
      $('#rig').style.visibility = 'hidden'
      layout()
      stream()
    }
    if (data.state) {
      const next = data.state
      if (state?.generation !== next.generation) drag = null
      for (const side of sides) {
        if (state?.devices[side].arm.recovering && next.devices[side].arm.ready)
          showError(
            names[side] + names.arm + (en ? ' ready. Enable control again.' : '已恢复，请重新激活控制')
          )
      }
      // Each hand repeats its timed-out command ID until the next command.
      const resetMiss =
        state &&
        sides.some((side) => {
          const id = next.devices[side].hand.resetTimeoutSeq
          return id != null && id !== state.devices[side].hand.resetTimeoutSeq
        })
      connected = true
      state = next
      paint()
      if (resetMiss) $('#reset-incomplete').show()
    }
    if (data.error) showError(data.error)
  }
  socket.onclose = () => {
    rightTare?.reset()
    connected = false
    drag = null
    video?.close()
    paint()
    $('#rig').style.visibility = 'hidden'
    $('#led').classList.remove('up')
    $('#phase').textContent = en ? 'Disconnected' : '连接已断开'
    $('#hint').textContent = en
      ? 'Reconnecting. Check the backend and SSH tunnel. Disconnecting does not disable devices.'
      : '请检查工位后端与 SSH 隧道。正在重连，断开网页不会自动失能。'
    setTimeout(connect, 1600)
  }
}
async function startPreview() {
  $('#hint').textContent = en ? 'Loading local models' : '正在载入本机关节模型'
  document.title = en ? 'Skydive · Offline preview' : 'Skydive · 本机离线预览'
  for (const file of ['SkydiveRig', 'kinematics', 'wave-model']) await loadFile(file)
  const { makePreview } = await import('./preview.js')
  simulator = makePreview(paint)
  info = simulator.info
  state = simulator.state
  connected = true
  $('#pose').textContent = en ? 'Simulated' : '模拟'
  $('#duration').textContent = en ? 'Offline · No hardware connected' : '离线预览 · 未连接硬件'
  layout()
  paint()
  await loadTwin()
}
let rightTare
if (localPreview)
  startPreview().catch((e) => {
    console.error(e)
    $('#phase').textContent = en ? 'Preview unavailable' : '预览载入失败'
    $('#hint').textContent = e.message
  })
else {
  connect()
  import('./pi4.js').catch((error) => {
    console.error(error)
    showError(en ? 'Cloud viewer unavailable' : '点云视图加载失败')
  })
}
