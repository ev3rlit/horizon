/** A short text that is equal for equal input on every machine. 106 bits are far more than
 * the number of shaders a project will ever have; it is not meant to resist an attacker. */
export function hashText(text: string): string {
  const half = (seed: number) => {
    let a = 0xdeadbeef ^ seed
    let b = 0x41c6ce57 ^ seed
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i)
      a = Math.imul(a ^ unit, 2654435761)
      b = Math.imul(b ^ unit, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0')
  }
  return half(0) + half(0x9e3779b9)
}
