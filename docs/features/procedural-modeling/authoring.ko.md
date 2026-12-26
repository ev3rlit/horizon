# 장갑판 하나를 수정하고 원본까지 추적하기

[01 Ultra 분석](analysis.ko.md) · [제안서 원문](proposal.ko.md) · [다섯 가지 재현 시험](authoring.probe.mts)

**“왼쪽 장갑판만 2 m 넓혀 줘”와 “이 장갑판 규격을 2 m 넓혀 줘”는 수정할 대상이 다르다.** 기존 모델과 장면 선언으로 두 결과를 만들 수 있다. 생성 규칙과 배치 중 어디까지 바꿀지, 편집 뒤에도 같은 대상을 어떻게 찾을지 원문 14·16·23·24·30절에 보강하는 것을 권한다.

## 공유 규격과 개별 배치

[장갑판 실험](authoring.probe.mts#L79-L127)은 [defineFeature](authoring.probe.mts#L60-L64)로 폭을 검증한 뒤 `model(box([width, 0.4, 4]))`로 펼친다. [장면 선언](../../../packages/engine/src/scene/schema.ts)에서 `port`와 `starboard`가 같은 기하 자원과 재질을 참조한다. [compileScene](../../../packages/engine/src/scene/compile.ts) 뒤 [mountScene](../../../packages/scene/src/scene.ts)이 만든 두 객체의 로컬 경계 상자에서 폭을 읽고 기하 객체의 동일성을 비교했다.

| 작성자가 구성한 선언 | 왼쪽 폭 | 오른쪽 폭 | 한 장면에서 같은 기하 객체를 공유하는가 |
| --- | ---: | ---: | --- |
| 원본 규격 | 8 m | 8 m | 예 |
| 공유 규격 변경 | 10 m | 10 m | 예 |
| 왼쪽만 별도 규격을 참조하고 두 노드의 순서도 교환 | 10 m | 8 m | 아니요 |

세 선언을 각각 컴파일했다. 개별 편집은 실험 코드가 새 자원을 선언하고 참조를 바꿨다. 자동 분기, 실행 간 캐시, GPU 업로드 감소를 가정하지 않았다. 마지막 장면을 JSON과 YAML로 각각 저장하고 복원해도 폭과 공유 여부가 같았다. 왼쪽 노드의 슬롯은 0에서 1로 바뀌었지만 `slot('port')`로 다시 찾았다.

## 폭을 다시 편집하려면 무엇을 저장해야 하나

장면 자원의 `source`에 `model`, 인스턴스의 `source`, `size[0]`을 이어 [declarationSource.span](../../../packages/engine/src/diagnostics.ts)에 넘겼다. 두 문서 모두 숫자 `10`을 정확히 가리켰다. [defineFeature](../../../packages/engine/src/composition/dsl.ts#L67-L81)로 전개한 장면만 저장하면 원래 매개변수 이름 `width`는 사라진다.

[두 번째 저장 실험](authoring.probe.mts#L209)은 같은 장갑판을 기존 [library](../../../packages/engine/src/composition/library.ts#L163)에 등록했다. 아래는 실행한 코드의 핵심이다.

```ts
const recipes = library({ 'armor.panel@1': plate })
const source = { version: 1, compose: [recipes.use('armor.panel@1', { width: 8 })] }
const [panel] = recipes.expand(source)
const plan = compileModel(panel)
```

- **저장과 복원**. `source`를 JSON과 YAML로 저장했다. 같은 정의를 등록한 새 라이브러리에서 복원한 뒤 `compose[0].options.width`만 8에서 10으로 바꾸자 두 형상이 예상한 모델 선언과 각각 일치했다. [Inspector](../../../packages/engine/src/inspection/index.ts)도 같은 경로에서 `8 m`와 `10 m`를 읽었다.
- **검색과 의존성**. `search('panel width')`가 등록한 항목을 찾았고 미등록 `armor.panel@2`의 전개는 실패했다. `@1`은 실험에서 붙인 이름이다. 호스트가 해당 정의와 입력 스키마를 제공해야 한다. 버전 호환 판정과 마이그레이션 정책은 별도로 정한다.
- **원본 위치**. 실험에서 `sourcePath`로 `parts[0].size[0] → width`를 직접 지정했다. `expand`가 알려 준 호출 순번과 이 대응을 합치자 두 문서에서 원본 숫자 `8`의 위치가 나왔다. 여러 입력으로 계산한 값에는 관련 입력을 모두 보여 주고 수정할 식을 명시해야 한다.

[렌더링의 원본 문서](../../../packages/rendering/src/ir/source.ts)는 이미 `program.compose`와 바인딩을 보존하고 전개 결과에 호출 출처를 연결한다. 모델링도 이 구조를 참고할 수 있다. [게임 합성 이력](../../../packages/engine/src/composition/library.ts#L102)은 엔티티와 시스템을 추적하므로 부품·배치·면의 대응은 모델링에서 정의한다.

### 편집기에 추가할 규칙 제안

- **대상.** 문서 버전, 부품 ID, 배치 ID와 필요할 때만 요소의 출처를 함께 기록한다. 경로와 슬롯은 해당 버전에서 다시 구한다. 같은 역할의 부품이 여럿이면 집합 편집인지 단일 편집인지 확인한다. 선택이 비거나 여러 개로 갈라지면 임의의 첫 항목에 적용하지 않는다.
- **범위.** 공유 규격 변경은 모든 참조에, 개별 변경은 선택한 배치에만 반영한다. 색이나 위치만 바뀌면 먼저 기존 재질 참조나 변환으로 표현한다. 공식을 하나의 인수로 역산할 근거가 없으면 별도 편집 연산이나 명시적 굽기를 제시한다.
- **도구.** [프로젝트 패널](../../../packages/editor/src/panels/project.ts)과 [캔버스 배치](../../../packages/editor/src/model/project-canvas.ts)를 이용해 원본과 미리보기를 나란히 둔다. [기존 선택 범위](../../../packages/editor/src/model/registry.ts)와 [초안 검사](../../../packages/editor/src/model/edit.ts)는 월드의 구조물에 맞춰져 있다. [지연 편집 시험](../../../packages/editor/tests/edit.test.ts)의 고정 대상, 변경 충돌, 묶음 취소 조건을 모델 문서에도 적용한다. 여기서 모델 편집기를 실행한 것은 아니다.
- **확정.** 원문 24.3절의 `/parameters/length`는 생성 규칙 문서의 주소로 한정한다. [Progressive JSON](../../ideas/progressive-json/README.md)은 검토안이다. 먼저 한 버전의 완결된 변경만 검증해 교체한다. 저장에는 [CLI의 파일 버전 검사](../../../packages/cli/src/node.ts)를 활용하고, 검증이 실패하면 마지막 정상 결과를 유지한다. 파일 저장과 GPU 자원 교체의 확정 시점은 각각 명시한다.

## 회전한 상자의 윗면

[실험](authoring.probe.mts#L129-L178)에서 10 × 4 × 6 m 상자의 `bakeModel` 결과를 세 정점씩 읽었다. 실험 코드가 삼각형의 기하 법선 Y 성분과 넓이를 계산해 행으로 넘겼다. 같은 [연산 계획](../../../packages/engine/src/operation/collection.ts)에서 `ny ≥ 1 − 10⁻⁶`인 행을 골라 개수와 넓이 합을 구했다.

| 형상에 적용한 변환 | 전체 삼각형 | 모델 좌표계 +Y를 향하는 삼각형 | 넓이 합 |
| --- | ---: | ---: | ---: |
| 회전 없음 | 12 | 2 | 60 m² |
| Z축으로 π/2 회전 | 12 | 2 | 24 m² |

두 경우에 각각 60, 24를 기대한 [calculationTest](../../../packages/engine/src/testing/calculation.ts)는 통과했다. 두 번째도 60으로 고정하자 회전한 행만 실패하고 실제 값 24가 보고됐다. **개수만 검사하면 잘못 선택해도 알아차릴 수 없다.** 여기서는 부품 변환 후 모델 좌표를 썼다. 장면의 추가 변환은 없다. 부품 자체의 지붕을 골라야 한다면 회전 전 로컬 기준으로 선택한다.

원문 8·37절의 검증에 이 경로를 쓸 수 있다. [현재 시험 스키마](../../../packages/engine/src/testing/schema.ts)는 계산·월드·런타임을 구분한다. 호스트가 실제 형상에서 측정한 값을 계산 시험에 입력하면 된다. 이 실험의 면적은 미터 좌표에서 계산한 숫자다. [단위 목록](../../../packages/engine/src/units/catalog.ts)에 길이·각도는 있지만 면적과 부피는 없다. 설계에서는 측정값의 차원과 허용 오차를 명시해야 한다. 삼각형에 대한 집계만으로 다각형의 연결 관계나 닫힌 입체의 유효성을 입증할 수는 없다.

## 같은 입력에 도구별로 다른 진단이 나오는 이유

반지름 1 m 원판의 안쪽 반지름을 0 m와 1 m로 바꿨다. 둘째는 고리 폭이 0이다. [CLI 시험](authoring.probe.mts#L66-L77)과 [SDK 시험](authoring.probe.mts#L180-L207)에서 다음 차이를 확인했다.

| 경로 | 관찰 결과 | 원문 31·32·34절에 반영할 점 |
| --- | --- | --- |
| `get api --module modeling`, `describe api compileModel` | 모델 함수, 타입, 가이드, 실제 호출 위치를 조회했다. | [기존 API 조회](../../../packages/cli/src/api.ts)를 우선한다. [get operation](../../../packages/cli/src/discovery.ts)은 수치 연산 목록이다. 모델링 기능에는 입력 도메인, 좌표계, 위상 변경, 속성 전파와 실패 조건이 추가로 필요하다. |
| `export document-type model` | 출력 JSON과 [저장소 스키마](../../schemas/model.schema.json)가 구조적으로 일치했다. | [표준 등록](../../../packages/engine/src/schemas/index.ts#L137)에서 문서 ID는 `model`, 루트 태그는 `model3d`다. [엔티티 게임도 쓰는 파일 확장자](../../../packages/engine/src/language/index.ts#L128-L144)에만 의존하지 않는다. |
| `validate document-type model --input -`, `diagnose source --stdin` | 폭 0인 고리도 유효하다고 나왔다. | [문서 형식 검사](../../../packages/cli/src/schema-sets.ts)와 [언어 도구](../../../packages/engine/src/language/index.ts)는 이 경우 스키마를 검사한다. 실제 생성 가능 여부를 확인하는 단계도 표시한다. |
| `validate source --stdin`, `validate model --stdin` | 전자는 정상 원판까지 `schema.invalid`와 `entities` 경로로 거절했다. 후자는 `resource.unknown`이었다. | [일반 검토기](../../../packages/engine/src/review.ts#L670-L685)가 게임 컴파일로 넘어간다. [CLI의 검토 결과 형식](../../../packages/cli/src/review.ts)과 검토기 양쪽에 모델 경로를 연결할 필요가 있다. |
| `compileModelResult` → `declarationSource.diagnose` | 정상 원판 성공. 고리는 `model.radius`로 실패했다. JSON·YAML 모두 `parts[0].innerRadius`의 숫자를 정확히 짚었다. | 이 경로를 모델의 의미 검증에 사용한다. 장면에 포함하면 `compileSceneResult`가 경로 앞에 `parts[0].model`을 붙인다. 삼각형 생성과 용도별 품질 검사는 이후 단계다. |

[현재 플러그인 계약](../../../packages/engine/src/plugins/schema.ts)은 출력을 `game.fragments/1`로 고정한다. 의존성·버전 확인과 입력 스키마 공개 방식을 참고하되, 모델 레시피가 게임 조각으로 등록된다고 가정하지 않는다. 기존 `defineFeature`로 펼칠 수 있는 부분과 편집 이력을 유지해야 할 레시피를 구분한다.

## 재현

저장소 루트에서 실행한다. 첫 명령은 실제 CLI 하위 프로세스와 네 가지 SDK 실험을 검사한다. 나머지는 직접 확인할 수 있는 명령이다.

```sh
node --import tsx --test docs/features/procedural-modeling/authoring.probe.mts
node --import tsx packages/cli/src/main.ts get api --module modeling
node --import tsx packages/cli/src/main.ts describe api compileModel --module modeling
node --import tsx packages/cli/src/main.ts get document-type model
ring='{"kind":"model3d","version":1,"unit":"m","angle":"rad","parts":[{"kind":"disc","radius":1,"innerRadius":1,"segments":32}]}'
printf '%s\n' "$ring" | node --import tsx packages/cli/src/main.ts validate document-type model --input - --json
printf '%s\n' "$ring" | node --import tsx packages/cli/src/main.ts diagnose source --stdin --json
```
