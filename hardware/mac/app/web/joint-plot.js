import { en } from './lang.js'
// Compact joint-index plots based on Left Direct v3 wave-board.js.
// The drawing and pointer hit boxes share one degree scale per device.
export function createPlot(container, hand, right, limits, tracks) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const grid = document.createElement('div')
  grid.className = 'hit-grid'
  grid.style.gridTemplateColumns = 'repeat(' + limits.length + ',1fr)'
  grid.append(...tracks)
  container.append(canvas, grid)
  const accent = right ? '#008978' : '#245de3'
  const labels = en
    ? ['Thumb', 'Index', 'Middle', 'Ring', 'Little']
    : ['拇指', '食指', '中指', '无名指', '小指']
  const groups = hand ? [0, 5, 9, 13, 17, 22] : [0, 1, 2, 3, 4, 5, 6, 7]
  const ticks = hand ? [-30, 0, 30, 60, 90, 105] : [-180, -90, 0, 90, 180, 270]
  const min = Math.min(hand ? -35 : -195, ...limits.map(([a]) => a))
  const max = Math.max(hand ? 110 : 285, ...limits.map(([, b]) => b))
  let data,
    hover = -1,
    signature,
    frame
  const bubble = document.createElement('div')
  bubble.className = 'joint-tip'
  bubble.hidden = true
  container.append(bubble)
  const fmt = (v) => (Number.isFinite(v) ? Number(v.toFixed(1)) + '°' : '—')
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw)
  }
  tracks.forEach((track, i) => {
    track.onpointerenter = () => {
      hover = i
      schedule()
    }
    track.onpointerleave = () => {
      hover = -1
      schedule()
    }
  })
  function draw() {
    frame = 0
    const w = container.clientWidth,
      h = container.clientHeight
    if (!data || !w || !h) return
    const { actual, goal, draft, selected } = data
    const compact = w < 580 || h < 240
    const left = compact ? (hand ? 30 : 35) : 43,
      end = w - (compact ? 4 : 10)
    const top = compact ? 21 : 27,
      bottom = h - (compact ? 21 : 26)
    const step = (end - left) / limits.length
    const x = (i) => left + (i + 0.5) * step
    const y = (a) => top + ((max - a) / (max - min)) * (bottom - top)
    const d = Math.min(3, devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
      canvas.width = Math.round(w * d)
      canvas.height = Math.round(h * d)
    }
    grid.style.inset = [top, w - end, h - bottom, left].map((v) => v + 'px').join(' ')
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.textBaseline = 'middle'
    function text(str, xx, yy, size, color, bold = false, align = 'center', width = w) {
      ctx.font = (bold ? '600 ' : '400 ') + size + 'px "Segoe UI","Microsoft YaHei",sans-serif'
      ctx.fillStyle = color
      ctx.textAlign = align
      ctx.fillText(str, xx, yy, width)
    }
    function line(points, color, width = 1, dash = []) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.setLineDash(dash)
      ctx.beginPath()
      points.forEach(([xx, yy], i) => (i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy)))
      ctx.stroke()
      ctx.setLineDash([])
    }
    const focus = selected >= 0 ? selected : hover
    groups.slice(0, -1).forEach((first, j) => {
      const start = left + first * step,
        span = (groups[j + 1] - first) * step
      const active = focus >= first && focus < groups[j + 1]
      ctx.fillStyle = j % 2 ? '#f3f6fa' : '#f9fbfe'
      ctx.fillRect(start, top, span, bottom - top)
      ctx.fillStyle = active ? (right ? '#d6f5ef' : '#e6efff') : '#f0f4f9'
      ctx.fillRect(start + 1, 0, span - 2, top - 3)
      text(
        hand ? labels[j] : fmt(goal[first]),
        start + span / 2,
        (top - 2) / 2,
        span < 46 ? 10 : 12,
        active ? accent : '#435a75',
        true,
        'center',
        span - 3
      )
    })
    limits.forEach((_, i) => {
      if (i === focus || draft?.[i] != null) {
        ctx.fillStyle = right ? '#dff5ef' : '#e2edff'
        ctx.fillRect(x(i) - step / 2, top, step, bottom - top)
      }
    })
    for (const a of ticks) {
      if (hand && a === 105 && bottom - top < 155) continue
      line(
        [
          [left, y(a)],
          [end, y(a)],
        ],
        a ? '#d9e2ec' : '#859fbb',
        a ? 1 : 1.2,
        a ? [3, 4] : []
      )
      text(a + '°', left - 5, y(a), compact ? 10 : 11, a ? '#637991' : '#334f6a', !a, 'right')
    }
    limits.forEach(([lo, hi], i) => {
      const xx = x(i)
      if (groups.includes(i))
        line(
          [
            [xx - step / 2, top],
            [xx - step / 2, bottom],
          ],
          '#d4dfeb'
        )
      line(
        [
          [xx, y(hi)],
          [xx, y(lo)],
        ],
        i === focus ? (right ? '#9edbd2' : '#b0cdf7') : '#dce5ef',
        Math.min(compact ? 8 : 13, step * 0.34)
      )
      const id = hand
        ? step < 27
          ? String(i + 1)
          : 'J' + String(i + 1).padStart(2, '0')
        : 'J' + (i + 1)
      text(id, xx, (h + bottom) / 2, step < 32 ? 10 : 12, i === focus ? accent : '#526983', i === focus)
    })
    const points = (q) => q.map((a, i) => [x(i), y(a)])
    const valid = (q) => q.length === limits.length && q.every(Number.isFinite)
    if (valid(goal)) {
      const target = points(goal)
      line(target, 'white', compact ? 4 : 5.6)
      line(target, accent, compact ? 2 : 2.7)
    }
    if (valid(actual)) {
      const measured = points(actual)
      line(measured, '#9355c2', 1.5, [4, 3])
      ctx.fillStyle = '#9355c2'
      for (const [xx, yy] of measured) ctx.fillRect(xx - 2.5, yy - 2.5, 5, 5)
    }
    if (valid(goal))
      points(goal).forEach(([xx, yy], i) => {
        ctx.fillStyle = i === focus ? accent : 'white'
        ctx.strokeStyle = i === focus ? 'white' : accent
        ctx.lineWidth = compact ? 1.6 : 2
        ctx.beginPath()
        ctx.arc(xx, yy, i === focus ? 5 : compact ? 3 : 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      })
    bubble.hidden = focus < 0
    if (focus >= 0) {
      bubble.textContent =
        'J' +
        (focus + 1) +
        (en ? '   Actual ' : '   实际 ') +
        fmt(actual[focus]) +
        (en ? '   Target ' : '   目标 ') +
        fmt(goal[focus])
      bubble.style.left =
        Math.max(0, Math.min(w - bubble.offsetWidth, x(focus) - bubble.offsetWidth / 2)) + 'px'
      bubble.style.top =
        (Number.isFinite(goal[focus]) && y(goal[focus]) < h / 2 ? bottom - 30 : top + 4) + 'px'
    }
  }
  const observer = new ResizeObserver(draw)
  observer.observe(container)
  return {
    min,
    max,
    dispose() {
      observer.disconnect()
      cancelAnimationFrame(frame)
    },
    update(next) {
      const key = JSON.stringify(next)
      if (key !== signature) {
        signature = key
        data = next
        schedule()
      }
    },
  }
}
