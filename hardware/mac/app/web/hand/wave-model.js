// All angles exposed to the editor and JSON files are in degrees. No device API.
;(function (root) {
  'use strict'
  const rig = root.SkydiveRig,
    arm = root.Fr3Kinematics
  const RAD = Math.PI / 180,
    deg = (x) => x / RAD,
    rad = (x) => x * RAD
  const sides = ['left', 'right'],
    fingers = ['拇指', '食指', '中指', '无名指', '小指']
  const groups = [
    [0, 1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20, 21],
  ]
  const names = rig.left.names
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
  const tenth = (v) => Math.round(v * 10) / 10
  // Reduce the limits to displayable tenths, rounding through the upstream radian precision.
  const bounds = rig.handBounds.map((range) => range.map((x) => tenth(deg(x))))
  function limits(q, i) {
    const [lo, hi] = bounds[i],
      lut = rig.lateral[i]
    if (!lut) return [lo, hi]
    const row = clamp(q[i - 1] + 49, 0, lut.length - 1)
    const a = Math.floor(row),
      t = row - a,
      b = Math.min(a + 1, lut.length - 1)
    const value = (k) => deg(lut[a][k] * (1 - t) + lut[b][k] * t)
    return [Math.max(lo, Math.ceil(value(0) * 10) / 10), Math.min(hi, Math.floor(value(1) * 10) / 10)]
  }
  function bounded(q) {
    const out = q.slice()
    for (let i = 0; i < 22; i++) out[i] = clamp(tenth(q[i]), ...limits(out, i))
    return out
  }
  // One clock for both arms and both hands, with zero endpoint velocity.
  function blendArm(from, to, progress) {
    if (progress <= 0) return from.slice()
    if (progress >= 1) return to.slice()
    const s = progress * progress * (3 - 2 * progress)
    return from.map((a, i) => a + (to[i] - a) * s)
  }
  function blendHand(from, to, progress) {
    // Side-swing limits depend on the flexion at this frame.
    const q = blendArm(from, to, progress)
    for (let i = 0; i < q.length; i++) q[i] = clamp(q[i], ...limits(q, i))
    return q
  }
  // Only a starting posture. Subsequent edits use the actual current joint vector.
  const rest = Array(22).fill(0)
  const home = [0, -45, 0, -135, 0, 90, 45]
  const start = () =>
    Object.fromEntries(sides.map((s) => [s, { arm: home.slice(), hand: rest.slice() }]))
  const armLimits = arm.limits.map(([l, h]) => [
    Math.ceil(deg(l) * 10) / 10,
    Math.floor(deg(h) * 10) / 10,
  ])
  function jog(q, axis, sign) {
    const d = Array(6).fill(0)
    d[axis] = (axis < 3 ? 5 : 1) * sign
    const next = arm.solveIncrement(q.map(rad), d, 'world').map(deg)
    if (next.some((v, i) => v < armLimits[i][0] || v > armLimits[i][1])) throw Error('limit')
    return next
  }
  const format = 'skydive.fr3-wave.offline.v1'
  const encode = (state) =>
    JSON.stringify(
      {
        format,
        units: 'deg',
        armModel: 'FR3',
        handModel: 'W01',
        handOrder: names,
        left: state.left,
        right: state.right,
      },
      null,
      2
    )
  function decode(data) {
    const obj = JSON.parse(data)
    if (
      obj?.format !== format ||
      obj.units !== 'deg' ||
      obj.armModel !== 'FR3' ||
      obj.handModel !== 'W01' ||
      JSON.stringify(obj.handOrder) !== JSON.stringify(names)
    )
      throw Error('姿态文件格式、型号或关节顺序不匹配')
    const next = {}
    for (const side of sides) {
      const { arm: a, hand: h } = obj[side] || {}
      if (
        !Array.isArray(a) ||
        !Array.isArray(h) ||
        a.length !== 7 ||
        h.length !== 22 ||
        ![...a, ...h].every(Number.isFinite)
      )
        throw Error('每侧需要 7 个臂关节角和 22 个手关节角')
      if (
        a.some((x, i) => x < armLimits[i][0] || x > armLimits[i][1]) ||
        h.some((x, i) => x < limits(h, i)[0] || x > limits(h, i)[1] || x !== tenth(x))
      )
        throw Error('关节角超出范围或精度不符')
      next[side] = { arm: a, hand: h }
    }
    return next
  }
  root.WaveModel = Object.freeze({
    sides,
    fingers,
    groups,
    names,
    limits,
    bounded,
    blendHand,
    blendArm,
    armLimits,
    home,
    start,
    jog,
    encode,
    decode,
    rad,
    deg,
    tenth,
  })
})(globalThis)
