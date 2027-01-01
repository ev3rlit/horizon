/** Private scratch for one batch. A buffer can be offered back only before
 * publication. Never recycle a sealed value or an externally held array.
 * Restrict reuse to a single page of at most 8192 numeric slots. */
export class NumericDrafts {
  private free?: number[]
  allocated = 0
  acquire(length: number) {
    const page = this.free
    this.free = undefined
    if (page?.length === length) return page
    this.allocated += length
    return new Array<number>(length)
  }
  discard(page: number[]) {
    if (page.length <= 8192 && !Object.isFrozen(page)) this.free = page
  }
}
