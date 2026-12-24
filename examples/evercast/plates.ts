import { library } from './grimoire'
// Each atlas is read in rows, left to right. The relics painting has
// nonuniform row heights. The crops exclude adjacent tiles at all sizes.
const square = [0.5, 50, 99.5]
const pairs = [1, 99]
const tiles = new Map<string, string>()
function plate(name: string, cells: string[], xs = square, ys = square) {
  cells.forEach((id, i) => {
    if (!id) return
    const x = xs[i % xs.length],
      y = ys[Math.floor(i / xs.length)]
    tiles.set(id, `<span class="painting ${name}" aria-hidden="true" style="--col:${x}%;--row:${y}%"></span>`)
  })
}
plate('spells', ['fire', 'ice', 'bolt', 'venom', 'gravity', 'light', 'wind', 'recruit', 'split'])
plate(
  'relics',
  ['heart', '', 'haste', 'twin', 'field', 'shield', 'rush', 'beam', 'orb'],
  square,
  [1, 43.8, 93.2],
)
plate('paths', ['curve', 'seek', 'bounce', 'spiral', 'wave', 'return', 'projectile', 'pierce', 'chain'])
plate('effects', ['nova', 'recast', 'echo', 'drain', 'blast', 'power', 'amplify', 'iron', 'focus'])
plate('choices', ['offer', 'pick', 'reroll'], pairs, pairs)
// Inscribed editions reuse the atlas with distinct seals and palettes.
const motifs = {
  skill:
    'fire shield light haste venom heart iron chain gravity ice bolt power focus spiral return bounce field wave amplify split curve pierce wind rush shield light',
  passive: 'ice shield iron haste blast heart focus beam wave return light echo gravity wind',
  pact: 'nova haste bolt twin wind focus blast recast drain power heart shield fire gravity rush split orb wave amplify spiral iron echo light',
}
for (const slot of ['skill', 'passive', 'pact'] as const) {
  Object.keys(library[slot]).forEach((id, i) => {
    const base = tiles.get(motifs[slot].split(' ')[i])!
    const n = 4 + (i % 5)
    const stamp = Array.from(
      { length: n },
      (_, k) => '<path transform="rotate(' + (360 * k) / n + ')" d="M0 -18 L5 -6 L0 -2 L-5 -6 Z"/>',
    ).join('')
    const seal =
      '<svg viewBox="-24 -24 48 48" stroke="currentColor" stroke-width="1.3" fill="none"><circle r="21" fill="#100e2cce"/>' +
      stamp +
      '<circle r="' +
      (3 + Math.floor(i / 5)) +
      '"/></svg>'
    const shift = { pact: 8, skill: 322, passive: 42 }[slot] + i * 7
    tiles.set(
      slot + '-' + id,
      base
        .replace('painting ', 'painting inscribed ')
        .replace('--col:', '--shift:' + shift + 'deg;--col:')
        .replace('</span>', seal + '</span>'),
    )
  })
}
export function illustration(id: string) {
  const tile = tiles.get(id)
  if (!tile) throw Error('No illustration for ' + id)
  return tile
}
