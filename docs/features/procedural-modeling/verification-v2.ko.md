# 절차적 모델링 v2 · 설계 검증과 재현

[02 Max 제안서](proposal-v2.ko.md) · [장갑판 원본](armor.source.json) · [재현 코드](proposal-v2.probe.mts) · [01 Ultra 분석](analysis.ko.md)

**2026-12-26 · 엔진 `f3e3d7e7` · Node.js 22.16.0.** 이번 검증은 두 가지를 확인한다. 제안한 호출을 현행 라이브러리로 저장하고 합성할 수 있는지, 형상 연산을 구현했을 때 정답을 어떻게 독립적으로 판정할지다.

[예시 전용 등록부](proposal-v2.probe.mts#L38-L84)는 여덟 호출에 쓸 입력 스키마와 데이터로 된 결과를 제공한다. 이 코드에서 실제 엔진은 원본 읽기·쓰기, 호출 전개, 상자 컴파일·배치, 조건 계산과 단위·연결 검사를 실행한다. 호출 사이의 연결은 그 장갑판에 맞춰 시험 코드가 확인한다. 모따기·테두리·돌출은 별도로 만든 기준 형상과 비교할 **향후 구현 대상**이다.

## 직접 재현한 결과

| 시험 | 입력과 관찰 | 설계에 반영한 결정 |
| --- | --- | --- |
| [원본 왕복](proposal-v2.probe.mts#L139-L163) | 호출 순서를 뒤집으면 `plate.width` 위치가 0번에서 7번으로 바뀌었다. JSON·YAML에서 모두 8을 찾아 10으로 바꿨다. 기존 8 m 계획은 그대로였고 새 원형 하나를 두 배치가 공유했다. | 호출 ID로 수정하고 현재 파일의 위치를 다시 구한다. |
| [등록과 중복](proposal-v2.probe.mts#L164-L188) | 미등록 `shape.box@2`와 `options` 바깥의 `id`는 라이브러리가 거절했다. 배치 ID가 중복된 두 호출은 모두 전개됐다. | 개별 호출 검사가 끝나면 문서 전체의 ID와 참조를 검사한다. |
| [호출 간 제약](proposal-v2.probe.mts#L189-L201) | `border.input`을 오른쪽으로 변경, `inner` 대신 `rim` 지정, 안쪽 거리 2.8 m 지정 모두 각 호출의 스키마를 통과했다. 예시의 인수 검사는 세 경우를 구분했다. | 소유 형상, 어떤 출력을 요구했는지, 실제 치수에서 연산이 가능한지를 구별한다. |
| [고정한 선택](proposal-v2.probe.mts#L202-L219) | 시험용 행을 `collection.filter`에 넘겼다. 기대한 한 면, 빈 선택, 두 후보, 다른 한 면의 네 경우를 구별했다. | 후보 수가 1일 때 고정 키도 검사한다. |
| [기하 기준값](proposal-v2.probe.mts#L221-L300) | 별도 기준 메시에서 모든 삼각형 변의 반대 방향 짝을 검사했다. 두 메시의 부호 있는 부피가 닫힌 식으로 계산한 값과 각각 0.0001 m³ 이내에서 일치했다. | 범위·연결·부피를 함께 검사한다. |
| [실시간 입력](proposal-v2.probe.mts#L302-L317) | `checkConnection`은 로컬 8~10 m 출력을 같은 주기의 로컬 1~12 m 입력에 연결했다. cm, 범위 초과, 월드 공간, 다른 주기는 각각 거절했다. `convert`로 1,000 cm를 10 m로 변환했다. | 공통 검사를 유지하고 명시한 변환 뒤의 계약을 다시 확인한다. |
| [선택 집합과 중복](proposal-v2.probe.mts#L319-L352) | 면 키 `[top, side, top]`에서 `keyBy`는 마지막 `top`만 남겼다. 교집합은 공통 키를 한 번씩 반환했지만, 원래 목록에서 `side`를 빼면 `top` 두 개가 남았다. 빈 목록의 `every`도 참이었다. | 키의 유일성과 대상 수를 먼저 확인한다. |
| [선택 수와 넓이](proposal-v2.probe.mts#L354) | 두 시험 행의 위쪽 방향 판정을 한 번에 맞바꿨다. 증분 집계로 선택 수는 1을 유지했고 넓이는 60에서 24로 바뀌었다. 누적 `scanned`는 2에서 4가 됐다. 결과는 전체 재계산과 일치했다. | 같은 표에서 지원되는 집계를 함께 계산한다. 표와 별도 입력을 섞은 상황은 따로 검증한다. |

### 호출을 펼친 뒤 검사할 것

[현행 전개 콜백](../../../packages/engine/src/composition/library.ts#L186-L221)에서 중복을 발견해 예외를 던지면 최상위 오류는 `feature.expand`, 위치는 `compose[2].options`였다. 콜백은 원본 위치만 기록하도록 두고, 이름을 색인할 때 두 호출의 실제 위치를 함께 보고한다. 아래 코드와 경로는 **모델링 검토기에 요구할 판정 예시**다.

| 입력 | 기대 결과 |
| --- | --- |
| `port`의 ID도 `starboard`로 설정 | `model.duplicateId`. 양쪽 `options.id` 경로를 모두 제시한다. |
| `trim.input`을 `lift`로 변경 | `model.cycle`. `trim → lift → border → trim` 의존 경로를 제시한다. |
| `border.input`만 `starboard`로 변경 | `model.selectionOwner`. 오른쪽 형상과 왼쪽 `trim`의 선택을 섞은 참조를 지적한다. |
| `lift.faces`가 `roof.faces`를 참조 | `model.selectionOwner`. `border`가 만든 형상에 그 이전의 선택을 재사용할 수 없다. |
| `lift.faces`가 `border.rim`을 참조 | 테두리 네 면은 같은 형상의 정상 출력이다. 일반적인 집합 편집이라면 허용할 수 있다. 이 장갑판은 안쪽 면만 올려야 하므로 **제작 요구사항 검사**에서 실패한다. |
| `border.distance`가 2.8 m | `model.collapsedFace`. 남은 깊이 5.6 m에서 양쪽으로 2.8 m씩 줄이면 0이다. `program.compose[5].options.distance`를 가리킨다. |
| 기존 `disc`의 안쪽·바깥 반지름이 1 m | [기존 의미 검사](authoring.ko.md)의 `model.radius`와 원본 숫자를 SDK·CLI·에디터가 함께 보고한다. |
| 개방된 평면 또는 넓이가 0인 삼각형 | 평면은 표면 용도에서 허용하고 닫힌 입체 검사에서는 거부한다. 퇴화 삼각형은 두 용도에서 거부한다. |

### 같은 면의 판정

다음은 폭을 수정하기 전후에 남겨야 하는 대응이다. 실행 중의 선택은 매번 새로 만든다. 아래 표의 이름은 [제안서의 구조화된 키](proposal-v2.ko.md#식별자와-수명)를 줄여 쓴 것이다.

| 대상 | 폭 8 m | 폭 10 m | 판정 |
| --- | --- | --- | --- |
| `port / plate.+Y` | `trim` 뒤 7.6 × 5.6 m | `trim` 뒤 9.6 × 5.6 m | 같은 윗면의 남은 영역이다. `border`가 소비한다. |
| `port / border.inner(plate.+Y)` | 7.2 × 5.2 m | 9.2 × 5.2 m | 같은 생성 호출에서 나온 자식이다. `lift`가 소비한다. |
| `port / lift.cap(border.inner(plate.+Y))` | Y = 2.5 m | Y = 2.5 m | 돌출한 윗면은 같은 부모와 출력으로 찾는다. |
| `starboard / plate.+Y` | 8 × 6 m | 10 × 6 m | 원형과 같은 면이다. `trim`·`border`·`lift` 이력은 없다. |

`roof` 후보가 사라지면 `missing`, 둘 이상이면 `ambiguous`, 한 개지만 키가 바뀌면 `retargeted`로 진단한다. 이전에 명시적으로 고른 부품과 다른 배치의 동일 로컬 키는 일치하지 않는다. 자동 복구는 하지 않는다. 새로 고른 키를 원본에 반영하는 수정은 가능하다.

## 두 기준 형상

중심이 원점인 상자의 폭·높이·깊이를 각각 `W = 10`, `H = 4`, `D = 6` m로 둔다. `b`는 원래 변에 직각으로 각 면에서 재는 모따기 거리다. 테두리 폭 `s = 0.2` m와 돌출 높이 `t = 0.5` m는 동일하다. 왼쪽 배치의 이동은 X축뿐이라 최대 Y와 부피에 영향이 없다.

| 항목 | 모따기 없는 대조군 | 원문 44절을 구체화한 사례 |
| --- | ---: | ---: |
| `b` | 0 m | 0.2 m |
| 윗면의 폭 × 깊이 | 10 × 6 m | 9.6 × 5.6 m |
| 올리는 면의 폭 × 깊이 | 9.6 × 5.6 m | 9.2 × 5.2 m |
| 돌출 전 부피 | 240 m³ | 238.442666… m³ |
| 더한 부피 | 26.88 m³ | 23.92 m³ |
| **최종 부피** | **266.88 m³** | **262.362666… m³** |
| 최대 Y | 2.5 m | 2.5 m |
| 명시한 접합 규칙의 다각형 수 | 14 | 34 |
| 기준 메시의 삼각형 수 | 28 | 60 |

**접합 규칙.** 대조군은 `trim`을 제거하고 `roof.input`과 `border.input`을 모두 `port`로 바꾼다. 전체 사례는 12개 변을 한 단으로 평평하게 깎고, 세 모따기가 만나는 곳을 삼각형 하나로 닫는다. 처음 여섯 면이 각각 남고 경사 사각형 12개와 꼭짓점 삼각형 8개가 생긴다. 두 사례 모두 기존 윗면 하나를 테두리 4개, 측벽 4개, 덮개 1개로 대체한다. 사각형을 각각 삼각형 두 개로 나눌 때의 수를 제시했다. 다른 분할을 허용하는 출력은 같은 부피·경계·요소 대응으로 비교한다.

**독립 계산.** `x = W − 2b`, `y = H − 2b`, `z = D − 2b`라 두면 모따기한 몸체를 중심 상자, 여섯 면의 직육면체, 열두 변의 삼각기둥, 여덟 꼭짓점의 사면체로 나눌 수 있다.

```text
몸체 = xyz + 2b(xy + yz + zx) + 2b²(x + y + z) + 4b³/3
전체 = 몸체 + (x − 2s)(z − 2s)t
```

[기준 메시 시험](proposal-v2.probe.mts#L221-L300)은 이 식과 별도로 모서리 점들의 볼록 껍질에서 윗면을 제외하고 두 사각 고리와 덮개를 잇는다. 바깥 방향 삼각형마다 `dot(a, cross(b, c)) / 6`을 더한다. 이 예시에서만 좌표가 정확히 일치하는 모서리를 짝지었다. 일반 메시의 편집용 연결 관계는 [좌표에서 복원할 수 없다](geometry.ko.md).

제품 검사는 같은 기준 형상의 길이 오차 0.00001 m, 부피 오차 0.0001 m³ 이내와 선택 키의 정확한 일치를 요구한다. 닫힌 입체에서는 뒤집힌 면, 내부 중복 면, 열린 경계, 비다양체 접합, 자기 교차도 검사한다. 이 추가 검사와 실제 커널 출력의 비교는 후속 작업이다. 면적·부피는 측정 결과에 각각 `m²`·`m³`와 허용 오차를 붙인다. [현재 단위 목록](../../../packages/engine/src/units/catalog.ts)에 없는 차원을 무차원 값으로 연결하지 않는다.

## 갱신과 게시의 판정

각 행은 별도의 시험이다. 입력마다 캐시를 비운 전체 계산과 부분 계산에서 부품·배치·선택 키, 생성·삭제 대응, 속성, 품질 검사와 진단 경로를 비교한다. 수치 오차는 위 기준을 적용한다. 재사용 여부는 평가 횟수와 업로드 대상의 관측 기록으로 판정한다.

| 순서 또는 반례 | 합격 기준 |
| --- | --- |
| [길이 12 → 18, 면 6개](operations.ko.md), 표 버전 유지·변경 각각 한 번 | 같은 입력 묶음이면 `2 → 3`이다. 버전 조합이 유효하지 않으면 거부한다. 이전 값 2를 새 결과로 게시하면 실패다. |
| `roof`의 후보를 다른 한 면으로 바꿈 | 개수는 1이어도 고정 선택은 거부한다. 조건만 저장한 선택은 새 면으로 재계산한다. |
| 재질의 색만 수정 | 형상 결과와 선택표가 가리키는 원래 면은 유지한다. 변경된 표면을 표시하고 불필요한 기하 재생성·업로드 여부를 기록한다. |
| 같은 원본을 두 월드에서 열고 한쪽만 수정 | 변경한 쪽의 평가와 편집 이력만 바뀐다. 다른 쪽이 사용하는 원형·버퍼를 해제하지 않는다. |
| 정상 7번 뒤 8번 준비 중 9번을 요청하고 9번부터 완료 | 9번만 게시한다. 8번의 뒤늦은 자원은 한 번만 반납한다. |
| 정상 7번 뒤 8번 준비 중 9번을 요청했는데 9번이 유효하지 않음 | 7번을 유지하고 9번의 진단을 보여 준다. 뒤늦은 8번도 게시하지 않는다. 이 정책은 검증을 시작할 때 요청 번호를 발급해야 지킬 수 있다. |
| 새 평가 9번 성공 후 GPU 준비가 실패 | 정상 평가 9번과 표시 7번을 구분한다. 7번 화면으로 9번 요소를 편집할 수 없다. |
| 화면 교체 뒤 디스크의 기대 버전 불일치 | 저장 실패와 현재 파일 버전을 보고한다. 기존 파일을 덮지 않고 미저장 상태를 유지한다. |
| 요청 중 취소·문서 닫기·같은 월드 ID로 다시 열기 | 세대가 다른 완료 통지는 거부한다. 이미 공유한 자원은 마지막 대여가 끝날 때 한 번만 해제한다. |

## 기준 측정과 교차 검증

다음은 실행 전의 인수 조건이다. 이번 설계에서는 실기 측정을 하지 않았다.

- **04 Persistent 기준 측정.** B01의 같은 초기 원본과 고정된 카메라·해상도·시드를 사용한다. 각 실행에서 초기 장면을 한 번 표시하고, 폭 8 m와 10 m를 번갈아 바꾸는 편집 30건을 순서대로 적용한다. 직전 결과가 화면에 반영되면 다음 입력을 시작한다. 입력을 호스트가 수락한 시점부터 같은 버전의 화면이 처음 확인된 시점까지 측정한다. 제출 명령만 있거나 버전을 확인할 수 없는 프레임은 결측으로 둔다.
- **완료와 중단.** WebGL 2와 WebGPU 각각 3회, 총 6회까지만 시도한다. 매회 길이·선택·표시 버전이 맞아야 하며, 지연 30개를 정렬해 29번째 값을 p95로 기록한다. 각 백엔드의 p95 세 값, 중앙값, 최솟값과 최댓값, 원자료를 남기면 기준 측정을 완료한다. 장치 이상은 즉시 중단한다. 한도 안에 누락과 불일치를 해소하지 못하면 미완료로 종료하고 마지막 정상 결과, 원인과 재개 조건을 남긴다. 이번 측정에는 최적화 반복을 포함하지 않는다.
- **05 Ultra 교차 검증.** 두 백엔드를 각각 실행해 같은 장면·카메라의 정지 화면과 회전·이동 경로를 남긴다. [이미지 차이](../../../packages/rendering/tools/images.ts)의 평균·p99·최댓값과 실루엣, 반사 방향, UV, 마모의 위치, LOD 전환을 함께 본다. 기존 모델은 [Foxglove](../../../examples/foxglove/models.test.ts)와 비교한다. 모델 원본을 GPU 없이 재생성한 결과도 같은 형상 검사에 통과해야 한다.
- **AI 제작 비교.** [원문 B01~B05와 A~E](proposal.ko.md#L3098-L3165)를 유지한다. 같은 과제·모델·도구 권한·토큰과 시간 예산·시드 묶음으로 비교한다. [기존 평가 도구](../../../evals/capability/tasks.ts)와 [제출본 판정 원칙](../benchmark/verification.ko.md)을 활용한다. 한 제출본의 생성·복원·수정·무결성이 모두 통과한 시행 수를 전체 시행 수로 나눈다. 시간 초과와 생성 실패도 분모에 넣는다. 생성 시간과 시각적 선호도는 따로 보고한다.

## 실행 기록

저장소 루트의 zsh 또는 bash에서 실행한다. 첫 묶음은 01 시험 11개와 이번 시험 8개, 독립 실행 스크립트 두 개다. 두 번째 묶음은 관련 기존 시험과 문서 속 재현 코드의 정적 검사다.

```sh
node --import tsx --test docs/features/procedural-modeling/{authoring,geometry,proposal-v2}.probe.mts &&
node --import tsx docs/features/procedural-modeling/operations.probe.mts &&
node --import tsx docs/features/procedural-modeling/rendering.probe.mts

node --import tsx --test --test-concurrency=4 \
  tests/{modeling,scene,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-rig,composition-plugins,composition-semantics,composition-history,composition-inspector,composition-feature-source,context-transaction}.test.ts \
  tests/operation*.test.ts \
  packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,integration,source,document}.test.ts \
  packages/editor/tests/edit.test.ts examples/foxglove/models.test.ts \
  packages/cli/tests/{language,schema-language}.test.ts

node_modules/.bin/tsc --ignoreConfig --noEmit --target ES2023 --module ESNext --moduleResolution bundler --skipLibCheck --strict --types node --lib ESNext,DOM,DOM.Iterable --allowImportingTsExtensions docs/features/procedural-modeling/*.probe.mts
node_modules/.bin/prettier --check docs/features/procedural-modeling/*.probe.mts docs/features/procedural-modeling/armor.source.json
```

- 관련 기존 시험 **352개**, 문서 재현 시험 **19개** 모두 통과했다. 두 묶음 모두 실패·취소·건너뜀은 0개다. 재현 코드의 타입 검사와 서식 검사를 통과했다.
- [기존 연산 실험](operations.probe.mts)은 `STALE`을 두 번 출력했다. 같은 반례가 남아 있다. [표시 실험](rendering.probe.mts)은 두 메시 경로 각각 GLSL과 WGSL 기록 장치의 그리기와 제출을 확인했다.
- 전체 저장소 시험, 정식 모델링 원본 로더와 편집 커널, 실제 GPU 화면·성능, B01~B05 에셋 제작과 AI 비교는 실행하지 않았다.
