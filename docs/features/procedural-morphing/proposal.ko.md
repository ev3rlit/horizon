# Everlight Procedural Morphing

**기획안 · 2026-12-30 · [01 분석](analysis.ko.md)과 [02 통합 설계](contract.ko.md) 완료 · [03 통합 결과와 남은 관람](progress.ko.md) · [실행 방법](../../guides/tools/live-runtime.ko.md#morph)**

[기존 엔진 검산](baseline.ko.md) · [단계별 개발 계획](development.ko.md) · [모드별 프롬프트](prompt.ko.md) · [결정 이력](../../records/history.ko.md#procedural-morphing) · [피처 목록](../README.md)

아기 기린이 걸음을 옮긴다. 다리가 먼저 길어지고, 몸통 위로 목이 솟으면서 가늘어진다. 마지막에 고개를 돌릴 때는 눈매와 주둥이도 달라져 있다. 그 순간을 다시 보면서 **“목 길이는 그대로 두고 조금 더 가늘게”**라고 하면 같은 걸음, 같은 표정에서 바뀐 부분만 비교할 수 있다.

이때 머리가 작아지거나 발굽이 미끄러지면 실패다. 반대로 목의 **길이**를 바꾸면 머리가 함께 이동해야 한다. 이 두 요구를 한 단어로 ‘목 선택’이라고만 표현하면 어느 쪽을 고쳐도 다른 쪽이 깨진다.

**형상을 어떻게 바꿀지 한 번 선언하고, 어느 점에 얼마나 적용할지와 무엇이 그 변화를 따라갈지를 따로 조합한다.** 완성된 변형도 다시 다른 변형의 입력으로 쓴다. 이것이 독립 기술로 다룰 범위다. 기린은 첫 적용 사례다.

[사용자 결정](../../records/history.ko.md#procedural-morphing)은 독립 기술로 기획하고 기존 함수 합성과 선언형 아키텍처를 최대한 활용해 작성량을 줄이고 표현 범위를 넓히는 것이다. [01의 실험](analysis.ko.md#field)에서 기린 목과 호스에 같은 변위 식을 적용했다. 점과 자세를 그 식에 연결하는 코드는 아직 작품마다 다르다. [02 설계](contract.ko.md#decision)에서 이를 연결하는 표면 연산과 기존 함수의 역할을 정했다. 아래 작성 예는 03 구현의 기준이다.

<a id="reuse"></a>

## 1. 기린의 목과 호스의 끝은 같은 규칙을 쓴다

| 관계 | 기린 | 금속 이음쇠가 달린 호스 |
| --- | --- | --- |
| 고정할 곳 | 어깨 아래 몸통 | 벽에 고정된 입구 |
| 길이를 바꿀 곳 | 어깨와 머리 사이 | 휘어진 고무 구간 |
| 길이 변화를 온전히 따라갈 곳 | 머리와 머리에 붙은 눈·귀·뿔 | 출구의 금속 이음쇠 |
| 굵기를 바꿀 곳 | 중심선에서 피부·갈기·잔털까지의 거리 | 양 끝을 제외한 고무의 단면 |
| 바꾸지 않을 것 | 머리 자체의 치수와 접지한 발의 위치 | 이음쇠의 지름과 내부 점 사이 거리 |
| 입력 | 나이 또는 편집한 성장 곡선 | 손잡이 이동량과 굵기 조절값 |

기린의 [현재 성장 코드](../../../examples/procedural-modeling/castella/growth.ts)는 같은 보행 자세에서 어깨와 머리의 기준점을 구한 뒤 각 메시의 정점을 순회한다. 점별 상승량, 앞쪽 이동, 굵기, 방향 보정, 발 접지를 직접 계산한다. 머리는 별도로 인스턴스 기준점을 옮기고 [얼굴의 조형](../../../examples/procedural-modeling/castella/portrait.ts)을 적용한다. [마지막 목 연결](../../../examples/procedural-modeling/castella/throat.ts)은 두 경계를 같은 공간으로 옮긴 뒤에야 가능하다.

호스에도 같은 ‘길이와 굵기’ 함수를 적용해 본다. 양 끝에 있는 금속까지 늘어나거나, 기린의 이름과 다리 개수를 알아야 구현할 수 있거나, 새 정점 순회문이 필요하면 재사용에 실패한 것이다. 호스는 작은 비생물 인수 사례로 두고 별도 공연이나 에디터를 제작하지 않는다.

<a id="author"></a>

## 2. 작성자는 어떤 코드를 쓰는가

[실행한 네 점 예제](baseline.ko.md#operation)에서 이미 다음 합성이 가능했다. 여기서 `move`와 `add`는 예제에 정의한 두 줄짜리 함수다. `weights`는 어떤 점이 이동하고 좁아질지 적어 둔 목록이다.

```js
const extend = move(operation.vector.x, operation.vector.vec3(0, rise, 0))
const narrow = move(operation.vector.y, operation.vector.vec3(inset, 0, 0))
const offsets = add(extend, narrow)
const edit = (delta, mesh) =>
  operation.modifier.deform(mesh, operation.collection.map(weights, delta))
```

**기존 연산으로 변위의 합과 적용을 표현할 수 있다.** 남은 일은 모델마다 점 순서에 맞춰 목록을 쓰는 작업, 움직이는 중심선을 기준으로 반지름을 구하는 작업, 바뀐 표면을 따라갈 요소를 일관되게 처리하는 작업이다.

### 같은 식을 두 표면에 적용하기

다음 코드는 [02에서 정한 작성 방식](contract.ko.md#author)이다. 03에서 제공할 `morph.offset`에 점별 변위 식과 표면을 넘긴다. `span`은 작성자가 직접 만든 식이다. `p`는 각 점에서 읽을 값, `u`는 공통 입력에 대한 참조다.

```ts
const span = (p, u) => {
  const change = operation.math.multiply(p.wall, operation.math.subtract(u.width, 1))
  return operation.vector.add(
    operation.vector.scale(u.travel, p.carry),
    operation.vector.scale(p.radial, change),
  )
}
```

- `travel`은 끝이 이동할 벡터다. `p.carry`는 시작에서 0, 끝에서 1이다. 중간은 작성한 곡선으로 잇는다.
- `p.radial`은 이 시각의 중심선에서 점까지의 단면 벡터다. `p.wall`은 두께를 바꿀 정도다. 끝 이음쇠는 `carry = 1, wall = 0`이다.
- 두 벡터는 같은 단계·공간·길이 단위에 있다. `width`는 양의 배율이다. 두 영향도는 서로 독립적이고 합이 1일 필요가 없다.

```ts
// neck과 hose는 각 표면의 단면·입력·방향을 연결한 옵션이다.
const add = (a, b) => (p, u) => operation.vector.add(a(p, u), b(p, u))
const grow = operation.partial(morph.offset, neck, add(legs, span))
const grown = operation.pipe(body, grow)
const corrected = operation.pipe(grown, correctShoulder)
const extended = morph.offset(hose, span, tube)
```

기린의 다리 상승 식 `legs`와 `span`은 같은 보행 자세를 읽는다. 이후의 `correctShoulder`는 바뀐 표면을 읽는 보정 함수의 예다. 호스는 다리 식 없이 `span`만 사용한다. [기린의 입력](contract.ko.md#live)은 성체 굵기 `widthPct`를 100으로 나누고 나이 곡선으로 보간한다. 76을 100으로 바꾸면 길이는 그대로이고 가늘어지는 효과만 사라진다.

`span`은 기린의 기준 치수나 호스의 축을 내장하지 않는다. 기린의 수치는 전체 크기 배율 적용 전의 m 단위다. 예를 들어 목 연장량을 0.1 m 줄이면 성체 배율 1.89에서 머리가 0.189 m 낮아진다. 관람 시각을 나이로 변환하는 식도 작품이 정한다.

<a id="composition"></a>

## 3. 같은 조각으로 다른 변형 만들기

작성할 때는 **표면 선언을 받아 다음 표면 선언을 만드는 함수**를 가장 바깥의 공통 형식으로 쓴다. 한 점에만 의미가 있는 계산은 점별 식으로, 주변 점이나 다른 부위가 필요한 계산은 표면 전체의 관계로 표현한다. 서로 다른 입력을 억지로 한 종류로 취급하지 않는다.

| 원하는 결과 | 위치에 대한 의미 | 먼저 쓸 도구 |
| --- | --- | --- |
| 차례로 휜 뒤 좁히기 | `B(A(S))` | `operation.pipe`, 부분 적용, 직접 중첩 |
| 두 효과를 같은 자세에서 계산 | `S + (A(S) − S) + (B(S) − S)` | 점별 벡터 덧셈 또는 호환되는 타깃의 `morph.blend` |
| 영향 범위와 전체 강도를 함께 적용 | `S + k · w · (A(S) − S)` | `mask`, `weight`, `operation.vector.scale` |
| 같은 기준의 두 결과를 혼합 | `A(S) + t · (B(S) − A(S))` | `operation.vector.lerp`, 타깃이라면 `morph.interpolate` |
| 움직임을 직접 제어 | `A(S, t)` | `operation.inputs`, `operation.math`, 호스트가 공급하는 시각·상태 |
| 조합을 다시 사용 | `C(S) = B(A(S))`를 다른 식에 넘긴다 | 일반 작성 함수, `operation.partial`, `operation.curry` |

여기서 `S`는 **해당 조합에 들어온 같은 표본**이다. 원본에서 매 시각 다시 시작하되, 순차 합성 중간에 기준 자세로 되돌리지 않는다. 예를 들어 X가 1인 점을 각각 2배와 3배로 늘리면 변위 합산은 `1 + 1 + 2 = 4`, 순차 적용은 `1 × 2 × 3 = 6`이다. [두 결과 모두 현재 엔진으로 확인했다.](baseline.ko.md#delta) 같은 원본 키만으로 서로 다른 프레임의 결과를 섞어도 된다고 판단하지 않는다. 독립 계산이 실제로 동시에 실행되는지는 실행 계획의 선택이다.

[반 바퀴 비틀기](baseline.ko.md#delta)에서 `t = 0.5`로 각도를 평가하면 반지름이 1이다. 끝 형상의 변위에 0.5를 곱하면 거의 0이다. **파라미터를 보간하는 것과 최종 변위를 혼합하는 것을 각각 선택**할 수 있어야 한다. 형상 저장은 명시적으로 요청할 때만 한다.

<a id="functions"></a>

## 4. 앞서 논의한 함수에서 무엇을 남길까

아래 표는 기획 단계의 후보와 비교 방법이다. [01의 분류](analysis.ko.md#functions)와 [02의 일곱 가지 판단 기준](contract.ko.md#review)에 따라 도메인 연산은 `morph.offset` 하나로 정했다. `morph.sites`, `morph.bridge`, `morph.capture`, `morph.compile`은 기존 기능을 연결하는 공개 함수로 설계했다.

| 후보 | 먼저 시도할 방법 | 부족하면 검토할 범위 |
| --- | --- | --- |
| `morph.sequence` | `operation.pipe`로 묶은 함수를 다시 전달 | 조합 경계가 저장 후 사라지는 문제는 원본 경로 기록으로 풀 수 있는지 확인 |
| `morph.add`, `morph.mix`, `morph.strength` | 동일 표본의 변위 합·보간·배율을 작성 함수로 제공 | 서로 다른 단계의 무단 혼합을 검출하는 기준 표본 정보 |
| `morph.within`, `mask.part` | [마스크와 가중치](../../../packages/engine/src/weights/index.ts)를 모델의 역할·원본 점 키에 연결 | 합쳐진 피부와 분리된 재질 경계에서 같은 부위를 찾는 대응 정보 |
| `deform.extend`, `deform.profile`, `morph.along` | `span`, [곡선 연산](../../../packages/engine/src/operation/curve.ts), [기존 변형](../../../packages/deformation/src/index.ts)으로 구현 | 휘는 중심선에서 점의 위치와 단면 방향을 안정적으로 읽는 방법 |
| `morph.offset` | 점별 식 → `operation.collection.map` → `operation.modifier.deform`으로 전개 | 방향과 출처를 보존하는 표면 입력·출력 연결. 소비자가 같은 방식으로 확장할 수 있어야 한다 |
| `morph.continuity`, `morph.preserveContact` | [경계 연결과 표면 추적](../../../skills/everlight/references/patterns/continuous-skin.md), [기존 보행](../../../packages/locomotion/src/index.ts)과 작품의 접지 시점 재사용 | 경계·부착점·접촉이 유효한 단계와 참조 관계. 걸음과 얼굴은 예제 소유 |
| `morph.capture` | [`morph.delta`와 `morph.target`](../../../packages/deformation/src/morph.ts)을 묶고 표본 시각을 기록 | 비선형 경로의 중간 오차와 저장 범위. 첫 범위는 한 표본의 명시적 추출과 재사용 |

[기존 모션·리깅·형상 변형](../motion-deformation/contract.ko.md)은 계속 형상 계산, 타깃과 스키닝을 담당한다. 이 기획은 **같은 변형을 다른 위치·형상·입력에 다시 연결하는 작성 방법**을 독립적으로 검증한다. 기존 피처의 미완료 측정과 결과는 그대로 둔다.

<a id="integration"></a>

## 5. 선언이 화면에 이르는 과정

1. **원본과 대응을 준비한다.** 모델링이 부품, 점·면·모서리별 속성, 표면 경계와 출처를 소유한다. 조립 전 연결 대상이 아직 없으면 이미 있는 표면을 유지한다. 완성본에서 필수 대응이 없거나 모호하면 경로와 원인을 반환한다.
2. **작성한 함수를 데이터로 전개한다.** 기존 [Operation 문서](../../../packages/engine/src/operation/normal.ts), [컴파일과 설명](../../../packages/engine/src/operation/plan.ts), [실행 세션](../../../packages/engine/src/operation/session.ts)을 먼저 쓴다. 저장본은 식과 버전이 있는 입력·자산 참조를 보존한다. 클로저, 렌더러, GPU 버퍼는 저장하지 않는다. 별도 모핑 언어·시계·스케줄러의 필요성은 아직 없다.
3. **표본마다 필요한 값만 바꾼다.** 준비한 대응은 재사용하고 보행이나 시선으로 달라진 기준점은 새로 읽는다. [기존 타깃 적용](../../../packages/deformation/src/morph.ts)은 `bind` 단계에서 수행한다. 기린의 [자세 위 성장](../../../examples/procedural-modeling/castella/film.ts)과 [최종 경계 연결](../../../examples/procedural-modeling/castella/throat.ts)은 각 단계의 공간을 명시한다. 점 변위와 인스턴스 이동을 중복 적용하지 않는다.
4. **같은 표면을 유지한다.** 정점과 삼각형 코너를 구분한다. 비균일 변형에서 법선·접선과 부호를 처리하고 최종 범위를 갱신한다. 무늬는 기준 좌표에 남고 털뿌리는 대응하는 삼각형을 따라간다. [형상 계약](../motion-deformation/semantics.ko.md#shape)에 따라 위상이나 해상도가 달라지면 새 대응을 준비한다.
5. **편집과 재생을 구분한다.** [Live Runtime](../live-authoring/proposal.ko.md)의 기존 변경·거부·되돌리기를 쓰고 [Progressive Composition](../progressive-composition/contract.ko.md)의 미리보기와 별도 편집 이력을 보존한다. 재생, 탐색, 관람 카메라에는 저작 이력을 만들지 않는다. 같은 시각에 값을 편집하면 이전 프레임을 잘못 재사용하지 않는다.

### 첫 통합의 경계

화면 없이 실행하는 선언, 두 사례의 재사용, 기존 기린의 12초 성장과 걸음, 에디터·Live Canvas·저장 후 복원, 두 렌더링 경로에서의 표시까지 포함한다. CPU에서 변형한 결과를 GPU가 그린 경우와 GPU에서 변형까지 계산한 경우를 명확히 구별한다.

대응을 알 수 없는 임의의 두 메시 사이 자동 변환, 재생 중의 임의 위상 변경, 범용 물리·접촉 해결기 신설, 전용 GPU 컴파일러, 자동 타깃 압축은 후속 검토로 남긴다. 기존 기린의 표현을 줄여 목표를 맞추지 않는다.

## 6. 완료를 보여 줄 결과

- [기존 587행](baseline.ko.md#cost)과 같은 기능의 작성량, 엔진에 추가된 비용, 호스에 재사용할 때 필요한 새 코드를 함께 공개한다.
- 직접 호출, 파이프, 재합성, JSON 재로딩에서 같은 의미를 확인한다. 결과 한 점을 선택해 영향을 준 입력·식·범위까지 찾고 그중 한 곳만 바꿔 되돌린다.
- 같은 시각의 전신과 얼굴을 비교한다. 성장하며 디딘 발과 피부가 안정적으로 남고, 마지막 시선 전환에서도 연결이 유지되어야 한다. 설계한 장면과 실제 관람 결과를 구분한다.
- [인수 시험과 측정](development.ko.md#acceptance)을 재현할 입력, 실패 사례, 비용, 남은 한계를 남긴다. 기린 한 작품의 성공만으로 범용성이나 성능 향상을 주장하지 않는다.
