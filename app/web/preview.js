import { en } from './lang.js'
// Browser-local kinematic preview. No sockets, hardware drivers or sensor readings.
export function makePreview(paint) {
  const model = window.WaveModel
  const base = model.start()
  const devices = {},
    cameras = {},
    jobs = new Map()
  const channels = ['scene', 'left', 'right', 'scene2'].flatMap((side) => [
    side + '.color',
    side + '.depth',
  ])
  for (const channel of channels) cameras[channel] = { live: false }
  for (const side of model.sides) {
    devices[side] = {}
    for (const kind of ['arm', 'hand']) {
      const q = base[side][kind]
      devices[side][kind] = {
        actual: q.slice(),
        target: q.slice(),
        ready: true,
        online: true,
        status: '就绪',
        address: 'Wave',
        kind,
      }
    }
  }
  const info = {
    mode: 'sim',
    channels,
    names: model.names,
    sides: { left: 'FR3', right: 'FR3' },
    armLimits: model.armLimits,
    handLimits: window.SkydiveRig.handBounds.map((b) => b.map((x) => model.tenth(model.deg(x)))),
  }
  const state = { devices, cameras, active: false, phase: 'idle' }
  let frame = 0,
    renderViews,
    lastViews = 0
  function move(device, q, home = false) {
    const target =
      device.kind === 'hand'
        ? model.bounded(q)
        : q.map((x, i) => {
            const [lo, hi] = info.armLimits[i]
            return Math.max(lo, Math.min(hi, x))
          })
    const from = device.actual.slice()
    const span = Math.max(...target.map((x, i) => Math.abs(x - from[i])))
    jobs.set(device, { from, start: performance.now(), ms: Math.min(1400, 330 + span * 5), home })
    Object.assign(device, { target, status: home ? '复位中' : '运动中', ready: false })
    if (!frame) frame = requestAnimationFrame(advance)
  }
  function advance(now) {
    frame = 0
    for (const [d, job] of jobs) {
      const t = Math.min(1, Math.max(0, (now - job.start) / job.ms))
      const blend = d.kind === 'arm' ? model.blendArm : model.blendHand
      d.actual = blend(job.from, d.target, t)
      if (t === 1) {
        jobs.delete(d)
        Object.assign(d, { status: '就绪', ready: true, actual: d.target.slice() })
      }
    }
    if (![...jobs.values()].some((j) => j.home)) state.phase = 'idle'
    if (jobs.size) frame = requestAnimationFrame(advance)
    if (renderViews && (!jobs.size || now - lastViews > 280)) {
      lastViews = now
      renderViews()
    }
    paint()
  }
  function send({ op, on, side, kind, values }) {
    if (op === 'disable') {
      for (const d of jobs.keys())
        Object.assign(d, { ready: true, target: d.actual.slice(), status: '就绪' })
      jobs.clear()
      state.active = false
      state.phase = 'idle'
    } else if (state.phase !== 'homing') {
      if (op === 'activate') state.active = Boolean(on)
      if (op === 'pose' && state.active) {
        const d = devices[side][kind]
        if (d.ready)
          move(
            d,
            values.map((x, i) => x ?? d.target[i])
          )
      }
      if (op === 'home') {
        state.active = false
        state.phase = 'homing'
        for (const s of side ? [side] : model.sides)
          move(devices[s][kind || 'arm'], base[s][kind || 'arm'], true)
      }
    }
    paint()
  }
  function mount(brackets, frames) {
    try {
      renderViews = virtualCameras(brackets, frames, devices)
      renderViews()
      for (const name of channels) cameras[name].live = true
      paint()
    } catch (error) {
      renderViews = null
      document.querySelector('#range').textContent = en
        ? 'Virtual views unavailable'
        : '虚拟视角加载失败'
      console.warn(error)
    }
  }
  return { info, state, send, mount }
}

// Illustrative views of the same joint vectors, with depth from camera-space geometry.
function virtualCameras(brackets, frames, devices) {
  const T = window.THREE
  const { scene, rigs } = window.previewRig(brackets)
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
  renderer.setSize(480, 360, false)
  const rgb = new T.Color(0xc8d8ea),
    dark = new T.Color(0x10203a)
  const cam = new T.PerspectiveCamera(44, 4 / 3, 0.015, 5)
  const vec = (...p) => new T.Vector3(...p)
  const depth = new T.ShaderMaterial({
    uniforms: { limits: { value: new T.Vector2() } },
    vertexShader: `varying float dist;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        dist=-p.z;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `varying float dist;
      uniform vec2 limits;
      void main(){
        float z=smoothstep(limits.x,limits.y,dist);
        vec3 nearColor=vec3(1.,.77,.19), midColor=vec3(.08,.82,.81), farColor=vec3(.08,.16,.42);
        vec3 color=mix(nearColor,midColor,smoothstep(.0,.52,z));
        gl_FragColor=vec4(mix(color,farColor,smoothstep(.45,1.,z)),1.);
      }`,
  })
  function pair(index, eye, at, up, fov, lo, hi) {
    cam.fov = fov
    cam.position.copy(eye)
    cam.up.copy(up)
    cam.lookAt(at)
    cam.updateProjectionMatrix()
    depth.uniforms.limits.value.set(lo, hi)
    for (let i = 0; i < 2; i++) {
      scene.overrideMaterial = i ? depth : null
      scene.background = i ? dark : rgb
      renderer.render(scene, cam)
      frames[index + i].img.src = renderer.domElement.toDataURL('image/jpeg', 0.88)
    }
  }
  return () => {
    for (const rig of rigs) {
      const d = devices[rig.side]
      rig.apply({ arm: d.arm.actual, hand: d.hand.actual })
    }
    scene.updateMatrixWorld(true)
    pair(0, vec(0, 1.86, 1.17), vec(0, 0.18, 0.56), vec(0, 0, 1), 39, 1.18, 2.32)
    // Alternate oblique view for the offline preview, not a calibrated camera pose.
    pair(6, vec(1.58, 0.85, 1.32), vec(0, 0.18, 0.53), vec(0, 0, 1), 42, 1.05, 2.55)
    rigs.forEach(({ mount }, i) => {
      const s = i ? 1 : -1
      const axis = (x, y, z) => mount.localToWorld(vec(x, y, z))
      const up = vec(0, s, 0).transformDirection(mount.matrixWorld)
      pair(2 + 2 * i, axis(0.145, s * 0.09, 0.008), axis(0.006, 0, 0.138), up, 67, 0.06, 0.4)
    })
    scene.overrideMaterial = null
  }
}
