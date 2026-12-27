# Semantic & Spatial Interface v3 · 통합 설계

2026-12-27 · 02 Max · P0~P3 구현 기준 · [01 근거](analysis.ko.md) · [03 통합 구현 요청](development.ko.md#03-ultra-통합-구현) · [인수표](acceptance.ko.md)

**Everlight와 외부 팀 모두 같은 공개 연산으로 디자인 시스템과 제작 환경을 만든다.** 한 팀이 만든 표시의 속을 다른 팀이 열어 채우는 방법만 바꿀 수 있다. 세 번째 팀은 그 표시와 두 팀의 편집 도구를 묶어 새 작업 공간으로 배포할 수 있다. 어떤 팀도 엔진 내부 모듈, 전용 노드 등록이나 특별한 편집 권한을 필요로 하지 않는다.

이번에 고정하는 것은 v3의 구현 계약이다. 기존 엔진에서 실행한 결과는 [01 실험](analysis-evidence.ko.md), 새 규격으로 계산한 검산값은 [설계 검산](development.ko.md#설계-검산)에서 구별한다. 아래 새 이름은 03에서 제공할 API다. [원제안](proposal.ko.md)의 예시와 달라지는 곳은 이 설계와 아래 세부 계약을 따른다.

| 무엇을 결정했나 | 읽을 문서 |
| --- | --- |
| 무엇이 파일에 남고 어떻게 합성하는가 | [선언 형식과 아홉 연산](contract-source.ko.md) |
| 기본판·사용자판·제작기를 어디까지 고치고 배포하는가 | [파운데이션과 제작 환경](contract-tools.ko.md) |
| 누가 언제 무엇을 읽고 어떤 변경을 요청할 수 있는가 | [실행·입력·효과](contract-runtime.ko.md) |
| 어떤 대상에서 어떻게 그리고 누르며 품질을 판정하는가 | [배치·접근성·표시](contract-surface.ko.md) |
| 한 번의 구현에서 무엇을 순서대로 증명하는가 | [통합 개발과 검증](development.ko.md) |

## 두 팀이 같은 기반을 쓰는 가장 작은 예

기본판의 `meter`는 이름·현재값·최대값·읽기 순서를 소유한다. 그 안의 `fill` 자리는 정규화한 비율 하나를 받는 장식이다. 외부 팀은 이 자리의 **입력과 역할만** 알고 자신만의 눈금을 만들 수 있다. 다음은 03에서 타입 검사와 동작 시험을 통과해야 하는 작성 예다. `ui`는 새 공개 진입점이며 `pipe`와 `math`는 현행 연산이다.

```ts
import { ui } from 'everlight-engine/ui'
import { pipe } from 'everlight-engine/result'
import { inputs, math } from 'everlight-engine/operation'
import { z } from 'zod'

const { ratio, i } = inputs({ ratio: z.number(), i: z.number() })
const portion = math.clampTo(math.subtract(math.multiply(ratio, 10), i), { min: 0, max: 1 })

// 사용자 팀. 기본판과 에디터를 가져오지 않는다.
const ticks = ui.define({
  kind: 'widget', id: 'ticks', version: 1,
  inputs: { ratio: { type: 'ratio' } },
  body: ui.repeat('marks', {
    items: ui.constant([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
    keyBy: ui.item(),
    layout: ui.distribute('inline'),
  }, ui.rect('mark', {
    coverage: ui.compute(portion, { ratio: ui.input('ratio'), i: ui.item() }),
  })),
})

// 제3의 프로젝트. 참조를 조합한 결과도 다른 정의의 원본이 된다.
const meter = ui.ref('everlight', 'meter', 1)
const segmented = ui.derive(meter, { kind: 'widget', id: 'segmented', version: 1 },
  ui.replace(['body', 'fill'], ui.ref('relay', 'ticks', 1)))
const right = pipe(
  ui.use('right', ui.ref('fleet', 'segmented', 1), {
    amount: ui.input('amount'), title: ui.input('title'),
  }),
  ui.scope({ density: 'compact' }),
)
```

`ticks`를 `relay`, `segmented`를 `fleet`에 게시한다. `right`는 상위 위젯의 자식으로 넣는 사용 선언이다. 입력 범위와 문맥은 [규격 예시](contract-source.ko.md#표시-교체의-저장-결과)에 고정했다. 75/100은 7칸과 다음 칸의 절반으로 그리되 읽는 값은 하나다. 이 조합을 저장한 뒤 작성 함수를 빼도 열려야 한다. [01의 실제 계산](analysis.ko.md#같은-계산을-양쪽에서-합성한-실행-예)은 React 없이 같은 수를 얻었다.

기본판을 제거한 시험에서는 `fleet`도 빼고 `relay` 자체 수치 표시와 구간 편집기를 연다. 반대로 `fleet`이 `everlight`를 참조하는데 제거했다면 누락을 진단해야 한다. 의존성 없이 열려야 하는 것과, 의존성을 빠뜨린 상태에서 열면 안 되는 것을 함께 시험한다.

## 결정과 대안

판단 기준은 같은 기능의 독립 제작, 저장 후 의미 보존, 기존 자산 유지, 잘못된 효과의 차단과 변경 비용이다. [01의 프레임워크 대조](analysis.ko.md#다른-프레임워크에서-가져올-판단)를 적용해 Vue의 슬롯과 React의 상태 보존은 C01·C04의 사용 키와 교체 범위에, React Aria와 Zag의 동작 분리는 C08에 반영했다. Compose에서 확인한 장식 순서와 의미 묶음은 C07과 A10, Storybook의 실행 예와 VS Code의 문서·뷰 분리는 C09와 A17의 시험으로 옮겼다. 이식 선언을 작성하는 팀이 이 라이브러리들을 설치할 필요는 없다.

| 선택지 | 결정과 이유 | 이 결정을 틀리게 만드는 시험 |
| --- | --- | --- |
| 공통 위젯 클래스 계층 또는 타입 있는 구성 | 정의·사용과 공개된 자리를 합성한다. 기존 여섯 노드는 호환 경로에 남긴다. 임의의 열·행·격자 문법이나 디자인 토큰 목록을 공통 전제로 두지 않는다. | 제3자가 두 손잡이 조작을 만들 때 엔진의 위젯 종류를 추가해야 한다. |
| 함수 객체 저장, 전개 결과 복사 또는 원본 참조와 변경 | 제작용으로 원본 참조와 순서 있는 변경을 보관한다. 계산은 기존 Operation 문서, 실행은 최적화한 별도 계획을 쓴다. [01에서 함수 교체 정보가 사라졌다.](analysis-evidence.ko.md#실제-결과) | 복원 후 두 표시가 같아지거나 교체 출처를 찾지 못한다. |
| 모든 UI를 웹이나 한 렌더 트리로 변환 또는 연결 계약 공유 | React DOM과 CSS는 직접 사용한다. 이식 가능한 기능은 같은 선언에서 각 대상에 맞게 실행한다. 의미와 관측·효과를 대조한다. | CSS 변경에 게임 재컴파일이 필요하거나 DOM 전용 Hook을 무시하고 GPU 지원으로 판정한다. |
| 매번 다른 화면으로 교체 또는 부분 편집 | 같은 원본을 따르는 사용처의 변경을 검증해 한 번에 확정한다. 표시물은 뷰별로 따로 수명과 제출 이력을 가진다. | 한 인스턴스의 폭 수정으로 다른 패널의 초안이 유실되거나 실패한 위치가 눌린다. |
| 마지막 값 비교 또는 사건별 무효화 | 동작을 소유한 곳에서 중간 변경마다 판본을 올리고 기존 일회 소비와 결합한다. | 수량 1→2→1 또는 권한 회수 후 복구에서 이전 누름이 살아난다. |
| 도구를 전용 확장점에 추가 또는 도구도 같은 체계로 작성 | 기본·사용자 도구를 같은 선언과 제공자 계약으로 연결한다. 문서 변경은 호스트가 판본과 권한을 검사한다. | 사용자 도구만 검사에서 제외되거나 기본 도구만 편집 명령을 보낼 수 있다. |

## 원자적 역량의 책임

[01의 19개 책임](analysis.ko.md#어떤-의미를-더-쪼개면-잃게-되는가)을 모두 아래에 배정한다. **새 범용 코어 기본 연산은 0개**로 정한다. 공개가 필요한 UI 의미와 구현은 UI 도메인에 둔다. 표의 재사용은 실제 코드 또는 공개 모듈에 대한 근거이며, 오른쪽이 새로 충족할 책임이다.

| 번호와 의미 | 재사용할 경로 | v3에서 확정한 소유자와 관찰 결과 |
| --- | --- | --- |
| A01 판본 참조 | [plugins의 해석](../../../../packages/engine/src/plugins/index.ts) | 패키지 연결기가 정확한 참조와 제공자를 잠근다. 중복·순환·누락은 실패한다. |
| A02 사용처 식별 | [캔버스 파생](../../../../packages/editor/src/panels/recipes.ts) | UI 연결기가 정의·사용·실행 주소를 나눈다. 순서를 바꿔도 대상의 초안이 남는다. |
| A03 입출력 호환 | [단위](../../../../packages/engine/src/units/index.ts)와 [패널 연결](../../../../packages/editor/src/panels/bindings.ts) | 공개 검사기가 방향·의미·값 범위·시계·공간·효과를 확인한다. |
| A04 시점 읽기 | [화면 바인딩](../../../../packages/engine/src/ui/bindings.ts)과 [공개 관측](../../../../packages/engine/src/interface/index.ts) | 관측 소유자가 허용된 같은 시점의 묶음을 게시한다. 서로 다른 시점은 명시적으로 비교한다. |
| A05 변환 | [Operation](../../../../packages/engine/src/operation/index.ts) | 변환을 저장하고 입력별로 계산한다. 사용처부터 원단위까지 추적한다. |
| A06 범위 선택 | [Context](../../../../packages/engine/src/context/index.ts)와 [지역화](../../../../packages/engine/src/ui/messages.ts) | 문맥 공급자가 상속·지역 고정·해제와 출처를 유지한다. |
| A07 상태 전이 | [흐름](../../../../packages/engine/src/ui/flow.ts)과 [필드](../../../../packages/editor/src/ui/ControlField.tsx) | 사용처별 초안과 사건 규칙을 선언한다. 취소로 확정값은 바뀌지 않는다. |
| A08 입력 수명 | [Screen](../../../../packages/engine/src/ui/index.ts)과 [presentation](../../../../packages/engine/src/ui/navigation.ts) | 뷰별 입력 소유자가 사용처와 행동 판본을 묶어 무효화한다. |
| A09 요청과 결과 | [confirmOnce](../../../../packages/engine/src/ui/navigation.ts)와 [원래 주문](../../../../packages/engine/src/interface/host.ts) | 효과를 한 번 전달한다. 업무 확정·전달·표시를 따로 관측한다. |
| A10 접근 가능한 의미 | [게이지](foundations/design/foundation.tsx)와 [Canvas](../../../../packages/game-ui/src/canvas.ts) | 사용처가 역할·관계·순서·행동을 공개하고 호스트가 접근성 트리에 연결한다. |
| A11 측정 | [텍스트 측정](../../../../packages/engine/src/ui/presentation.ts) | 측정자가 제약·언어·서체·방향으로 크기를 계산하고 변경 원인을 기록한다. |
| A12 시각 구성 | [웹 부품](web/VehicleStatus.tsx)과 [Canvas 그리기](../../../../packages/game-ui/src/canvas.ts) | 제작자가 텍스트·도형·이미지와 순서를 정한다. 공통 역할을 장식 수에서 추론하지 않는다. |
| A13 시간 표본 | [신호](../../../../packages/engine/src/signals/index.ts)와 [트랙](../../../../packages/engine/src/animation/index.ts) | 실행 계획이 UI·게임·기록 시계와 정지 정책을 연결한다. |
| A14 배치와 좌표 | [기존 배치](../../../../packages/engine/src/ui/layout.ts)와 [교점](../../../../packages/engine/src/geometry/index.ts) | 뷰별 배치가 변환·클립·면과 입력 영역을 제공한다. |
| A15 표시 | [제출](../../../../packages/rendering/src/integration/group.ts)과 [깊이](../../../../packages/rendering/src/features/frame/resources.ts) | 표시 호스트가 뷰별 성공과 깊이 근거를 연결한다. 준비한 프레임만으로 입력하지 않는다. |
| A16 출처 | [inspection](../../../../packages/engine/src/inspection/index.ts)과 [작성 진단](../../../../packages/engine/src/authoring.ts) | 제작기가 원본과 재정의·사용처·실행 항목을 양방향으로 찾는다. |
| A17 적용 | [Context 도구](../../../../packages/engine/src/context-tools/index.ts)와 [편집기](../../../../packages/editor/src/panels/composer.ts) | 문서 소유자가 기준 판본과 적용 범위를 검사한다. 한 편집이 한 이력이다. |
| A18 격리와 정리 | [Execution](../../../../packages/engine/src/execution/index.ts)과 [연산 세션](../../../../packages/engine/src/operation/session.ts) | 실행별 구독·초안·자원·보류 작업을 분리한다. 닫은 뒤 유출은 0건이다. |
| A19 게시와 복구 | [작성기](../../../../packages/engine/src/writing.ts)와 [라이브러리](../../../../packages/editor/src/panels/library.ts) | 패키지에서 원본과 의존성을 복원하고 호스트가 권한과 자원을 새로 연결한다. |

## 헌법을 통과하는 기준

[제5.1절과 제15.1절](../../../../rules/constitution/README.md)의 원자성·독립성은 A01~A19의 관찰 결과를 하나씩 바꿔 검사한다. 합성 가능성과 직교성은 [C01~C09](contract-source.ko.md#아홉-합성-연산)의 반환형과 순서 규칙으로, 비중복성은 위 기존 경로로, 예측 가능성과 분석 가능성은 공개 타입·오류·출처와 고정 입력으로 확인한다. 이후 새 범용 연산이 꼭 필요하다면 기존 합성의 실패와 UI 밖 두 번째 사용례를 먼저 제출한다.

- **제3.8~3.13절과 제11장** · 기본 패키지를 제거하고 외부 팀의 도구를 단독 설치한다. 제3자가 기본판을 다시 추가해 두 조합을 파생·재게시한다. 같은 위젯에 독립 게임의 공개 상태와 기록 재생기의 표본을 각각 연결한다. 원래 게임·부품 수정이나 기본판 전용 연산이 필요하면 실패다.
- **제6~10장과 제13장** · 사람이든 AI든 검증과 실패 복구를 공유한다. 임의 코드 실행, 암묵적 단위 변환, 저장에서의 권한 복원은 허용하지 않는다.
- **제12장과 제14장** · 실행 계획은 값·공간·표시·시계를 독립적으로 갱신한다. 최적화 후에도 원본 위치, 사건 순서, 화면과 입력의 대응, 정지·이동 품질을 확인한다. 측정 전 성능 주장을 하지 않는다.

이 설계로 02의 기술 선택을 마친다. [통합 구현](development.ko.md)은 기본 위젯을 쓰는 제작자와 자기 제작기를 만드는 팀의 결과를 각각 판정한다. 두 결과와 두 GPU의 실제 증거가 모두 있어야 제품을 완료로 표시한다.
