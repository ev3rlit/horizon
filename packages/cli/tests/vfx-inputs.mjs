// Rebuild the checked-in Spray parts using the same fragments in the
// published Worker and the independent JSON Schema consumer.
export function sprayInputs({ parts: [ripple, water] }) {
  const { motion, appearance } = water
  const files = new Map(
    Object.entries({
      'drop-speed.json': motion.speed,
      'drop-spread.json': motion.spread,
      'drop-gravity.json': motion.acceleration,
      'drop-radius.json': appearance.radius,
      'drop-opacity.json': appearance.opacity,
      'drop-motion.json': motion,
      'drop-paint.json': appearance,
      'drop-ring.json': { ...ripple, after: [], delays: [] },
    }).map(([name, part]) => [name, JSON.stringify(part)]),
  )
  const examples = [
    [
      'drop-spray',
      [
        'create',
        'vfx-motion',
        'spray',
        '--speed',
        'drop-speed.json',
        '--spread',
        'drop-spread.json',
        '--acceleration',
        'drop-gravity.json',
        '--count',
        '3',
      ],
      motion,
    ],
    ['drop-static', ['create', 'vfx-motion', 'stationary'], ripple.motion],
    [
      'drop-disc',
      [
        'create',
        'vfx-appearance',
        '--shape',
        'disc',
        '--color',
        '#ddeeff',
        '--radius',
        'drop-radius.json',
        '--opacity',
        'drop-opacity.json',
      ],
      appearance,
    ],
    [
      'drop-water',
      [
        'create',
        'vfx-layer',
        'water',
        '--motion',
        'drop-motion.json',
        '--appearance',
        'drop-paint.json',
      ],
      water,
    ],
    [
      'drop-wave',
      ['compose', 'vfx-layer', '-f', 'drop-ring.json', '--after', 'water', '--delay', '10ms'],
      ripple,
    ],
  ]
  return { files, examples }
}

export function contactInputs(plate) {
  const receipt = {
    command: 'fire',
    contact: { fraction: 0.5666666666666667, normal: [0, 0, -1], point: [0, 0, 7], entity: 'Plate' },
    outputs: [{ time: 0.3, rule: 'Plate#0', entity: 'Plate', name: 'spark', value: 1 }],
    presentation: [],
  }
  const burst = {
    kind: 'burst',
    at: 0.3,
    input: {
      space: { id: 'Range', unit: 'm' },
      position: receipt.contact.point,
      normal: receipt.contact.normal,
      seed: 41,
    },
  }
  return {
    files: new Map([['plate-hit.json', JSON.stringify(receipt)]]),
    examples: [
      ['plate-hit', ['simulate', 'action', 'fire', '-f', plate, '--at', '300ms'], receipt],
      [
        'plate-bursts',
        [
          'query',
          'bursts',
          '-f',
          'plate-hit.json',
          '--output',
          'spark',
          '--space',
          'Range',
          '--seed',
          '41',
        ],
        [burst],
      ],
    ],
  }
}

export function burstInputs(file, recording) {
  const {
    effect,
    bursts: [first, next],
  } = recording
  const fresh = { ...recording, bursts: [] }
  const cut = { ...recording, bursts: [first] }
  const later = { ...next, at: 0.48 }
  const edited = { ...recording, bursts: [first, later] }
  const files = new Map([
    ['brass.json', JSON.stringify(effect)],
    ['first-hit.json', JSON.stringify(cut)],
    ['wall-input.json', JSON.stringify(next.input)],
    ['wall-bursts.json', JSON.stringify(recording.bursts)],
    ['wall-last.json', JSON.stringify(next)],
    ['wall-later.json', JSON.stringify(later)],
  ])
  const args = ['vfx-sequence', '-f', file]
  const examples = [
    ['brass-source', ['compile', ...args, '--emit', 'effect'], effect],
    ['brass-hits', ['get', 'bursts', '-f', file], recording.bursts],
    ['brass-input', ['export', 'burst', '1', '-f', file, '--emit', 'input'], next.input],
    ['brass-burst', ['create', 'burst', '-f', 'wall-input.json', '--at', '480ms'], later],
    ['brass-empty', ['create', 'vfx-sequence', '-f', 'brass.json'], fresh],
    [
      'brass-rejoin',
      ['create', 'vfx-sequence', '-f', 'brass.json', '--with', 'wall-bursts.json'],
      recording,
    ],
    [
      'brass-append',
      ['compose', 'vfx-sequence', '-f', 'first-hit.json', '--with', 'wall-last.json'],
      recording,
    ],
    ['brass-replace', ['compose', ...args, '--effect', 'brass.json'], recording],
    ['brass-cut', ['branch', ...args, '--at', '250ms'], cut],
    ['brass-later', ['branch', ...args, '--at', '250ms', '--with', 'wall-later.json'], edited],
  ]
  return { files, examples }
}
