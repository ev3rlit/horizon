import type { Vec } from './math'
import { defineScene, type SceneInput } from './scene'

export function empty() {
  return defineScene({
    camera: { eye: [0, 0, 0], target: [0, 0, -1], fovY: 45 },
    environment: [0.125, 0.5, 2],
    vertices: [],
    materials: [],
    triangles: [],
    lights: [],
  })
}

// Metres. A shallow shelf shadows the bottom of the left wall from the entire lamp.
// It stays open to light returning from the four-metre-wide floor.
export function walkway(floor: Vec = [0.8, 0.8, 0.8]) {
  const vertices: Vec[] = []
  const triangles: SceneInput['triangles'][number][] = []
  function quad(material: number, a: Vec, b: Vec, c: Vec, d: Vec) {
    const i = vertices.length
    vertices.push(a, b, c, d)
    triangles.push({ indices: [i, i + 1, i + 2], material }, { indices: [i, i + 2, i + 3], material })
  }
  // Omit faces in contact with another solid to avoid coincident triangles.
  function box(material: number, [x, y, z]: Vec, [X, Y, Z]: Vec, hidden: string[] = []) {
    if (!hidden.includes('left')) quad(material, [x, y, z], [x, y, Z], [x, Y, Z], [x, Y, z])
    quad(material, [X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z])
    if (!hidden.includes('bottom')) quad(material, [x, y, z], [X, y, z], [X, y, Z], [x, y, Z])
    if (!hidden.includes('top')) quad(material, [x, Y, z], [x, Y, Z], [X, Y, Z], [X, Y, z])
    if (!hidden.includes('far')) quad(material, [x, y, z], [x, Y, z], [X, Y, z], [X, y, z])
    if (!hidden.includes('near')) quad(material, [x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z])
  }
  quad(0, [-2, 0, 5], [2, 0, 5], [2, 0, -6], [-2, 0, -6])
  quad(1, [-2, 0, 5], [-2, 0, -6], [-2, 4, -6], [-2, 4, 5])
  quad(1, [-2, 0, -6], [2, 0, -6], [2, 4, -6], [-2, 4, -6])
  box(2, [-2, 0.76, -6], [-1.48, 0.82, 5], ['left', 'far'])
  // One rail bay: two uprights, a handrail and a smaller intermediate bar.
  for (const z of [-3.7, 1.45]) box(2, [1.76, 0, z - 0.05], [1.86, 1.05, z + 0.05], ['bottom', 'top'])
  box(2, [1.74, 1.05, -3.8], [1.88, 1.13, 1.55])
  box(2, [1.78, 0.49, -3.65], [1.84, 0.55, 1.4], ['near', 'far'])
  return defineScene({
    camera: { eye: [1, 1.48, 4.2], target: [-0.54, 1.04, -1.5], fovY: 47 },
    vertices,
    triangles,
    materials: [floor, [0.52, 0.52, 0.52], [0.17, 0.19, 0.22]],
    environment: [0, 0, 0],
    lights: [{ corner: [-2, 2.26, 0.65], u: [0, 0, -1.6], v: [0.48, 0.36, 0], radiance: [14, 10, 6.5] }],
  })
}
