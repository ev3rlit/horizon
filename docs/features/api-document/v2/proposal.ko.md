# API Document v2 · 예제와 위키로 합성 방법 찾기

**검토용 제안 · 2026-12-26** · [v1 구현 기록](../v1/README.md) · [검은 모래 해안 가이드 초안](shore.ko.md) · [검증 명령과 결과](verification.ko.md) · [결정 이력](../../../records/history.ko.md#엔진-사용법-조회)

> 검은 모래 지형과 체적 구름, 물, 물리 기반 조명, 시간축 렌더링을 사용하는 실시간 장면을 구성하고 싶다. 기존 기능으로 가능한 합성 구성을 보여달라.

**이 질문을 받은 에이전트가 가장 먼저 찾아야 할 것은 [물 예제의 `waterScene`](../../../../examples/rendering/water/stage.ts)이다.** 이름만 보면 바다를 그리는 함수처럼 보이지만 지형과 하늘을 받아 조명, 그림자, 수면, 화면 출력과 호스트 모듈까지 조립한다. [잔잔한 바다](../../../../examples/rendering/water/calm.scene.ts)에서 생략한 `ground`와 `sky`를 채우고, [기존 보간을 교체하는 시험](../../../../packages/rendering/tests/gpu/temporal.world.ts)을 적용하면 위 요구의 다섯 요소를 한 계획에서 시험할 수 있다.

이 결론에 도달하기 위해 에이전트는 **예제에서 출발점을 찾고, 위키에서 선택 이유와 교체 방법을 읽고, 엔진에서 자기 조합을 검증**한다. CLI는 이 과정의 근거를 짧게 나눠 보여 준다. 자연어로 표현한 창작 의도의 해석과 최종 선택은 작업 에이전트가 맡는다.

첫 투자는 검증된 예제와 사용법을 기존 조회 경로에 올리는 데 쓴다. 첫 단계에서는 현재 CLI만으로 효과를 측정할 수 있다.

## 1. Passage에서 놓친 정보

[Passage 1차 데모](../../../../examples/passage/README.md)는 2분간의 실시간 연출에서 같은 여행자의 도보와 부양 바이크 조작으로 이어진다. [실제 선언](../../../../examples/passage/scene.ts)은 엔진의 렌더 문서, 패스, 갱신 주기와 호스트를 사용한다. 지형·수면·인물·빛을 그리는 `expose`는 전용 셰이더로 묶었고 결과는 `negative → film → screen`으로 간다. 공통 장면색과 깊이를 후속 기능에 제공하지 않는다.

제작 초기에 표준 조합을 만들어 보고 목표에 미달했다고 판정한 근거는 없다. 전용 셰이더를 선택한 뒤 생긴 제약과 엔진 자체에서 제공하지 못하는 기능을 분리해야 한다. 예를 들어 아래의 첫 세 항목은 지금 바로 개선할 수 있다.

| 에이전트가 묻는 질문 | 현재 얻는 답 | 필요한 근거 |
| --- | --- | --- |
| 검은 모래는 어디서 시작하는가 | `find guide '검은 모래'`로 지형 설명과 Studio 사례를 찾는다. | 관찰 자료, 현재 렌더러에서 실행할 예제, 작품 전용 구현을 구분한다. |
| 다섯 기능을 어디서 가져오는가 | `describe api`로 공개 경로와 호출 예를 찾는다. | 예제의 진입점, 구성 함수, 기본값과 선택 입력까지 따라간다. |
| 물과 구름을 한 장면에 넣을 수 있는가 | 각각의 예제에 공통 설정이 들어 있다. | 한쪽 기본 장면을 유지하고 다른 쪽에서 가져올 부분과 중복될 부분을 보여 준다. |
| 시간축 복원은 왜 붙지 않는가 | 출발한 장면에 따라 오류가 달라진다. | 실패한 선언, 원인, 값을 쓰는 패스와 교체 전후의 차이를 연결한다. |
| 이 장면으로 원래의 감정을 살릴 수 있는가 | 계획만으로는 판단하기 어렵다. | 같은 카메라·빛·이동 경로의 실기 화면과 비용을 비교하고 창작자가 판단한다. |

### 확인한 출발점

[재현 실험](verification.ko.md)에서 현재 색인은 가이드 47편, 423절을 담았지만 `@everlight/rendering` 계열 공개 API를 가리키는 `uses`가 있는 절은 **0개**였다. 다섯 API는 모두 조회됐다. 각 호출 예는 렌더링 테스트를 가리켰다.

[해안 가이드 한 편](shore.ko.md)을 메모리에서만 더했다. 같은 CLI에서 `검은 모래`, `체적 구름`, `시간축 렌더링`, `temporalResolve`를 찾자 네 검색 모두 상위 세 결과에 새 가이드가 포함됐다. 다섯 API 모두에서 가이드로 돌아갈 수 있었다. **본문과 예제를 연결하는 작업부터 시작할 근거**다. 이 실험은 해당 검색어에 대한 결과이며 에이전트의 제작 성공률은 아직 모른다.

## 2. 에이전트가 지금 사용할 수 있는 경로

저장소 루트에서 [기존 조회 규칙](../../../../rules/engine-usage/README.md)을 따른다. 아래는 현재 명령이다. 첫 검색에서 원하는 예제를 찾지 못하면 모듈 목록에서 용도를 확인하고, 정확한 공개 이름과 호출 예를 따라간다. 가이드와 API 조회 결과만으로 충분하지 않을 때 관련 예제와 테스트를 연다.

```sh
node --import tsx packages/cli/src/main.ts find guide '검은 모래' --limit 3
node --import tsx packages/cli/src/main.ts get api --module @everlight/rendering/features
node --import tsx packages/cli/src/main.ts describe api terrain,cloudLayer,waterShading,deferredLighting,temporalResolve --module @everlight/rendering/features --json
node --import tsx packages/cli/src/main.ts describe api render.define,render.remove,render.describeFeature,render.inspect,render.diff --module @everlight/rendering --json
```

### 한 장면을 구성하는 순서

| 창작자가 원하는 것 | 먼저 읽을 원본 | 가져올 것과 새로 결정할 것 |
| --- | --- | --- |
| 물이 닿는 검은 모래 | [물 장면의 지형 분기](../../../../examples/rendering/water/stage.ts) · [산맥의 재질](../../../../examples/rendering/terrain/ground.ts) | `ground.heights`와 `terrainMaterial(defineMaterial(…))`을 준다. 높이 격자와 호스트 연결을 재사용한다. 모래색, 입자와 젖은 경계는 작품이 정한다. |
| 체적 구름과 그림자 | [해질녘](../../../../examples/rendering/sky/sunset.scene.ts) · [폭풍 전선](../../../../examples/rendering/sky/storm.scene.ts) | 먼저 `cloudLayer`, `cloudShadows`, `cloudView`, `cloudDome`을 `sky`에 넣는다. 기본 장면에 있는 `skySlots`와 `atmosphere`는 유지한다. 공간에 따라 구름이 달라져야 하면 폭풍의 필드를 참고한다. |
| 바람에 밀리는 물 | [잔잔한 바다](../../../../examples/rendering/water/calm.scene.ts) | 파도 스펙트럼, 수면 메시, 거품과 셰이딩을 `water`에 넣는다. 수면 높이, 구름과 파도에 쓸 바람과 시간 기준을 정한다. |
| 물리 기반 조명 | [기본 장면](../../../../examples/rendering/water/stage.ts) · [물리 조명 예제](../../../../examples/rendering/physical/document.ts) | 기본 장면의 표면 셰이딩, 직접광, 하늘 기반 조명, 그림자와 톤 매핑을 유지한다. 태양과 노출부터 조절한다. |
| 이동 중 시간축 복원 | [복원 교체 시험](../../../../packages/rendering/tests/temporal.test.ts) · [해안 실험](verification.ko.md) | `resolve.bilinear`를 제거한 자리에 `temporalResolve()`를 넣는다. 정적 예제 통과 뒤에 바이크의 움직임, 카메라 컷, 이력 초기화를 검사한다. |

다음 세 줄이 이 사례의 핵심이다. `base`는 위 입력을 준 `waterScene`의 반환값이다. [실행한 전체 코드](shore.ko.md)에서 입력과 호스트를 함께 볼 수 있다.

```js
const document = render.define('shore', base.document,
  render.remove('resolve.bilinear', 'feature'), temporalResolve(),
)
```

### 같은 기능인데 해결 방법이 달라지는 이유

| 출발점과 변경 | 직접 확인한 결과 | 에이전트의 판단 |
| --- | --- | --- |
| Passage + 시간축 복원 | `render.unknownModule` · `frame.position` | 셰이더가 사용할 공통 모듈이 필요하다. |
| Passage + 공통 프레임 + 시간축 복원 | `render.missingProducer` · `scene.color` | 텍스처를 선언해도 값이 채워지지 않는다. 장면색과 깊이를 쓰는 경로가 필요하다. |
| 기본 해안 + 시간축 복원 | `render.ambiguousOrder` · `scene.resolved` | 같은 단계의 두 복원 방식 중 하나를 고른다. 둘을 실행할 순서를 임의로 지정하면 의도와 달라진다. |
| 기본 해안에서 복원 방식 교체 | 두 기록 장치에서 각각 두 프레임 제출 | `temporal.prepare → temporal.accumulate → temporal.sharpen` 외에 `water.reactive`도 계획에 추가됐다. 물에서 이전 영상을 덜 신뢰하도록 알려 주는 입력이다. |

이미 있는 [기능 계약](../../../../packages/rendering/src/ir/feature.ts)에서 `requires`, `optional`, `modifies`, `slots.uses`를 읽을 수 있다. `temporalResolve`는 `scene.color`와 `scene.depth`를 요구하고 `scene.resolved`에 쓴다. `frame.position`은 셰이더 모듈이다. 공통 자원은 다른 기능이 선언하고 실제 작성자가 `modifies`에 나타날 수도 있다. **`requires`와 `provides` 두 목록을 맞추기만 해서는 합성을 판정할 수 없다.**

[렌더링 CLI의 `explain`과 `inspect`](../../../../packages/rendering/tools/render.ts)로 특정 장면에서 누가 읽고 쓰는지 확인한다. 두 후보는 [`render.diff`](../../../../packages/rendering/src/compile/inspect.ts)로 비교한다. [실험 명령](verification.ko.md)은 실제 셰이더 실행 없이 여기까지 확인한다.

### 전용 구현을 선택하는 시점

- 새 장면이라면 먼저 작은 해안에서 원래 요구를 한 가지씩 더한다. 손으로 정할 색, 지형 분포, 카메라 연출은 예제의 자산과 규칙으로 둔다.
- Passage를 유지하며 바꾼다면 [비선형 높이장](../../../../examples/passage/docs/features/graphics/verification.ko.md#지형의-표본-간격)과 표준 격자 사이의 변환, 공통 깊이와 선형 장면색 출력을 먼저 검토한다. 이동체의 모션 정보와 수면 아래의 지형은 별도 검증 대상이다.
- 원하는 의미가 남으면 시도한 조합, 맞지 않는 입력·출력, 수정 가능한 최소 범위와 검증 방법을 기록한다. 표현 차이와 실제 비용은 동일한 구도에서 비교한다. 전용 셰이더가 필요한 범위를 이 근거로 결정한다. [헌법 제15장](../../../../rules/constitution/README.md#15-엔진의-지속적인-발전-모델)

## 3. 예제와 위키를 어떤 단위로 쌓을까

위키의 기본 단위는 **개발자가 내려야 하는 결정 하나**다. “시간축 복원 사용법”에는 적용 조건과 교체 방법을 쓴다. “검은 모래 해안”은 그 결정을 포함한 여러 사례로 연결한다. 구름 모양, 물결, 모래색이 다른 장면마다 같은 설명을 베끼지 않는다.

| 자료 | 작성 위치와 책임 | 한 번 작성하면 얻는 것 |
| --- | --- | --- |
| 공개 API | 패키지의 타입, JSDoc, 공개 export | [기존 추출기](../../../../packages/capability/src/extract.ts)가 서명, 관련 타입과 공개 ID를 생성한다. |
| 실행 예제 | `examples/`의 실제 장면, 테스트와 예제별 문서 | 진입 파일, 설정, 공통 구성 함수, 실행 명령과 관찰할 동작을 확인한다. 완성된 재질과 연출도 여기에 둔다. |
| 위키 | [`docs/guides/`](../../../guides/README.md)의 과제별 Markdown | 언제 쓰고 무엇을 공유하며 왜 교체하는지 설명한다. 예제·시험·실패 사례로 연결한다. |
| 검증 근거 | 기존 테스트 결과와 명시적으로 실행한 검사 보고서 | 입력, 엔진 상태, 장치 조건별로 어느 주장까지 확인했는지 남긴다. |
| 조회용 데이터 | [기존 빌드](../../../../packages/capability/src/compile.ts)가 생성하는 `dist/core/api.json` | 같은 글과 원본에서 목차, 검색 결과, 역참조와 출처를 만든다. 손으로 관리하는 API 목록을 두지 않는다. |

### 첫 수집 범위

처음부터 모든 조합을 예제로 만들면 같은 선언을 수없이 복제하게 된다. **작은 예제, 두 기능이 만나는 예제, 실제 작품, 실패하는 예제**를 함께 둔다. 같은 API를 썼어도 다른 판단을 배우는 경우에 사례를 추가한다.

| 먼저 정리할 묶음 | 기존 자료 | 한 편에서 답할 질문 |
| --- | --- | --- |
| 지형과 재질 | [산맥](../../../../examples/rendering/terrain/range.ts), [지면](../../../../examples/rendering/terrain/ground.ts) | 높이장, 재질 ID와 지형 호스트는 어떻게 맞추는가? |
| 하늘과 빛 | [기본 하늘](../../../../examples/rendering/sky/stage.ts), [폭풍](../../../../examples/rendering/sky/storm.scene.ts) | 고정 구름을 이동하는 기상 필드로 바꿀 때 무엇을 유지하는가? |
| 해안과 물 | [기본 물 장면](../../../../examples/rendering/water/stage.ts), [잔잔한 바다](../../../../examples/rendering/water/calm.scene.ts) | 수면만 있는 예제에 해안을 추가하려면 어느 선택 입력을 주는가? |
| 화면 복원과 실패 | [시간축 시험](../../../../packages/rendering/tests/temporal.test.ts), [물과 결합한 실험](verification.ko.md) | 누락된 작성자와 서로 경쟁하는 작성자를 어떻게 구별하는가? |
| 연출에서 플레이로 | [Passage](../../../../examples/passage/docs/README.md), [컷과 연속 이동](../../../../examples/passage/docs/features/graphics/verification.ko.md#컷과-연속-이동) | 카메라가 연속일 때 조작권 변경과 실제 컷을 어떻게 구별하는가? |
| 다른 도메인으로 전이 | [DESK WAR](../../../../examples/deskwar/battle.ts), [능력 가이드](../../../guides/gameplay/gameplay.ko.md) | 채집 능력은 한 번 부여하고 보상은 반복하려면 어느 조건을 분리하는가? |

**한 편의 작성 양식**은 다음 여섯 질문으로 충분하다.

1. 어떤 상황에 쓰고 어떤 대안과 비교하는가? 한국어 작업 용어와 실제 코드 이름을 함께 쓴다.
2. 가장 작은 시작 예제는 무엇인가? 공개 모듈과 프로젝트 안의 도우미를 구분한다.
3. 어떤 값이 어디서 오고 누가 소비하는가? 단위, 좌표, 시간, 수명과 호스트 공급값을 필요한 만큼 쓴다.
4. 무엇을 그대로 두고 추가·제거·교체하는가? 한 번에 한 조건을 바꿔 결과를 비교한다.
5. 틀리게 조합했을 때 무엇이 보이는가? 실패 입력, 진단, 수정한 선언과 남는 한계를 같이 둔다.
6. 어떤 명령으로 무엇까지 확인했는가? 다른 장면에서 다시 확인할 항목을 남긴다.

[해안 초안](shore.ko.md)은 이 양식을 현재 문서 폴더에서 시험한다. 채택 시 공통 사용법을 `docs/guides/rendering/shore.ko.md`로 옮기고 [가이드 목차](../../../guides/README.md)에 연결한다. 실행 선언은 예제로 옮겨 원본 한 곳만 관리하고 가이드에서 해당 부분을 인용한다. 이미 충분한 예제는 링크와 해당 조건만 추가한다. [시작 안내 테스트](../../../../tests/start-guide.test.ts)처럼 실행 가능한 문서 코드를 실제로 검사한다.

### 지식이 쌓이는 작업 절차

1. 작업 에이전트가 요구를 효과, 입력, 제약과 관측할 결과로 나눈다. 검색어를 모르면 먼저 목차와 모듈 용도를 읽는다.
2. 가장 가까운 예제의 실행 조건과 현재 프로젝트의 차이를 적는다. 기존 기능을 조합한 최소 입력과 한 가지 실패 입력을 만들어 본다.
3. 성공하면 방금 바꾼 부분을 다른 예제에서도 재현할 수 있게 남긴다. 실패하면 검색 누락, 문서 오류, 입력 불일치, 구현 한계, 성능 미확인을 구분한다. 검색 결과가 비었다는 이유로 새 엔진 기능을 만들지 않는다.
4. 여러 작품에서 반복되는 조합은 공개 선언으로 펼쳐 고칠 수 있는 편의 함수로 검토한다. 예제의 미술 설정과 작품 고유의 시간표는 유지한다.
5. 새 에이전트가 이름을 모른 채 다시 찾을 수 있는지 확인한다. [Engine Skills 제안](../../engine-skills/proposal.ko.md)의 단일 Everlight 진입점에는 탐색 순서와 판단 기준만 둔다. 각 도메인 문서는 필요할 때 읽으며 같은 본문을 Skill과 위키에 이중 관리하지 않는다.

## 4. 기존 색인을 합성 지식에 연결하기

### 현재 어느 정보가 빠지는가

- [가이드 수집기](../../../../packages/capability/src/guides.ts)는 `docs/guides`의 제목과 본문을 나눠 읽고 README와 `studies/`를 제외한다. `examples/passage/docs/`와 이 제안서도 자동으로 들어가지 않는다. 코드의 import와 이름을 보고 공개 경로를 연결한다.
- [호출 예 수집기](../../../../packages/capability/src/examples.ts)는 패키지의 `tsconfig.json`에 포함된 테스트와 예제에서 심볼을 확인한다. 표시용 호출은 160자 이하, 함수당 최대 2건이다. [루트 프로젝트](../../../../tsconfig.json)에 들어 있지 않은 [렌더링 예제 프로젝트](../../../../examples/rendering/tsconfig.json)를 별도로 따라가야 한다. 짧은 호출 두 건으로 전체 사용처를 역추적할 수 없다.
- [가이드 검색](../../../../packages/capability/src/guide.ts)은 제목, 사용 API, 본문과 문서 ID 등에 가중치를 준다. [API 상세](../../../../packages/capability/src/api.ts)는 일치한 절 중 짧은 것부터 최대 3개를 보여 준다. 예제 ID와 실행 조건을 독립적으로 조회하는 `get example`은 조사 시점에 `resource.unknown`을 반환했다.

### 무엇을 직접 쓰고 무엇을 생성할까

**먼저 기존 Markdown과 import를 활용한다.** 이후 여러 예제에서 반복되는 식별과 참조에만 작은 메타데이터를 붙인다. 다음은 [Engine Skills의 참조 필드](../../engine-skills/proposal.ko.md)를 재사용하는 **제안 형식**이다. 현재 CLI에 등록된 데이터가 아니다.

```yaml
id: rendering/shore
title: 검은 모래 해안에 체적 구름과 물을 놓고 시간축 렌더링 적용하기
keywords: [검은 모래, 해안, 체적 구름, 시간축 복원, TAA]
exampleRefs: [rendering/water/calm, rendering/sky/sunset]
apiRefs: ["@everlight/rendering/features#temporalResolve"]
```

제목과 ID는 기본적으로 파일 경로와 첫 제목에서 생성한다. 위 예시는 정규화한 모습이다. 작성자는 필요한 검색어와 본문에서 자동 추출할 수 없는 관계만 보완한다. 예제 ID는 예제 루트를 기준으로 안정적으로 정하고, 같은 진입점의 다른 입력은 변형 이름으로 구분한다. 예를 들어 `rendering/water/calm`은 실제 `calm.scene.ts`를 가리킨다. 파일을 옮겨도 보존해야 하는 ID나 다중 진입점만 명시한다.

| 연결 | 만드는 근거 | 읽는 방법 |
| --- | --- | --- |
| 가이드 → API | 현재 `uses` 및 검증한 명시 참조 | 해당 API를 설명하거나 언급했다. |
| 예제 → API | TypeScript가 같은 선언으로 확인한 호출 위치 | 해당 코드에 호출이 있다. 분기 실행 여부는 별개다. |
| 예제 → 구성 함수 | 진입 파일의 호출과 실제 정의 위치 | `calm.scene.ts → waterScene → terrain`은 조건부 경로다. `ground` 없는 기본 바다에 지형이 실행됐다고 표시하지 않는다. |
| 입력을 고정한 예제 → 계획 | 해당 입력의 컴파일 결과와 장치 조건 | 선택된 구현, 패스와 자원 관계를 표시한다. 선언과 실행 계획에서 제외된 패스를 구분한다. |
| 계획 → 실행 기록 | 기록 장치의 제출 내역, 실기 캡처 또는 측정 결과 | 주장에 해당하는 항목만 확인한다. 기록 장치로 화면이나 프레임 속도를 보증하지 않는다. |

각 연결은 원본 파일·기호·위치와 근거의 종류를 보존한다. 역방향은 같은 연결로 생성한다. 한 파일에 함께 등장한 두 이름은 호환성의 증거가 될 수 없다. [시험에서 `terrain.draw`도 `terrain` 설명으로 연결된 사례](verification.ko.md)가 이 구분을 요구한다.

### 빌드와 검증의 경계

1. [공개 경로 추출](../../../../packages/capability/src/workspace.ts)과 [기존 빌드](../../../../packages/capability/src/compile.ts)를 유지한다. 문서만 추가하는 단계에서는 스키마를 바꾸지 않는다. 이후 선택한 예제의 자체 TS 프로젝트도 분석해 표시용 두 건을 고르기 **전**에 확인된 위치를 따로 모은다. 예제의 로컬 함수가 공개 API로 추가되지 않도록 한다.
2. 위키의 가이드·예제 참조를 해석하고 별칭을 공개 ID에 연결한다. `@everlight/rendering/features#temporalResolve`는 공개 API, `resolve.temporal`은 기능 ID, `temporal.prepare`는 패스 ID다. 이름의 유사성으로 합치지 않는다. `guide#숫자`는 현재 목차의 조회 주소다. 영구 참조에는 문서 ID와 명시한 절 키를 쓰고 빌드할 때 현재 주소로 변환한다.
3. [현행 엄격한 스키마](../../../../packages/capability/src/schema.ts)에 새 예제 표와 참조를 넣을 때 형식 버전을 올린다. CLI 로더와 빌드를 함께 갱신하고 기존 `api`, `guide`, `function` 응답 회귀를 검사한다. [`capability`](../../../../packages/cli/src/discovery.ts)는 등록된 게임 기능을 계속 담당한다. 전역 캐시, 별도 검색 서버, 임베딩과 전용 LLM은 초기 범위에서 제외한다.
4. 색인 생성과 조회는 소스와 문서를 읽기만 한다. 장면 모듈 실행은 검토된 별도 검사에서만 한다. 렌더링은 [기능 계약](../../../../packages/rendering/src/ir/feature.ts), [원본 전개와 출처](../../../../packages/rendering/src/ir/source.ts), [계획 관측](../../../../packages/rendering/src/compile/inspect.ts)을 쓴다. 일반 TypeScript 장면은 직접 제공하는 문서·호스트로 검사한다. 공통 조회 패키지가 렌더러를 실행하거나 그래프 규칙을 다시 구현할 필요가 없다.
5. 검사 결과는 입력과 버전을 고정한 기록으로 연결한다. 예제 ID·변형, 관련 소스와 설정의 해시, 엔진 빌드, 검사 종류, 장치 조건, 관측값과 원본 위치를 남긴다. 색인 해시만으로 셰이더나 에셋 변경을 감지할 수 없다. 근거가 없으면 미검증, 입력이 달라지면 이전 결과, 재현 실패 시 실패로 표시한다. 의도한 거부를 재현한 테스트에는 기대 진단을 별도로 남긴다.
6. 발행 전 중복 ID, 끊긴 명시 참조, 사라진 공개 경로와 잘못된 인용 범위를 검사한다. 오류는 원문 위치와 함께 보고하고 기존 유효 색인을 보존한다. 문서가 없는 공개 API와 아직 실행하지 않은 예제도 검색할 수 있어야 한다.

## 5. CLI는 어떤 질문까지 맡을까

**아래 `example` 명령, `rendering/shore`의 정식 등록과 추가 필드는 제안이다.** [기존 명령 등록 방식](../../../../packages/cli/src/api.ts)과 같은 `get → find → describe` 흐름을 쓴다. `get`은 목차, `find`는 후보와 일치 근거, `describe`는 하나의 선택에 필요한 본문·출처·검증 방법을 반환한다. 처음부터 전체 프로젝트 코드를 보내지 않는다.

| 에이전트의 행동 | 요청 예시 | CLI가 줄 정보 |
| --- | --- | --- |
| 작업 용어로 찾는다. | `find guide '체적 구름'` | 절 ID, 제목, 짧은 발췌. 색인한 용어와 정확히 맞은 부분을 우선한다. |
| 가장 가까운 사례를 연다. | `describe guide rendering/shore` | 조건, 대안과 실패 사례, 연결한 예제·API ID. |
| 특정 모듈의 예제를 본다. | `get example --module @everlight/rendering/features` | 예제 ID, 한 줄 용도와 확인된 범위. |
| 공개 API를 실제로 부른 예제를 찾는다. | `find example --api '@everlight/rendering/features#waterShading'` | 확인된 호출을 가진 예제와 위치. 위키에서 언급만 한 항목은 구분한다. |
| 예제를 열고 변형할 곳을 고른다. | `describe example rendering/water/calm --json` | 진입 파일, 구성 함수, 입력과 생략한 분기, 관련 가이드, 검증 명령과 결과 출처. |
| 교체할 API에서 다시 문서로 간다. | `describe api temporalResolve --module @everlight/rendering/features` | 기존 서명·호출 예·관련 가이드와 연결된 예제 ID. |
| 정한 후보를 검사한다. | 렌더링 CLI의 `explain scene.resolved`와 `inspect resources` | 에이전트가 지정한 장면의 실제 작성자와 소비자. [현재 실행법](verification.ko.md) |

`describe example rendering/water/calm --json`의 **예상 응답 중 `value` 예시**다. `waterScene`은 예제 코드로 표시한다. 검사 결과는 이 입력에 대해 확인한 항목만 싣는다.

```json
{
  "id": "rendering/water/calm",
  "entry": "examples/rendering/water/calm.scene.ts",
  "project": "examples/rendering/tsconfig.json",
  "composition": {
    "file": "examples/rendering/water/stage.ts",
    "symbol": "waterScene",
    "omittedInputs": ["ground", "sky"]
  },
  "calls": [
    {
      "api": "@everlight/rendering/features#waterShading",
      "file": "examples/rendering/water/calm.scene.ts",
      "line": 23
    }
  ],
  "guides": ["rendering/shore"],
  "checks": [
    {
      "backend": "offline",
      "subject": "scene.resolved",
      "observed": ["resolve.bilinear", "bloom.apply"],
      "source": "docs/features/api-document/v2/verification.ko.md"
    }
  ]
}
```

동적 코드 때문에 생략한 입력이나 호출 대상을 확정할 수 없으면 미확인으로 둔다. 공개 API 식별자가 모호하면 전체 경로 후보를 반환한다. 예제가 0건일 때는 정상적인 빈 목록을, 색인을 열 수 없을 때는 기존 `api.index` 오류와 복구 방법을 준다. [기존 로더](../../../../packages/cli/src/node.ts)가 프로젝트와 CLI 설치 위치를 차례로 찾으므로 어느 색인으로 답했는지 출처와 해시를 조회할 수 있게 한다.

검색은 현재 [단어 분리와 순위 계산](../../../../packages/capability/src/query.ts)을 출발점으로 삼는다. 한국어 작업 용어, 영문 분야 용어와 실제 기호를 문서에서 연결한다. 예를 들어 ‘시간축 복원’과 ‘TAA’는 관련 항목으로 찾되 `temporalResolve`와 동일한 API ID로 간주하지 않는다. 명시한 ID와 모듈 조건을 우선 적용하고, 동점은 안정된 ID 순으로 정렬한다. 기존 `--limit`, `--offset`, `--json` 규약을 따른다.

**자료가 부족할 때도 에이전트가 계속할 수 있어야 한다.** 정확히 일치하는 해안 예제가 없어도 물 예제의 선택 입력, 구름 예제와 복원 교체 시험을 각각 찾아 조합한다. CLI는 검색 결과를 보고 어느 장면이 가장 아름다운지 결정하지 않는다. 에이전트가 제시하는 답에는 선택한 출발점, 보존·교체·추가할 선언, 실제 확인한 근거, 미검증 항목이 함께 있어야 한다.

<a id="evaluation"></a>

## 6. 도입 순서와 완료 판정

우선순위는 **P0 가이드와 기존 예제 정리 → P1 예제 단위 조회와 역참조 → P2 검증 기록과 새로운 과제에서의 평가**다. P0에서 실제 실패한 검색이나 판정 사례를 수집한다. 본문만 보강해 해결되는 항목에 새 CLI 옵션을 추가하지 않는다.

### 첫 평가 과제

- **검색과 복구** — 검색어 네 개로 해안 가이드를 찾고 공개 API 다섯 개에서 돌아온다. 이어 기존 Passage에 시간축 복원을 바로 넣었을 때와 기본 물 장면에 넣었을 때의 서로 다른 진단을 재현한다.
- **처음 보는 조합** — 정답 예제를 그대로 복제해 통과할 수 없도록 입력을 바꾼다. 예를 들어 지형이 있는 해안과 없는 바다를 번갈아 주고, 둘 중 하나만 시간축 복원을 사용하게 한다. 제출된 선언을 독립적으로 컴파일하고 실제 패스와 자원 연결을 검사한다. 입력을 무시하거나 이름만 적은 제출본은 탈락한다.
- **도메인 전이** — DESK WAR의 조건부 부여를 다른 상호작용에 적용한다. 진입, 체류, 이탈, 재진입에서 보유 수와 지급 횟수를 독립적으로 검사한다. 렌더러 전용 규칙이 있어야만 탐색할 수 있는 설계를 걸러 낸다.

같은 엔진과 예제, 동일한 모델·추론 설정·시간·토큰 예산으로 **A 현재 색인, B 가이드 추가, C 같은 가이드에 예제 조회와 검증 근거 추가**를 나눈다. 각 조건은 독립 세션에서 실행한다. 숨긴 입력과 판정기는 색인과 문서에서 제외한다. 기존 예제와 공개 소스 접근 권한을 동일하게 유지하고 실제 열람을 기록한다. [벤치마크의 판정 계약](../../benchmark/prompt.ko.md#공동-합격-조건)을 따라 첫 통과 제출 시각과 최종 제출의 성패를 따로 남긴다.

**우선 지표는 조건별 최종 통과 건수와 잘못된 지원 주장 수**다. 관련 예제 첫 발견, 첫 유효 합성까지 걸린 시간, 조회 횟수·응답량, 소스 열람, 빌드 비용과 색인 크기는 원인을 해석하는 지표다. 정답을 찾지 못한 실행과 시간 초과도 모수에 포함한다. 호출한 내장 함수 개수나 전용 셰이더의 길이로 품질을 채점하지 않는다.

### 단계별 산출물과 검사

아래 횟수와 중단선은 [개발 모드 선택 기준](../../../../rules/development-mode/README.md)에 따른 제안값이다. 이번 문서 작업에서는 조회와 기록 장치 실험까지 수행했다. 후속 구현과 독립 에이전트 평가는 남아 있다.

| 단계 | 산출물 | 완료 조건 |
| --- | --- | --- |
| 01 Ultra · 분석 | 기존 목차와 공개 경로, 실제 예제 진입점, 실패 입력과 조회 기준선 | 네 검색어, 다섯 API와 세 가지 실패를 재현한다. 검색 누락과 실제 합성 오류를 구별하고 예제별 TS 프로젝트를 확인한다. |
| 02 Max · 계약 | 작성 양식, ID와 참조 규칙, 검사 결과의 유효 조건, 평가 입력 | `ground` 생략, 동명 함수, 오래된 결과와 끊긴 참조의 예상 판정이 명확하다. v1 조회와 기존 Skill 제안에서 재사용할 범위를 확정한다. |
| 03 Ultra · 구현 | P0 정식 가이드와 예제 검사, P1 색인과 예제 조회, P2 검증 연결 | 변경을 나눠 각각 재빌드한다. CLI로 가이드 ↔ API ↔ 예제를 왕복하고 기존 명령 회귀, 코드 발췌, 부정 사례와 장치별 제출 검사를 통과한다. 조회만으로 예제 모듈이 실행되지 않는다. |
| 04 Persistent · 비교 | A/B/C의 개별 제출, 기록과 실패 분류 | 아래의 고정 실험을 마치고 결과를 남긴다. 개선 여부와 측정 완료를 구분한다. |
| 05 Ultra · 교차 검증 | 다른 작업자가 재생한 보고서와 채택할 범위 | 저장된 입력으로 통과 여부를 재현한다. 동명·누락·잘못된 계획·오래된 검증 기록을 넣었을 때 기대대로 구분하고, 확인하지 않은 GPU 품질은 미검증으로 남긴다. |

**04의 완료와 중단.** 먼저 세 조건 × 세 과제 × 독립 실행 2회로 총 18건을 고정한다. 실행당 15분을 상한으로 하고 초과는 실패 표본으로 기록한다. 18건의 판정과 원자료, 편차를 남기면 기준 측정을 완료한다. 인프라 문제로 판정할 수 없는 경우 재시도는 전체 2회까지 허용한다. 총 20회에 도달해도 18건을 채우지 못하면 미완료로 종료하고 누락 항목과 재개 조건을 남긴다. 작은 표본으로 일반적인 성공률을 추정하지 않는다.

**후속 최적화가 필요할 때**는 기준 측정에서 확인한 실패 하나를 고른다. 같은 입력과 환경에서 그 실패의 두 반복이 모두 통과하고 기존 통과 사례가 유지되며 잘못된 지원 주장이 늘지 않으면 완료한다. 변경안 최대 2개를 같은 평가표로 비교하고 충족하지 못하면 미완료로 멈춘다. 마지막 결과와 남은 원인을 기록한다.

## 7. 이번 제안의 범위

v1의 공개 API 조회와 가이드 검색을 유지한다. 먼저 검증된 예제를 잘 설명하고 연결하는 비용을 들이고, 필요한 관계를 찾기 어려운 부분에만 CLI를 확장한다. [그래픽스 기술 개발 순서](../../../../examples/passage/docs/features/graphics/priorities.ko.md)나 Passage의 구현은 바꾸지 않는다.

성공의 기준은 다음 게임에서 처음 보는 에이전트가 **이미 엔진이 할 수 있는 일, 이번 작품에서 새로 정할 일, 아직 검증하지 못한 일**을 근거와 함께 구분하고, 기존 예제와 다른 요구에도 실행 가능한 합성을 만드는 것이다.
