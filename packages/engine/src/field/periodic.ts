// This single arithmetic kernel is shared by the flat and tiled layouts.
// The caller selects the previous-revision neighbour including the periodic seam.
export function periodicCell(center: number, neighbor: number, fraction: number) {
  return (1 - fraction) * center + fraction * neighbor
}
