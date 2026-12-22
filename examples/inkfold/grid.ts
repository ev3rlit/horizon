export const side = 5
export const column = (n: number) => n % side
export const row = (n: number) => Math.floor(n / side)
export const square = (x: number, y: number) => x + side * y
export type Fold = 'across' | 'down'
export function turnOver(cell: number, fold: Fold) {
  const x = column(cell),
    y = row(cell)
  return fold === 'across' ? square(side - 1 - x, y) : square(x, side - 1 - y)
}
export const distance = (a: number, b: number) =>
  Math.abs(column(a) - column(b)) + Math.abs(row(a) - row(b))
