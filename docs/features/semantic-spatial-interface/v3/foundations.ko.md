# Everlight Foundation · 디자인 시스템 예제

[카탈로그 열기](foundations/index.html) · [제안서](proposal.ko.md) · [기본 디자인](foundations/design/everlight.tsx) · [팀 디자인](foundations/design/relay.tsx) · [실행과 검증](#실행과-검증)

에디터에서 개체의 출력을 64%로 지정했다고 하자. 편집 중에는 수치를 정확히 조절하고, 플레이 중에는 게이지로 잔량을 읽고, 월드에서는 그 수치가 어느 대상에 속하는지 알아야 한다. 같은 의미가 다른 화면에서도 이어지도록 기초 규칙, 컴포넌트와 반복해서 쓸 패턴을 함께 설계한다.

Vercel은 색·타이포그래피·표면 규칙 등을 Foundations에 두고 컴포넌트를 따로 찾아보게 한다. [Geist Design System](https://vercel.com/geist/introduction)에서 볼 수 있다. OpenAI의 [ChatGPT 플러그인 UI 지침](https://developers.openai.com/plugins/concepts/ui-guidelines/)도 디자인 토큰, 스타일 기반과 접근 가능한 컴포넌트를 함께 소개한다. 여기서는 이 공개 사례를 참고했다. Everlight의 색·명칭·API와 카탈로그 구성은 검토용이다.

## 어떤 결정을 공유하는가

| 기준 | Everlight 기본안 | Relay 팀 예시 |
| --- | --- | --- |
| 시각 언어 | 어두운 흑연색 표면 위에서 주요 행동을 민트색으로 구별한다. | 남색 위에 노란 신호색과 각진 형태를 사용한다. |
| 서체와 밀도 | Inter 제목과 숫자, 간격 단위 4px, 모서리 6px | 고정폭 제목, 간격 단위 5px, 모서리 2px |
| 조작 | 기본·보조·위험·비활성 상태를 구별한다. 키보드 초점은 독립된 색으로 표시한다. | 같은 버튼 동작을 유지하고 주요 행동에 방향 표시를 더한다. |
| 수치 판독 | 값이 바뀔 때 길이의 변화를 바로 읽는 연속 막대 | 경계 통과를 쉽게 읽는 10칸 분할 막대. 75%에서 8번째 칸은 절반만 채운다. |

[기존 에디터](../../../../packages/editor/src/editor.css)의 표면·강조색·서체와 [프로젝트 캔버스](../../../../packages/editor/src/project.css)의 신호색을 출발점으로 삼았다. [UI Demo](../../../../examples/uidemo/ui/entities/design.tsx)에서 토큰과 컴포넌트를 개별 교체하던 방식을 활용했다. 사용자 팀은 기본 디자인 모듈에 의존하지 않는다.

## 작성하는 사람의 코드

[공통 코드](foundations/design/foundation.tsx)의 `meterWith`는 수치의 범위와 접근성 정보를 제공하고 내부를 그리는 함수를 받는다. `Foundation`과 이 함수는 예제에서 정의했다. 이 구조를 엔진의 고정 규격으로 요구하지 않는다.

```tsx
const Continuous = meterWith(percent => <span style={{ width: percent + '%' }} />)

const Segments = meterWith(percent =>
  Array.from({ length: 10 }, (_, i) => (
    <i key={i}>
      <span style={{ width: Math.min(100, Math.max(0, percent * 10 - i * 100)) + '%' }} />
    </i>
  )),
)
```

[카탈로그](foundations/catalog.tsx)는 [엔진 Context](foundations/design/preferences.ts)에 시스템, 테마, 부품 교체를 별개 입력으로 선언한다. 아래는 기본판에 팀의 표시만 가져오는 코드다. `pipe`는 현재 공개된 엔진 함수다. `withMeter`가 새 구성을 돌려주므로 결과도 다시 조합할 수 있다.

```tsx
import { pipe } from 'everlight-engine/result'
import { everlight } from './design/everlight'
import { relay } from './design/relay'
import { variables, withMeter } from './design/foundation'
import './design/foundation.css'

const mixed = pipe(everlight, withMeter(relay.Meter))
const { Button, Meter } = mixed

function Preview() {
  return (
    <section className="foundation" style={variables(mixed, 'dark')}>
      <Meter label="출력" value={75} />
      <Button tone="primary">저장</Button>
    </section>
  )
}
```

컴포넌트는 [공통 스타일](foundations/design/foundation.css)을 함께 사용한다. 실제 저장 동작은 호출하는 쪽에서 연결한다. 카탈로그에서 **밝게**는 같은 시스템의 색상 모드를 바꾼다. **Relay**는 다른 팀의 규칙과 구현을 선택한다. **Relay의 분할 표시 사용**은 선택한 시스템의 나머지 규칙을 유지한다.

## 실행과 검증

저장소 루트에서 의존성을 설치한 상태로 실행한다. `dist/core`가 없으면 먼저 `npm run build:core`로 엔진을 빌드한다. 두 페이지의 실행 파일과 글꼴은 로컬 `dist/`에 생성된다.

```sh
example=docs/features/semantic-spatial-interface/v3/foundations
node_modules/.bin/tsc -p "$example"
TSX_TSCONFIG_PATH="$example/tsconfig.json" node --import tsx --test "$example"/*.test.tsx
node_modules/.bin/esbuild "$example/catalog.tsx" "$example/main.tsx" --bundle --minify --target=es2023 --loader:.woff2=file --outdir="$example/dist"
node "$example/browser.mjs"
```

[디자인 시스템 시험 3건](foundations/design.test.tsx)은 두 시스템의 독립 빌드, 부품 교체와 Context 격리를 확인한다. [Chrome 조작 시험](foundations/browser.mjs)은 에디터에서 출력을 65%로 바꿔 고정한 뒤 테마와 시스템, 수치 표시를 바꾼다. HUD의 수치와 고정 상태를 유지하면서 연속 막대와 분할 막대를 서로 교체한다. 320~1280px에서 가로 넘침도 검사한다. 월드 표식은 DOM 배치 예시다. 네이티브 렌더링, 실기 공간 입력, 외부 패키지 배포, 전체 접근성 및 시각 품질 검증은 [인수 기준](acceptance.ko.md)에 남아 있다.

## 별도 사례 · 주행 기록 도구의 합성

[주행 기록 열기](foundations/workflows.html) · [상태 보기](foundations/everlight.tsx) · [구간 비교](foundations/replay.tsx) · [합성](foundations/compose.tsx)

아래 예제는 [화면 흐름](../../../guides/presentation/game-ui.ko.md#화면-흐름을-선언하기)을 써서 두 작업을 결합한다. 이 예제의 `everlight`와 `replay`는 기능 모듈의 이름이다. 위의 디자인 시스템과 별도로 실행한다.

| 누가 무엇을 제공하나 | 이 예제에서 맡은 일 |
| --- | --- |
| 엔진의 `everlight-engine/ui`, `everlight-engine/result` | `flow`로 입력·화면·결과·명령을 선언하고, `replacePart`와 `pipe`로 파생한다. `linkFlow`가 참조와 타입을 확인하고 각 실행의 화면과 입력을 관리한다. `presentation`이 선택을 구독자에게 전달한다. |
| 프로젝트의 [기록](foundations/recording.ts)과 [실행 코드](foundations/workspace.tsx) | 어떤 기록을 읽을지, 유효한 구간은 무엇인지, 선택을 어디에 쓸지 정한다. 여기서만 쓰는 `Kit`은 행동 선언과 React 위젯·도구를 묶은 TypeScript 타입이다. |
| [상태 보기](foundations/everlight.tsx) | 현재값을 보여 주고, 상세를 누르면 계산에 사용한 원본 값을 확인하는 인스펙터를 연다. |
| [구간 비교](foundations/replay.tsx) | 두 시점을 선택하는 도구를 제공한다. 키보드나 포인터로 구간을 바꾸고 확정하거나 취소한다. |

### 상태와 근거를 표시한다

[기존 웹 예제](web/VehicleStatus.tsx)의 `statusWith`는 표시 방법을 받으면 완성된 위젯을 돌려준다. 상태 보기는 막대와 백분율을 함께 보여 준다. 상세 동작은 선언에서 이름으로 연결한다.

```tsx
import { flow, input, on, open, screen } from 'everlight-engine/ui'
import { Gauge, statusWith } from '../web/VehicleStatus'

const VehicleStatus = statusWith(props => (
  <>
    <Gauge {...props} />
    <strong>{Math.round(100 * props.amount.current / props.amount.max)}%</strong>
  </>
))

const inspection = flow(
  input('inspect', 'Interval'),
  screen('Source', { layer: 'tools', params: 'Interval' }),
  on('explain', 'inspect', open('Source')),
)
```

[실제 내보내는 구성](foundations/everlight.tsx)은 `{ plan: inspection, Widget: Status, tools: { Source } }`다. `Status`가 선택 구간의 끝값을 읽어 위젯에 전달한다. 상세를 누르면 `send('inspect')`로 현재 구간을 넘긴다. `Source`는 두 시점의 초 단위 시간, 원본 경로와 값을 표시한다. 게임 상태에 쓰는 명령은 없다.

### 주행 구간을 편집한다

Replay 팀에는 시점 차이를 확인하고 구간을 편집하는 일이 더 중요하다. 같은 엔진에서 직접 시작한다. 이 모듈의 의존성은 React, 엔진의 공개 UI 모듈, 프로젝트의 기록과 타입뿐이다.

```ts
import { command, confirmed, flow, input, on, open, screen, submit } from 'everlight-engine/ui'

const editing = flow(
  input('edit', 'Interval'),
  screen('Timeline', { layer: 'tools', params: 'Interval', result: 'Interval' }),
  on('editRange', 'edit', open('Timeline')),
  command('choose', 'Interval'),
  on('apply', confirmed('Timeline'), submit('choose')),
)
```

[Replay 모듈](foundations/replay.tsx)은 `{ plan: editing, Widget: Comparison, tools: { Timeline } }`을 내보낸다. `Comparison`은 확정한 두 시점의 내구도 차이를 보여 준다. `Timeline`의 두 슬라이더는 초안만 고친다. 적용은 `confirm`을 거쳐 로컬 선택을 한 번 갱신한다. 취소하면 기존 구간을 유지한다.

### 두 도구를 합성한다

[합성 모듈](foundations/compose.tsx)에만 두 도구가 함께 등장한다. 이 팀에서는 구간을 적용할 때 곧바로 출처를 보고 싶다. 입력과 도구를 유지하면서 적용 규칙 하나를 바꾼다.

```tsx
import { pipe } from 'everlight-engine/result'
import { confirmed, flow, on, open, replacePart, submit, type Flow } from 'everlight-engine/ui'
import { everlight } from './everlight'
import { replay } from './replay'
import type { WidgetProps } from './workspace'

const explainSelection = (plan: Flow) =>
  replacePart(plan, 'rules', 'apply',
    on('apply', confirmed('Timeline'), submit('choose'), open('Source')),
  )

const combined = {
  plan: pipe(flow(everlight.plan, replay.plan), explainSelection),
  Widget: (props: WidgetProps) => (
    <>
      <everlight.Widget {...props} />
      <replay.Widget {...props} />
    </>
  ),
  tools: { ...everlight.tools, ...replay.tools },
}
```

두 도구가 `Interval`을 주고받기 때문에 시간 편집기의 결과로 인스펙터를 열 수 있다. 단독판의 적용 규칙은 바뀌지 않는다. `combined.plan`도 다시 `flow`의 입력이 된다. `combined.Widget`도 다른 컴포넌트 안에 넣을 수 있다.

**실행 순서에 주의한다.** 엔진은 화면 변경을 먼저 반영하고 호스트 명령을 전달한다. 두 효과 모두 확정된 구간을 직접 받는다. 이 예제의 `choose`는 로컬 선택만 기록한다. 게임 명령의 성공 여부에 따라 다음 화면을 열려면 실제 성공 응답을 별도 입력으로 받아야 한다.

### 앱에서 사용한다

[실행 코드](foundations/workspace.tsx)의 `session`은 공통 시작 화면과 각 도구의 선언을 `flow`로 합친 뒤 `linkFlow`에 검증 스키마와 `choose` 구현을 연결한다. 실제 앱은 필요한 구성만 가져온다. 다음은 구간 비교만 쓰는 예다.

```tsx
import { createRoot } from 'react-dom/client'
import { replay } from './replay'
import { session, Workspace } from './workspace'

const active = session(replay)
createRoot(document.getElementById('foundation-lab')!).render(<Workspace active={active} />)
```

`session(everlight)` 또는 `session(combined)`로도 같은 방식으로 연다. 세 구성을 비교하는 [실행 예제](foundations/demo.tsx)는 전환할 때 **확정한 구간**만 새 세션에 넘긴다. 열어 둔 창과 초안은 가져오지 않고, 이전 화면의 구독은 해제한다. 원본·핸들러와 권한을 저장하지 않는다. JSON으로 왕복하는 부분은 `plan`이다. 웹 위젯 구현과 도구의 연결은 호스트가 제공한다.

1. 처음에는 0~40초가 선택돼 있다. 내구도 75 → 40, 변화량 −35점이다. **구간 편집**에서 시작을 10초로, 끝을 30초로 바꾸면 초안은 −16점이고 원래 화면은 −35점을 유지한다.
2. **구간 적용**을 누르면 68 → 52, 변화량 −16점으로 확정된다. 합성판에서는 출처가 함께 열린다. Esc로 닫으면 구간 편집 버튼으로 포커스가 돌아온다.
3. **구간 비교**에서 같은 동작을 하면 선택만 갱신된다. **상태 보기**에서는 상세를 눌러 원본을 확인할 수 있다. 각 구성의 **실행 규칙**을 펼쳐 입력과 결과를 비교한다.

[예제 시험 6건](foundations/foundations.test.tsx)에서 독립 번들 의존성, 단독 동작, 취소·잘못된 입력·중복 확정, 선언 저장과 복원, 세션 격리 및 잘못된 연결 거부를 확인했다. [Chrome 시험](foundations/browser.mjs)에서 두 단독판과 합성판을 조작하고 키보드, 초점 복귀, 폭 736px와 320px의 가로 넘침을 확인했다.

이 예제는 로컬 주행 기록 하나를 사용한다. [v3 인수 기준](acceptance.ko.md#두-산출물의-검증)의 외부 프로젝트 설치·배포, 위젯 내부를 여는 비주얼 편집, 월드 표면 및 네이티브 렌더링은 별도 과제다.
