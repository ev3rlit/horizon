# Everlight · 캐릭터와 애니메이션 제안서 v2

[피처 목록](../README.md) · [제안서 원문](proposal.ko.md) · [결정 이력](../../records/history.ko.md#캐릭터와-애니메이션) · [Graphics v1](references.ko.md#scene) · [절차적 모델링 v2](references.ko.md#modeling) · [모델링 P4](../procedural-modeling/development.ko.md#p4-고급-형상)

**설계 제안 · 2026-12-26 · Graphics 5순위**

**여행자의 팔과 바람에 휘는 줄기를 같은 연산으로 움직인다.** 둘 다 관절을 연결해 골격을 만들고, 입력에 따라 자세를 정하고, 그 자세가 각 점에 미치는 영향을 계산한다. 여행자는 손을 손잡이에 맞추고 식물은 줄기의 각 마디에 바람을 반영한다. 이 차이는 두 작품이 선언한다.

v2는 [원안의 두 관절과 삼각형 시험](proposal.ko.md#L55)을 유지하고 세 가지 합성 방법을 제안한다. **Skeleton 조각을 연결하면 다시 Skeleton이 되고, Pose를 섞거나 보정하면 다시 Pose가 되며, Deformation을 적용한 형상에는 다음 변형을 적용할 수 있다.** 작품에서 쓰는 `bindCharacter`와 `characterGeometry`는 이 연산을 펼쳐 보거나 일부만 교체할 수 있는 편의 함수로 둔다.

[두 사용례](#examples) · [현재 경계](#reuse) · [저장과 연결](#source) · [골격](#skeleton) · [자세](#pose) · [변형](#deformation) · [모델링](#modeling) · [실행과 표시](#execution) · [인수 시험](#tests) · [현행 코드 재현](#evidence)

<a id="examples"></a>

## 같은 합성을 두 작품에서 쓴다

다음은 **제안 문법**이다. 함수는 선언을 만든다. [`pipe`](../../../packages/engine/src/result.ts#L112)와 [`partial`](../../../packages/engine/src/composition/functional.ts#L245)은 현재 엔진의 함수다. `partial`은 앞 인수를 고정하므로 아래 연산은 다음에 바꿀 대상을 마지막에 받는다. `pose`, `deform` 등의 이름은 설명을 위한 초안이다.

### 걷다가 바이크의 손잡이를 잡는 여행자

[Passage의 승차 동작](references.ko.md#passage)은 손잡이 위치와 신체 치수를 함께 계산한다. 아래에서는 바이크가 손잡이 좌표를 제공하고, 여행자가 어느 팔을 언제 뻗을지 정한다.

```ts
const walk = pose.fromRig(rig(body, pace), walkTime, speed)
const lift = pose.sample(raiseArm, actionTime)
const wave = partial(pose.layer, upperBody, lift, actionWeight)
const grip = partial(pose.reach, rightArm, handleInBodySpace, 'clamp')

const reaching = pipe(walk, wave, pose.when(gripActive, grip))
const solved = pose.forward(reaching)
const jacket = pipe(coat, deform.morph(folds), deform.skin(coatBinding, solved))
const traveller = deform.skin(bodyBinding, solved)(bodyMesh)
const lamp = attach(lampMount, pose.at(solved, 'Wrist'))
```

- `wave(walk)`, `pipe(walk, wave)`, `pose.layer(upperBody, lift, actionWeight, walk)`는 같은 선언으로 전개된다. `wave`를 달리기 자세에도 적용할 수 있다. 팔 동작을 중단해도 보행 시계는 계속 흐른다.
- `pose.when`은 보정 전과 후의 두 선언을 조건으로 선택한다. `grip`은 손목 목표가 활성화된 구간에서만 적용한다. 조준이나 호흡을 앞에 끼우면 그 결과에서 손을 맞춘다. 손목을 다시 움직이는 연산을 뒤에 붙이면 접촉을 유지할지 재검사해야 한다.
- 몸과 외투는 같은 관절 자세를 읽되 각자의 정점과 역바인드를 쓴다. 등불은 손목 좌표만 읽는다. 외투를 벗기거나 화면을 끄더라도 손의 위치를 조회할 수 있다.

### 바람에 휘는 줄기와 잎

```ts
const plant = skeleton(trunk, branchLeft, branchRight)
const sway = pose.drive(plant, { bend: angleFromWind(windAtRoot) })
const bent = pipe(sway, pose.add(tipDelta, gustStrength))
const solved = pose.forward(bent)

const stem = pipe(sculptedStem, deform.skin(stemBinding, solved))
const leaf = attach(leafMount, pose.at(solved, 'Tip'))
const surface = pipe(stem, deform.displace(rippleInPlantSpace))
```

`angleFromWind`에서 풍속을 각도로 변환한다. `tipDelta`는 기준 자세에서 얻은 끝 마디의 회전 차이다. 잎은 마디에 고정되므로 후속 표면 변위에 따라가지 않는다. 잎이 실제 껍질 위에 붙어야 하면 `surface`의 면과 그 위의 좌표를 읽도록 부착 대상을 바꾼다. 이 차이는 절차적으로 조각한 줄기에서도 관찰할 수 있다.

```mermaid
flowchart LR
  pieces["관절 조각"] --> sk["Skeleton"]
  sk --> pose["로컬 자세 합성"]
  motion["클립 · 구동값 · 절차식"] --> pose
  targets["손잡이 · 지면"] --> solve["제약과 계층 계산"]
  pose --> solve
  solve --> sockets["관절 부착 · 위치 질의"]
  sk --> bind["SkinBinding"]
  base["원형과 요소 키"] --> bind
  base --> morph["모프"]
  bind --> skin["스키닝"]
  morph --> skin
  solve --> skin
  skin --> surface["후속 변형과 경계"]
  surface --> view["본체 · 깊이 · 그림자 · 모션"]
  surface --> pick["표면 부착 · 선택"]
```

세 가지 독립 실행도 지원한다. 로봇 팔은 메시 없이 관절 자세와 도구 끝점만 구한다. 얼굴 표정은 골격 없이 모프만 적용한다. 정적 모델은 지금처럼 자세나 변형 계획을 열지 않고 표시한다.

<a id="reuse"></a>

## 이미 되는 일과 추가할 의미

| 현행 구현 | v2에서 이어 쓸 부분 | 추가할 의미와 이유 |
| --- | --- | --- |
| [`skeleton`·`joint`](../../../packages/engine/src/animation/joint.ts)와 [`compileSkeleton`](../../../packages/engine/src/animation/skeleton.ts) | 같은 공간의 조각 결합, 나중에 주어진 부모 해석, 중복·순환 검사, 부모 우선 순서, `offset/turn/slide` | 반복 조각의 원본 키와 관절 ID 대응, 외부 노드와 관절 순서의 대응을 보존한다. |
| [`track`](../../../packages/engine/src/animation/track.ts), [`clip`](../../../packages/engine/src/animation/clip.ts), [`blendTree`](../../../packages/engine/src/animation/tree.ts), [`playhead`](../../../packages/engine/src/animation/playhead.ts) | 단위가 있는 스칼라 채널과 속도별 혼합, 재생 제어·마커 | 외부 클립의 벡터와 단위 쿼터니언, 일부 관절만 움직이는 자료의 보간·덮어쓰기 규칙이 필요하다. |
| [`compileRig`](../../../packages/engine/src/animation/rig.ts#L158), [제약 순서](../../../packages/engine/src/animation/constraints.ts#L150), [발 접지](../../../packages/engine/src/animation/projection.ts) | 채널 연결, 읽기·쓰기 분석, 두 마디 해법, `trace`와 `readInto` | 현재 `reach`의 목표는 같은 골격의 관절이다. 바깥 좌표를 같은 시점의 입력으로 받고 제약 결과를 다른 자세 연산으로 넘긴다. |
| [Operation](../../../packages/engine/src/operation/plan.ts), [Collection](../../../packages/engine/src/operation/collection.ts), [신호](../../../packages/engine/src/signals/schema.ts), [포트 검사](../../../packages/engine/src/composition/ports.ts#L46) | 가중치 합, 마스크 선택, 속도·세기 변환과 시계 검사 | 기존 스칼라 신호의 범위를 유지한다. 관절 집합, 변환 공간, 바인딩 호환성은 해당 자료를 해석하는 모듈이 검사한다. |
| [`bakeModel`](../../../packages/engine/src/modeling/mesh.ts), [정적 glTF 로더](../../../packages/rendering/src/scene/gltf.ts#L156), [표시 자료](../../../packages/rendering/src/scene/types.ts) | 정적 모델 경로, 메시·재질·배치, 기존 생략 진단 | 펼친 삼각형만으로 원래 정점 공유 관계를 알 수 없다. 동적 자산은 펼치기 전에 스킨·모프·채널·원본 대응을 확보한다. |

[헌법 5.1절과 15.1절](../../../rules/constitution/README.md#51-기본-연산의-설계-원칙)에 따라 새 연산은 기존 조합에서 의미가 빠지는 곳으로 한정한다. 예를 들어 `q`와 `−q`를 네 숫자로 선형 혼합하면 중간값이 0이다. 같은 회전을 나타내는 두 부호를 처리하고 단위 길이를 보존하는 보간이 필요하다. 반면 관절 선택, 값의 범위 변환, 영향도 합산은 기존 행·수치 연산으로 표현된다. 정점 수가 많아져 실행이 느려지면 같은 식을 일괄 실행하는 방법부터 검토한다.

변환의 합성, 단위 회전 보간, 정점별 관절 대응을 읽는 변형은 각 도메인에서 입력·출력·오류를 공개한다. 동작 이름, 사람의 관절 이름, 바이크와 식물의 제작 규칙은 작품 라이브러리에 둔다. 엔진 코어가 캐릭터나 특정 그래픽 API에 의존할 이유가 없다.

<a id="source"></a>

## 선언을 저장하고 다시 연결하는 방법

[모델링 v2의 저장 형식](references.ko.md#modeling)을 따른다. `defineFeature`로 정의한 조각을 [`library`](../../../packages/engine/src/composition/library.ts#L163)에 등록하고 `program`만 `expand`에 넘긴다. `compose`는 조각을 모으고 `pipe`는 값을 왼쪽부터 전달한다. 작성할 때 쓴 함수나 클로저를 저장하지 않는다. 다음은 **제안하는 합성 문서**다. v2는 이 제안의 개정 번호다. 기존 `skeleton`, `rig`, `clip`의 저장 버전은 유지한다.

```json
{
  "kind": "animation.source",
  "version": 1,
  "id": "reed",
  "library": "garden@1",
  "inputs": {
    "plant": { "asset": "reedModel", "revision": 7, "output": "stem" },
    "angle": { "source": "windBend", "unit": "deg", "clock": "growth" }
  },
  "program": {
    "version": 1,
    "compose": [
      { "use": "plant.chain@1", "options": { "id": "axis", "segments": 2 } },
      { "use": "pose.drive@1", "options": {
        "id": "bent", "skeleton": { "from": "axis", "output": "skeleton" },
        "channels": { "bend": { "input": "angle" } }
      } },
      { "use": "pose.forward@1", "options": {
        "id": "placed", "pose": { "from": "bent", "output": "local" }
      } },
      { "use": "skin.bind@1", "options": {
        "id": "binding", "geometry": { "input": "plant" },
        "skeleton": { "from": "axis", "output": "skeleton" },
        "weights": "stemWeights", "bindPose": "rest"
      } },
      { "use": "deform.skin@1", "options": {
        "id": "flex", "geometry": { "input": "plant" },
        "binding": { "from": "binding", "output": "binding" },
        "pose": { "from": "placed", "output": "resolved" }
      } }
    ]
  },
  "outputs": {
    "stem": { "from": "flex", "output": "geometry" },
    "sockets": { "from": "placed", "output": "resolved" }
  }
}
```

1. **읽기와 전개.** [`declarationSource`와 `declarationWriter`](../../../packages/engine/src/authoring.ts)가 JSON·YAML을 다룬다. 호스트가 `garden@1`의 실제 정의·버전과 허용된 에셋을 고정한다. `plant.chain@1`은 이 예에서 `bend`를 읽는 두 마디 골격으로 전개된다. `stemWeights`는 원형의 정점 속성이다. `bindPose: "rest"`는 작성자가 이 골격의 기본 자세에 맞춰 형상을 만들었다는 명시적 선택이다.
2. **연결.** `{input}`은 외부 입력, `{from, output}`은 호출 결과다. 전개 후 호출 ID를 모두 모아 중복·미해결 참조·출력 종류·서로 다른 골격과 형상 버전·순환을 검사한다. [`executionOrder`](../../../packages/engine/src/composition/graph.ts)를 재사용한다. 호출 목록을 뒤집어도 명시한 의존성은 같다. 관절의 변환 단계와 레이어, 변형의 순서는 데이터로 남긴다.
3. **계획.** 연결된 선언에서 수치식은 `operation.compile`과 그 `document`, 기존 리그는 `compileRigResult`를 쓴다. 새로 연결할 자료는 형식이 있는 관절·형상 참조, 대응표, 읽고 쓰는 속성, 제약 순서와 필요한 계산 방법이다. 실행기에는 정의된 읽기·쓰기·효과를 공개한다. 별도 범용 식 언어나 스케줄러를 추가하지 않는다.
4. **파생과 편집.** 하나의 조합을 다시 `defineFeature`로 묶는다. 내부 경로는 호출자 아래에 두고 공개 출력만 밖에 연결한다. `flex` 뒤에 변위를 추가한 파생본은 `outputs.stem`만 바꾼다. 원본과 `sockets`는 유지된다. `library.search`와 `catalog`의 입력 정보에 도메인 출력과 의존성을 연결해 도구에서도 확장·교체할 수 있게 한다.

실패는 [`Result`와 `EngineIssue`](../../../packages/engine/src/result.ts)를 따른다. 예를 들어 `flex.pose`가 `bent.local`을 읽으면 컴파일 단계에서 `program.compose[4].options.pose`, 예상한 골격 공간과 실제 부모 공간, 생산자 `bent`를 함께 보인다. 로드 후 순서가 바뀌면 ID로 다시 찾아 현재 원본 위치를 쓴다. [전개 콜백](../../../packages/engine/src/composition/library.ts#L181)은 출처 수집만 맡고 도메인 검사는 전개가 끝난 뒤에 한다.

<a id="skeleton"></a>

## Skeleton은 어디에 무엇이 연결되는지 정한다

골격은 이름 있는 공간 안의 관절과 부모 관계다. 각 관절은 부모에 대한 변환을 가진다. 루트의 부모 공간은 골격 공간이다. 관절 사이의 선분은 길이·방향이나 가중치 계산에 필요할 때 파생한다. 길이가 0인 보조 좌표계는 허용하되 길이가 필요한 IK 체인에서는 거부한다.

| 작업 | 합성 규칙 |
| --- | --- |
| 조각 합치기 | 기존 `skeleton(space, ...parts)`와 `skeleton(base, ...parts)`를 쓴다. 서로 다른 공간·단위는 변환을 먼저 선언한다. 마지막에 부모 존재와 순환을 검사한다. 독립된 여러 뿌리를 허용한다. |
| 양팔과 가지 반복 | 길이·각도·부모 키를 받는 레시피가 `joint` 조각과 공개 부착점을 낸다. `["arm","left","wrist"]`처럼 안정적인 호출 경로와 역할을 보존하고 [현행 ID 규칙](../../../packages/engine/src/identifier.ts)에 맞는 고유 ID로 연결한다. 재정렬 순번과 표시 이름은 영구 키로 쓰지 않는다. |
| 조각 교체 | 부모의 소켓과 자식 루트 사이의 변환을 명시한다. 같은 지점에 붙이는 경우와 기존 공간 자세를 유지하며 부모를 바꾸는 경우를 구분한다. 후자는 새 부모 변환의 역행렬로 로컬 변환을 다시 구한다. 연결이 끊긴 마스크·제약·스킨은 재검사한다. |
| 외부 골격 | 자산 버전과 노드 인덱스로 연결한다. 관절 사이에서 변환을 전달하는 일반 노드도 남긴다. 클립 채널 순서, 부모 우선 계산 순서, 각 스킨의 팔레트 순서는 서로 독립이다. 이름 중복과 배열 재정렬을 시험한다. |

`Rest`는 구동값이 없을 때의 기본 자세다. 현행 [`prepareSkeleton`](../../../packages/engine/src/animation/skeleton.ts#L188)은 구동 입력을 0으로 놓아 계산한다. `Bind`는 특정 메시를 골격에 연결할 때 사용한 관계다. 현재 동작의 첫 키, 기본 자세와 바인드 자세가 같다고 추정하지 않는다. [OpenUSD의 Skeleton·SkelAnimation 스키마](https://openusd.org/release/api/_usd_skel__schemas.html)에서도 서로 다른 관절 순서와 일부 관절만 기록한 애니메이션을 다룬다. 여기서는 자산별 키로 대응하고 원본의 기본 자세를 보존한다.

<a id="pose"></a>

## Pose는 어디까지 다시 합성할 수 있는가

골격 `S`는 골격 ID, 구조와 기준 자세의 버전으로 구분한다. 좌표계와 시각도 연결 조건이다. 아래 이름은 값을 구분하기 위한 표기다. 새로운 타입과 기존 공개 타입이 맡을 일을 나눈다.

| 자료 | 의미 | 허용하는 연산 |
| --- | --- | --- |
| 현행 `Pose<C>` | 클립의 채널 ID별 `Quantity` | 이름과 단위가 일치하는 채널을 섞고 `drive`에 연결한다. [클립 선언](../../../packages/engine/src/animation/clip.ts#L30)을 그대로 읽는다. |
| `LocalPose<S>` | 모든 관절의 부모 기준 위치·회전·배율 | 레이어, 차이 계산, 보정, 순방향 운동학(FK)에 쓴다. |
| `PosePatch<S>` | 어떤 관절의 어떤 성분을 지정했는지 보존한 부분 자세 | 하체가 없는 상체 클립처럼 지정된 성분만 교체한다. 완전한 자세로 만들 때는 채울 기준을 받는다. |
| `PoseDelta<S>` | 명시한 기준에서의 변화량 | 같은 기준 규약으로 계산한 변화를 호흡·반동·바람처럼 가중 적용한다. |
| `ResolvedPose<S>` | 골격 공간에서 계산한 관절별 변환 | 소켓, IK, 스키닝에 쓴다. 현행 `JointPose`와 `JointBuffer`는 위치와 단위 쿼터니언만 있는 경우에 대응한다. |
| `MorphWeights<K>` | 기준 형상 `K`에 대응하는 모프별 계수 | 같은 시계를 공유할 수 있다. 스킨 영향도 합산이나 관절 마스크 규칙을 적용하지 않는다. |

### 연산의 입력과 반환값

```text
drive      (S, Channels)                                  → LocalPose<S>
sample     (BoundClip<S>, Time)                           → PosePatch<S>
fill       (Base<S>, PosePatch<S>)                        → LocalPose<S>
mix        (Weight, LocalPose<S>, LocalPose<S>)           → LocalPose<S>
layer      (Mask<S>, PosePatch<S>, Weight, LocalPose<S>)  → LocalPose<S>
delta      (Reference<S>, LocalPose<S>)                   → PoseDelta<S>
add        (PoseDelta<S>, Weight, LocalPose<S>)           → LocalPose<S>
forward    (LocalPose<S>)                                 → ResolvedPose<S>
reach      (Chain<S>, Target<S>, Policy, LocalPose<S>)    → LocalPose<S>
```

`Base`와 `Reference`는 모두 같은 골격의 완전한 로컬 자세다. 위 시그니처는 성공한 경우의 입출력을 보인다. 연결·실행 실패는 `Result`로 전달한다. 입력이 시간에 따라 바뀌면 동일한 선언을 선택된 시각의 값으로 평가한다. 재생 위치와 물리 상태는 호출자가 제공하며, 자세를 두 번 읽어도 시간이 흐르지 않는다.

- **기존 동작 연결.** `pose.fromRig`는 클립 또는 블렌드 트리에서 `drive` 값을 읽고 관절별로 작성 순서대로 로컬 변환을 합성한다. 기존 리그를 그대로 실행할 때는 `compileRig`를 이용한다. 중간 자세가 필요한 계획에서만 [기존 변환 단계](../../../packages/engine/src/animation/skeleton.ts#L133)를 나누어 로컬 결과를 노출한다. 이미 계층 계산이 끝난 `JointPose`를 다시 부모 변환에 곱하지 않는다. 같은 리그의 두 경로는 `readInto`와 대조한다.
- **혼합과 레이어.** 위치와 배율은 선형, 회전은 부호를 맞춘 최단호 구면 보간을 쓴다. 레이어의 유효 계수는 `mask[j] × weight`다. 두 입력 모두 0~1이며 생략된 마스크 항목은 0이다. 선택 밖이나 패치에 빠진 성분은 아래 자세 그대로다. 마스크는 관절 키와 하위 트리 선택으로 만들고, 같은 골격에서만 합집합·차집합을 허용한다. 레이어 순서는 관측 가능하다.
- **덧셈.** 부모 공간의 위치 차는 `t − tRef`, 관절 로컬 회전 차는 `inverse(qRef) × q`다. 현재 회전 오른쪽에 `slerp(identity, Δq, weight)`를 곱하고 정규화한다. 배율 차는 양의 성분끼리 비율로 계산해 1에서 보간한 뒤 곱한다. 0 가중치는 항등이고 기준 자세에 1로 적용하면 원래 자세가 나온다. 쿼터니언 부호가 달라도 같은 회전으로 비교한다.
- **계층과 제약.** 열벡터를 기준으로 `G[j] = G[parent] × L[j]`다. `reach`는 FK 결과에서 목표를 풀고 수정한 관절의 로컬 값을 `inverse(G[parent]) × G[j]`로 돌려준다. 따라서 결과에 레이어를 다시 적용할 수 있다. 같은 시점에 같은 가지를 쓰는 제약은 [현재 충돌·순환 검사](../../../packages/engine/src/animation/constraints.ts#L150)를 유지한다. 제약 뒤 관절을 바꾸면 영향받는 자손과 이전 접촉 판정을 무효화한다.
- **지원 범위.** 첫 IK는 기존 강체 사슬에 적용한다. 비균일 배율이 섞인 FK와 스키닝은 누적 행렬을 보존한다. 전단을 잃는 분해나 축 길이를 보존할 수 없는 IK는 위치와 이유를 보고하고 거절한다. 다른 골격에 자세를 연결하려면 관절 대응, 두 기준 자세, 축과 길이 보정이 명시된 리타기팅이 필요하다. 자동 리타기팅은 후속이다.

### 접촉과 이동 권한

손잡이의 바이크 로컬 좌표 `h`를 `inverse(bodyWorld) × bikeWorld × h`로 옮긴다. 몸과 바이크 변환은 같은 확정 시점의 값이어야 한다. 첫 연결은 의존 가지 밖의 가이드 관절로 목표를 공급해 [`twoBone`·`reach`](../../../packages/engine/src/animation/constraints.ts#L49)를 재사용한다. 지면은 [`readSurface`](../../../packages/engine/src/field/operations.ts)로 위치와 법선을 같은 표본에서 얻는다. 발바닥 여유 거리는 법선 방향으로 적용하고, 표면이 리그 공간에 이미 있으면 기존 `footIK`를 쓴다. 도달하지 못하면 `reject`로 거부하거나 `clamp`로 가능한 해와 잔차를 반환한다.

원안의 `game`에서는 게임이 이동을 결정한다. `clipIntent`에서는 이전과 현재의 클립 루트 차이를 이동 요청으로 꺼내고 그 성분을 로컬 재생에서 제거한다. 반복 경계는 끝과 시작에서 구간을 나누며 탐색은 새 기준을 세운다. 승차 구간의 좌석 오차 보정도 이동 요청에 합친다. 충돌을 거쳐 게임이 확정한 변환을 한 번 적용한 뒤 손발을 맞춘다. 남은 오차를 렌더러가 루트에 더하지 않는다. 승하차 시 조작권 인계와 발 디딤은 게임이 확정하는 사건이다.

<a id="deformation"></a>

## Deformation은 변형된 형상을 다시 돌려준다

`Geometry<K, F>`에서 `K`는 원형 ID와 기준 형상·위상 버전, `F`는 위치를 표현하는 공간이다. 아래의 `Step<A, B>`는 작성할 때 `A` 선언을 받아 `B` 선언을 만드는 함수다. 실제 정점 배열을 매번 복사하라는 뜻은 없다.

```text
bindSkin   (Geometry<K, Bind>, Skeleton<S>, Influences<K,S>, BindTransforms)
           → SkinBinding<K,S>
morph      (MorphSet<K>, MorphWeights<K>)
           → Step<Geometry<K, Bind>, Geometry<K, Bind>>
skin       (SkinBinding<K,S>, ResolvedPose<S>)
           → Step<Geometry<K, Bind>, Geometry<K, S>>
displace   (Displacement<F>)
           → Step<Geometry<K, F>, Geometry<K, F>>
```

`deform.morph(folds)`는 타깃과 계수를 묶어 받은 줄임말이다. 변경한 속성과 경계·법선 등 다시 계산할 항목도 반환한다. 스키닝 결과에 골격 공간 변위를 적용할 수 있다. 바인드 공간에 정의한 모프를 그 뒤에 붙이면 연결을 거절한다. 같은 골격이라도 다른 메시의 스킨을 연결할 수 없다. 새 변형은 공개 입력·출력 공간, 읽고 쓰는 속성, 위상 보존 여부, 경계 계산 방법과 실패를 등록한다.

### 스킨을 만들 때와 사용할 때

[`RigBinding`](../../../packages/engine/src/animation/rig.ts#L116)은 구동 채널과 사용 위치를 연결한다. **`SkinBinding`은 정점과 관절을 연결한다.** 원안의 `meshNode`, `paletteToJoint`, `inverseBind`에 원형·골격·바인드 기준의 식별자와 버전, 정점별 영향 목록, 원본 대응을 더한다. 같은 메시라도 기준 자세나 가중치가 바뀌면 바인딩 버전이 바뀐다.

- 제작할 때는 `(정점 키, 관절 키, 영향도)` 행을 보존한다. 계산용 정점과 관절 번호는 연결할 때만 발급한다. 정점별 구간과 연속된 인덱스·가중치 배열, 관절별 행렬을 실행 계획이 선택할 수 있다.
- 정점마다 모든 영향 집합을 검사한다. 유한한 음이 아닌 값, 실제 관절, 중복되지 않는 양의 영향, 양수인 총합이 필요하다. 완성된 바인딩은 `|Σw − 1| ≤ 10⁻⁶`을 요구한다. 빈 목록과 `[0.2, 0.2]`는 실패한다. 이 허용치는 v2의 부동소수점 검사 제안이다.
- 생성 중의 원점수에는 `normalizeWeights`를 명시한다. 가져오기에서는 형식 규칙을 먼저 확인하고 허용한 부동소수점 보정과 전후 합을 기록한다. [원안의 정규화](proposal.ko.md#L48)와 [P4-D의 잘못된 합 거부](../procedural-modeling/development.ko.md#L124)를 이렇게 함께 지킨다. 영향 수를 줄이려면 선택 기준과 손실을 공개하고 다시 정규화한다.

### 좌표계와 순서

`p`는 바인드 형상의 점, `d[k]`는 같은 공간의 모프 델타, `a[k]`는 모프 계수다. `I[j]`는 바인드 형상의 점을 관절의 바인드 로컬 좌표로 옮긴다. `G[j]`는 현재 관절의 로컬 좌표를 골격 공간으로 옮긴다. `A`는 골격 공간에서 월드로 가는 배치 변환이다.

```text
pMorph = p + Σ a[k] d[k]
P[j]   = G[j] I[j]
L[v]   = Σ w[v,j] P[j]
pWorld = A L[v] [pMorph, 1]
```

직접 만든 형상은 바인드 시 메시에서 골격 공간으로 가는 `B`를 포함해 `I[j] = inverse(Gbind[j]) B`로 만든다. 바인드 자세에서 `P[j] = B`다. 가져온 스킨은 파일이 제공한 역바인드를 우선한다. 렌더러가 월드 변환 `M`을 적용할 때는 `inverse(M) A P[j]`를 공급하고 그리기에서 `M`을 한 번 적용한다. 이때 `M`은 상쇄된다. 스킨 메시 노드만 움직여도 결과가 따라가는 오류와 공통 부모 이동이 두 번 더해지는 오류를 각각 검사한다.

**순서를 판별하는 입력.** 점 `(1,0,0)`에 X 방향 0.2 m 모프를 0.5만큼 적용하고 Z축으로 90° 돌리면 `(0,1.1,0)`이다. 순서를 뒤집으면 `(0.1,1,0)`이다. 원안의 평행이동 예는 두 순서가 같은 값을 내므로 이 회전 시험을 함께 둔다.

법선은 모프를 반영한 뒤 혼합 변환의 선형부 역전치로 옮겨 정규화한다. 접선은 선형부로 옮겨 법선에 직교시키고 반사에 따른 방향 부호를 반영한다. 후속 비선형 변위에는 선언한 미분이나 이웃 면을 이용한 재계산이 필요하다. 역행렬이 필요한 곳의 특이 변환과 길이 0인 최종 법선은 거절한다. 각 관절이 가역이어도 혼합 결과가 특이할 수 있다. 경계는 변형 후 위치에서 다시 구하거나, 같은 결과를 포함하는 보수적 경계임을 검증한다.

### glTF를 같은 입력으로 바꾸는 기준

[기존 `loadGltf`](../../../packages/rendering/src/scene/gltf.ts#L177)의 정적 호출과 생략 진단은 유지한다. 동적 입력은 원본 접근자와 노드 관계가 남아 있는 단계에서 분기한다. 검증과 디코딩을 공유하고 렌더링 자료를 조립하기 전에 골격·클립·모프·바인딩을 꺼낸다.

| 원자료 | 첫 지원 제안과 거절 조건 |
| --- | --- |
| [glTF 2.0 스킨과 관절 계층](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#skins) | 노드 순환·공통 루트·접근자 형식, 범위, 길이를 검사한다. `JOINTS_n` → `skin.joints` → 노드 키 → 리그 행 순으로 연결한다. 역바인드는 팔레트 순서이며 생략하면 항등이다. 정규화 정수 가중치는 복호화 전 합 255 또는 65535를 검사한다. 모든 집합을 읽지 못하면 진단하고 중단한다. |
| [모프 타깃](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#morph-targets) | 원시 도형별 타깃 수와 순서, 정점 수·속성 형식을 검사한다. 위치·법선·접선 델타를 지원한다. 초기 계수는 노드, 메시, 전체 0 순으로 찾는다. 지원하지 않는 필수 속성은 손실로 보고한다. |
| [채널과 표본](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#animations) · [보간](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#interpolation-slerp) | 위치 m, 시간 s, 회전 XYZW, 배율, 모프 계수를 보존한다. STEP과 LINEAR를 지원하고 회전에는 최단호 보간을 쓴다. CUBICSPLINE은 접선과 시간 간격을 다루기 전까지 거절한다. |
| [현행 트랙의 시간 조건](../../../packages/engine/src/animation/track.ts#L86) | 외부 키의 초 단위 원본과 채널별 시작 시각을 보존한다. 입력 시각은 비음수·유한·엄격 증가여야 한다. 첫 키 전과 마지막 키 뒤는 끝값을 쓴다. 0초 시작·정수 µs·키 개수 조건을 만족하는 스칼라만 기존 트랙으로 내린다. 다른 경우에는 외부 표본을 직접 읽고, 키를 반올림해 합치지 않는다. |

<a id="modeling"></a>

## 절차적 모델링과 공유하는 경계

모델링은 **어떤 형상과 관절을 어떻게 만들었는지**를 보존한다. 애니메이션은 **그 자료를 이 시각에 어떻게 움직일지**를 선언한다. 둘은 같은 `SkinBinding`과 변형 연산을 호출한다. [모델링 v2의 `ModelingPlan`·`EvaluatedModel`·`ModelArtifact`](references.ko.md#modeling)는 아직 제안 단계다. 먼저 관절 둘, 정점 셋, 요소 키와 영향 목록만 가진 자료로 연결을 시험할 수 있다.

| 경계 | 생산자가 내보낼 것 | 소비자가 보장할 것 |
| --- | --- | --- |
| 원본과 조립 | `modeling.source`의 호출·인수, 부품·배치 경로, 표면 선택과 소켓, 골격 조각을 만드는 매개변수 | 합성한 원본을 보존한다. 마디 길이 하나로 줄기와 관절 간격을 함께 구동해도 한쪽 값을 별도로 복제하지 않는다. |
| 기준 형상 | 평가된 로컬 위치, 정점·코너·면 키, 영향도·모프 속성, 공간, 형상과 위상 버전, 편집 전후의 [요소 대응](references.ko.md#modeling) | 골격·형상과 같은 기준에서 바인딩한다. 정적 바인드 형상을 매 표본의 시작점으로 유지한다. 앞 프레임 결과를 다시 스키닝하지 않는다. |
| 표시와 교환 | 표시 정점 → 원본 정점·코너, 삼각형 → 면, 재질·LOD별 패킹, 변환 손실 | UV·법선 이음새에서 복제된 정점은 같은 위치 영향도를 읽고 코너 속성은 구별한다. 피킹은 실제로 표시한 버전과 삼각형에서 원본으로 돌아간다. |
| 동작 결과 | 시점이 붙은 자세, 부착점, 변형된 위치와 경계, 출처 | 도구와 게임이 필요한 결과만 읽는다. 특정 시각의 형상을 굽는 요청은 원본과 분리한 새 산출물로 남기고 잃는 동작·대응을 보고한다. |

### 마디가 있는 식물의 가중치 만들기

줄기의 생성 레시피가 정점마다 마디 양 끝 관절 키 `j0, j1`과 구간 안의 위치 `u ∈ [0,1]`를 내보낸다고 하자. 두 영향도는 `(j0, 1−u)`와 `(j1, u)`다. `u = 0.25`이면 루트 0.75, 자식 0.25다. 서로 가까워진 다른 가지로 영향이 새지 않는다. 이 값은 [P4의 식물](../procedural-modeling/development.ko.md#p4-고급-형상)과 팔꿈치 보호대에 같은 방식으로 쓸 수 있다.

```ts
const weights = pipe(
  segmentsOf(restGeometry),
  weightByParameter('u'),
  overrideWeights(paintedVertices),
  normalizeWeights(),
)
const binding = bindSkin(restGeometry, skeleton, weights, bindTransforms)
```

`overrideWeights`는 고정한 정점 키의 **영향 목록 전체**를 교체한다. 가중치 생성 단계에서만 정규화를 선택한다. `collection.filter`로 편집 대상을 고르고 정점별 `collection.sum`으로 합을 구한다. `keyBy`는 마지막 중복을 남기므로 먼저 유일성을 검사한다. `zip`은 짧은 배열에서 끝나므로 관절 대응에 쓰지 않는다. [현행 Collection의 동작](../../../packages/engine/src/operation/collection.ts)을 유지한다.

공간에서 영향도를 만드는 경우에는 **기준 형상에서** 관절까지의 거리와 감쇠를 평가한 원점수를 같은 행으로 변환한다. [현행 Field](../../../packages/engine/src/field/scalar.ts)는 XZ 평면의 스칼라 격자다. 지표의 바람 세기에는 재사용할 수 있다. 임의의 3차원 골격 거리, 표면을 따른 거리와 볼륨 확산은 각각 별도 계산과 적용 범위를 요구한다. 첫 식물 사례는 생성한 `u`만으로 성립한다.

### 편집 후 무엇을 유지하는가

| 변경 | 유지하는 것 | 다시 평가하거나 거절하는 것 |
| --- | --- | --- |
| 바람·재생 시각만 변경 | 기준 형상, 가중치, 역바인드, 정점 대응 | 자세와 영향을 받는 변형, 부착점과 경계. 같은 원형을 쓰는 다른 배치의 바람은 독립적이다. |
| 한 마디를 국부 조각 | 범위 밖 위치·속성·키, 살아 있는 키에 고정한 수동 가중치 | 변경한 위치를 읽는 자동 가중치와 이웃 법선, 바인딩의 형상 버전을 갱신한다. 관절 기준도 움직였으면 역바인드를 다시 계산한다. |
| 변 분할·용접·재메시 | 생성 규칙과 명시적인 부모 대응 | 새 점은 지정한 보간 계수로 부모들의 관절별 영향과 같은 공간의 모프 델타를 보간한다. 같은 관절 항을 더한 뒤 정규화한다. 고정 선택이 모호하거나 필수 속성의 대응이 없으면 새 결과 채택을 거절한다. |
| 재질·UV·LOD 변경 | 기준 형상의 관절 키와 편집 출처 | 필요할 때 표시 정점과 코너 대응을 다시 만든다. 단순화로 원래 점이 사라지면 명시한 전이 규칙이 필요하다. 이전 표면과 대응할 수 없으면 모션 이력을 끊는다. |
| 가지 제거·골격 교체 | 별도 원형과 영향을 받지 않은 배치 | 사라진 관절을 참조한 가중치·마스크·소켓·제약 위치를 함께 진단한다. 가장 가까운 관절로 자동 연결하지 않는다. |

첫 구현은 전체 재평가로 위 결과를 보장한다. 부분 갱신은 [모델링의 허용 조건](references.ko.md#modeling)에 따라 동일 입력의 전체 결과와 값·키·진단이 맞을 때만 켠다. 모델링 P4-A·B의 거리장과 표면 추출은 별도 검증을 유지한다. P4-C의 조각 결과가 P4-D의 기준 형상이고 P4-E가 두 피처의 공동 재현 사례다.

<a id="execution"></a>

## 실행과 표시의 수명

[실행의 독립성과 합성](../../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution)에 따라 작성 도구의 한 시각 표본, 게임의 연속 실행, 카메라별 표시를 분리한다. 동일한 선언으로 세 경로를 연결한다.

| 단계 | 읽는 값과 결과 | 수명과 실패 |
| --- | --- | --- |
| 연결 | 문서·정의·입력 스키마·에셋 버전 → 검증된 호출, 값 계획, 관절 순서, 변형 순서, 원본 경로 | 선언과 불변 대응표를 공유한다. 월드, 시계의 현재 값, GPU 핸들은 계획에 포함하지 않는다. |
| 준비 | 같은 확정 시점에서 고정한 시각·구동값·목표·지면·상태 → 후보 자세, 변형, 경계, 명시한 사건·효과 요청 | [Execution의 `Stamp`와 `Ticket`](../../../packages/engine/src/execution/types.ts)을 따른다. 범위·세대·인스턴스별로 상태와 작업 버퍼를 분리한다. |
| 확정 | `prepare`가 만든 후보의 요청 번호·세대·원본 버전과 입력 묶음을 확인한 뒤 `commit` | 늦은 결과·취소·오류는 `discard`한다. 직전 정상 결과와 출처를 유지하고 실패한 요청의 사건을 발행하지 않는다. |
| 표시 | 확정한 자세와 배치, 해당 뷰의 직전 수락본 → 변형된 표면과 모션 | 제출을 거절한 뷰의 이력은 전진하지 않는다. 이미 확정한 게임 사건을 재실행하지 않는다. |

### 공유할 계산과 분리할 상태

- **한 시각 조회.** 편집기는 월드나 장치 없이 입력 묶음과 시각을 주고 자세·정점·경계를 읽는다. 같은 시각과 입력이면 탐색 순서와 무관하게 같은 결과가 나온다. [현재 `compileRig`](../../../packages/engine/src/animation/rig.ts#L197)는 내부 작업 배열을 갖고 `readInto`는 해당 계획이 발급한 버퍼만 받는다. 동시 평가에는 실행별 인스턴스를 쓰거나 작업 공간을 분리한다. 게시한 버퍼는 마지막 소비자가 반납하기 전까지 덮어쓰지 않는다.
- **시간을 소유하는 실행.** [`playhead`와 `marker`](../../guides/presentation/animation.ko.md#재생-위치에-효과-놓기)를 재사용한다. 탐색은 통과 효과를 만들지 않고 개별 트랙의 반복은 마커를 자동 반복하지 않는다. 매 발 디딤 사건에는 반복 구간과 발을 구분하는 생산 규칙이 필요하다. 확정된 사건 하나를 [환경 상호작용의 접촉 키](references.ko.md#contact)로 전달하고 음향과 발자국이 읽는다. 표시 LOD와 뷰 수가 사건 순서를 바꾸지 않는다.
- **입력 선택.** 손잡이와 몸의 변환에는 `same`을 요구한다. 느린 바람은 허용한 최대 나이와 첫 값을 정한 `hold`를 쓴다. 직전 상태가 필요한 감쇠·천은 초기값이 있는 `before`와 고정 간격, 반복 상한을 선언한다. 같은 시점의 순환은 거절한다. 시계가 다르면 시점 대응을 선언하고 자료가 없는 동안 대기하거나 명시한 실패를 반환한다. 서로 다른 생산자의 버전 번호가 같다는 사실만으로 동시성을 추정하지 않는다.
- **저장과 재개.** 확정 경계에서 재생 위치·활성 전이·사건 진행 위치·루트 기준과 상태가 있는 연산의 내부 값을 소유자가 보관한다. [Execution 스냅샷](../../../packages/engine/src/execution/types.ts#L121)에는 실행 진행 상황이 담긴다. 에셋 버전과 소유자 상태도 함께 복원하고 새 세대에서 표시 이력을 비운다. 시각용 천을 끄면 게임 이동과 접지는 같다.
- **공유 조건.** 골격과 기준 버전, 동작·시각·모든 구동값이 같을 때 제약 전 자세를 공유할 수 있다. 경사가 다른 두 인물은 접지부터, 가중치가 다른 두 의상은 변형부터 독립적이다. 필요한 출력에서 거슬러 올라가 소켓 조회에 스킨 계산이 포함되지 않는지 검사한다. 공유 횟수는 실제 실행 기록으로 확인한다.

### 렌더러에 전달하는 것

[원안](proposal.ko.md#L51)의 CPU 참조는 같은 의미의 입력으로 모든 변형을 수행한다. WebGPU는 재사용할 변형 버퍼 생성 또는 정점 단계 계산을, WebGL 2는 정점 텍스처나 균일 자료를 장치 한도에 맞게 선택한다. 한도를 넘으면 같은 CPU 결과를 업로드한다. 지원되는 구현이 없으면 준비를 거부하고 원인을 보인다. 계획 선택과 실제 경로, CPU 시간·업로드량·장치 시간은 별도 기록한다.

[공통 표면](references.ko.md#scene)의 본체·깊이·그림자는 같은 표본의 자세·모프·후속 변형을 사용한다. 그림자를 분할 갱신하면 해당 주기에 고정한 표본을 사용하고 변경 전후 경계를 무효화에 반영한다. 정점 대응, 이전 배치, 이전 후속 변형까지 있어야 모션을 복원할 수 있다. 팔레트만 보관해서 재현할 수 없는 변형은 직전 정점이나 재현 가능한 입력을 보관한다.

| 수락 순서 | 뷰 A가 읽는 현재 / 이전 | 뷰 B가 읽는 현재 / 이전 |
| --- | --- | --- |
| 10을 둘 다 수락 | 10 / 없음 | 10 / 없음 |
| 11은 A만 수락, B는 제출 거절 | 11 / 10 | 이력 10 유지 |
| 12를 둘 다 수락 | 12 / 11 | 12 / 10 |
| 13에 바인딩 교체, 대응 소실 | 13 / 없음 | 13 / 없음 |

[뷰별 이력 규칙](references.ko.md#history)을 따른다. 이력 키에는 뷰와 실행 범위·세대, 인스턴스·세대, 골격·바인딩과 정점 대응 버전을 포함한다. **이전**은 그 뷰가 마지막으로 수락한 표본 하나다. 준비 중인 후보와 장치가 사용 중인 자원에는 별도 수명과 예산을 둔다. 예산을 넘으면 새 준비를 미루거나 거부한다. 뷰가 해제되면 그 참조를 반환한다. 지터를 뺀 현재 UV에서 이전 UV를 뺀다. 첫 표시, 탐색, 카메라 컷이나 대응 소실 시 모션 0과 반응도 1을 함께 기록한다.

<a id="tests"></a>

## 어디까지 되면 이 제안을 구현했다고 볼 수 있는가

첫 통합에서는 두 관절로 자세를 합성하고, 외부 스킨과 절차적 형상에 같은 변형 연산을 적용해 두 렌더링 경로에 연결한다. 캐릭터 교체는 수치로 정의한 두 체형과 손잡이·고정 경사면으로 먼저 검사한다. [Passage 실제 모델 교체](references.ko.md#passage), 전신 리타기팅, 물리 인형, 모션 검색, 고급 자동 가중치와 다른 스키닝 알고리즘은 후속 검토 대상으로 둔다.

| 시험 | 고정 입력과 독립 판정 |
| --- | --- |
| A. 선언 합성 | 같은 조각을 직접 호출·`pipe`·재사용 레시피·JSON·YAML로 전개한다. 호출 목록만 뒤집어도 키별 결과와 참조는 같다. 부모 누락, 중복, 순환, 공간 불일치, 공개하지 않은 출력을 각각 해당 원본 위치에서 거절한다. |
| B. 자세 합성 | 1초에 0→90°인 회전을 0.5초에 읽어 `(1,0,0)`에 적용하면 `(√½,√½,0)`이다. `q`와 `−q`의 중간은 같은 회전이다. 상체 레이어의 켜짐·중단 전후에 하체를 보행 단독과 대조한다. `add(delta(r,p),1,r)`는 `p`와 같다. |
| C. 바인딩·모프 | [원안](proposal.ko.md#L55)의 X 모프 0.2 × 0.5, 자식 Y 이동 2 m, 가중치 0.25·0.75에서 `(1.1,1.5,0)`이다. 팔레트와 참조를 함께 바꿔도 같고 공통 부모 X +10이면 11.1이다. 메시 노드만 옮기면 변화가 없다. 회전 반례로 변형 순서도 검사한다. |
| D. 형상 재사용 | [P4-D·E](../procedural-modeling/development.ko.md#L124)의 자식 Z +90°와 자식 영향 0·½·1에서 `(1,0,0)`, `(0.5,0.5,0)`, `(0,1,0)`이다. 변형 뒤 경계에 모든 정점이 들어간다. 식물을 다른 장면에서 다시 열어 한 마디만 조각하고 이음새 양쪽의 원본 키·위치와 범위 밖 보존을 검사한다. |
| E. 독립 입력과 효과 | 길이 1 m인 뼈 두 개와 3 m 거리 목표는 `clamp`에서 잔차 1 m, `reject`에서 실패다. 두 체형과 두 경사에서 손발 오차를 구한다. 루트 요청 1 m를 충돌이 0.6 m로 제한하면 월드 이동은 0.6 m다. 0·1·2뷰와 저장·복원에서 디딤당 사건 한 번, 승하차당 인계 한 번이다. |
| F. 실패와 격리 | 총합 0·잘못된 합·범위 밖 인덱스·특이 변환·필수 속성 소실·이전 세대의 완료를 주입한다. 실패한 후보가 바꾼 게시 값과 발생시킨 효과는 0건이다. 계획을 공유한 다른 실행의 자세와 다음 입력은 보존된다. |
| G. 표시 | 앞의 10~13번 수락 표, 거절 후 재시도, 탐색을 재현한다. CPU 독립 행렬 계산과 WebGPU·WebGL 2의 실제 정점, 그림자 윤곽, 모션 부호와 무효 표식을 대조한다. 모프만 바뀌거나 카메라만 움직이는 입력을 포함한다. 정적 로더 회귀와 동적 가져오기는 따로 판정한다. |

### 피처 전체의 검증 순서

[개발 모드 기준](../../../rules/development-mode/README.md)에 따라 아래 단계는 피처 전체에 한 번 적용한다. 지금은 설계 제안이며 구현과 실기 결과는 남아 있다.

1. **01 Ultra**에서 기존 API와 최소 glTF, 팔레트 두 순서, 기존 정적 진단, P4 식물의 입력을 고정한다. 재사용할 함수와 새 연결이 필요한 사례를 각각 재현한다.
2. **02 Max**에서 A~G의 입력 자료, 저장 스키마, 출력 계약과 손실 보고, 변형별 지원표, 장치별 버퍼 보유 한도와 비교 오차를 확정한다. [그래픽스의 공통 표면·접지·이력](references.ko.md#scene)과 소유권을 대조한다.
3. **03 Ultra** 한 번에 선언·골격 → 자세·외부 목표 → 바인딩·CPU 참조 → 모델링·가져오기 → 두 백엔드와 뷰별 이력을 연결한다. 경계마다 해당 시험을 실행하고 다음 구현으로 이어 간다. 원안의 승차 보정과 시각용 천을 각각 켜고 꺼 게임 결과를 대조한다. A~G와 기존 회귀가 모두 통과해야 종료한다.
4. **04 Persistent**는 [공통 실기 보호와 중단 조건](references.ko.md#measure)을 우선 적용하고 [캐릭터 원안의 별도 측정 한도](proposal.ko.md#L62)를 지킨다. 같은 장치·해상도·자산·입력에서 API별로 관절 수 2개·64개와 뷰 수 1개·2개의 네 조합을 측정한다. 한 회는 60 Hz에서 240프레임이다. 조합마다 CPU 변형 기준 3회, 개선 후보 최대 2개 각 3회로 제한한다. 정점 최대 오차 0.1 mm, 고정 접지 1 mm 이내, 이력 혼선·그림자 누락 0건을 지킨다. 64관절 2뷰에서 업로드량이 줄고 측정한 프레임 처리 시간 p95의 중앙값이 기준 3회의 p95 최댓값 이하면 채택하고 끝낸다. 한도 소진·결측·장치 중단은 **미완료**로 판정하고 마지막 정상 입력·비용·미달 조건·재개 경로를 남긴다.
5. **05 Ultra**에서 구현과 계산 함수를 공유하지 않는 검산, 저장 전후의 키·재생 상태·접촉 사건, 장치별 정점과 뷰 수락 기록으로 다시 판정한다. 두 API 중 하나라도 검증하지 않았거나 잘못된 입력을 거절하는 시험이 빠지면 미완료로 남긴다.

<a id="evidence"></a>

## 현행 코드로 확인한 범위

다음 블록은 **제안 API 없이 실행한 대조군**이다. 저장소 루트에서 `node --import tsx --input-type=module`의 표준 입력으로 실행할 수 있다. 관절 조각을 자식부터 조립하고 `partial`·`pipe`와 직접 호출을 비교한다. 같은 호출 원본을 JSON·YAML로 왕복하고 정점 한 개에 대한 별도 산술로 P4-D와 모프 순서를 확인한다. 마지막 두 줄은 한 정점의 영향도 합을 기존 Operation으로 구한다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as a from './packages/engine/src/animation/index.ts'
import { defineFeature, library, partial, pipe, seconds } from './packages/engine/src/composition/index.ts'
import { declarationSource, declarationWriter } from './packages/engine/src/authoring.ts'
import { quantity } from './packages/engine/src/units/index.ts'
import { collection, compile, execute, field, inputs } from './packages/engine/src/operation/index.ts'

function get(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const frame = a.space('Plant', 'm')
const root = a.skeleton(frame, a.joint('Root', null))
const stem = a.skeleton(frame, a.joint('Stem', 'Root', a.turn('z', a.drive('bend', 'deg'))))
const body = a.skeleton(stem, root)
const key = (t, x) => a.keyframe(seconds(t), quantity('deg', x))
const bend = end => a.clip(a.channel('bend', a.track('deg', key(0, 0), key(1, end))))
const bind = partial(a.rig, body)
const branch = defineFeature(z.strictObject({ end: z.number() }), ({ end }) => pipe(bend(end), bind))
const defs = library({ 'plant.bend@1': branch })
const program = { version: 1, compose: [{ use: 'plant.bend@1', options: { end: 90 } }] }
for (const format of ['json', 'yaml']) {
  const data = get(declarationSource(get(declarationWriter(format)(program)), format).read())
  const [decl] = get(defs.expandResult(data))
  assert.deepEqual(decl, a.rig(body, bend(90)))
  const plan = get(a.compileRigResult(decl))
  assert.deepEqual(plan.order, ['Root', 'Stem'])
  const out = get(plan.readInto(plan.createBuffer(), 1))
  const [qz, qw] = out.rotations.slice(6, 8)
  assert.ok(Math.abs(qz - Math.SQRT1_2) < 1e-12)
  // 이 시험의 두 관절은 원점에 있고 자식만 Z축으로 회전한다.
  const point = (x, weight) => [x * (1 - 2 * weight * qz * qz), x * 2 * weight * qz * qw]
  const near = ([x, y], u, v) => assert.ok(Math.hypot(x - u, y - v) < 1e-12)
  near(point(1, 0), 1, 0)
  near(point(1, 0.5), 0.5, 0.5)
  near(point(1, 1), 0, 1)
  near(point(1 + 0.2 * 0.5, 1), 0, 1.1)
  const [x, y] = point(1, 1)
  near([x + 0.2 * 0.5, y], 0.1, 1)
}

const schema = { links: z.array(z.strictObject({ joint: z.string(), w: z.number() })) }
const total = collection.sum(inputs(schema).links, field('w'))
const sumPlan = get(compile(total, { inputs: schema }))
const sum = links => get(execute(sumPlan, { inputs: { links } }))
assert.equal(sum([{ joint: 'Root', w: 0.25 }, { joint: 'Stem', w: 0.75 }]), 1)
assert.equal(sum([]), 0)
```

[제안 JSON](#source)의 다섯 호출도 따로 확인했다. 호출 이름과 인수를 그대로 돌려주는 임시 정의를 등록해 JSON·YAML 왕복과 `library.expandResult`를 실행했다. `from` 참조로 의존 목록을 만들어 `executionOrder`에 전달했다. 호출 순서를 뒤집어도 같은 의존 관계를 얻었고 `axis → flex → binding → axis` 순환과 누락된 호출을 각각 거절했다. 이 검사는 입력 형식과 참조 연결까지만 다룬다.

아래 기존 시험 16개 파일은 **115건 통과, 실패·건너뜀 0건**이었다. 별도 대조군은 이 건수에 포함하지 않았다. 위 정점 식은 원점의 Z축 회전만 다루는 외부 계산이다. 새 문서 로더, 범용 자세·형상 연산, 동적 glTF부터 장치 표시까지의 연결과 성능은 이 결과로 검증되지 않았다.

```sh
node --import tsx --test tests/composition-skeleton.test.ts tests/composition-rig.test.ts \
  tests/composition-rig-review.test.ts tests/composition-ik.test.ts \
  tests/composition-ik-matrix.test.ts tests/composition-projection.test.ts \
  tests/composition-constraint-review.test.ts tests/composition-animation.test.ts \
  tests/composition-animation-review.test.ts tests/composition-clip.test.ts \
  tests/composition-blend-tree.test.ts tests/composition-playhead.test.ts \
  tests/composition-playhead-review.test.ts tests/composition-functional.test.ts \
  tests/operation-domains.test.ts packages/rendering/tests/scene-gltf.test.ts
```
