import {
  add, atLeast, boost, component, emit, entity, event, every, game, guard,
  increment, local, multiply, payload, ref, rule, seconds, set, when, withValue,
} from 'everlight-engine/composition'

export function makeGazette({ lifetime, threshold }) {
  const margin = ref('Jury', 'margin')
  const copies = local('printRun')
  return game(
    entity('Jury',
      component('margin', 0),
      rule('countVote', when(event('vote'),
        boost('margin', payload(), seconds(lifetime)),
      )),
    ),
    entity('Press',
      component('editions', 0),
      component('copies', 0),
      rule('review', when(every(seconds(1)),
        guard(atLeast(margin, threshold),
          withValue(copies, add(100, multiply(3, margin)),
            increment('editions', 1),
            set('copies', copies),
            emit('edition', copies),
          ),
        ),
      )),
    ),
  )
}
