import * as T from 'three'
import { landscape } from './landscape'
import { gate, through, type Pose, type Realm } from './travel'

export function rendererFor(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const target = new T.WebGLRenderTarget(1, 1, { samples: 2 })
  target.texture.colorSpace = T.SRGBColorSpace
  const stages = { orchard: landscape('orchard', target), lagoon: landscape('lagoon', target) }
  const camera = new T.PerspectiveCamera(62, 1, 0.004, 180)
  const frustum = new T.Frustum()
  const projection = new T.Matrix4()
  const opening = new T.Box3(
    new T.Vector3(-gate.radius, 0, 0),
    new T.Vector3(gate.radius, gate.spring + gate.radius, 0),
  )
  const plane = new T.Plane(new T.Vector3(0, 0, 1), 0)
  const cut = [plane],
    none: T.Plane[] = []
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    camera.aspect = w / h
    camera.fov = Math.max(62, (2 * Math.atan(0.456 / camera.aspect) * 180) / Math.PI)
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6, Math.sqrt(2400000 / (w * h))))
    renderer.setSize(w, h, false)
    target.setSize(canvas.width, canvas.height)
  }
  function placeCamera(p: Pose, bob: number) {
    // Prevent the near plane from revealing the source landscape on the
    // last millimetres of the crossing, also at a steep viewing angle.
    camera.position.set(p.x, 1.64 + bob, Math.sign(p.z) * Math.max(0.015, Math.abs(p.z)))
    camera.rotation.set(p.pitch, -p.yaw, 0, 'YXZ')
    camera.updateMatrixWorld()
  }
  function render(p: Pose, remote: boolean) {
    const stage = stages[p.realm]
    stage.dome.position.copy(camera.position)
    // Retain the exit half-space, excluding the room behind the virtual eye.
    // Hide the remote arch to avoid rendering the target into itself.
    plane.normal.z = -Math.sign(p.z)
    renderer.clippingPlanes = remote ? cut : none
    stage.frame.visible = !remote
    renderer.setRenderTarget(remote ? target : null)
    renderer.render(stage.scene, camera)
  }
  resize()
  return {
    resize,
    animate(id: Realm, time: number, beat: number) {
      stages[id].animate(time, beat)
    },
    draw(pose: Pose, bob: number) {
      placeCamera(pose, bob)
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      if (frustum.setFromProjectionMatrix(projection).intersectsBox(opening)) {
        const destination = through(pose)
        placeCamera(destination, bob)
        render(destination, true)
        placeCamera(pose, bob)
      }
      render(pose, false)
    },
    close() {
      for (const stage of Object.values(stages)) stage.dispose()
      target.dispose()
      renderer.dispose()
    },
  }
}
