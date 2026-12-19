# 화면 노드와 React TSX

`everlight-engine/ui`는 게임 엔진의 메모리 화면입니다. 헤드리스에서도 배치·값 참조·버튼 탐색과 명령을 검사할 수 있습니다. TSX 연결부는 저장소의 [별도 어댑터](../src/game-ui/react.tsx)에 있습니다. 엔진 코어를 설치할 때 React를 가져오지 않습니다.

```tsx
import { useState } from 'react'
import { Screen, frameValue } from 'everlight-engine/ui'
import { gameRoot, Panel, Button, Text, Progress } from './src/game-ui/react'

function Weather() {
  const [open, toggle] = useState(false)
  return <Panel id="forecast" anchor="top-right">
    <Button id="details" label="날씨" expanded={open} onPress={() => toggle(v => !v)}>
      <Text value={open ? '날씨 접기' : '날씨 보기'} />
    </Button>
    {open && <Progress id="clouds" label="구름량" value={frameValue('environment.clouds')} />}
  </Panel>
}

const screen = new Screen()
const root = gameRoot(screen)
root.render(<Weather />)
const stop = runtime.subscribeFrame(({ frame }) => screen.present(frame))
screen.press('details')
// 화면이 끝날 때
stop()
root.dispose()
```

`Runtime.subscribeFrame`은 드로우에 성공한 바로 그 프레임을 건넵니다. 추가 구독 시 보이는 프레임이 있으면 즉시 전달합니다. `generation`이 바뀔 때 화면을 교체하고, 실패한 교체 도중에는 기존 화면을 유지합니다. 프레임은 읽기 전용으로 사용합니다. 전달 실패는 두 번째 인수로 받은 오류 처리기에서 `delivery.frame`으로 처리합니다. 게임 동작과 렌더링을 다시 실행하지 않습니다.

`screen.tree`는 JSON으로 저장할 수 있습니다. `screen.commit(data)`은 동일한 UI 스키마를 사용합니다. `onPress`는 해당 마운트에만 유효합니다. 재생 가능한 입력은 `command` 식별자를 선언하고 `new Screen({command})`에서 처리하세요. `stateValue(ref('Visitor', 'hp'))`는 `present(frame, values)`의 성분 값에 연결됩니다. React 상태와 콜백, 캔버스는 저장하지 않습니다.

`react-reconciler`는 [React 공식 안내](https://github.com/facebook/react/blob/main/packages/react-reconciler/README.md)에서 실험적 API로 분류됩니다. 설치한 React와 React DOM은 19.3.1, 렌더러는 0.34.0, 타입은 0.34.1입니다. 변경할 때 `npm run test:ui`로 키 재배열·구독 해제·포커스·오류 경계와 메모리 프레임을 확인하세요. 이 경로는 화면 좌표의 패널과 스택, 버튼, 텍스트, 진행 막대와 벡터 아이콘을 지원합니다. 월드 공간과 DOM·CSS 호환, 포털 및 Suspense는 지원 범위 밖입니다.

## 실제 Player에서 날씨 확인하기

```sh
npm run build
npm start -- --player --paused --world=01-boreal.json --ui=weather --replay=sunbreak
```

오른쪽 위 날씨 버튼을 누르고 J 키로 프레임 120을 입력하면 5초의 구름량을 볼 수 있습니다. 입력 기록을 빼면 약 44%, 적용하면 약 31%입니다. 192프레임에서는 두 경우 모두 약 34%입니다. Tab으로 버튼을 선택하고 Enter나 Space로 누릅니다. Escape로 초점을 해제하면 기존 카메라와 재생 키를 사용합니다. 키보드와 패드 입력은 같은 명령을 사용합니다. 게임패드 탐색은 메모리에서 검사했고 실제 컨트롤러는 확인하지 않았습니다.

`npm run test:ui:player`는 브라우저에서 입력·되감기·창 크기 변경·실패한 월드 교체와 실제 픽셀 비율을 검사합니다. `npm run package` 후 `ASAR=artifacts/everlight-engine-0.2.0.asar npm run test:ui:player`로 Electron 코드를 검사할 수 있습니다. 기본 Player에서는 `--ui` 옵션을 생략하면 커스텀 렌더러와 React를 불러오지 않습니다.

날씨 검사는 0초와 1초마다 거부되는 원자적 변경 직후 정상 입력이 오는 월드도 엽니다. 기준 구름량 47%에서 매번 12.5%p만 증가합니다. 되감은 뒤에도 59.5%, 72% 순으로 변하는지 표시값과 실제 진행 막대의 픽셀 수를 비교합니다. 화면에서 오류 원인을 읽는 방법은 [월드 재생 진단](algebra.ko.md#거부된-입력이-포함된-월드-재생)에 있습니다.

## 피격을 화면과 소리로 확인하기

```sh
npm run build
npm start -- --player --paused --world=01-boreal.json --ui=impact
```

기존 월드에 [사격 훈련 규칙](../src/plugins/impact.ts)을 합성합니다. 별도 좌표계의 구형 표적을 사용하며 산악 지형에 대한 사격 판정은 포함하지 않습니다. 방어막을 켠 상태에서 발사하면 `target.shielded`로 거부됩니다. 방어막을 해제하고 두 번 맞히면 50이 됩니다. 세 번째에는 발사기 오류 `emitter.fault`가 발생해 체력과 열이 함께 복원됩니다. 냉각한 뒤 두 번 더 맞히면 훈련을 마칠 수 있습니다. 다시 시작하면 체력, 열, 방어막, 입력 기록과 음원이 초기화됩니다.

체력은 `stateValue`로 표시하고 장면의 노출은 [도메인 합성](domains.ko.md)의 `bind`로 연결합니다. 확정된 피격만 `runtime.subscribeOutput`을 통해 소리와 짧은 화면 효과를 냅니다. 동작 줄이기가 켜져 있으면 순간 효과를 생략합니다. `Text`에 `id`와 `announce="polite"`를 함께 주면 상태 변경을 접근성 트리에도 표시합니다.

`npm run test:ui:impact`는 헤드리스 실행과 실제 클릭 12회의 상태를 비교합니다. 검사 페이지에서 오디오 신호를 별도 스트림으로 받아 레벨을 측정합니다. 스피커와 운영체제 볼륨은 조작하지 않습니다. 패키징 후 `ASAR=artifacts/everlight-engine-0.2.0.asar npm run test:ui:impact`로 Electron을 검사합니다.
