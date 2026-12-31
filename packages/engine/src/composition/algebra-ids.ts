// Share the standard identities with the game linker, without importing implementations.
export const standardIds = {
  math: {
    sin: 'math.sin',
    cos: 'math.cos',
    tan: 'math.tan',
    asin: 'math.asin',
    acos: 'math.acos',
    atan: 'math.atan',
    atan2: 'math.atan2',
    pow: 'math.pow',
    exp: 'math.exp',
    log: 'math.log',
    ceil: 'math.ceil',
    sign: 'math.sign',
    fract: 'math.fract',
    smoothstep: 'math.smoothstep',
    magnitude: 'math.magnitude',
    interpolate: 'math.interpolate',
    remap: 'math.remap',
    sqrt: 'math.sqrt',
    blend: 'math.blend',
    isSafeInteger: 'math.isSafeInteger',
  },
  time: {
    durationTicks: 'time.durationTicks',
  },
  field: {
    sample: 'field.sample',
  },
  animation: {
    sample: 'animation.sample',
    blend: 'animation.blend',
  },
  random: {
    keyed: 'random.keyed',
  },
} as const
const known = new Set<string>(Object.values(standardIds).flatMap((group) => Object.values(group)))
export const isStandard = (id: string) => known.has(id)
