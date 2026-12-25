# Everlight 게임 UI

**M1 구현 · 2026-12-25** — Saltwake의 주문과 도움말이 [화면 흐름 선언](../../guides/presentation/game-ui.ko.md#화면-흐름을-선언하기)으로 동작한다. [M2와 M3](development.ko.md)는 아직 구현하지 않았다.

[Persistent 개발 프롬프트](prompt.ko.md) · [제안 배경과 범위](proposal.ko.md) · [선언과 실행 규약](design.ko.md) · [개발 순서와 완료 기준](development.ko.md) · [현재 UI 사용법](../../guides/presentation/game-ui.ko.md)

**어떤 상황에 어떤 화면을 보여 줄지 게임이 선언한다.** 화면을 그리는 기술은 프로젝트가 선택한다. 씬을 바꿔도 채팅창을 유지할 수 있고, 같은 씬에서 전투 HUD를 관전 HUD로 교체할 수도 있다.

## 검증용 게임

- **Saltwake**는 [선언](../../../examples/saltwake/voyage.ts)과 [React DOM 화면](../../../examples/saltwake/screens.tsx)으로 주문과 도움말을 연다. HUD는 기존 구현을 유지한다.
- **[Everlight UI Demo](demo/README.md)**는 별도 기획한 서브컬처 수집형 RPG 기술 데모다. [주요 화면 28개와 팝업·오버레이 15종](demo/screens.ko.md)을 연결하고, [육성 도중 전투를 거쳐 돌아오는 흐름](demo/development.ko.md#시나리오-a)을 검증한다. [구현과 플레이 검증](../../../examples/uidemo/README.md)을 마쳤다. 화면 이동은 직접 호출하며 아직 화면 흐름 선언을 쓰지 않는다.

## 첫 사례

Saltwake에서 암초를 누르면 건설 주문을 확인한다. 그 위에 도움말을 열었다가 뒤로 가면 같은 암초와 주문이 남아 있다. 주문을 취소하면 은화는 그대로이고 포커스가 암초로 돌아간다. 게임에서 이미 일시정지를 눌렀다면 두 창을 모두 닫아도 항해가 재개되지 않는다.

아래는 전체 설계의 제안 문법이다. 식별자는 게임이 등록한 화면, 상태, 입력을 가리킨다. 현재는 입력으로 창을 여는 `on`과 `open`만 구현했다. `when`, `show`, `push`는 M2에서 다룬다.

```ts
const voyage = compose(
  when(inVoyage, show(Resources)),
  when(isPaused, show(PauseMenu)),
  on(reefSelected, open(BuildOrder, { spot: event.spot })),
)

const harborUI = compose(
  voyage,
  on(helpRequested, open(Help)),
  on(settingsRequested, push(Settings)),
)
```

- `when`은 현재 상태로부터 표시할 화면을 계산한다. 일시정지 화면에서 계속하기를 누르면 게임에 재개를 요청한다.
- `on`은 사건 한 건에 반응한다. 창을 열면 닫을 때까지 독립적인 화면 인스턴스가 남는다.
- `show`, `open`, `push`의 대상은 각각 상태에 따라 보이는 화면, 명시적으로 닫는 창, 뒤로 갈 수 있는 페이지다. 각 화면의 레이어와 입력 정책은 [설계](design.ko.md)에서 정한다.

## 범위와 상태

| 질문 | 설계 방향 |
| --- | --- |
| 어떤 코드를 재사용하나? | 기존 `Screen`, 상태·프레임 바인딩, 엔진 질의와 명령, GAS의 활성화 검사 및 관측 API |
| 무엇을 새로 설계하나? | 레이어, 페이지와 모달의 수명, 입력 순서, 구독 갱신 경계, 월드 좌표와 화면의 연결 |
| 웹에서는 어떻게 꾸미나? | React DOM과 Tailwind CSS를 지원하는 경로를 먼저 검증한다. 일반 CSS도 사용할 수 있다. |
| 동일 화면을 여러 기술로 구현해야 하나? | 프로젝트가 선택한 백엔드 하나로 개발할 수 있다. 전용 서버는 화면을 설치하지 않아도 된다. |
| 어떤 패턴을 써야 하나? | 직접 바인딩, MVC, MVP, MVVM, MVU 등을 화면별로 선택하고 조합한다. |

이 문서에서 제안하는 패키지 이름과 API는 검증 전이다. 현재 제공하는 [엔진 UI](../../../packages/engine/src/ui/index.ts)와 [React 커스텀 렌더러](../../../packages/game-ui/src/react.tsx)의 지원 범위는 [사용 가이드](../../guides/presentation/game-ui.ko.md)에 정리되어 있다.
