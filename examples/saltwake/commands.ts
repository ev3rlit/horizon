import * as c from '@everlight/compose'
import {
  fleet,
  towers,
  phase,
  watch,
  tower,
  tier,
  hull,
  site,
  passive,
  position,
  path,
  lamp,
  silver,
  pulse,
} from './voyage'

const { read: v, get, op, eq, all, any, not, choose, when, view, each, bind, invoke, letIn } = c
const { cases, add, mul, sub, concat, fields, patch } = c
type Value = c.Value
const input = v('input'),
  action = v('input.op'),
  lane = v('input.lane'),
  spot = v('input.spot')
const build = eq(action, 'build'),
  upgrade = eq(action, 'upgrade'),
  priority = eq(action, 'priority'),
  ring = eq(action, 'ring')
const t = v('tower'),
  source = v('source'),
  gun = v('gun'),
  existing = view('towerAt', spot)
const trade = choose(build, concat('Build.', v('input.kind')), concat('Upgrade.', v('tower.kind')))
const valid = all(t, eq(v('tower.id'), v('input.id'))),
  parsed = op('parseOrder', input)
const charged = (plan: Value, key: string) =>
  letIn('cost', get(plan, 'payment', 'base', key), choose(v('cost'), v('cost'), 0))
const denied = (code: string) => c.some(v('check.failures'), 'failure', eq(v('failure.code'), code))

// The quote and the command guard use the same live activation checks.
const purchase = op('activation', 'Beacon', trade, null),
  ability = op('activation', 'Beacon', 0, lane)
const invested = add(tower(t, 'cost'), mul(tower(t, 'upgrade'), v('tower.tier')))
const price = letIn(
  'tower',
  existing,
  cases(
    0,
    [ring, charged(ability, 'Echo')],
    [any(build, all(upgrade, valid)), charged(purchase, 'Silver')],
    [all(eq(action, 'sell'), valid), sub(0, op('floor', mul(invested, 0.65)))],
  ),
)
const castError = letIn(
  'check',
  ability,
  cases(
    null,
    [denied('InsufficientResource'), concat('종소리 ', charged(v('check'), 'Echo'), '개가 필요해요')],
    [denied('Cooldown'), '종이 아직 울리고 있어요'],
    [not(v('check.allowed')), '종을 울릴 수 없어요'],
  ),
)
const routeReason = cases(
  castError,
  [eq(phase, 'plan'), '함대가 진입하면 종을 울릴 수 있어요'],
  [not(c.some(fleet, 'unit', eq(v('unit.lane'), lane))), '이 물길에는 배가 없어요'],
)
const shortage = sub(charged(v('check'), 'Silver'), lamp('Silver'))
const buyError = letIn(
  'check',
  purchase,
  cases(
    null,
    [denied('InsufficientResource'), concat('은화 ', shortage, '개 부족')],
    [not(v('check.allowed')), '구매할 수 없어요'],
  ),
)
const siteReason = letIn(
  'tower',
  existing,
  cases(
    null,
    [all(build, t), '이미 건물이 있어요'],
    [all(not(build), not(valid)), '이미 사라진 건물입니다'],
    [all(upgrade, v('tower.tier')), '최고 단계입니다'],
    [all(priority, passive(t)), '집광경은 포대를 지원합니다'],
    [any(build, upgrade), buyError],
  ),
)
const command = v('command')
const quote = letIn(
  'command',
  parsed,
  choose(
    command,
    fields({ command, price: view('price', command), reason: view('reason', command) }),
    fields({ command, price: 0, reason: '명령 형식이 올바르지 않습니다' }),
  ),
)

// Lens effects are owned by the source, including retraction before upgrade.
const overlaps = (a: Value, b: Value) => {
  const delta = (axis: string) => sub(get(site(a), axis), get(site(b), axis))
  return c.lte(op('hypot', delta('x'), delta('y')), c.attribute(get(a, 'id'), 'Reach'))
}
const focus = (target: Value, from: Value) =>
  invoke(
    'apply',
    get(target, 'id'),
    concat(get(tower(from, 'aura'), 'effect'), '.T', get(from, 'tier')),
    get(from, 'id'),
  )
const detach = when(passive(t), [
  each(
    towers,
    'gun',
    when(not(passive(gun)), [invoke('retract', v('gun.id'), v('tower.id'), 'Lens.Active')]),
  ),
])
const configure = c.block(
  'Configure',
  invoke('base', v('tower.id'), 'Power', tier(t, 'power')),
  invoke('base', v('tower.id'), 'Reach', tier(t, 'range')),
  when(passive(t), [
    each(towers, 'gun', when(all(not(passive(gun)), overlaps(t, gun)), [focus(gun, t)])),
  ]),
)
const create = c.block(
  'Build',
  invoke('activate', 'Beacon', concat('Build.', v('input.kind')), null, null),
  c.capture('owner', 'spawn', 'Defense'),
  bind(
    'tower',
    fields({ id: v('owner'), spot, kind: v('input.kind'), tier: 0, priority: 'near', tally: 0 }),
  ),
  c.insert('towers', t),
  when(not(passive(t)), [
    invoke('grant', v('tower.id'), tower(t, 'attack')),
    each(view('projections', t), 'source', focus(t, source)),
  ]),
  configure,
)
const toggle = patch('towers', t, {
  priority: choose(eq(v('tower.priority'), 'near'), 'strong', 'near'),
})
const improve = [
  invoke('activate', 'Beacon', trade, null, null),
  detach,
  patch('towers', t, { tier: 1 }),
  configure,
]
const sell = [detach, c.remove('towers', t), invoke('retire', v('tower.id')), silver(sub(0, v('price')))]
const change = c.block(
  'Change',
  bind('tower', existing),
  when(priority, [toggle], [when(upgrade, improve, sell)]),
)
const construct = [
  bind('price', view('price', input)),
  when(build, [create], [change]),
  when(not(priority), [pulse(action, get(c.data('sites'), spot), { value: v('price') })]),
]
const effect = hull(v('unit'), 'onCast')
const affected = c.where(
  fleet,
  'candidate',
  all(hull(v('candidate'), 'onCast'), eq(v('candidate.lane'), lane)),
)
const bell = c.block(
  'Cast',
  invoke('activate', 'Beacon', 0, lane, null),
  each(
    affected,
    'unit',
    invoke('apply', v('unit.id'), get(effect, 'effect'), 'Beacon'),
    pulse(get(effect, 'event'), position(v('unit')), { target: v('unit.id') }),
  ),
  c.increment('bells'),
  c.emit(
    'Pulse',
    fields({ kind: 'ring', lane, p: op('pointAt', path(lane), get(path(lane), 'length')) }),
  ),
)
const sailing = eq(phase, 'sailing')
export const orders = c.compose(
  c.queries({
    price,
    terminal: any(eq(phase, 'loss'), eq(phase, 'victory')),
    reason: cases(siteReason, [view('terminal'), '이미 끝난 항해입니다'], [ring, routeReason]),
    quote,
    towerAt: c.first(towers, 'row', eq(v('row.spot'), input)),
    cooldown: letIn(
      'lock',
      get(op('cooldown', 'Beacon', 0), 0),
      choose(v('lock'), v('lock.remaining'), 0),
    ),
    projections: c.where(
      towers,
      'source',
      all(passive(source), not(passive(input)), overlaps(source, input)),
    ),
  }),
  c.command(
    'start',
    eq(phase, 'plan'),
    c.set('phase', 'sailing'),
    c.set('departure', v('tick')),
    pulse('launch', c.data('base'), { value: add(watch, 1) }),
  ),
  c.command(
    'pause',
    any(sailing, eq(phase, 'paused')),
    c.set('phase', choose(sailing, 'paused', 'sailing')),
  ),
  c.command('order', all(parsed, not(view('reason', input))), when(ring, [bell], construct)),
)
