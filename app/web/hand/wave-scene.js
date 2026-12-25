// Orthographic CAD viewer. Close-up and full rig use the same hand nodes and URDF transforms.
;(function (root) {
  'use strict'
  const T = root.THREE,
    W = root.WaveModel,
    rig = root.SkydiveRig
  const zAxis = new T.Vector3(0, 0, 1),
    v = (...xyz) => new T.Vector3(...xyz)
  const setPose = (node, { p, q }) => {
    node.position.fromArray(p)
    node.quaternion.fromArray(q)
  }
  const group = (parent) => {
    const o = new T.Group()
    parent?.add(o)
    return o
  }
  const mats = {},
    geometries = {}
  function geom(name) {
    if (geometries[name]) return geometries[name]
    const [n, lo, dx, encoded] = root.SkydiveMeshes[name]
    const src = atob(encoded),
      buf = new Uint8Array(src.length)
    for (let i = 0; i < src.length; i++) buf[i] = src.charCodeAt(i)
    const xyz = new Uint16Array(buf.buffer, 0, n * 3)
    const normals = new Int8Array(buf.buffer, n * 6, n * 3)
    const triangles = new Uint16Array(buf.buffer, 9 * n + (n % 2))
    const positions = Float32Array.from(xyz, (x, i) => lo[i % 3] + dx[i % 3] * x)
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(positions, 3))
    g.setAttribute('normal', new T.BufferAttribute(normals, 3, true))
    g.setIndex(new T.BufferAttribute(triangles, 1))
    g.computeBoundingSphere()
    geometries[name] = g
    return g
  }
  const colors = {
    '202_209_238': 0xe8e8e6,
    '255_255_255': 0xf2f3f5,
    '192_192_192': 0x9faab8,
    '64_64_64': 0x2c323d,
    '255_66_6': 0xf2471d,
    '0_0_0': 0x151921,
    '8_159_255': 0x139aff,
    '128_255_128': 0x10cf9a,
    '255_0_0': 0xd33434,
    '0_174_255': 0x1696ee,
    '210_210_239': 0xc4cad4,
  }
  function surface(color, roughness, metalness) {
    const key = [color, roughness, metalness].join('/')
    return (mats[key] ??= new T.MeshStandardMaterial({ color, roughness, metalness }))
  }
  function waveMaterial(name) {
    if (name.includes('elastomer')) return surface(0x222630, 0.74, 0.03)
    if (name.includes('VL') || name.includes('flange')) return surface(0x353e4c, 0.38, 0.54)
    if (name.includes('wrist')) return surface(0x191e26, 0.44, 0.33)
    return surface(0x242930, 0.37, 0.24)
  }
  function hand(side) {
    const src = rig[side],
      nodes = {},
      pivots = []
    const fingers = ['thumb', 'index', 'middle', 'ring', 'pinky']
    for (const [name, meshes] of Object.entries(src.links)) {
      const node = (nodes[name] = group())
      node.name = name
      for (const key of meshes) {
        const mesh = new T.Mesh(geom(key), waveMaterial(key))
        mesh.castShadow = true
        mesh.userData = { side, finger: fingers.indexOf(name.split('_')[1]) }
        node.add(mesh)
      }
    }
    for (const [parent, child, p, r, i] of src.joints) {
      const origin = group(nodes[parent])
      origin.position.fromArray(p)
      origin.rotation.set(...r, 'ZYX')
      origin.add(nodes[child])
      if (i >= 0) pivots[i] = nodes[child]
    }
    const tip = (i) => nodes[side + '_' + fingers[i] + '_fingertip'].getWorldPosition(v())
    return {
      root: nodes[side + '_hand_flange'],
      apply(q) {
        pivots.forEach((node, i) => (node.rotation.z = W.rad(q[i])))
      },
      distance() {
        return tip(0).distanceTo(tip(1)) * 1000
      },
    }
  }
  // Visual layout only. The editor and both controllers use each FR3's own
  // joint coordinates. No transform from this scene is sent to an actuator.
  const rigLayout = {
    spacing: 0.74,
    heading: Math.PI / 2,
    yaw: -0.62,
    pitch: 0.45,
    at: [0, 0.155, 0.278],
  }
  // STL coordinates in mm, referenced to the FR3 bolt circle on the top plate.
  function bracket(side, buffer) {
    const origin = [31.5, side === 'left' ? 64.04341 : 49.502, 142.04341]
    const src = new DataView(buffer),
      n = src.getUint32(80, true)
    if (84 + 50 * n !== src.byteLength) throw Error('Invalid bracket STL')
    const xyz = new Float32Array(n * 9)
    for (let i = 0; i < n; i++)
      for (let j = 0; j < 9; j++) {
        xyz[i * 9 + j] = (src.getFloat32(96 + i * 50 + j * 4, true) - origin[j % 3]) * 0.001
      }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(xyz, 3))
    g.computeVertexNormals()
    const mesh = new T.Mesh(g, surface(0x526177, 0.44, 0.45))
    mesh.userData = { side, link: 7 }
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  function arm(side, parent, buffer) {
    const base = group(parent),
      sign = side === 'left' ? 1 : -1
    // Illustrative base and flange placement; no physical calibration.
    base.position.x = (-sign * rigLayout.spacing) / 2
    base.rotation.z = rigLayout.heading
    const links = rig.arm.map((parts, i) => {
      const node = group(base)
      for (const [name, color] of parts) {
        const mesh = new T.Mesh(geom(name), surface(colors[color], 0.48, 0.14))
        if (i === 7) mesh.rotation.z = Math.PI / 4
        mesh.userData = { side, link: i }
        node.add(mesh)
      }
      return node
    })
    const flange = group(base),
      adapter = group(flange),
      mount = group(adapter)
    // STL +Z faces the flange. Both hands point forward at J7 = 90 deg
    // with J1-J6 at home. Apply the fixed offset in the flange frame.
    const forwardJ7 = W.rad(90)
    adapter.rotation.set(Math.PI, 0, -forwardJ7, 'ZYX')
    adapter.add(bracket(side, buffer))
    // Wave +Z is finger length, +X the palm normal.
    mount.position.set(0.004, 0, -0.078)
    mount.quaternion.setFromRotationMatrix(
      new T.Matrix4().makeBasis(v(0, -sign, 0), v(0, 0, -sign), v(1, 0, 0))
    )
    // Roll the Wave about its own forward axis through the wrist center.
    // Left and right thumb edges tilt toward one another. The bracket stays fixed.
    const inwardRoll = W.rad(45)
    mount.rotateZ(sign * inwardRoll)
    base.traverse((obj) => {
      if (obj.isMesh) obj.castShadow = obj.receiveShadow = true
    })
    return {
      mount,
      base,
      apply(q) {
        const model = root.Fr3Kinematics.fk(q.map(W.rad))
        model.links.forEach((pose, i) => setPose(links[i], pose))
        setPose(flange, model.flange)
      },
    }
  }
  function lighting(scene) {
    scene.add(new T.HemisphereLight(0xf2f6ff, 0xc6d0e7, 1.16))
    const key = (c, intensity, ...p) => {
      const light = new T.DirectionalLight(c, intensity)
      light.position.set(...p)
      scene.add(light)
    }
    const sun = new T.DirectionalLight(0xfff9ef, 2.05)
    sun.position.set(-2, -3, 6)
    sun.castShadow = true
    Object.assign(sun.shadow.camera, {
      left: -1.12,
      right: 1.12,
      top: 1.12,
      bottom: -1.12,
      near: 0.4,
      far: 12,
    })
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.bias = -0.00018
    sun.shadow.normalBias = 0.0025
    sun.shadow.radius = 3
    scene.add(sun)
    key(0xc4dcff, 1.2, 4, -1, 1)
    key(0xc6e1ff, 2.2, 1, 3, 2)
    key(0xffffff, 0.6, -2, -2, -2)
    // Raking lights bring out the edges of the black shells and finger pads.
    key(0xcfe3ff, 1.25, -4, 2, 0.9)
    key(0xf6faff, 0.64, 2, -4, -0.9)
  }
  function viewer(canvas, onSelect, brackets) {
    const renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2))
    const scene = new T.Scene(),
      detail = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 12)
    const perspective = new T.PerspectiveCamera(33, 1, 0.035, 16)
    let camera = detail
    perspective.up.set(0, 0, 1)
    renderer.shadowMap.type = T.PCFSoftShadowMap
    camera.up.set(0, 0, 1)
    lighting(scene)
    const whole = group(scene),
      close = group(scene)
    const rigs = W.sides.map((side, i) => {
      const focus = group(close),
        turn = group(focus),
        holder = group(turn)
      holder.position.z = -0.115
      return {
        side,
        sign: i ? 1 : -1,
        arm: arm(side, whole, brackets[side]),
        hand: hand(side),
        focus,
        turn,
        holder,
      }
    })
    let mode = 'hands',
      selected = 'left',
      zoom = 1,
      yaw = 0,
      pitch = 0,
      w = 0,
      h = 0,
      frame = 0
    let state = W.start(),
      registered = false
    const duration = 450
    let shown = state,
      motion = null
    const wide = () => mode === 'arms'
    const distance = {}
    function layout() {
      whole.visible = wide()
      close.visible = !wide()
      const aspect = w / h
      let span
      // A turn around the arms swaps screen positions, never device IDs.
      canvas.parentElement.toggleAttribute('data-reversed', wide() && Math.cos(yaw) < 0)
      camera = wide() ? perspective : detail
      renderer.shadowMap.enabled = wide()
      if (wide()) {
        const distance = 2.3
        const target = v(...rigLayout.at)
        if (pitch > 1) target.y += (pitch - 1) * 0.18
        camera.position.set(
          Math.sin(yaw) * Math.cos(pitch),
          -Math.cos(yaw) * Math.cos(pitch),
          Math.sin(pitch)
        )
        camera.position.multiplyScalar(distance).add(target)
        camera.lookAt(target)
        span = Math.max(h < 285 ? 1.26 : 1.21, 1.73 / aspect)
        camera.aspect = aspect
        camera.fov = W.deg(2 * Math.atan(span / (2 * distance)))
      } else {
        camera.position.set(0, -2, 0)
        camera.lookAt(0, 0, 0)
        span = Math.max(0.313, (mode === 'single' ? 0.276 : 0.515) / aspect)
      }
      const width = span * aspect
      if (!wide()) {
        camera.top = span / 2
        camera.bottom = -span / 2
        camera.left = -width / 2
        camera.right = width / 2
      }
      camera.zoom = zoom
      camera.updateProjectionMatrix()
      for (const { hand, arm, focus, sign, turn, holder, side } of rigs) {
        const owner = wide() ? arm.mount : holder
        if (hand.root.parent !== owner) owner.add(hand.root)
        focus.visible = mode !== 'single' || side === selected
        focus.position.x = mode === 'single' ? 0 : (sign * width * 0.21) / zoom
        turn.rotation.set(pitch, 0, -Math.PI / 2 + yaw + sign * 0.25, 'XYZ')
      }
    }
    let overlay = null
    function screen(side, point) {
      const root = rigs[side === 'left' ? 0 : 1].hand.root
      const ndc = root.localToWorld(point.clone().multiplyScalar(0.001)).project(camera)
      return [((ndc.x + 1) * w) / 2, ((1 - ndc.y) * h) / 2]
    }
    // Translate viewport pixels into millimetres relative to the selected hand.
    function basis(side) {
      const root = rigs[side === 'left' ? 0 : 1].hand.root
      const orientation = root
        .getWorldQuaternion(new T.Quaternion())
        .invert()
        .multiply(camera.quaternion)
      const axes = [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)].map((x) => x.applyQuaternion(orientation))
      return { axes, mmPerPixel: (1000 * (camera.top - camera.bottom)) / (camera.zoom * h) }
    }
    function render(now) {
      frame = 0
      if (motion && !motion.paused) {
        if (motion.last !== null) motion.elapsed += Math.max(0, now - motion.last)
        motion.last = now
        const t = motion.elapsed / duration
        const next = {}
        for (const side of W.sides) {
          const from = motion.from[side],
            to = state[side]
          next[side] = { hand: W.blendHand(from.hand, to.hand, t), arm: W.blendArm(from.arm, to.arm, t) }
        }
        shown = next
        if (t >= 1) motion = null
        else draw()
      }
      for (const r of rigs) {
        const q = shown[r.side]
        r.hand.apply(q.hand)
        if (wide()) r.arm.apply(q.arm)
        distance[r.side] = r.hand.distance()
      }
      renderer.render(scene, camera)
      if (registered) registered(distance)
      if (overlay) overlay()
    }
    function draw() {
      if (!frame) frame = requestAnimationFrame(render)
    }
    function resize() {
      w = Math.max(1, canvas.clientWidth)
      h = Math.max(1, canvas.clientHeight)
      renderer.setSize(w, h, false)
      layout()
      draw()
    }
    function reset(orientation = 0) {
      zoom = 1
      yaw = wide() ? rigLayout.yaw : orientation
      pitch = wide() ? rigLayout.pitch : 0.105
      layout()
      draw()
    }
    function view(next, side) {
      const change = mode !== next
      mode = next
      selected = side
      if (change) reset()
      else {
        layout()
        draw()
      }
    }
    function overhead() {
      if (!wide()) return
      yaw = 0
      pitch = 1.55
      zoom = 0.99
      layout()
      draw()
    }
    function zoomBy(factor) {
      zoom = Math.min(3, Math.max(0.55, zoom * factor))
      layout()
      draw()
    }
    // A new stroke can begin before the previous animation has finished.
    // Hold the displayed frame; releasing retargets it, cancelling resumes it.
    function hold(active) {
      if (!motion) return
      motion.paused = active
      motion.last = null
      if (!active) draw()
    }
    function update(value, animate = false) {
      state = structuredClone(value)
      if (animate) {
        motion = { from: shown, elapsed: 0, last: null, paused: false }
      } else {
        motion = null
        shown = state
      }
      draw()
    }
    function pick(e) {
      const b = canvas.getBoundingClientRect()
      const ray = new T.Raycaster()
      ray.setFromCamera(
        { x: (2 * (e.clientX - b.left)) / w - 1, y: 1 - (2 * (e.clientY - b.top)) / h },
        camera
      )
      const hits = ray.intersectObjects(
        rigs.flatMap((r) => (wide() ? [r.arm.base] : r.focus.visible ? [r.focus] : [])),
        true
      )
      const hit = hits.find((i) => i.object.userData.side)
      if (hit) onSelect(hit.object.userData)
    }
    let drag = null
    canvas.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return
      drag = { x: e.clientX, y: e.clientY, yaw, pitch, id: e.pointerId }
      canvas.setPointerCapture(e.pointerId)
    }
    canvas.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId) return
      yaw = drag.yaw + (e.clientX - drag.x) * 0.009 * (wide() ? -1 : 1)
      pitch = Math.min(
        wide() ? 1.55 : 1.45,
        Math.max(wide() ? 0.075 : -1.45, drag.pitch + (e.clientY - drag.y) * 0.008 * (wide() ? 1 : -1))
      )
      layout()
      draw()
    }
    canvas.onpointerup = (e) => {
      if (drag?.id !== e.pointerId) return
      if (Math.hypot(drag.x - e.clientX, drag.y - e.clientY) < 5) pick(e)
      drag = null
    }
    canvas.onlostpointercapture = () => {
      drag = null
    }
    canvas.onwheel = (e) => {
      e.preventDefault()
      zoomBy(Math.exp(-0.001 * e.deltaY))
    }
    new ResizeObserver(resize).observe(canvas)
    canvas.addEventListener('webglcontextrestored', draw)
    resize()
    reset()
    return {
      view,
      reset,
      overhead,
      zoomBy,
      update,
      hold,
      measure(fn) {
        registered = fn
      },
      screen,
      basis,
      overlays(fn) {
        overlay = fn
        draw()
      },
    }
  }
  root.WaveViewer = viewer
  // The browser-only preview shares the supplied wrist transforms and meshes.
  if (document.documentElement.hasAttribute('data-offline')) {
    root.previewRig = function (brackets) {
      const scene = new T.Scene()
      lighting(scene)
      const rigs = W.sides.map((side) => {
        const a = arm(side, scene, brackets[side]),
          h = hand(side)
        a.mount.add(h.root)
        return {
          side,
          mount: a.mount,
          apply(q) {
            a.apply(q.arm)
            h.apply(q.hand)
          },
        }
      })
      return { scene, rigs }
    }
  }
})(globalThis)
