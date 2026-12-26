import type { Place, Travel } from '../campaign/types'
import { wildlife } from '../content/wild'
import { springs } from '../content/springs'
import { completed, type GroundPoint } from '../field/model'
import { pathData, pathsAcross } from '../field/roads'
import { bounds, ponds, toWorld } from '../field/world'

// The map is north-up. Its viewBox is in metres so the same paths, ponds,
// dens and player coordinates can be used for both sizes and for picking.
const w = bounds.x,
  h = bounds.z
export function pickMap(x: number, y: number): GroundPoint {
  return { x: x * (2 * w) - w, z: y * (2 * h) - h }
}
const bank = ponds
  .map(
    ({ x1, x2, z1, z2 }) =>
      `<rect x="${x1}" y="${z1}" width="${x2 - x1}" height="${z2 - z1}" rx="2" fill="#60b5c7" stroke="#cbece0" stroke-width=".4"/>`,
  )
  .join('')

const hills = [
  [-37, -16],
  [-31, -17],
  [-11, -15],
  [-9, -14.2],
  [6, -16],
  [8, -15],
  [10, -16],
  [-36, 16],
  [-34, 17],
  [7, 16],
  [9, 17],
  [-9, 5],
  [-5, 15],
  [-7, 16],
  [9, 5],
  [11, 6],
]
  .map(([x, z]) => `<path d="M${x} ${z}l1.5 3h-3z" fill="${z > 0 && x > -15 ? '#965033' : '#417f57'}"/>`)
  .join('')
const peaks = [
  [19, -17],
  [23, -18],
  [34, -10],
  [30, -6],
  [16, -5],
]
  .map(
    ([x, z]) =>
      `<g transform="translate(${x} ${z})"><path d="M0 -1l3.1 4.6h-6.2z" fill="#7da2ba"/><path d="M0 -1l1.7 2.5L0 1l-1.7.5Z" fill="white"/></g>`,
  )
  .join('')
const land = `<rect x="-39" y="-20" width="78" height="40" fill="#abd078"/>
  <path fill="#c2d485" d="M-39 -20H-16Q-12 -17 -15 -12T-11 1H-39Z"/>
  <path fill="#83b995" d="M-39 -1Q-31 -3 -24 0T-10 -1V20H-39Z"/>
  <path fill="#c7dee2" d="M14 -20H39V1L10 3Q15 -2 11 -10T14 -20Z"/>
  <path fill="#e9ba71" d="M10 1Q17 -4 25 -1T39 -2V20H10Z"/>
  <path fill="#d89258" d="M-14 0Q-10 2 -3 -.5T14 0Q12 8 16 12L13 20H-14Q-12 12 -15 8Z"/>
  <path fill="none" stroke="#d59454" stroke-width=".6" d="M18 15q3 -1 5 0m-4 1.8q4 -1 6 0M33 3q2 -1 4 0M34 5l4 -.5"/>
  ${bank}${hills}${peaks}`

function symbols(t: Travel) {
  const flowers = springs
    .filter((s) => !t.seen.includes(s.id))
    .map((s) => {
      const { x, z } = toWorld(s.region, s)
      return `<path transform="translate(${x} ${z})" d="M0 -1.3L.34 -.34 1.3 0 .34 .34 0 1.3 -.34 .34 -1.3 0 -.34 -.34Z" fill="#fffabe" stroke="#976324" stroke-width=".2"/>`
    })
  const dens = wildlife.map((a) => {
    const { x, z } = toWorld(a.region, a)
    return `<g data-den="${a.id}" transform="translate(${x} ${z})" fill="#4b4134">
      <circle r="1.27" fill="${t.seen.includes(a.id) ? '#d8edd8' : '#ffe198'}" stroke="#795231" stroke-width=".18"/>
      <path d="M-.68 .5Q-.68 .2 0 -.3Q.68 .2 .68 .5T0 .76Q-.68 .91 -.68 .5"/>
      <circle cx="-.63" cy="-.3" r=".22"/><circle cy="-.67" r=".23"/><circle cx=".63" cy="-.3" r=".22"/></g>`
  })
  return flowers.concat(dens).join('')
}
const coordinates = (p: GroundPoint) => `translate(${p.x} ${p.z})`
const heading = (p: Place, yaw: number) =>
  coordinates(toWorld(p.region, p)) + ` rotate(${(yaw * 180) / Math.PI})`

export function atlas(t: Travel, here: Place, yaw: number, goal: GroundPoint | undefined, mini = false) {
  return `<svg class="r-chart" aria-hidden="true" viewBox="${-w} ${-h} ${2 * w} ${2 * h}" preserveAspectRatio="none">
    ${land}
    <path d="${pathData(pathsAcross(completed(t, 0)))}" stroke="#fff2cf" stroke-opacity=".93" stroke-width="${mini ? 1.15 : 0.86}" stroke-linejoin="round" fill="none"/>
    ${mini ? '' : symbols(t)}
    <g class="r-waypoint" transform="${goal ? coordinates(goal) : ''}" opacity="${goal ? 1 : 0}">
      <circle r="${mini ? 2.2 : 1.1}" stroke="#fff9d2" stroke-width=".6" fill="#e46b34"/>
    </g>
    <g class="r-you" transform="${heading(here, yaw)}">
      <g transform="scale(${mini ? 1.66 : 0.86})">
        <path d="M0 -4.4L-1.6 -2H1.6Z" fill="#193c32"/>
        <circle r="1.8" fill="#163c33" stroke="white" stroke-width=".7"/>
      </g>
    </g>
  </svg>`
}
export function moveOnMap(root: HTMLElement, here: Place, yaw: number, goal?: GroundPoint) {
  root.querySelector('.r-you')?.setAttribute('transform', heading(here, yaw))
  const pin = root.querySelector('.r-waypoint')
  pin?.setAttribute('opacity', goal ? '1' : '0')
  if (goal) pin?.setAttribute('transform', coordinates(goal))
}
