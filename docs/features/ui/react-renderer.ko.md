# React TSX로 작성하는 Everlight 게임 UI

[게임 UI 로드맵](../../roadmap/interaction.ko.md#ui) · [오류 모델](../../guides/architecture/error-model.ko.md) · [지속 개발 프롬프트](../../roadmap/engine-prompt.ko.md)

**2026-12-20 초기 설계안** — 게임 개발자는 React 컴포넌트를 TSX로 조합한다. React는 어떤 요소를 유지하고 변경할지 판단한다. Everlight는 그 결과를 엔진 UI 노드에 반영하고, 화면이나 게임 세계에 배치해 그린다.

2026-12-23 기준 화면 공간용 커스텀 렌더러의 구현 범위는 [사용 가이드](../../guides/presentation/game-ui.ko.md)에 정리했다. 백엔드 선택과 React DOM·Tailwind CSS 지원 계획은 [게임 UI 피처 설계](README.md)에서 다룬다.

## 개발자가 작성하는 화면

첫 예시는 Boreal의 날씨 HUD다. 버튼을 누르면 상세 표시가 열리고 닫힌다. 화면이 열려 있는 동안 구름량은 실제 렌더링에 쓴 프레임에서 읽는다.

```tsx
function WeatherHud() {
    const [expanded, setExpanded] = useState(false)
    return (
        <Panel space="screen" anchor="top-right">
            <Button onPress={() => setExpanded(open => !open)}>
                <Text value={expanded ? '날씨 접기' : '날씨 보기'} />
            </Button>
            {expanded && (
                <Stack direction="vertical">
                    <Text value="구름량" />
                    <Progress value={frameValue('environment.clouds')} />
                </Stack>
            )}
        </Panel>
    )
}
```

`expanded`는 이 화면의 로컬 상태다. `frameValue`는 엔진이 해석하는 읽기 전용 바인딩을 만든다. 매 프레임 React 상태로 값을 복사하지 않아도 진행 막대를 갱신할 수 있도록 설계한다. 실제 렌더 횟수와 갱신 비용은 측정한다.

## React를 그대로 쓰는 범위

| 구분 | 범위 |
| --- | --- |
| React에서 사용 | 함수 컴포넌트, props, children, 조건부 렌더링, 목록과 key, Context, `useState`, `useReducer`, `useMemo`, 사용자 정의 Hook 등 |
| 엔진과 연결 | `ref`가 가리키는 엔진 노드 핸들, 레이아웃 측정 시점, 외부 상태 구독, 포커스, 입력 이벤트와 자원 해제 |
| Everlight가 제공 | 패널·글자·진행 막대, 배치와 자르기, 화면 및 월드 좌표, 히트 테스트, 키보드·게임패드 탐색, 접근성 연결과 그리기 |
| 별도 호환성 검사 | DOM 요소와 CSS에 의존하는 컴포넌트, 브라우저 이벤트, 포털, Suspense, DevTools, 서드파티 UI 라이브러리 |

React DOM의 HTML 태그나 CSS 레이아웃이 게임 노드에 자동 적용되지는 않는다. 엔진 위젯은 타입이 있는 TSX 컴포넌트로 제공한다. JSX 런타임, Hook과 컴포넌트의 상태 보존 규칙은 React를 사용한다.

## 실행 경계

- **Studio** — [기존 진입점](../../../examples/studio/app/main.tsx)은 React DOM으로 패널을 그린다. 캔버스와 GPU 장치는 React 트리 밖에 둔다. 게임 UI 미리보기는 별도의 React 루트를 사용하고, 두 루트에 필요한 상태는 명시적으로 공유한다.
- **Player** — [기본 Player](../../../examples/studio/player/main.ts)의 진단 HUD와 [React 로딩 검사](../../../examples/studio/tests/player.mjs)를 유지한다. 게임 UI를 선택한 경우에만 커스텀 렌더러를 로드한다. 기존 [Viewport](../../../examples/studio/host/viewport.ts)가 프레임 루프와 장치 입력을 계속 관리한다.
- **헤드리스** — [코어 빌드](../../../tsconfig.core.json)와 [독립 패키지](../../../scripts/core-package.mjs)에 React, DOM, GPU 의존성을 넣지 않는다. UI가 없어도 같은 입력에서 게임 상태와 출력 이벤트가 같아야 한다.
- **플러그인** — UI 노드와 바인딩은 엔진이 제공한다. 인벤토리나 전투처럼 게임 규칙을 해석하는 화면은 [게임플레이 확장](../../roadmap/gameplay.ko.md#게임플레이-ui)에 둔다.

## TSX에서 그리기까지

1. React가 컴포넌트를 평가하고 이전 트리와 비교한다. 렌더 도중에는 게임 명령을 보내거나 활성 화면을 변경하지 않는다.
2. 어댑터가 호스트 노드를 만들고 커밋 시점에 삽입·이동·속성 변경·삭제를 엔진 UI 트리에 반영한다. 중단된 렌더의 임시 노드가 입력이나 구독을 받지 않게 한다.
3. 엔진은 확정된 트리의 배치와 입력 영역을 계산한다. 그릴 프레임의 바인딩을 해석하고 화면 UI는 장면 합성 후, 월드 UI는 카메라와 깊이 정책에 따라 그린다. 일시 정지 중 UI 변경도 표시할 수 있게 한다.
4. 엔진이 포인터·키보드·게임패드 입력을 대상 노드에 전달한다. UI가 소비한 입력은 카메라나 캐릭터에 중복 전달하지 않는다. 게임 상태를 바꾸는 행동은 명령 경로를 거친다.
5. 노드가 사라지면 바인딩·포커스·입력 캡처와 자원을 해제한다. 월드 교체 실패 시 마지막으로 확정된 화면을 유지한다.

[React의 react-reconciler 안내](https://github.com/facebook/react/blob/main/packages/react-reconciler/README.md)는 커스텀 렌더러 API를 실험 단계로 설명한다. 연결 코드는 어댑터에 격리한다. 도입 시 React와 호환되는 버전 조합을 확인하고 고정한다. 업그레이드 전후에 마운트·재배열·상태 보존·해제를 비교한다.

## 데이터와 오류

게임 상태의 원본은 엔진이다. 목록 구성처럼 React 트리에 영향을 주는 변화는 [useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore)로 구독한다. 변경이 없으면 같은 불변 스냅샷을 반환한다. [타임라인](../../../packages/engine/src/composition/frame.ts)은 되감기 때 실행 인스턴스를 교체하므로 구독을 다시 연결하고 이전 인스턴스의 알림을 차단한다.

저장 가능한 선언에는 노드 종류, 속성, 자식 순서, 값 참조와 명령 ID를 기록한다. 예를 들어 위 진행 막대의 값은 다음과 같은 데이터로 표현할 수 있다.

```json
{
  "kind": "progress",
  "value": { "kind": "frame", "path": "environment.clouds" }
}
```

TSX와 JSON에서 같은 노드와 바인딩을 만들면 동일한 검증을 적용한다. 임의의 컴포넌트 함수, Hook 상태, `onPress` 클로저와 React 내부 트리는 저장하지 않는다. 데이터로 재생해야 하는 행동은 입력과 명령을 기록한다.

하위 컴포넌트 렌더 실패는 [React Error Boundary](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary)로 격리한다. 버튼에서 시작한 명령의 거부와 비동기 실패는 [엔진 오류 결과](../../guides/architecture/error-model.ko.md)로 처리한다. UI 표시 실패로 이미 확정한 게임 행동을 다시 실행하지 않는다.

## 첫 구현의 완료 기준

| 검증 | 통과 조건 |
| --- | --- |
| 메모리에서 TSX 실행 | DOM과 GPU 없이 렌더러의 노드 트리를 검사한다. 버튼을 눌러 상세 표시를 여닫고 목록 재배열 시 key별 상태 보존과 제거 후 구독 해제를 검사한다. |
| 실제 화면 | [01-boreal](../../../examples/studio/worlds/01-boreal.json)을 열고 [2초의 sunbreak 입력](../../../works/sunbreak.replay.json)을 적용한다. 5초에서 입력 유무에 따른 표시 차이를 확인하고 8초에서 두 값이 다시 같아지는지 비교한다. |
| 프레임 일치 | [실제 평가 프레임](../../../packages/engine/src/time.ts)의 `environment.clouds`와 막대 비율을 대조한다. `Corona.cover`는 구름량에 더하는 변화량이다. HUD 때문에 시뮬레이션을 한 번 더 실행하지 않는다. |
| 재생과 수명 | 5초 → 0초 → 5초로 이동해 표시가 재현되는지 확인한다. 일시 정지 중 클릭, 월드 교체, 반복 마운트와 해제 후 중복 입력·구독·GPU 자원 잔류를 검사한다. |
| 회귀 방지 | Studio, 기본 Player, UI를 켠 Player, 독립 코어를 각각 실행한다. UI를 끈 경로는 기존 로딩 조건을 지키고 UI를 켠 경로는 실제 픽셀과 상호작용을 검증한다. |
