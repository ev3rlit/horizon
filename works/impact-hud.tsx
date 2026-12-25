import { stateValue } from '../packages/engine/src/ui'
import { keyframe, smoothStep, track } from '../packages/engine/src/animation'
import { seconds } from '../packages/engine/src/composition'
import { animate } from '../packages/engine/src/signals'
import { quantity } from '../packages/engine/src/units'
import { health, heat, recoil } from './impact'
import { Panel, Button, Text, Stack, Icon, Progress } from '../packages/game-ui/src/react'

const messages = new Map([
  ['target.shielded', '방어막이 막았습니다'],
  ['target.depleted', '표적이 파괴되었습니다'],
  ['emitter.fault', '발사기 고장 · 냉각 필요'],
])
export const impactMessage = (code: string) => messages.get(code)
const crosshair =
  'M12 2V6M12 18V22M2 12H6M18 12H22M20 12A8 8 0 1 1 4 12A8 8 0 1 1 20 12ZM13 12A1 1 0 1 1 11 12A1 1 0 1 1 13 12Z'
const reset = 'M4 10A8 8 0 1 1 5 17M4 4V10H10'
const kick = animate(
  track(
    'deg',
    keyframe(seconds(0), quantity('deg', 0), smoothStep()),
    keyframe(seconds(0.08), quantity('deg', 42), smoothStep()),
    keyframe(seconds(0.16), quantity('deg', -15), smoothStep()),
    keyframe(seconds(0.25), quantity('deg', 0)),
  ),
  recoil.time,
)
export function ImpactHud({
  message,
  shielded,
  warning = false,
}: {
  message: string
  shielded: boolean
  warning?: boolean
}) {
  const toggle = shielded ? '방어막 해제' : '방어막 켜기'
  return (
    <Panel id="range" anchor="top-right" width={278} padding={14} gap={10}>
      <Stack direction="horizontal">
        <Icon id="reticle" path={crosshair} rotation={kick} motion="decorative" tone="accent" />
        <Text id="healthLabel" value="표적 체력" weight="bold" />
        <Text id="points" value={stateValue(health)} weight="bold" align="end" />
      </Stack>
      <Progress id="health" label="표적 체력" value={stateValue(health)} max={100} />
      <Stack direction="horizontal">
        <Text id="heatLabel" value="발사기 열" tone="secondary" />
        <Progress id="heat" label="발사기 열" value={stateValue(heat)} max={2} tone="warning" />
      </Stack>
      <Text id="feedback" announce="polite" value={message} tone={warning ? 'warning' : 'accent'} />
      <Button id="fire" label="발사" command="fire" tone="accent">
        <Icon path={crosshair} />
        <Text id="fireLabel" value="발사" weight="bold" />
      </Button>
      <Stack direction="horizontal" gap={8}>
        <Button id="shield" command="shield" label={toggle}>
          <Text id="shieldLabel" value={toggle} align="center" />
        </Button>
        <Button id="cool" command="cool" label="냉각">
          <Text id="coolLabel" value="냉각" align="center" />
        </Button>
      </Stack>
      <Button id="restart" command="restart" label="다시 시작">
        <Icon path={reset} tone="secondary" />
        <Text id="restartLabel" value="다시 시작" tone="secondary" />
      </Button>
    </Panel>
  )
}
