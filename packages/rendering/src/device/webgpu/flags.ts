/** Bits the WebGPU specification fixes. TypeScript's DOM library declares the types that
 * use them but not the global namespaces, and importing numbers also works in a worker. */
export const bufferUsage = {
  mapRead: 0x0001,
  copySource: 0x0004,
  copyTarget: 0x0008,
  index: 0x0010,
  vertex: 0x0020,
  uniform: 0x0040,
  storage: 0x0080,
  indirect: 0x0100,
  queryResolve: 0x0200,
} as const
export const textureUsage = {
  copySource: 0x01,
  copyTarget: 0x02,
  sampled: 0x04,
  storage: 0x08,
  target: 0x10,
} as const
export const shaderStage = { vertex: 0x1, fragment: 0x2, compute: 0x4 } as const
export const mapRead = 0x0001
