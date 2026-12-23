import { ChevronLeft, ChevronRight } from 'lucide-react'
import { crew } from '../../content'
import { current, who } from '../../model'
import { Action } from '../features/actions'
import { useSession } from '../features/session'
import { Portrait } from '../entities/media'
export function CrewStrip() {
  const { s } = useSession()
  const members = s.g.crew,
    selected = who(s),
    index = members.indexOf(selected)
  function select(id: number) {
    current(s).hero = id
  }
  return (
    <nav className="crew-strip" aria-label="보유 대원">
      <Action id="prevCrew" label="이전 대원" doit={() => select(members.at(index - 1)!.id)}>
        <ChevronLeft />
      </Action>
      {members.map(({ id }) => (
        <Action
          key={id}
          id={'crew' + id}
          label={crew[id].name}
          aria-pressed={id === selected.id}
          doit={() => select(id)}
        >
          <Portrait id={id} />
        </Action>
      ))}
      <Action
        id="nextCrew"
        label="다음 대원"
        doit={() => select(members[(index + 1) % members.length].id)}
      >
        <ChevronRight />
      </Action>
    </nav>
  )
}
