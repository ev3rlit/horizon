import { useState } from 'react'
import { frameValue } from '../packages/engine/src/ui'
import { Button, Icon, Panel, Progress, Stack, Text } from '../packages/game-ui/src/react'

const clouds = frameValue('environment.clouds')
const sky = 'M6 18a4.5 4.5 0 0 1-.8-8.9A6.5 6.5 0 0 1 17.8 10a4 4 0 0 1 .2 8H6Z'
export function WeatherHud() {
  const [expanded, setExpanded] = useState(false)
  const title = expanded ? '날씨 접기' : '날씨 보기'
  return (
    <Panel id="weather" space="screen" anchor="top-right" width={228} padding={8} gap={6}>
      <Button
        id="weather-toggle"
        label={title}
        expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
      >
        <Icon path={sky} tone="accent" />
        <Text weight="bold" value={title} />
        <Icon path={expanded ? 'M7 14L12 9L17 14' : 'M7 10L12 15L17 10'} tone="secondary" />
      </Button>
      {expanded && (
        <Stack direction="vertical" padding={12} gap={10}>
          <Stack direction="horizontal">
            <Text value="구름량" tone="secondary" />
            <Text id="cloud-percent" value={clouds} format="percent" align="end" weight="bold" />
          </Stack>
          <Progress id="cloud-cover" label="구름량" value={clouds} tone="accent" />
        </Stack>
      )}
    </Panel>
  )
}
