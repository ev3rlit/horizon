# 01 Ultra · 같은 조절기를 HUD와 월드 표면에서 쓰려면

[전체 분석](analysis.ko.md) · [v3 제안](proposal.ko.md) · [작성과 실행 계약](authoring.ko.md) · [제품 인수표](acceptance.ko.md#공통-인수표)

**어느 부품을 바꿔도 무엇이 유지돼야 하는가?** [조명 밝기 40% → 65%](authoring.ko.md#같은-입력을-서로-다른-작업에-쓰기)를 예로 든다. 기본판은 슬라이더와 숫자 입력을 함께 제공하고, 다른 팀은 눈금과 조작감을 직접 설계할 수 있다. 두 경우 모두 같은 범위와 단위, 초안, 확정·취소의 의미를 공개한다. 에디터 문서·플레이어 설정·현재 차량 중 누가 결과를 받을지는 배치에서 정한다. 그림을 열 번 바꿔도 쓰기는 0회다.

## 다른 UI 시스템이 같은 문제를 푸는 방법

가운데 열은 공식 문서에서 확인한 동작이고 오른쪽은 Everlight에 적용할 가설이다. 구현 언어나 클래스 계층은 각 실행 환경이 선택한다.

| 바꿔 볼 입력 | 다른 시스템에서 관찰할 수 있는 차이 | Everlight에서 보존할 의미와 반례 |
| --- | --- | --- |
| 조절기를 두 번 놓고 한쪽의 모양만 교체 | Flutter는 같은 불변 Widget을 여러 위치에 쓰고 각 위치의 수명을 Element가 담당한다. 기존 Element의 갱신 가능성은 타입과 키로 판단한다. Compose는 함께 읽고 쓰는 상태를 공통 소유자에 두고 값과 변경 이벤트를 노출한다. [Flutter Element](https://api.flutter.dev/flutter/widgets/Element-class.html) · [canUpdate](https://api.flutter.dev/flutter/widgets/Widget/canUpdate.html) · [Compose 상태 소유](https://developer.android.com/develop/ui/compose/state-hoisting) | 정의를 공유해도 사용처별 초안·포커스는 독립적이다. 한 조절기 안에서만 숫자와 핸들이 같은 초안을 본다. 모양이 유지돼도 명령·인자·대상 세대가 바뀌면 기존 누름은 취소한다. |
| 같은 여백을 누를 수 있는 영역 안팎으로 이동 | Compose는 부모 제약에서 자식을 측정하고 크기와 위치를 정한다. `clickable().padding(…)`은 여백도 클릭되며 순서를 바꾸면 여백이 빠진다. Flutter의 RenderObject는 자식의 좌표계와 배치 방식을 구현체가 정할 수 있다. [Compose 측정과 배치](https://developer.android.com/develop/ui/compose/layouts/custom) · [Modifier 적용 순서](https://developer.android.com/develop/ui/compose/modifiers) · [Flutter RenderObject](https://api.flutter.dev/flutter/rendering/RenderObject-class.html) | 작성자는 어느 영역에 행동을 연결하는지 선택한다. 내용 80×48에 좌우 여백 8을 더하면 지역 좌표 (4, 24)는 외곽에 연결할 때만 동작한다. 도구가 순서를 지운 채 속성을 병합하면 두 결과가 같아진다. |
| 막대를 열 칸으로 나누고 상세 버튼 추가 | Flutter는 의미를 묶거나 장식을 제외하고, Compose는 역할·상태 같은 속성을 접근성 서비스와 시험에 제공한다. [Flutter Semantics](https://api.flutter.dev/flutter/widgets/Semantics-class.html) · [Compose Semantics](https://developer.android.com/develop/ui/compose/accessibility/semantics) | 열 칸은 내구도 한 항목으로 읽고, 독립된 상세 동작은 남긴다. 장식 개수와 읽는 항목 수, GPU 그리기 횟수를 별도로 관측한다. |
| 새 화면을 준비하는 동안 직전 화면 클릭 | Qt Quick은 항목에서 렌더용 그래프를 만들고 프레임 사이에 유지할 수 있다. 실행 환경에 따라 렌더 스레드가 분리된다. [Qt Quick Scene Graph](https://doc.qt.io/qt-6/qtquick-visualcanvas-scenegraph.html) | 최신 문서, 준비한 그리기, 뷰별로 실제 표시한 배치를 구별한다. 제출 실패한 위치는 입력 대상에서 제외하고 이전 화면의 권한도 다시 확인한다. |
| 한 차량을 두 명이 다른 방향에서 조작 | Unreal은 화면 배치와 가려질 수 있는 월드 메시를 구별한다. 광선으로 표면을 찾고 가상 사용자별 초점·캡처와 포인터 번호를 구별한다. [Widget Component](https://dev.epicgames.com/documentation/en-us/unreal-engine/widget-components-in-unreal-engine) · [Widget Interaction](https://dev.epicgames.com/documentation/en-us/unreal-engine/umg-widget-interaction-components-in-unreal-engine) | 광선·마우스·패드는 같은 동작에 도달할 수 있다. 포인터 번호가 같은 두 창의 누름은 섞이지 않아야 한다. 사용자 번호만으로 차량 변경 권한을 얻을 수 없다. |

## 기존 연산을 어디까지 합성할 수 있나

[헌법 5.1·14·15.1](../../../../rules/constitution/README.md)에 따라 우선 기존 경로를 조합한다. 아래의 화살표는 데이터 흐름이다. 새 공개 함수명이나 고정된 위젯 계층을 전제하지 않는다.

| 합성할 작업 | 현재 재사용할 수 있는 부분 | 공개 기반에서 추가로 필요한 부분 |
| --- | --- | --- |
| 값 → 초안 → 검증 → 확정 요청 | [에디터 필드](../../../../packages/editor/src/ui/ControlField.tsx)의 숫자·범위 입력, [화면 전환과 중복 확정 방지](../../../../packages/engine/src/ui/navigation.ts) | [현재 게임 스키마](../../../../packages/engine/src/ui/schema.ts)는 슬라이더를 받지 않는다. 범위·단위·증감·확정·취소를 공개해 외부 도구도 조합하게 한다. 조합 중인 문자와 호스트의 최종 승인값은 독립적으로 보관한다. |
| 측정 → 배치 → 그리기와 입력·접근성 위치 계산 | [글자 측정](../../../../packages/engine/src/ui/presentation.ts), [배치](../../../../packages/engine/src/ui/layout.ts), [Screen의 사각형 판정](../../../../packages/engine/src/ui/index.ts), [Canvas의 DOM 버튼·진행률 대응](../../../../packages/game-ui/src/canvas.ts) | 현재 배치 규칙은 노드 종류에 묶이고 `Screen.hit`은 활성 버튼을 역순으로 찾는다. 외부 제작자가 지역 변환·잘림·입력 영역을 조합하고 의미 묶음과 읽기 순서를 지정할 경로가 필요하다. 그리기용 잘림만 지정해서는 클릭이 차단되지 않는다. |
| 그리기 → 뷰별 표시 확인 → 입력 활성화 | [렌더 기능 합성](../../../../packages/rendering/src/ir/compose.ts), [깊이·출력 자원](../../../../packages/rendering/src/features/frame/resources.ts), [프레임의 입력 시점](../../../../packages/rendering/src/integration/presentation.ts), [뷰별 제출 기록](../../../../packages/rendering/src/integration/group.ts) | 글리프·아이콘·도형을 두 GPU 경로에서 실제로 그릴 연결과 자원 수명이 필요하다. 제출 기록은 장치 완료까지 보장하지 않는다. 어떤 뷰·카메라·배치·깊이 판본의 영역이 실제로 사용 가능한지 별도로 확인한다. |
| 점 투영 또는 표면 교차 → 지역 좌표 → 유효한 대상 | [표식 투영과 선택](../../../../packages/engine/src/interface/spatial.ts)은 호출자가 준 가림 여부와 CSS 좌표를 쓴다. [기하 연산](../../../../packages/engine/src/geometry/index.ts)은 삼각형 교점과 법선·모서리 키·무게중심 좌표를 돌려준다. | 점을 고르는 반경으로 표면의 자식 버튼을 판정할 수 없다. 표면의 크기·방향, 실제 교점의 가림, 같은 판본의 좌표와 캡처를 연결한다. 다음 실험에서 어떤 정보가 더 필요한지 나뉜다. |

## 재현 · 같은 점에 앞뒤에서 광선을 쏘기

저장소 루트에서 Node.js 24.18.0과 기존 빌드의 [공개 진입점](../../../../package.json)을 사용했다. 직사각형을 X축 양의 방향으로 향하게 놓았다. UV의 원점은 좌상단이다. 아래 코드는 광선이 맞은 삼각형의 세 모서리에서 UV를 보간한다. 앞면 판정과 지역 좌표의 버튼 조회를 따로 기록하며 명령은 실행하지 않는다.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { geometry, dot } from 'everlight-engine/geometry'
import { Screen } from 'everlight-engine/ui'

const board = geometry.create({
  key: 'board', positions: [[0,0,0], [0,0,1], [0,-1,1], [0,-1,0]],
  corners: [0,1,2, 0,2,3], uv: [[0,0], [1,0], [1,1], [0,0], [1,1], [0,1]],
})
const screen = new Screen({ embedded: true })
screen.resize(400, 200, 1)
screen.commit([{ kind: 'panel', id: 'controls', width: 400, padding: 0, gap: 0,
  children: ['a','b','c','apply','overflow'].map(id => ({ kind: 'button', id, label: id, children: [] })) }])
function probe(side, z = 0.25) {
  const ray = [-side, 0, 0]
  const hit = geometry.raycast([side, -0.75, z], ray, board)
  if (!hit) return null
  const [x, y] = [400, 200].map((size, axis) =>
    size * hit.cornerKeys.reduce((sum, key, i) =>
      sum + hit.anchor.bary[i] * board.uv[board.cornerKeys.indexOf(key)][axis], 0))
  return [x, y, screen.hit(x, y), dot(hit.normal, ray) < 0]
}
assert.deepEqual(probe(1), [100, 150, 'apply', true])
assert.deepEqual(probe(-1), [100, 150, 'apply', false])
assert.equal(probe(1, 1.1), null)
assert.equal(screen.hit(100, 201), 'overflow')
NODE
```

| 넣은 값 | 현재 확인한 결과 | 결과의 해석 |
| --- | --- | --- |
| 앞면·뒷면에서 각각 UV (0.25, 0.75) | 두 번 모두 (100, 150)의 `apply`가 나온다. 법선과 광선의 내적 부호는 반대다. | 앞면 조건을 적용하면 뒷면을 제외할 수 있다. 같은 방향을 그리기에도 적용해야 한다. |
| 가로 범위 밖으로 향하는 광선 | 교점이 없다. | 평면을 두 삼각형으로 구성하면 유한한 표면 경계를 재사용할 수 있다. |
| 교점 검사 없이 지역 좌표 (100, 201) 직접 전달 | 높이 200 밖에서 다섯째 버튼 `overflow`가 나온다. | `Screen.hit`은 버튼 사각형을 검사한다. 배치가 표면 경계와 상위 잘림을 먼저 적용해야 한다. |

이 범위에서는 새 광선 교차 연산을 추가할 근거가 없다. 반면 앞에 불투명한 벽을 놓아도 위 함수의 입력은 그대로다. 따라서 **해당 뷰에서 보이는 교점인지 판정할 근거**를 연결해야 한다. [장면의 역깊이](../../../../packages/rendering/src/features/frame/resources.ts)가 필요한 경우 동일 프레임·샘플의 깊이와 비교한다. 필수 깊이가 없으면 숨기고 입력을 끈다.

## 다음 단계에서 판정을 뒤집을 시험

[인수표](acceptance.ko.md#공통-인수표)의 기대값을 다음처럼 독립적으로 검사할 수 있다.

- **W04·W13.** 기본 조절기의 표시만 교체한 경우와 기본판 없이 외부 팀이 두 시점 선택기를 만든 경우를 함께 연다. 후자는 두 끝점의 키와 초안을 독립적으로 유지한다. 포인터와 키보드로 같은 구간을 고르고 취소하면 이전 선택이 남는다. 기본판 전용 입력 경로, 편집기 내부 import, 의도하지 않은 게임 쓰기는 각각 0건이어야 한다.
- **W05~07.** 밝기 변경은 세 배치에서 각각 연결한 곳에만 확정 1회, 취소 0회다. 색 변경 뒤에도 유효한 해제는 동작하지만, [같은 ID에서 명령을 교체](verification.ko.md#재현)하거나 드래그 중 장비를 제거한 뒤의 해제는 무효다. 같은 위치를 차지한 새 항목으로 입력이 넘어가면 실패다.
- **W08·W12.** 같은 포인터 번호를 두 실행에서 사용하고 한 창을 닫는다. 늦게 온 해제와 옛 권한의 결과가 남은 창을 바꾸거나 닫힌 창의 구독·캡처를 되살리면 실패다.
- **W09.** WebGPU·WebGL 2에서 같은 글자·아이콘·잘림을 직접 그린 후 장치를 재생성한다. 화면 기록과 접근성 트리, 키보드 동작을 대조한다. 대체 표현이 필요한 입력은 원본·대체·거절 이유를 함께 저장한다.
- **W10·W11.** 분할 화면에서 한 뷰의 제출만 실패시키고 표식의 옛 위치와 새 위치를 비교한다. 이후 평면 앞에 벽을 넣고 제거한다. 양쪽 GPU에서 유효한 앞면 클릭만 1회, 뒷면·가림·잘림 밖·실패한 위치·필수 깊이 누락은 0회여야 한다.

**02에서 비교할 선택지.** 외부 부품이 영역과 변환을 직접 합성하는 경우와 호스트에서 계산한 영역을 전달받는 경우를 위 여백 시험으로 비교한다. 가림의 경우 GPU에서 판정한 결과만 받는 방식과 해당 지점의 깊이를 읽어 호스트에서 비교하는 방식이 있다. 두 GPU에서 가림 일치율과 결과 도착 시점, 읽기 비용을 측정할 수 있어야 한다. 어느 경우에도 오래된 입력을 새 대상에 전달하지 않는다.

**실행 범위.** 위 CPU 단언과 다음 기존 회귀 시험 15건이 통과했다. 브라우저·실기 입력기·스크린 리더·GPU 제출과 표시·W01~13 제품 인수는 이번 실험에서 실행하지 않았다.

```sh
node --import tsx --test --test-reporter=spec tests/interface-spatial.test.ts tests/ui-renderer.test.tsx tests/ui-navigation.test.tsx
```
