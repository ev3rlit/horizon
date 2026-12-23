import { Action } from '../features/actions'
import { useSession } from '../features/session'
import { useDesign } from '../entities/design'
import { stations } from '../../content'
import { go } from '../../model'
export function Dispatch() {
  const { s } = useSession()
  const { cleared, settings } = s.g
  const route = stations.filter((station) => station.cost > 0)
  const stop = route[Math.min(cleared, route.length - 1)]
  const { Departure } = useDesign().components
  return (
    <Action
      id="to14"
      variant="primary"
      className="depart"
      doit={() => go(s, 14, { tab: Math.floor(stop.id / 3), selection: stop.id })}
    >
      <Departure
        number={stop.number}
        name={stop.name}
        cleared={cleared}
        total={route.length}
        english={settings.english}
      />
    </Action>
  )
}
