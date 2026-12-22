import {
  between,
  component,
  cue,
  entity,
  equals,
  event,
  game,
  increment,
  payload,
  ref,
  seconds,
  when,
} from 'everlight-engine/composition'
import {
  compileTests,
  expectAt,
  invariant,
  suite,
  worldTest,
  type TestSuite,
} from 'everlight-engine/testing'

const hp = ref('Player', 'hp')
const battle = game(
  entity('Player', component('hp', 100), when(event('hit'), increment('hp', payload()))),
)
export function health(delta: number): TestSuite {
  const hit = worldTest(
    'hit',
    battle,
    { seed: 12345, through: 1, inputs: [cue(seconds(0.5), 'hit', delta)] },
    invariant(between(hp, 0, 100)),
    expectAt(seconds(0.5), equals(hp, 70)),
  )
  const rest = worldTest(
    'rest',
    game(entity('Player', component('hp', 100))),
    { seed: 12345, through: 1 },
    invariant(equals(hp, 100)),
  )
  return suite(hit, rest)
}

const correct = compileTests(health(-30))
const faulty = compileTests(health(-20))
console.log(
  JSON.stringify({
    normal: correct.run(),
    failed: faulty.run(),
    retry: faulty.run('hit'),
  }),
)
