import { Action } from '../features/actions'
import { useSession } from '../features/session'
import { useDesign } from '../entities/design'
import { stations } from '../../content'
import { go } from '../../model'

const route = stations.filter((station) => station.cost > 0)
export function departure(cleared: number) {
  const { id, number, name } = route[Math.min(cleared, route.length - 1)]
  return { id, number, name, cleared, total: route.length }
}
export function Dispatch() {
  const { s } = useSession()
  const { id, ...stop } = departure(s.g.cleared)
  const { Departure } = useDesign().components
  return (
    <Action
      id="to14"
      variant="primary"
      className="depart"
      doit={() => go(s, 14, { tab: Math.floor(id / 3), selection: id })}
    >
      <Departure {...stop} english={s.g.settings.english} />
    </Action>
  )
}
