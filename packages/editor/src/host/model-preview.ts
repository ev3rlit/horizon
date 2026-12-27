import { Box3, Matrix4, Vector3 } from 'three'
import { EngineFault, issue } from '../../../engine/src/result'
import type { ModelArtifact, ModelHit } from '../../../engine/src/modeling/index'

// A small orthographic inspection viewport independent of the live world's GPU.
// One depth test writes both the shaded pixel and the exact display-triangle address.
export function projectModelPreview(
  artifact: ModelArtifact,
  yaw: number,
  pitch: number,
  width = 1120,
  height = 760,
) {
  const bounds = new Box3()
  const view = new Matrix4().makeRotationX(pitch).multiply(new Matrix4().makeRotationY(yaw))
  const point = new Vector3()
  const transforms = artifact.instances.map(({ mesh, matrix: m }) => {
    const matrix = view
      .clone()
      .multiply(
        new Matrix4().set(
          m[0],
          m[3],
          m[6],
          m[9],
          m[1],
          m[4],
          m[7],
          m[10],
          m[2],
          m[5],
          m[8],
          m[11],
          0,
          0,
          0,
          1,
        ),
      )
    for (let i = 0; i < mesh.positions.length; i += 3)
      bounds.expandByPoint(point.fromArray(mesh.positions, i).applyMatrix4(matrix))
    return matrix
  })
  const size = bounds.getSize(new Vector3())
  const center = bounds.getCenter(new Vector3())
  const scale = 0.84 * Math.min(width / size.x, height / size.y)
  const pixels = width * height
  const draw = new Int32Array(pixels).fill(-1)
  const triangle = new Int32Array(pixels)
  const light = new Float32Array(pixels)
  const depth = new Float64Array(pixels).fill(-Infinity)
  const key = new Vector3(-0.45, -0.75, 0.55).normalize()
  const normal = new Vector3(),
    edge = new Vector3()
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  artifact.instances.forEach(({ mesh }, index) => {
    const matrix = transforms[index]
    function corner(out: Vector3, i: number) {
      out
        .fromArray(mesh.positions, mesh.indices[i] * 3)
        .applyMatrix4(matrix)
        .sub(center)
        .multiplyScalar(scale)
      out.x += width / 2
      out.y = height / 2 - out.y
    }
    for (let i = 0; i < mesh.indices.length; i += 3) {
      corner(a, i)
      corner(b, i + 1)
      corner(c, i + 2)
      normal.subVectors(b, a).cross(edge.subVectors(c, a))
      const area = normal.z
      if (!Number.isFinite(area) || Math.abs(area) < 1e-9) continue
      normal.normalize()
      if (normal.z < 0) normal.negate()
      const shade = 0.36 + 0.52 * Math.max(0, normal.dot(key)) + 0.12 * normal.z
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))),
        x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)))
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))),
        y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)))
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - a.x,
            dy = y + 0.5 - a.y
          const u = (dx * (c.y - a.y) - dy * (c.x - a.x)) / area
          const v = ((b.x - a.x) * dy - (b.y - a.y) * dx) / area
          if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue
          const z = a.z + u * (b.z - a.z) + v * (c.z - a.z)
          const at = y * width + x
          if (z <= depth[at]) continue
          depth[at] = z
          draw[at] = index
          triangle[at] = i / 3
          light[at] = shade
        }
    }
  })
  return {
    width,
    height,
    hit(x: number, y: number): ModelHit | undefined {
      if (!(x >= 0 && x < width && y >= 0 && y < height)) return
      const at = Math.floor(y) * width + Math.floor(x)
      const instance = artifact.instances[draw[at]]
      if (instance) return { instance: instance.id, triangle: triangle[at], revision: artifact.revision }
    },
    color(part?: string, face?: string) {
      const rgba = new Uint8ClampedArray(pixels * 4)
      const styles = artifact.instances.map(({ part: id, mesh, tint }) => {
        const selected = part === id
        return {
          rgb: selected
            ? [141, 226, 203]
            : [193 * Math.sqrt(tint[0]), 203 * Math.sqrt(tint[1]), 220 * Math.sqrt(tint[2])],
          marked: selected && face ? mesh.faces.map((k) => JSON.stringify(k) === face) : undefined,
        }
      })
      for (let j = 0; j < pixels; j++) {
        const index = draw[j]
        if (index < 0) continue
        const { rgb, marked } = styles[index]
        const edge =
          draw[j - 1] !== index ||
          draw[j - width] !== index ||
          draw[j + 1] !== index ||
          draw[j + width] !== index
        const shade = edge ? 1.12 : light[j]
        const hot = marked?.[triangle[j]]
        rgba[j * 4] = (hot ? 255 : rgb[0]) * shade
        rgba[j * 4 + 1] = (hot ? 188 : rgb[1]) * shade
        rgba[j * 4 + 2] = (hot ? 95 : rgb[2]) * shade
        rgba[j * 4 + 3] = 255
      }
      return rgba
    },
  }
}

type Projection = ReturnType<typeof projectModelPreview>

/** A null or lost 2D surface must not turn a prepared picking table into the displayed one. */
export function paintModelPreview(
  canvas: HTMLCanvasElement | null,
  map: Projection,
  part?: string,
  face?: string,
) {
  const context = canvas?.getContext('2d')
  if (
    !context ||
    context.isContextLost?.() ||
    canvas?.width !== map.width ||
    canvas.height !== map.height
  )
    throw new EngineFault(issue('editor.modelCanvas', { phase: 'effect' }))
  const image = context.createImageData(map.width, map.height)
  image.data.set(map.color(part, face))
  context.putImageData(image, 0, 0)
  if (context.isContextLost?.()) throw new EngineFault(issue('editor.modelCanvas', { phase: 'effect' }))
}

/** Resolve the CPU display receipt only after writing the pixels of this exact projection. */
export function confirmModelPreview(
  canvas: HTMLCanvasElement | null,
  map: Projection,
  part: string | undefined,
  face: string,
  signal: AbortSignal,
  clock: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'> = window,
): Promise<number> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const frame = clock.requestAnimationFrame((stamp) => {
      signal.removeEventListener('abort', abort)
      try {
        signal.throwIfAborted()
        paintModelPreview(canvas, map, part, face)
        resolve(Math.floor(stamp))
      } catch (error) {
        reject(error)
      }
    })
    function abort() {
      clock.cancelAnimationFrame(frame)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}
