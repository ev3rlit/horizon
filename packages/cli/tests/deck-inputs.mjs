// Reuse the shipped, nested edits as input documents for the installed
// browser and for the independent schema validator.
export function deckInputs(file, visitor, cross) {
  const [shift] = visitor.parts
  const [rail, fittings] = shift.parts
  const [screen, post] = fittings.parts
  const returnTo = { ...cross.from, z: cross.to.z }
  const walk = [cross.from, cross.to, returnTo, returnTo]
  const follow = ['simulate', 'controller', '-f', file, '--input', 'visit-path.json', '--emit']
  const files = new Map(
    Object.entries({
      'visit-disc.json': visitor.radius,
      'visit-shift.json': shift,
      'visit-min.json': screen.min,
      'visit-max.json': screen.max,
      'visit-center.json': post.center,
      'visit-radius.json': post.radius,
      'visit-fittings.json': fittings.parts,
      'visit-edits.json': shift.parts.slice(1),
      'visit-single.json': { kind: 'obstacles', parts: [rail] },
      'visit-from.json': cross.from,
      'visit-to.json': cross.to,
      'visit-path.json': walk,
    }).map(([name, doc]) => [name, JSON.stringify(doc)]),
  )
  const examples = [
    ['visitor-states', [...follow, 'states'], ['slid', 'arrived', 'arrived']],
    [
      'visitor-positions',
      [...follow, 'positions'],
      [walk[0], { ...cross.to, x: 2.75 }, returnTo, returnTo],
    ],
    [
      'visitor-contacts',
      [...follow, 'contacts'],
      [
        {
          step: 0,
          leg: 0,
          id: 'screen',
          source: ['parts', 0, 'parts', 3, 'obstacle'],
          point: { ...cross.from, x: 3, z: 2.875 },
          normal: [-1, 0],
        },
      ],
    ],
    ['visitor-active', ['get', 'obstacles', '-f', file], [rail, shift.parts[3].obstacle]],
    ['visitor-wall', ['export', 'obstacle', 'screen', '-f', file], shift.parts[3].obstacle],
    [
      'visitor-pair',
      ['create', 'move-query', '--from', 'visit-from.json', '--to', 'visit-to.json'],
      cross,
    ],
    [
      'visitor-block',
      [
        'create',
        'obstacle',
        'screen',
        '--shape',
        'block',
        '--min',
        'visit-min.json',
        '--max',
        'visit-max.json',
      ],
      screen,
    ],
    [
      'visitor-post',
      [
        'create',
        'obstacle',
        'drum',
        '--shape',
        'post',
        '--center',
        'visit-center.json',
        '--radius',
        'visit-radius.json',
      ],
      post,
    ],
    ['visitor-group', ['create', 'obstacle-group', '--with', 'visit-fittings.json'], fittings],
    [
      'visitor-shift',
      ['compose', 'obstacle-group', '-f', 'visit-single.json', '--with', 'visit-edits.json'],
      shift,
    ],
    [
      'visitor-create',
      [
        'create',
        'controller',
        'Visitor',
        '--space',
        'Deck',
        '--unit',
        'm',
        '--radius',
        'visit-disc.json',
        '--limit',
        '4',
        '--with',
        'visit-shift.json',
      ],
      visitor,
    ],
    [
      'visitor-stop',
      ['compose', 'controller', '-f', file, '--response', 'stop'],
      { ...visitor, response: { kind: 'stop' } },
    ],
  ]
  return { files, examples }
}
