import type { V } from './world'

// An articulated light blocker for the first-person explorer. At walking
// height only the projected silhouette is visible to the eye. Low-frequency
// shapes are sufficient even in the innermost shadow window.
type Solid = (
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  m: number,
  radius: number,
) => void
type Limb = (from: V, to: V, radius: number, material: number) => void

export function walker(plate: Solid, tube: Limb) {
  const trunk = 300,
    leg = 301,
    arm = 302
  plate(0, 1.19, -0.022, 0.462, 0.62, 0.334, trunk, 0.134)
  plate(0, 0.93, -0.011, 0.425, 0.22, 0.336, trunk, 0.101)
  plate(0, 1.205, -0.263, 0.359, 0.528, 0.237, trunk, 0.061)
  plate(0, 1.26, 0.18, 0.196, 0.146, 0.102, trunk, 0.024)
  plate(0, 1.48, 0, 0.344, 0.093, 0.332, trunk, 0.036)
  plate(0, 1.673, 0, 0.381, 0.393, 0.418, trunk, 0.182)
  plate(0, 1.67, 0.138, 0.33, 0.289, 0.242, trunk, 0.136)
  tube([0.128, 1.5, -0.286], [0.161, 1.934, -0.352], 0.007, trunk)
  for (const side of [-1, 1]) {
    const hip: V = [0.111 * side, 0.933, -0.013]
    const knee: V = [0.126 * side, 0.513, 0.036]
    const ankle: V = [0.135 * side, 0.165, 0.004]
    tube(hip, knee, 0.116, leg)
    tube(knee, ankle, 0.098, leg)
    plate(...knee, 0.213, 0.224, 0.242, leg, 0.078)
    plate(0.191 * side, 0.727, 0.002, 0.134, 0.183, 0.154, leg, 0.037)
    plate(0.135 * side, 0.125, 0.063, 0.197, 0.212, 0.32, leg, 0.081)
    plate(0.135 * side, 0.038, 0.067, 0.203, 0.095, 0.363, leg, 0.03)
    const shoulder: V = [0.213 * side, 1.358, 0.004]
    const elbow: V = [0.31 * side, 1.066, -0.046]
    const wrist: V = [0.295 * side, 0.834, 0.091]
    plate(...shoulder, 0.203, 0.228, 0.231, arm, 0.093)
    tube(shoulder, elbow, 0.094, arm)
    plate(...elbow, 0.181, 0.178, 0.204, arm, 0.083)
    tube(elbow, wrist, 0.078, arm)
    plate(...wrist, 0.152, 0.175, 0.152, arm, 0.063)
    plate(0.3 * side, 0.771, 0.133, 0.119, 0.175, 0.141, arm, 0.051)
    plate(0.185 * side, 1.666, 0.02, 0.067, 0.128, 0.147, trunk, 0.023)
  }
}
