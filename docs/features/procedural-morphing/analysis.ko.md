# Everlight Procedural Morphing · 01 Ultra 전체 시스템 분석

**2026-12-30 · 현행 소스 분석과 반례 검산 완료 · [02 통합 설계](contract.ko.md) 완료 · 다음 단계 [03 Ultra 전체 통합 구현](prompt.ko.md#implementation)**

[기획안](proposal.ko.md) · [기초 검산](baseline.ko.md) · [함수별 판정](#functions) · [PM01~PM12 근거](#evidence) · [재현 명령](#run) · [02로 넘긴 질문](#design)

## 가장 먼저 재사용할 것

**기린과 호스를 같은 식으로 변형할 수 있었다.** 기존 Operation으로 한 번 저장하고 다시 컴파일한 변위 식에 두 작품의 입력만 바꿔 넣었다. 성장 중과 고개를 돌릴 때 기린 목의 60개 경계점을 비교한 최대 위치 차이는 0.000063 mm 이하였다. 호스는 끝의 금속 지름을 유지하면서 출구를 400 mm 옮기고 가운데 단면의 각 반경을 90%로 줄였다. 50→45 mm는 공칭값이다. [02에서 확인한 실제 반경](contract.ko.md#sites)에는 굽힘 보정이 포함된다.

**남은 큰 일은 그 식에 맞는 점과 자세를 연결하는 일이다.** 같은 호스에서 입력 행의 순서만 뒤집으면 검증을 통과하면서 한 점이 400 mm나 잘못 움직였다. 원래 점 키를 유지하고 기존 `geometry.correspond`와 `geometry.transfer`로 연결하자 모든 좌표가 복원됐다. 기린에서는 굵기를 바꾸고 옛 연결면을 일부러 유지했을 때 최대 54.83 mm가 벌어졌다. 정상 경로에서는 두 경계와 털뿌리 오차가 모두 0.001 mm 미만이었다.

01의 권고는 **원본의 어느 점인지, 어느 자세를 읽는지, 바뀐 표면을 누가 따라가는지**를 기존 선언에 어떻게 남길지 먼저 검토하는 것이었다. 별도 실행기 없이 가능한 범위가 넓다. 아직 작품별 입력을 만드는 코드가 따로 있고 완성본의 작성량과 속도는 측정 전이다.

<a id="scope"></a>

## 조사한 작업본과 공개 진입점

저장소 루트의 `main`, HEAD `038106814c13`, Node.js 24.18.0, Prettier 3.10.2를 사용했다. [함수 합성](../../../packages/engine/src/composition/functional.ts), [정규화](../../../packages/engine/src/operation/normal.ts), [모델 스키마](../../../packages/engine/src/modeling/project-schema.ts), [Canvas](../../../packages/editor/src/live/canvas.ts) 등에 다른 미커밋 변경이 있는 작업본이다. 재현 시 같은 커밋에서도 작업본과 CLI 색인 판을 함께 대조한다. 01에서 추가한 실행 파일은 이 폴더의 검산용 예제 다섯 개다. 제품 API와 기린·호스 런타임에는 변경이 없다.

공식 CLI로 시작해 로컬 색인(`dist/core/api.json`, schema 3)과 소스의 실제 호출을 대조했다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'growth animation' --limit 1
node --import tsx packages/cli/src/main.ts describe guide 'tools/live-runtime#giraffe' --json
node --import tsx packages/cli/src/main.ts describe api '@everlight/deformation#morph.blend,@everlight/deformation#deform.stretch,everlight-engine/operation#modifier.deform'
node --import tsx packages/cli/src/main.ts describe example modeling/giraffe --json --read-only |
  node skills/everlight/scripts/brief.mjs --api 'everlight-engine/modeling#bridgeLoops'
```

- 검색 결과 `tools/live-runtime#2`와 [기린 가이드](../../guides/tools/live-runtime.ko.md#giraffe)를 확인했다. `modeling/giraffe@default`의 대표 원본은 [design.ts](../../../examples/procedural-modeling/castella/design.ts)다. 예제 색인에 등록된 검사 목록은 비어 있고 필터로 찾은 `modeling.bridgeLoops` 직접 호출은 0건이다. [표시용 피부 준비](../../../examples/procedural-modeling/castella/groom.ts)와 [목 경계 코드](../../../examples/procedural-modeling/castella/throat.ts)까지 따라가야 실제 연결이 드러난다.
- `deform.stretch`는 `deform.squash`와 같은 함수의 별칭이다. `morph.blend`와 `operation.modifier.deform`은 형식도 적용 시점도 다르다. 아래에서 분리해 검산했다.
- 이 작업본에서 일반 Node의 `import()`는 `everlight-engine/operation`·`geometry`·`modeling` 하위 경로를 로컬 빌드에서 읽었다. `@everlight/deformation`과 `@everlight/rendering/host`는 `ERR_MODULE_NOT_FOUND`였다. 아래 명령은 [저장소 경로 설정](../../../tsconfig.json)과 `tsx`로 실행했다. [변형 패키지](../../../packages/deformation/package.json)의 배포 경로와 깨끗한 소비 환경은 PM12에 남아 있다.

<a id="field"></a>

## 1. 어디까지 같은 코드로 쓸 수 있나

[실행한 식과 두 사례](composition.probe.mjs)에서 아래 여덟 줄이 변화량 전체다. `points`, `width`, `travel`은 `operation.inputs`로 선언했다. 각 점에서 길이 변화의 전달률 `carry`와 굵기의 영향도 `wall`은 각각 0~1이다. `radial`은 움직이는 중심선에서 단면 위 점으로 향하는 벡터다. `travel`과 같은 공간·단위로 준다.

```js
const lift = (p) => operation.vector.scale(travel, operation.lookup(p, 'carry'))
const taper = (p) =>
  operation.vector.scale(
    operation.lookup(p, 'radial'),
    operation.math.multiply(operation.lookup(p, 'wall'), operation.math.subtract(width, 1)),
  )
const add = (a, b) => (p) => operation.vector.add(a(p), b(p))
const field = operation.collection.map(points, add(lift, taper))
```

`add`의 결과도 점별 식을 만드는 함수다. `add(add(lift, taper), correction)`으로 다시 묶을 수 있다. 저장되는 내용은 전개한 Operation 식이다. `lift`와 `taper`라는 작성자의 지역 이름까지 복원되지는 않는다. 이미 변형된 위치를 읽어야 하는 보정은 위처럼 더하지 않고 앞 단계 결과에 순차 적용한다.

| 같은 입력에서 바꾼 것 | 실측 결과 | 해석 |
| --- | --- | --- |
| [Y축 1.5배와 가늘게 만들기의 순서](baseline.ko.md#delta) | 같은 점의 X가 0.85 또는 0.90 | 괄호를 바꾸는 것과 순서를 바꾸는 것을 구별한다. |
| X=1에서 각각 2배와 3배 | 같은 기준의 변위 합 4, 순차 적용 6 | 한 점을 두 번 읽을 때 첫 결과를 다시 읽는지 명시한다. |
| 영역 가중치 0.5와 강도 0.5 | [0.9625, 1.125, 0] | 두 가중치가 곱해진다. 길이 전달률과 굵기 영향도는 서로 정규화하지 않는다. |
| 반 바퀴 비틀기의 절반 | 각도 보간은 반지름 1, 양 끝 형상 혼합은 10⁻¹² 미만 | 최종 변위 저장으로 파라미터 경로를 대체하면 가운데가 무너진다. |

### 모델을 바꿔도 유지되는 부분

1. **호스.** `operation.geometry.tube`로 굽은 중심선의 9개 단면을 생성했다. 처음과 마지막 두 단면은 금속으로 취급했다. 입구는 `(carry, wall) = (0, 0)`, 출구는 `(1, 0)`, 중앙은 `(0.5, 1)`이다. 출구를 X와 Z 두 방향으로 각각 0.4 m 옮기고 단면 분할을 8·16으로 바꿨다. 네 경우 모두 단면 0·1·4·7·8의 개별 점을 독립 계산한 좌표와 비교했다. 최대 거리 오차는 6.94 × 10⁻¹⁸ m였다. 금속은 평행 이동만 하고 중앙은 0.2 m 옮기며 반지름이 90%가 됐다.
2. **기린.** 목 길이 565 mm의 보행 자세에서 `throatCuts(...).base`를 읽었다. 전체 배율은 1, 다리 연장과 전방 이동은 0으로 고정했다. 목 연장량(m)과 굵기 배율을 `(0.418, 1)`, `(0, 0.76)`, `(0.418, 0.76)` 세 쌍으로 바꿨다. 같은 자세의 기존 `growPose`와 비교한 60점의 최대 오차는 5.6초에 6.135 × 10⁻⁸ m, 11.9초에 6.291 × 10⁻⁸ m 이하였다. 이 비교는 위치에 한정했다. [실제 전신 경로의 비교](#giraffe)는 따로 수행했다.
3. **입력 연결.** 호스의 각 점은 반경 0.06 m 안에 중심이 하나뿐인 예제 조건을 이용했다. 기린은 현재 어깨와 머리의 위치를 읽고 기존 성장식의 높이와 곡률을 따라 계산했다. 두 경우 모두 호스트가 점을 순회해 행을 만든다. 일반 곡선의 최근접점, 접힌 호스, 재분할, 역할별 마스크 생성은 해결되지 않았다. **PM06의 새 정점 순회 0개는 미달이다.**

### 점 순서를 뒤집고 다시 복원하기

[호스 검산](composition.probe.mjs)에서 행 순서만 뒤집은 뒤 기존 순서로 변위를 적용하면 네 조건에서 모두 최대 0.4 m의 오류가 났다. 두 번째 실험에서는 형상을 재배열하며 위치와 점 키를 함께 뒤집고 코너 인덱스도 고쳤다. 재배열한 상태에서 같은 식을 실행한 뒤 점 키별 변위를 원본으로 옮겼다.

```js
const map = geometry.correspond(reversed, tube, {})
const restored = geometry.transfer(keyed, map)
```

네 조건 모두 잃은 키가 없고 모든 점의 좌표가 원래 출력과 정확히 일치했다. 입력 키를 하나 빼면 `geometry.missing`이 발생했다. 이 경우 키를 보존하면 기존 연산만으로 충분하다. 키를 잃어버린 뒤의 추측이나 새로운 점의 부모 선택까지 해결한 실험은 아니다.

### 저장과 실행에 남는 비용

같은 식을 JSON으로 저장해 같은 스키마로 다시 컴파일했다. `fuse`·`share`·`fold`를 모두 끈 참조 계획과 두 작품에서 변위 배열이 일치했다. 호스에는 `operation.modifier.deform`까지 연결했다. 완성된 메시를 문서에 넣는 경우와 생성 식을 넣는 경우의 출력 형상이 같았다.

| UTF-8 바이트 | 72점 | 144점 |
| --- | ---: | ---: |
| 공통 변위 식의 `plan.document` | 486 | 486 |
| 완성된 메시와 변위 적용을 포함한 문서 | 61,744 | 128,944 |
| 튜브 생성 식과 변위 적용을 포함한 문서 | 1,009 | 1,010 |
| 별도 입력 `{points, travel, width}`의 JSON | 7,540 | 15,354 |

위 세 행은 각각 다른 문서다. 입력 행을 문서 밖에 두면 식은 짧지만 행 생성과 검증 비용은 여전히 점 수에 따라 늘어난다. 486바이트에는 스키마·호스트 코드·바인딩 데이터가 포함되지 않는다. 식의 크기로 작성량 감소나 처리 시간 개선을 추정할 수 없다.

<a id="execution"></a>

## 2. 선언을 실행하는 세 경로

| 경로 | 작성과 저장 | 실행·재사용 경계 |
| --- | --- | --- |
| [Operation 작성](../../../packages/engine/src/operation/authoring.ts) → [정규화](../../../packages/engine/src/operation/normal.ts) → [계획](../../../packages/engine/src/operation/plan.ts) → [세션](../../../packages/engine/src/operation/session.ts) | [직접 호출·파이프·부분 적용·커링](baseline.ko.md#operation)이 같은 식으로 전개된다. 입력 스키마는 문서와 별도로 다시 공급한다. | 점별 식과 수치, 마스크, 배열 계산에 적합하다. `operation.pipe`에 이미 계산된 JS 객체를 넣으면 즉시 실행된다. 임의의 JS 함수가 전부 저장되지는 않는다. |
| [즉시 형상 계산](../../../packages/deformation/src/index.ts) ↔ [Operation 커널](../../../packages/engine/src/operation/kernel.ts) | `rows.op`에 이름과 인자를 쓰고 `rows.port`에 실행 구현을 연결할 수 있다. | [확장 검산](source.probe.mjs)의 `stretchY`는 한 변이 2인 상자를 높이 3으로 만들었다. 문서만 열면 `operation.failed`, 공급자를 다시 연결하면 복원됐다. 등록만으로 단위·시계·표면의 유효 범위가 생기지는 않는다. |
| [Animation Source](../../../packages/engine/src/animation/source.ts) → [판 관리](../../../packages/engine/src/animation/source-revisions.ts) → 자산 연결 → 출력 선택 | `animation.animationOperation`에 스키마·입력 참조·출력·실행을 정의한다. `animation.compileAnimationSource`는 구현 목록을 받아 연결한다. 기존 하위 그래프와 자산 판을 쓸 수 있다. | 움직이는 자세와 단위가 있는 채널, 단계별 출력에 유리하다. 선언과 공급자의 호환성을 별도로 검증한다. 완성된 렌더 메시를 이 형상으로 바꾸는 비용은 미측정이다. |

[갈대 원본](../character-animation/reed.source.json)과 [공급자](../../../examples/motion/reed.ts)에 기존 스키닝 다음으로 `deform.stretch`를 적용하는 노드 하나를 메모리에서 추가했다. 자산 판 7, 입력 단위 `ratio`, 시계 `growth`를 사용했다. 부착점만 요청하면 `axis → bent → placed` 세 노드, `stem, changed, changed`를 요청하면 여섯 노드를 한 번씩 실행했다. 결과는 `skeleton` 단계였고 두 번째 점은 [0.5, 1, 0.125]였다. 시계를 `preview`로 바꾸면 `inputs.factor`에서 `animation.portMismatch`를 받았다. 입력 0 거절 후 1로 복구하면 원래 줄기를 얻었다. 이 경로는 단계와 의존성을 드러내는 유력한 선택지다. 기린 전체를 이 그래프로 변환하는 비용과 이득은 아직 비교하지 않았다.

### 재사용과 재계산의 차이

[공통 식 검산](composition.probe.mjs)에서 한 계획을 두 세션으로 열었다. 입력이 그대로여도 왼쪽 `refresh()`는 계산 횟수가 1에서 2로 늘고 값이 같은 새 배열을 반환했다. 모드는 `full`, 사유는 `The inputs are snapshots`였다. 굵기 0은 `schema.invalid`로 실패하고 직전 성공 참조를 유지했다. 1을 거쳐 0.9로 되돌리면 원래 수치가 복구됐고 다른 세션의 참조는 그대로였다. 두 세션을 해제했다.

현행 세션은 입력 트리와 스키마를 검사하고 스냅샷 결과를 복제·동결한다. 정규화의 닫힌 조회식 공유, [최적화](../../../packages/engine/src/operation/optimizer.ts), 변화 테이블의 증분 경로는 각각 전제가 다르다. 같은 선언을 재사용해도 대형 메시의 검증·복제나 같은 시각의 재계산이 자동으로 사라진다고 볼 근거가 없다. 04에서 계획 준비, 대응 준비, 표본 계산, 방향과 경계 재구성, 출력 준비를 따로 잴 이유다.

<a id="surface"></a>

## 3. 현재 형상과 타깃이 보장하는 것

[표면 검산](surface.probe.mjs)은 점 4개와 삼각형 2개를 사용한다. 같은 점에 UV가 서로 다른 두 코너가 있고, 원래 평면은 `z = x`다. 출력의 위치만 맞춰서는 드러나지 않는 차이를 확인했다.

| 검사 | 현재 결과 | 다음 설계에 주는 제약 |
| --- | --- | --- |
| [원본 검사](../../../packages/engine/src/geometry/index.ts)와 [타깃 검사](../../../packages/deformation/src/morph.ts) | 키·판·위상·점 키·면 키·코너 키·코너 순서가 달라지면 `animation.geometry`. 공간이나 단계가 다르면 `animation.stage`. `deform.morph`는 타깃이 비어도 `skeleton`에서 거절한다. | 기존 검사를 재사용한다. 이미 자세가 적용된 형상과 바인드 단계의 타깃을 암묵적으로 섞을 수 없다. |
| 같은 원본의 다른 표본 | X가 2·1·0인 세 가지 입력의 `sample`은 1·1·0이다. 첫 입력에서 캡처한 두 배 변위를 더하면 X=4·3·2, 매번 두 배를 다시 계산하면 4·2·0이다. | 표본 카운터는 분기 사이에서 겹친다. 일부러 변위를 재생하는 사용법과 같은 입력에서만 더해야 하는 절차식을 구분해야 한다. |
| [가중치와 선택](../../../packages/engine/src/weights/index.ts) | 격자의 단위·공간·시계·판 불일치는 `weight.field`, 불완전한 점 마스크는 `weight.domain`이다. 반 가중치는 두 코너의 방향 변위에 모두 반영되고 개별 UV는 보존된다. | 점 키로 선택하고 코너 속성으로 확장할 수 있다. 일반 숫자 배열로 바꾼 뒤에는 출처를 복원할 수 없다. |
| 위상과 부착 | `geometry.anchor`/`geometry.follow`는 위상 변경을 거절하고 같은 위상의 판 변경은 허용한다. 생산자가 코너를 순환 재배열하고 위상 판을 그대로 두면 같은 주소가 [0,0,0]에서 [1,0,1]로 이동한다. | 원본에서 위상 변경을 알릴 책임이 있다. `geometry.correspond`는 부모 키와 가중치 합을 검사한다. `geometry.transfer`·`weight.transfer`·`morph.transfer`를 쓰려면 그 관계가 먼저 있어야 한다. |
| 반사와 방향 | `deform.scale`에 [−2,3,1]을 주면 경계는 [−2,0,0]~[0,3,1], 감김과 접선 부호는 −1이다. `morph.delta → morph.target → deform.morph`는 점 위치를 모두 복원해도 두 부호가 +1로 남는다. 표면에서 구한 법선과 저장 법선의 내적은 +1에서 −1로 뒤집힌다. | 반사를 포함한 타깃 추출의 허용 범위를 정해야 한다. 법선의 길이와 직교성 검사만으로는 부족하다. |
| 퇴화 | 축척 0은 `animation.singular`다. 위치만 담은 타깃은 모든 점을 원점에 모은 결과를 반환했다. 그 뒤 `geometry.follow`를 호출하거나 처음부터 `operation.modifier.deform`을 쓰면 `animation.direction`으로 거절됐다. | 실패를 언제 검출하고 어디까지 게시할지 정해야 한다. 최종 표면 소비 직전까지 유효성을 미루면 세션의 마지막 성공값도 달라진다. |

### 이름이 비슷해도 교체할 수 없는 함수

- [선언형 modifier](../../../packages/engine/src/operation/modifier.ts)의 `operation.modifier.taper`는 경계 상자의 높이 구간과 끝 배율을 사용한다. `deform.taper`는 선택한 축 좌표에 기울기를 곱한다. `deform.spline`은 로컬 X와 경로 길이, 운반한 단면 방향을 사용한다. [곡선 평가·접선·재표본화](../../../packages/engine/src/operation/curve.ts)와 [파라미터 표면](../../../packages/engine/src/operation/surface.ts)을 쓸 수 있어도 기존 피부의 점이 움직이는 어느 단면에 속하는지는 별도로 정해야 한다.
- [메시 변환](../../../packages/engine/src/operation/geometry-mesh.ts)은 같은 위치를 한 점으로 모으고 코너를 구별하는 경로가 있다. 같은 좌표만으로 원래 부품 역할이나 UV 경계를 역추론하기 어렵다. [변위 적용](../../../packages/engine/src/operation/modifier-mesh.ts)의 `moved`는 평행 이동일 때 방향을 유지하고 그 밖에는 면에서 방향을 다시 만든다. 기린의 매끈한 피부나 털의 기존 방향과 같다는 보장은 없다.
- [보정값 적용](../../../packages/engine/src/geometry/corrective.ts)은 보정 단계와 중복을 검사한다. [표정](../../../packages/face/src/index.ts)은 바인드 단계의 타깃을 처리하고 [스키닝](../../../packages/skinning/src/index.ts)은 관절 자세를 반영한다. [모델링의 자세 변형](../../../packages/engine/src/modeling/deform-skin.ts)과 [털 배치](../../../packages/strands/src/index.ts)도 별도 소비자다. 이들 경로의 존재로 기린의 `RenderWorld`에 같은 데이터가 이미 연결됐다고 볼 수 없다.

<a id="giraffe"></a>

## 4. 기린은 현재 어디서 자라는가

| 순서 | 실제 호출과 자료 | 유지할 경계 |
| --- | --- | --- |
| 1. 조립 | [기린 선언](../../../examples/procedural-modeling/castella/design.ts) 6단계·기본 입력 4개 → `authoring.readModelProjectSync` → `modeling.compileModelProject` → 계획의 `evaluate` → `modelWorld` | 원본 부품, 치수, 메시와 인스턴스를 구분한다. 기본 목 길이 565 mm는 모델의 치수다. 성체 굵기 0.76은 [성장 함수](../../../examples/procedural-modeling/castella/growth.ts)에 있다. |
| 2. 기준 표면 준비 | [장면](../../../examples/procedural-modeling/castella/studio.ts) → [groom](../../../examples/procedural-modeling/castella/groom.ts) → 몸통·목, [다리](../../../examples/procedural-modeling/castella/limbs.ts), 꼬리, [귀·뿔](../../../examples/procedural-modeling/castella/temples.ts), [주둥이](../../../examples/procedural-modeling/castella/muzzle.ts) → [기준 무늬](../../../examples/procedural-modeling/castella/coat.ts) | `modeling.bridgeLoops`와 `modeling.surfaceSampler` 등을 사용한다. 원래 무늬 좌표와 털이 붙은 삼각형은 안정적으로 남겨야 한다. 조립 중 연결할 양쪽이 있는지 먼저 본다. |
| 3. 시각과 자세 | [growthStudio](../../../examples/procedural-modeling/castella/film.ts)의 `moment(seconds)` → [보행과 눈·귀·꼬리](../../../examples/procedural-modeling/castella/walk.ts) → [지지 상태](../../../examples/procedural-modeling/castella/stride.ts) | 나이는 `clamp((travel − 1.35) / 8.15, 0, 1)`이다. 다리 0~0.78, 목 길이 0.14~1, 굵기 0.08~0.95, 얼굴 0.17~1의 서로 다른 구간을 쓴다. 12초 연출과 엔진의 시간 입력을 구분한다. |
| 4. 체형과 표정 | `growPose`가 **성장 직전 같은 보행 자세**에서 어깨와 머리 기준점을 구한다. `stretch`가 피부·잔털·갈기를, `growHead`와 [matureFace](../../../examples/procedural-modeling/castella/portrait.ts)가 머리 인스턴스와 얼굴을 처리한다. | 다리와 목의 상승량은 같은 높이에서 합산한다. 접선에는 위치 변화의 미분 행렬, 법선에는 그 역전치를 적용한다. `footprints`는 지지 구간 중앙의 발자국을 쓰고 공중에서만 다음 발자국으로 잇는다. 머리 이동과 피부 변위를 두 번 적용하지 않는다. |
| 5. 표시 | 주둥이 재질 입력과 [장면 배치](../../../examples/procedural-modeling/castella/savanna.ts)를 적용한 뒤 [Studio](../../../examples/procedural-modeling/studio.ts)의 `present`가 [bindThroat](../../../examples/procedural-modeling/castella/throat.ts)로 준비한 연결면과 털을 갱신한다. | 목과 머리가 서로 다른 인스턴스다. 두 경계를 같은 공간에서 같은 자세로 읽어야 한다. 목 윗부분을 기준 자세에서 한 번만 붙이면 고개를 돌릴 때 어긋날 수 있다. |

[기린 검산](giraffe.probe.mjs)은 원본을 다시 열고 기준 표면과 자세를 만든 뒤 성장과 최종 목 연결을 직접 실행했다. 배경 배치, 카메라, 조명, 셰이더와 브라우저 캐시는 제외했다. 목 길이 565 mm에서 **같은 보행 자세를 고정하고** 굵기를 1로 되돌리는 경우와 연장량을 0.1 m 줄이는 경우를 각각 비교했다.

| 측정 | 5.6초 · 성장과 보행 | 11.9초 · 고개를 돌린 성체 |
| --- | ---: | ---: |
| 지지 발 | 앞 양쪽·왼쪽 뒤 | 네 발 |
| 굵기 입력 / 폭을 1로 둔 경우 대비 지름 | 0.87732197 / 0.87731761 | 0.76000000 / 0.75999935 |
| 연장량을 줄였을 때 머리 기준점 하강 | 147.365 mm | 189.000 mm |
| 몸통 쪽 / 머리 쪽 경계의 최대 간격 | 0.120 / 0.129 µm | 0.126 / 0.242 µm |
| 목 연결면의 털뿌리 1,250개 최대 오차 | 0.179 µm | 0.302 µm |
| 잘못된 대조군 A · 굵기 변경 전 연결면 유지 | 21.759 mm | 54.830 mm |
| 잘못된 대조군 B · 1/60초 전 연결면 사용 | 14.817 mm | 약 0.00024 mm |

굵기만 바꾸면 머리 인스턴스와 머리 정점이 같았다. 연장량만 바꾸면 네 발굽의 인스턴스와 위치 배열이 같았다. 털은 원래의 삼각형·무게중심 좌표로 뿌리 위치를 다시 구하고 안쪽으로 심은 깊이 `0.35 mm × stature`까지 반영했다. 같은 입력을 재실행한 네 메시의 위치도 일치했다.

**두 대조군은 의도적으로 서로 다른 입력을 섞은 결과다.** 특히 마지막 자세만 보면 한 프레임 늦는 오류를 놓친다. 기존 움직임이 큰 5.6초와 같은 시각의 굵기 변경을 모두 남길 이유다. 몸 전체의 털과 모든 움직임을 이 두 표본만으로 판단하지 않는다.

<a id="live"></a>

## 5. 편집이 실제 화면에 도달하는 경로

[Live 편집 명령](../../../scripts/live-editor.mjs) → [호스트](../../../scripts/live-host.mjs) → [Live 모델 문서](../../../packages/editor/src/live/documents.ts) → [Progressive Composition](../../../packages/engine/src/live/progress.ts)과 [조립 바인딩](../../../packages/engine/src/modeling/assembly-binding.ts) → [표시 판 비교](../../../packages/editor/src/live/client.ts) → [로컬 모델 투영](../../../packages/editor/src/live/projection.ts) → [Canvas](../../../packages/editor/src/live/canvas.ts).

[문서 검산](live.probe.mjs)은 이 중 모델 소유자와 투영을 같은 프로세스에서 연결했다. 네트워크, 디스크 저장, 브라우저를 거치지 않고 저장한 원본 문자열로 새 소유자를 열었다.

| 구분 | 원본의 `neckLength` | 메모리 사본에 추가한 `widthPct` |
| --- | --- | --- |
| 편집 → 취소 → 재적용 | 565 → 665 → 565 → 665 mm | 76 → 100 → 76 → 100 |
| 편집 전 오류 입력 | 미등록 `neckWidth: 0.76`은 `model.argument` | `widthPct: 0.76`은 `schema.invalid` |
| 부품별 `inspect`에서 해당 필드를 찾은 수 | 18 | 0 |
| 각 조작에서 보고한 `rebuilt` | 8, 8, 8 | 0, 0, 0 |
| 원본 문자열로 다시 연 값 / 새 문서 판 | 665 / 0 | 100 / 0 |

실패는 관찰 상태를 바꾸지 않았다. 성공마다 문서 판과 입력 판이 하나씩 증가했고 취소하면 원래 내용 요약값이 복원됐다. 굵기 사본은 모델 객체가 바뀌어도 첫 번째 메시를 재사용했다. **문서의 값만 복원됐다. 현행 기린 성장식은 이 입력을 읽지 않는다.**

- [모델 입력 스키마](../../../packages/engine/src/modeling/project-schema.ts)는 `type: 'number'`에도 제어 범위·간격·저장값에 정수를 요구한다. [프로젝트 평가](../../../packages/engine/src/modeling/project-plan.ts)에서 치수와 의존 부품을 추적한다. 정수 백분율을 경계에서 `0.01`배로 환산하는 안과 별도 실수 채널을 쓰는 안을 [02에서 비교해 정수 입력을 채택했다](contract.ko.md#live). 76과 0.76을 두 곳에서 따로 수정하면 편집 원본이 둘이 된다.
- `sameDisplay`는 작성자·대상·세대·입력 판·문서 판·미리보기 식별자를 비교한다. [Studio](../../../examples/procedural-modeling/studio.ts)는 모델 참조가 바뀌면 자세와 표시 함수를 다시 준비한다. [성장 샘플러](../../../examples/procedural-modeling/castella/film.ts)는 한 함수 안에서 같은 초의 결과를 재사용한다. 기존 모델 교체 경로와 별도로 값을 주입한다면 같은 시각에도 대응과 결과의 의존성을 갱신해야 한다.
- [에디터](../../../packages/editor/src/main.tsx)와 [Live 작업 화면](../../../packages/editor/src/live/workspace.tsx)의 현재 부품 필드에서 최종 피부의 점을 만든 성장식까지 추적하는 경로는 미확인이다. 기존 미리보기와 별도 편집 이력을 보존하고, 카메라와 재생은 이력에서 제외하는 조건은 [기존 계약](../progressive-composition/contract.ko.md)을 따른다.
- [브라우저 회귀](../../../tests/live-runtime/castella-growth.mjs)는 목 길이와 재생을 다룬다. `data-pose`는 카메라 위치와 회전만 담는다. 같은 카메라에서 목 지름·연결면의 실제 값과 원본 판을 따로 비교해야 한다. 독립 `film()`도 기본 `castellaProject()`를 다시 연다. 편집한 문서가 독립 재생에 전달되는지 별도 검증이 필요하다.

### 표시와 변형 계산의 경계

기린은 CPU에서 `RenderWorld`의 메시와 인스턴스를 준비해 그린다. [캐릭터 표시](../../../packages/rendering/src/integration/character-view.ts), [정점 변형 조건](../../../packages/rendering/src/scene/deformation.ts), [인덱스 기반 처리](../../../packages/rendering/src/scene/indexed-deformation.ts)에는 지원 형식과 한도가 있다. 정점 경로의 조건에는 최대 512개 팔레트 행렬·위치 모프 4개·점당 영향 4개가 포함된다. 임의의 점별 선언, 방향 보정, 목 연결을 GPU가 계산했다는 증거는 없다. 실기에서는 같은 입력의 화면·표시 버퍼·계산 위치를 각각 기록한다. [관람과 편집](development.ko.md#view)은 전체 화면과 외부 대화로 분리한다.

<a id="functions"></a>

## 6. 후보 함수별 판정

[기획의 함수 후보](proposal.ko.md#functions)에 대한 01의 분류다. ‘기존 호출’은 이미 쓸 수 있는 기능, ‘공개 합성’은 사용자가 공개 함수만으로 작성할 수 있는 식, ‘편의 함수’는 반복을 줄이기 위한 후보, ‘추가 의미’는 현재 입력만으로 결정할 수 없는 관계, ‘보류’는 범용화의 근거가 더 필요한 경우를 뜻한다. 왼쪽 이름은 모두 제안 표기다.

| 후보 | 우선 분류 | 근거와 남는 일 |
| --- | --- | --- |
| `morph.sequence` | 기존 호출 | `operation.pipe`와 부분 적용, 커링을 쓴다. 저장 후 조합 원본 추적은 [정규화](#execution)에서 살핀다. |
| `morph.add` | 공개 합성 | 같은 입력을 받은 두 점별 함수의 결과에 `operation.vector.add`를 적용한다. 타깃은 `morph.blend`가 있다. 분기 간 같은 기준 확인은 [별도 문제](#surface)다. |
| `morph.mix` | 공개 합성 | 변위는 `operation.vector.lerp`, 호환되는 타깃 둘은 `morph.interpolate`를 쓴다. 각도 보간은 입력 쪽에 둔다. |
| `morph.strength` | 기존 호출 | `operation.vector.scale` 또는 타깃 계수로 표현한다. 한 강도를 위치와 방향에 어떻게 적용하는지 구분한다. |
| `morph.within` | 편의 함수 | `mask.fromSelection`, `mask.feather`, `weight.fromField`, `morph.mask`를 엮을 수 있다. 역할별 선택과 점 키 연결이 선행돼야 한다. |
| `mask.part` | 추가 의미 | 합쳐진 피부·재질 경계의 원본 부품과 점·코너 관계가 필요하다. [같은 길이의 뒤집힌 행](#field)을 검출할 수 있어야 한다. |
| `deform.extend` | 공개 합성 | 이동량과 전달률의 곱이다. 금속 출구나 머리를 통째로 따라가게 할 때 그 크기는 바뀌지 않는다. |
| `deform.profile` | 공개 합성 | 단면 벡터에 `wall × (width − 1)`을 곱한다. 곡선 위치, 방향, 미분값 준비는 이 식 밖이다. |
| `morph.along` | 추가 의미 | 곡선과 피부 사이의 대응, 움직이는 표본에서 단면을 다시 읽는 기준이 필요하다. 가까운 다른 구간으로 잘못 넘어갈 수 있다. |
| `morph.offset` | 편의 함수 | `operation.collection.map`과 `operation.modifier.deform`을 묶으면 위치는 계산된다. 매끈한 방향·부호·출처 보존까지 보장하는 함수로 볼 근거는 부족하다. |
| `morph.continuity` | 추가 의미 | 기존 `modeling.bridgeLoops`와 `geometry.follow`를 활용한다. 양 끝이 언제 존재하며 어느 표본에서 마지막으로 연결되는지가 필요하다. |
| `morph.preserveContact` | 보류 | 지지 구간과 지면·목표 위치는 [보행](../../../packages/locomotion/src/index.ts)과 작품이 제공한다. 현재 발자국 보정을 범용 접촉 해결기로 확대할 근거가 없다. |
| `morph.capture` | 편의 함수 | `morph.delta`와 `morph.target`으로 지정한 표본의 채널을 추출한다. 반사·방향 부호나 비선형 중간 경로까지 자동 복원하는 기능은 보류한다. |

<a id="evidence"></a>

## 7. PM01~PM12별 근거와 빈 곳

[인수 기준 원문](development.ko.md#acceptance)의 번호를 그대로 쓴다. 아래는 현행 엔진과 작은 실험의 결과다. 03 통합본의 합격 판정은 별도다. 명령 기호는 [재현 절차](#run)와 연결된다.

| ID | 원자료와 명령 | 이번에 확인한 결과 | 남은 검증 |
| --- | --- | --- | --- |
| PM01 | [삼각형](baseline.ko.md#delta) B, [함수 합성](../../../tests/operation.test.ts) T3 | 순서 변경과 같은 입력의 합산을 구별한다. | 중첩한 표면 연산 묶음의 방향·출처까지 비교 |
| PM02 | [변위와 비틀기](baseline.ko.md#delta) B, [표면](surface.probe.mjs) S | 중간 반지름과 표본 재생의 차이를 검출했다. | 캡처 가능 채널, 부호 변경 거절·지원 경계 |
| PM03 | [선언 왕복](baseline.ko.md#operation) B, [공급자](source.probe.mjs) A, T3 | 네 가지 작성법, JSON 재컴파일, 공급자 누락·시계 오류를 확인했다. | 최종 표면에서 원래 작성 위치로 역추적, 버전 호환성 |
| PM04 | [호스](composition.probe.mjs) C, S, A | 원본·키·단계·필드 오류는 거절한다. 잘못된 배열 순서는 점 키로 복원했다. | 분기 번호 충돌·키 유실·재분할·잘못된 혼합 진단 |
| PM05 | [표면 검산](surface.probe.mjs) S, T1·T2 | UV 경계, 반사 부호 소실, 퇴화 검출 시점 차이를 확인했다. | 접힘·반사 정책과 최종 방향·경계·표시 품질 |
| PM06 | [호스와 기린](composition.probe.mjs) C | 두 축과 두 해상도의 지정 단면이 허용치 안이다. 새 점 순회가 남는다. | 공통 대응 준비로 작품의 정점 순회 제거, 굴곡·재분할 |
| PM07 | [성장](../../../tests/progressive-castella-growth.test.ts)·[목](../../../tests/progressive-castella-neck.test.ts) T1, C·G | 역방향 탐색, 굵기와 머리 독립성, 성체 189 mm 하강과 발굽 불변을 확인했다. | 같은 선언으로 전신과 얼굴을 바꿔 현행과 비교 |
| PM08 | [이음새](../../../tests/progressive-castella-throat.test.ts) T1, [기린](giraffe.probe.mjs) G | 기존 목 길이별 회귀와 두 시점의 털·연결면, 오래된 표면 대조군을 검사했다. | 새 경로의 전신과 근접 화면, 부분 조립과 모든 연결 부위 |
| PM09 | [성장과 지지](../../../tests/progressive-castella-growth.test.ts) T1, G | 0~12초 121표본에서 기존 접지 오차 <10⁻⁶ m, 최소 두 발 지지, 끝 네 발 고정이다. | 새 경로와 편집 전후에 같은 121표본 및 감속 경계 재검사 |
| PM10 | [세션](composition.probe.mjs) C, T3 | 두 입력에서 실패 후 복귀와 다른 실행의 격리를 확인했다. 같은 값도 재계산했다. | 실제 0.76→0→1→0.76, 관찰자·해제, 같은 시각 화면, 컴파일 횟수 |
| PM11 | [문서](live.probe.mjs) L, [점진적 조립](../../../tests/live-runtime/progressive.test.ts) T1, V | 길이 이력과 굵기 사본의 문자열 복원이 됐다. 굵기와 성장식 연결은 없다. | 미리보기 중 독립 편집, 실제 저장·재개방, 같은 시각의 화면 복원 |
| PM12 | [CLI](#scope), [표시 통합](../../../packages/rendering/src/integration/character-view.ts) T2, V | 소스 경로와 기록용 장치 회귀를 확인했다. 로컬 별도 패키지 해석과 그래픽 실기는 미확인이다. | 깨끗한 설치·공개 타입, 에디터와 독립 재생 일치, WebGPU·WebGL 2 실기와 첫 관람 |

<a id="run"></a>

### 재현 절차

B는 [현행 검산](baseline.ko.md)의 셸 블록 네 개다. 삼각형, 선언 왕복, 작성량, 회귀 33개를 재실행했다. 아래 C·S·A·G·L은 각각 독립 검산이다. 실패해야 하는 경우에는 오류 또는 어긋난 값이 나오는 것까지 검사한다.

```sh
node --import tsx docs/features/procedural-morphing/composition.probe.mjs
node --import tsx docs/features/procedural-morphing/surface.probe.mjs
node --import tsx docs/features/procedural-morphing/source.probe.mjs
node --import tsx docs/features/procedural-morphing/giraffe.probe.mjs
node --import tsx docs/features/procedural-morphing/live.probe.mjs
```

T1·T2·T3은 다음 세 명령이다. 각각 128·50·13개로 **합계 191개 통과**다. B의 33개는 T1에 포함되며 검산 스크립트도 합계에서 제외했다. 셸의 중괄호 확장은 Bash 또는 Zsh 기준이다.

```sh
node --import tsx --test --test-concurrency=2 tests/operation-{curve,geometry,geometry-quality,math-model,modifier}.test.ts \
  tests/motion-{shape,advanced-shape,source-revisions,appearance}.test.ts \
  tests/progressive-castella*.test.ts tests/live-runtime/progressive*.test.ts
node --import tsx --test --test-concurrency=2 tests/modeling-deform-{skin,sculpt}.test.ts \
  packages/rendering/tests/{character-geometry,character-retention,character-shadow-history,indexed-deformation}.test.ts
node --import tsx --test --test-concurrency=2 tests/motion-source.test.ts tests/operation.test.ts
```

V는 [기존 브라우저 성장 시험](../../../tests/live-runtime/castella-growth.mjs)이다. 두 명령 모두 다른 작업이 [GPU 실행 잠금](../../../packages/rendering/tools/gpu-guard.ts)을 보유하고 있어 실기 시작 전에 중단됐다. 잠금이 해제된 환경에서 차례로 재실행한다. 실기와 새 관람자 검증은 미실행이다.

```sh
node --import tsx tests/live-runtime/castella-growth.mjs webgpu
node --import tsx tests/live-runtime/castella-growth.mjs webgl2
```

<a id="design"></a>

## 8. 02 Max로 넘긴 결정 질문

[작성량 기준](baseline.ko.md#cost)은 성장 265행, 얼굴 130행, 목 연결 192행으로 587행·21,475바이트다. 440행이라는 [04 작성량 목표](development.ko.md#measure)까지는 순감 147행이 필요하다. 공통 식 밖으로 옮긴 점 대응·자산 준비·마스크·방향 보정·이력 연결 등 기린 전용 코드와 데이터는 경로에 관계없이 함께 센다. 공통 엔진, 호스, 시험의 증가분은 따로 공개한다.

같은 포매터와 제외 규칙으로 각 최상위 함수의 선언부터 닫는 중괄호까지 세었다. **몸통과 목의 `stretch` 109행을 전부 덜어내도 목표까지 38행이 더 필요하다.** 다음 세 곳에는 같은 종류의 계산과 작품별 규칙이 함께 들어 있다. 각 함수 전체를 중복 코드로 집계할 수 없다.

| 함수 | 현재 행 | 공통으로 검토할 부분 | 작품이 정하는 부분 |
| --- | ---: | --- | --- |
| [stretch](../../../examples/procedural-modeling/castella/growth.ts) | 109 | 정점과 방향 순회, 좌표 변환, 해석적으로 구한 미분을 접선과 법선에 적용 | 어깨와 머리 사이의 곡률, 접지 범위와 성장 비율 |
| [matureFace](../../../examples/procedural-modeling/castella/portrait.ts) | 57 | 정점과 방향 순회, 수치 미분으로 얻은 행렬과 여인수로 방향 갱신 | 눈매·주둥이·뿔의 조형과 귀의 움직임 |
| [bindThroat](../../../examples/procedural-modeling/castella/throat.ts) | 97 | 경계 주소·삼각형 준비, 두 인스턴스의 좌표 변환, 보간과 부착 갱신 | 이어 붙일 두 경계와 접선의 길이, 피부와 털의 모양 |

두 자세에서 성장 전후 위치·법선·접선 중 **배열 참조가 바뀐 출력**은 각각 6,252,920바이트, 연결면 추가 단계는 185,600바이트였다. 같은 입력으로 강제로 다시 계산하면 직전 출력과 참조가 달라진 배열은 총 6,438,520바이트였다. 실제 할당량·전송량·프레임 시간은 이 값으로 알 수 없다. `film.ts`의 같은 시각 재사용을 우회한 검사이므로 재생 중 매 프레임 같은 비용이 든다고 볼 수도 없다.

| 결정 질문 | 먼저 비교할 방법 | 채택을 가를 검증 |
| --- | --- | --- |
| 작성한 함수의 어디까지 저장하는가 | Operation의 전개식과 원본 위치를 보존하고, 시계·자산·단계 연결에 기존 Animation Source를 쓸 경우의 비용을 비교한다. | 같은 조합을 직접 호출·부분 적용·파이프·JSON 재실행으로 비교하고 공급자 누락을 작성 위치에서 찾는다. |
| 어떤 기준에서 더하고 어떤 경우에 재생하는가 | 같은 입력에서 분기한 식은 입력 관계로 묶고, 저장 변위를 다시 쓰는 의도는 타깃에 남기는 안부터 검토한다. | X=4·6, [4,3,2]와 [4,2,0], 각도 절반에서 반지름 1을 각각 보존한다. |
| 어떤 정보가 모델에 고정되고 무엇이 움직이는가 | 원본 키·부모 대응·단면 주소는 준비 단계에서, 어깨·머리와 실제 반경은 해당 자세에서 얻는 방법을 비교한다. | 행 반전, 같은 위치의 다른 부품, 해상도 변경, 휘는 호스에서 잘못된 연결을 검출한다. |
| 방향·접촉·피부 연결은 누가 마무리하는가 | 점 변위와 표면 전체의 방향·연결 처리를 구별한다. 지지 시각은 보행에서 받고 표면 갱신은 각 부위의 최종 자세를 사용한다. | 반사 부호·특이 변환, 121표본 접지, 두 경계와 털뿌리, 5.6초 지연 대조군을 검사한다. |
| 한 곳에서 편집한 굵기를 어디서 읽는가 | 모델의 정수 제어값을 배율로 변환하거나 판이 있는 실수 입력으로 연결한다. 모델·미리보기·자세·시각별 무효화 범위를 비교한다. | 굵기만 바꾼 같은 시각에서 원본·화면·취소·저장·독립 재생이 같은 값을 보인다. 카메라 변화는 증거에서 제외한다. |
| 새 원시 연산이 필요한가 | 작성 함수로 전개하는 방법과 기존 포트에 연결하는 방법을 먼저 비교한다. 그 뒤 남는 반례만 [헌법 5.1](../../../rules/constitution/README.md)에 대조한다. | 두 작품의 전체 작성량, 계획 재사용, 검증·복제·표시 비용과 품질을 [동일 조건](development.ko.md#measure)에서 비교한다. |

[02 결정](contract.ko.md#decision)에서 공개 함수와 패키지, [식과 연결의 저장](contract.ko.md#source), [대응과 같은 표본의 조건](contract.ko.md#runtime), [편집 이력](contract.ko.md#live)을 정했다. 수치와 한도는 [개발 계획](development.ko.md#measure)을 따른다.
