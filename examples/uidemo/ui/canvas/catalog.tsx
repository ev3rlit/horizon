import { useState, type ComponentType } from 'react'
import { create, go } from '../../model'
import { Game } from '../app/Game'
import { createHost } from '../app/host'
import { useDesign } from '../entities/design'
import { Portrait } from '../entities/media'
import { crew } from '../../content'
import { departure } from '../widgets/Dispatch'

function Play({ frame, page }: { frame: Window; page: number }) {
  const [host] = useState(() => {
    const s = create(undefined, 2)
    if (page !== 2) go(s, page, page === 7 ? { hero: 0 } : {})
    return createHost(frame, s)
  })
  return <Game host={host} />
}
function Buttons() {
  const { Button } = useDesign().components
  const [selected, setSelected] = useState(true)
  return (
    <div className="flex gap-2 items-center">
      <Button
        variant={selected ? 'selected' : 'normal'}
        aria-pressed={selected}
        onClick={() => setSelected(!selected)}
      >
        {selected ? '선택됨' : '선택'}
      </Button>
      <Button variant="primary" onClick={() => setSelected(true)}>
        확인
      </Button>
      <Button disabled>잠김</Button>
    </div>
  )
}
function TicketSample() {
  const { Departure, Button } = useDesign().components
  const [cleared, advance] = useState(0)
  return (
    <div className="lobby w-full">
      <div className="dock specimen-ticket">
        <Button
          variant="primary"
          className="depart"
          onClick={() => advance((cleared + 1) % (departure(cleared).total + 1))}
        >
          <Departure {...departure(cleared)} english={false} />
        </Button>
      </div>
    </div>
  )
}
function Readout() {
  const { Stats } = useDesign().components
  return (
    <div className="w-full">
      <Stats level={4} limit={5} attack={20} hp={110} english={false} />
    </div>
  )
}
function Portraits() {
  return (
    <div className="grid grid-cols-4 gap-2">
      {crew.map((c) => (
        <Portrait key={c.id} id={c.id} />
      ))}
    </div>
  )
}

export type Sample = {
  name: string
  size: [number, number]
  view: ComponentType<{ frame: Window }>
  screen?: boolean
}
export const catalog = {
  lobby: {
    name: '로비',
    size: [560, 315],
    screen: true,
    view: ({ frame }) => <Play frame={frame} page={2} />,
  },
  dossier: {
    name: '대원 상세',
    size: [560, 315],
    screen: true,
    view: ({ frame }) => <Play frame={frame} page={7} />,
  },
  ticket: { name: '출격', size: [367, 144], view: TicketSample },
  stats: { name: '능력치', size: [367, 144], view: Readout },
  buttons: { name: '버튼 상태', size: [367, 144], view: Buttons },
  portraits: { name: '대원 초상', size: [300, 144], view: Portraits },
  roster: {
    name: '대원 목록',
    size: [560, 315],
    screen: true,
    view: ({ frame }) => <Play frame={frame} page={6} />,
  },
} satisfies Record<string, Sample>
export type SampleId = keyof typeof catalog
export const samples = Object.keys(catalog) as SampleId[]
