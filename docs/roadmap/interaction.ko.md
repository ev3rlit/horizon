# 입력과 UI, 카메라 연출

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

장치 입력을 플레이어의 의도로 바꾸고, 같은 상태를 화면과 월드 안의 UI에서 보여준다. 시네마틱과 게임플레이는 시간·이벤트·카메라·애니메이션을 공유한다.

[Input & Camera](#input--camera) · [UI](#ui) · [Cinematic](#cinematic)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Input & Camera

**현재 범위** — [키보드·포인터 입력](../../examples/studio/host/viewport.ts), [자유 카메라](../../packages/engine/src/time.ts)와 [키프레임 편집](../../packages/engine/src/shot.ts)이 있다. 장치 독립적인 액션 매핑은 미확인이다.

투영은 [그래픽스](graphics.ko.md#graphics), 샷과 카메라 경로는 [시네마틱](#cinematic)에서 다룬다.

키보드·터치·게임패드의 서로 다른 동작을 하나의 액션으로 매핑한다. 같은 이동 의도를 유지하면서 시점과 카메라 조작 방식을 바꿀 수 있어야 한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/input/events` | `@engine/input` | 입력 시스템 |
| `@engine/input/action` | `@engine/input-action` | 입력 의도 및 액션 |
| `@engine/input/mapping` | `@engine/input-mapping` | 입력 매핑 |
| `@engine/input/gesture` | `@engine/gesture` | 제스처 |
| `@engine/input/haptics` | `@engine/haptics` | 진동 및 햅틱 |
| `@engine/input/devices/keyboard` | `@engine/keyboard` | 키보드 |
| `@engine/input/devices/mouse` | `@engine/mouse` | 마우스 |
| `@engine/input/devices/gamepad` | `@engine/gamepad` | 게임패드 |
| `@engine/input/devices/touch` | `@engine/touch` | 터치 |
| `@engine/input/camera/controller` | `@engine/camera-controller` | 카메라 조작 |
| `@engine/input/camera/first-person` | `@engine/camera-firstperson` | 1인칭 |
| `@engine/input/camera/third-person` | `@engine/camera-thirdperson` | 3인칭 |
| `@engine/input/camera/strategy` | `@engine/camera-strategy` | 전략 게임 카메라 |
| `@engine/input/camera/orbit` | `@engine/camera-orbit` | 궤도 카메라 |
| `@engine/input/camera/shake` | `@engine/camera-shake` | 카메라 흔들림 |
| `@engine/input/camera/rig` | `@engine/camera-rig` | 카메라 리그 |
| `@engine/input/camera/collision` | `@engine/camera-collision` | 카메라 충돌 |

## UI

**2026-12-23 갱신** — [게임 UI 피처 설계](../features/ui/README.md)에서 씬과 독립적인 레이어, 페이지 이동, 모달, 상태·사건 바인딩과 월드 좌표 투영을 다룬다. 프로젝트가 화면 백엔드를 선택한다. 웹에서는 React DOM과 Tailwind CSS를 사용하는 경로를 [Saltwake 주문과 도움말](../features/ui/development.ko.md)로 검증할 계획이다.

[기존 엔진 UI와 React 커스텀 렌더러](../guides/presentation/game-ui.ko.md)는 화면 공간의 위젯과 바인딩을 제공한다. [초기 설계](../features/ui/react-renderer.ko.md)의 월드 계기판과 아래의 패키지 목록은 장기 후보이며, 구현 범위와 제공 방식은 백엔드별로 정한다.

### UI 기반

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/ui/composition` | `@engine/ui` | UI 선언 및 합성 |
| `@engine/ui/core` | `@engine/ui-core` | UI 노드, 생명주기 |
| `@engine/ui/layout` | `@engine/ui-layout` | Flex, Grid, Stack |
| `@engine/ui/constraint` | `@engine/ui-constraint` | 제약 기반 레이아웃 |
| `@engine/ui/style` | `@engine/ui-style` | 스타일 합성 |
| `@engine/ui/theme` | `@engine/ui-theme` | 테마 및 디자인 토큰 |
| `@engine/ui/renderer` | `@engine/ui-renderer` | GPU UI 렌더링 |
| `@engine/ui/text` | `@engine/ui-text` | 텍스트 렌더링 |
| `@engine/ui/font` | `@engine/ui-font` | 폰트, SDF, MSDF |
| `@engine/ui/vector` | `@engine/ui-vector` | 벡터 그래픽 |
| `@engine/ui/shape` | `@engine/ui-shape` | 절차적 도형 |
| `@engine/ui/material` | `@engine/ui-material` | UI 머티리얼 |
| `@engine/ui/animation` | `@engine/ui-animation` | UI 애니메이션 |
| `@engine/ui/binding` | `@engine/ui-binding` | 반응형 데이터 바인딩 |
| `@engine/ui/input` | `@engine/ui-input` | 입력 및 이벤트 |
| `@engine/ui/focus` | `@engine/ui-focus` | 포커스 관리 |
| `@engine/ui/navigation` | `@engine/ui-navigation` | 페이지 스택, 모달과 뒤로가기. 키보드·게임패드의 포커스 탐색과 연결 |
| `@engine/ui/accessibility` | `@engine/ui-accessibility` | 접근성 |
| `@engine/ui/localization` | `@engine/ui-localization` | 다국어 및 지역화 |

### UI 컴포넌트 라이브러리

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/ui/widgets` | `@engine/ui-widgets` | 버튼, 체크박스, 슬라이더 |
| `@engine/ui/widgets/container` | `@engine/ui-container` | 패널, 카드, 스크롤 |
| `@engine/ui/widgets/form` | `@engine/ui-form` | 입력, 검증, 폼 |
| `@engine/ui/widgets/list` | `@engine/ui-list` | 리스트, 가상화 |
| `@engine/ui/widgets/table` | `@engine/ui-table` | 데이터 테이블 |
| `@engine/ui/widgets/chart` | `@engine/ui-chart` | 그래프 및 차트 |
| `@engine/ui/widgets/tree` | `@engine/ui-tree` | 트리 뷰 |
| `@engine/ui/widgets/docking` | `@engine/ui-docking` | 도킹 및 분할 레이아웃 |
| `@engine/ui/widgets/window` | `@engine/ui-window` | 윈도우, 모달, 팝업 |
| `@engine/ui/widgets/menu` | `@engine/ui-menu` | 메뉴, 컨텍스트 메뉴 |
| `@engine/ui/widgets/dragdrop` | `@engine/ui-dragdrop` | 드래그 앤 드롭 |
| `@engine/ui/widgets/richtext` | `@engine/ui-richtext` | 리치 텍스트 |
| `@engine/ui/widgets/graph` | `@engine/ui-graph` | 노드 그래프 |
| `@engine/ui/widgets/timeline` | `@engine/ui-timeline` | 타임라인 편집 |
| `@engine/ui/widgets/virtualization` | `@engine/ui-virtualization` | 대규모 UI 가상화 |

### 게임 특화 UI

엔진은 상태 바인딩과 표시 공간을 제공한다. 아이템, 전투 기록, 대화 선택지처럼 게임 규칙을 아는 화면은 [게임플레이 플러그인](gameplay.ko.md#게임플레이-ui)에 둔다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/ui/game/hud` | `@engine/ui-hud` | 게임 HUD |
| `@engine/ui/game/worldspace` | `@engine/ui-worldspace` | 월드 공간 UI |
| `@engine/ui/game/diegetic` | `@engine/ui-diegetic` | 게임 세계 내부 인터페이스 |
| `@engine/ui/game/spatial` | `@engine/ui-spatial` | 공간 및 3D UI |
| `@engine/ui/game/minimap` | `@engine/ui-minimap` | 미니맵 |
| `@engine/ui/game/cinematic` | `@engine/ui-cinematic` | 시네마틱 UI |
| `@engine/ui/game/debug` | `@engine/ui-debug` | 디버깅 UI |

다음은 월드 공간에 배치한 계기판의 목표 문법이다. TSX로 화면 구조를 작성하고 머티리얼과 애니메이션에는 엔진의 합성 연산을 쓴다.

```tsx
function Hologram({ target }: { target: TargetBindings }) {
    return (
        <Panel space="world" billboard
            material={material(emissive(cyan()), scanlines(), distortion())}
            hover={animate(scale(), spring())}>
            <Stack direction="vertical">
                <Text value={target.name} />
                <Progress value={target.health} />
                <Radar />
            </Stack>
        </Panel>
    )
}
```

## Cinematic

**현재 범위** — [카메라 샷과 북마크](../../packages/engine/src/composition/world.ts), [타임코드](../../packages/engine/src/shot.ts), [시퀀스 촬영](../guides/world/sequence.ko.md)이 있다. 게임플레이로 제어권을 넘기는 범용 연출 시퀀서는 미확인이다.

도입부에서 카메라 이동, 구조물 공개, 음악 재생을 병행하고 5초 뒤 플레이어에게 제어권을 넘긴다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/cinematic/composition` | `@engine/cinematic` | 시네마틱 구성 |
| `@engine/cinematic/sequencer` | `@engine/sequencer` | 연출 시퀀스 |
| `@engine/cinematic/director` | `@engine/director` | 연출 제어 |
| `@engine/cinematic/shot` | `@engine/shot` | 샷 및 구도 |
| `@engine/cinematic/camera` | `@engine/camera-cinematic` | 시네마틱 카메라 |
| `@engine/cinematic/camera-path` | `@engine/camera-path` | 카메라 경로 |
| `@engine/cinematic/camera-composition` | `@engine/camera-composition` | 화면 구도 |
| `@engine/cinematic/cutscene` | `@engine/cutscene` | 컷신 |
| `@engine/cinematic/storyboard` | `@engine/storyboard` | 스토리보드 |
| `@engine/cinematic/subtitle` | `@engine/subtitle` | 자막 |
| `@engine/cinematic/lipsync` | `@engine/lipsync` | 립싱크 |
| `@engine/cinematic/transition` | `@engine/transition` | 장면 전환 |
| `@engine/cinematic/environmental-storytelling` | `@engine/environmental-storytelling` | 환경 기반 서사 |

```ts
const Opening = cinematic(
    sequence(
        fadeFromBlack(seconds(3)),

        parallel(
            cameraMove(along(CliffPath)),
            reveal(Megastructure),
            playMusic("awakening"),
        ),

        hold(seconds(5)),
        transitionToGameplay(),
    ),
);
```

## 검증 예시

연출을 끝까지 재생한 경우와 건너뛴 경우를 비교한다. 두 경우 모두 플레이어가 카메라 제어권을 되찾고, 같은 입력이 UI와 캐릭터에 중복 전달되지 않아야 한다.
