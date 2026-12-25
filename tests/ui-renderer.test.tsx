import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createRef,
  useState,
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { Screen, frameValue, uiSchema, readUI, stateValue } from '../packages/engine/src/ui'
import {
  gameRoot,
  Panel,
  Button,
  Text,
  Stack,
  Progress,
  UIBoundary,
  type WidgetHandle,
} from '../packages/game-ui/src/react'
import { WeatherHud } from '../works/weather-hud'
import { evaluate } from '../packages/engine/src/time'
import { ref } from '../packages/engine/src/composition'
import { defineWorld } from '../packages/engine/src/world'
import boreal from '../examples/studio/works/01-boreal'
import inputs from '../works/sunbreak.replay.json' with { type: 'json' }

const recorded = defineWorld({ ...boreal, simulation: { ...boreal.simulation, inputs } })
test('The TSX weather HUD and the same JSON use frame values directly with no React render for a frame', () => {
  const ui = new Screen()
  ui.resize(1280, 720)
  const root = gameRoot(ui)
  let renders = 0
  function Page() {
    renders++
    return <WeatherHud />
  }
  root.render(<Page />)
  const key = ui.item('weather-toggle')!
  assert.ok(key && key.rect.height >= 48 && key.rect.x + key.rect.width <= 1280 * 0.95)
  assert.equal(ui.item('cloud-cover'), undefined)
  assert.ok(ui.press('weather-toggle'))
  const commits = root.commits
  const json = JSON.parse(JSON.stringify(ui.tree))
  assert.ok(uiSchema.safeParse(json).success)
  assert.ok(!JSON.stringify(json).includes('onPress'))
  assert.deepEqual(readUI(json), ui.tree)
  const flat = new Screen()
  flat.resize(1280, 720)
  flat.commit(json)
  assert.equal(evaluate(recorded, 8).environment.clouds, evaluate(boreal, 8).environment.clouds)
  assert.notEqual(evaluate(recorded, 5).environment.clouds, evaluate(boreal, 5).environment.clouds)
  for (const t of [0, 2, 5, 8, 5, 0, 5]) {
    const frame = evaluate(recorded, t)
    ui.present(frame)
    flat.present(frame)
    assert.equal(ui.item('cloud-cover')!.ratio, frame.environment.clouds)
    assert.equal(ui.item('cloud-percent')!.text, Math.round(frame.environment.clouds * 100) + '%')
    assert.deepEqual(flat.items, ui.items)
  }
  assert.equal(root.commits, commits)
  assert.equal(renders, 1)
  assert.ok(ui.press('weather-toggle'))
  assert.equal(ui.item('cloud-cover'), undefined)
  root.dispose()
  assert.equal(ui.items.length, 0)
  assert.equal(ui.press('weather-toggle'), false)
  assert.equal(typeof document, 'undefined')
})
test('Keys move live nodes preserving state, context, refs and external subscriptions. Unmount clears all', () => {
  const ui = new Screen()
  const root = gameRoot(ui)
  const labels = createContext('')
  const subscribers = new Set<() => void>()
  const bind = (cb: () => void) => {
    subscribers.add(cb)
    return () => subscribers.delete(cb)
  }
  const handle = createRef<WidgetHandle>()
  function Row({ id }: { id: string }) {
    const [n, set] = useState(0)
    const prefix = useContext(labels)
    useSyncExternalStore(bind, () => 0)
    return (
      <Button id={id} label={id} ref={id === 'b' ? handle : undefined} onPress={() => set(n + 1)}>
        <Text id={id + '-text'} value={prefix + n} />
      </Button>
    )
  }
  function render(...names: string[]) {
    root.render(
      <labels.Provider value="clicks ">
        <Panel id="list" anchor="top-left">
          {names.map((id) => (
            <Row id={id} key={id} />
          ))}
        </Panel>
      </labels.Provider>,
    )
  }
  render('a', 'b', 'c')
  assert.equal(subscribers.size, 3)
  const first = handle.current!
  assert.equal(first.id, 'b')
  assert.ok(ui.press('b'))
  assert.equal(ui.item('b-text')!.text, 'clicks 1')
  render('c', 'b', 'a')
  assert.equal(handle.current, first)
  assert.deepEqual(first.rect, ui.item('b')!.rect)
  assert.deepEqual(
    ui.items.filter((item) => item.node.kind === 'button').map((item) => item.node.id),
    ['c', 'b', 'a'],
  )
  assert.equal(ui.item('b-text')!.text, 'clicks 1')
  first.focus()
  assert.equal(ui.focused, 'b')
  render('a', 'c')
  assert.equal(subscribers.size, 2)
  assert.equal(handle.current, null)
  assert.equal(first.rect, undefined)
  assert.equal(ui.focused, undefined)
  assert.equal(ui.press('b'), false)
  root.dispose()
  root.dispose()
  assert.equal(subscribers.size, 0)
  assert.throws(() => root.render(<WeatherHud />))
})
test('Pointer capture, keyboard, gamepad and resize use the same hit region and only send the declared command', () => {
  const commands: string[] = []
  const ui = new Screen({
    command: (cmd) => {
      commands.push(cmd)
    },
  })
  ui.resize(320, 480)
  const root = gameRoot(ui)
  root.render(
    <Panel id="nav" anchor="top-right">
      <Stack>
        <Button id="one" label="Enter" command="enter">
          <Text value="Enter" />
        </Button>
        <Button id="two" label="Leave" command="leave">
          <Text value="Leave" />
        </Button>
        <Button id="three" label="Closed" command="no" disabled>
          <Text value="Closed" />
        </Button>
      </Stack>
    </Panel>,
  )
  const rect = ui.item('one')!.rect
  assert.ok(rect.x >= 16 && rect.x + rect.width <= 304)
  const x = rect.x + 1,
    y = rect.y + 1
  assert.ok(ui.pointer('down', x, y, 1))
  assert.ok(ui.pointer('up', -10, -10, 1))
  assert.deepEqual(commands, [])
  assert.ok(ui.pointer('down', x, y, 1))
  assert.ok(ui.pointer('up', x, y, 1))
  assert.equal(ui.pointer('up', x, y, 1), false)
  assert.equal(ui.key('Tab'), true)
  assert.equal(ui.key('Enter'), true)
  assert.equal(ui.key('Escape'), true)
  assert.equal(ui.key('Space'), false)
  ui.pad({ next: true })
  ui.pad({ accept: true })
  ui.pad({ accept: true })
  assert.deepEqual(commands, ['enter', 'leave', 'enter'])
  ui.resize(1920, 1080)
  assert.equal(ui.hit(x, y), undefined)
  root.dispose()
})
test('An error boundary replaces only the failing subtree. Bad UI data never enters live input', () => {
  const ui = new Screen()
  const issues: string[] = []
  const root = gameRoot(ui, { onError: (e) => issues.push(e.code) })
  function Broken(): ReactNode {
    throw Error('broken')
  }
  root.render(
    <Panel id="test">
      <Text value="ok" id="kept" />
      <UIBoundary fallback={<Text id="error" value="fallback" />}>
        <Broken />
      </UIBoundary>
    </Panel>,
  )
  assert.equal(ui.item('kept')?.text, 'ok')
  assert.equal(ui.item('error')?.text, 'fallback')
  assert.ok(issues.includes('ui.render'))
  const before = ui.tree
  assert.throws(() =>
    ui.commit([
      {
        kind: 'panel',
        id: 'test',
        children: [{ kind: 'progress', value: frameValue('environment.clouds'), onPress() {} }],
      },
    ]),
  )
  assert.throws(() =>
    ui.commit([
      {
        kind: 'panel',
        id: 'test',
        children: [{ kind: 'button', id: 'test', label: 'oops', children: [] }],
      },
    ]),
  )
  assert.deepEqual(ui.tree, before)
  root.dispose()
})
test('A state binding reads the component and clamps only its visible fill', () => {
  const ui = new Screen()
  const root = gameRoot(ui)
  root.render(
    <Panel id="stat">
      <Progress id="hp" value={stateValue(ref('Visitor', 'hp'))} max={100} label="Health" />
    </Panel>,
  )
  ui.present(evaluate(boreal, 0), { 'Visitor.hp': 25 })
  assert.equal(ui.item('hp')!.ratio, 0.25)
  ui.present(evaluate(boreal, 0), { 'Visitor.hp': 150 })
  assert.equal(ui.item('hp')!.ratio, 1)
  root.dispose()
})

test('state bindings preserve the full path for two numeric leaves on one component', () => {
  const ui = new Screen()
  const root = gameRoot(ui)
  root.render(
    <Panel id="readings">
      <Progress
        id="current"
        label="Health"
        value={stateValue(ref('Rowan', 'Health', 'current'))}
        max={150}
      />
      <Progress id="ratio" label="Ratio" value={stateValue(ref('Rowan', 'Health', 'ratio'))} max={1} />
    </Panel>,
  )
  const reads: string[][] = []
  ui.present(evaluate(boreal, 0), {
    read({ path }) {
      reads.push(path ?? [])
      return path?.[0] === 'current' ? 100 : 100 / 150
    },
  })
  assert.deepEqual(reads, [['current'], ['ratio']])
  assert.equal(ui.item('current')!.ratio, 100 / 150)
  assert.equal(ui.item('ratio')!.ratio, 100 / 150)
  root.dispose()
})
