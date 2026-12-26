# 1. 작성한 선언을 편집하고 다시 컴파일하기

[개요](README.md) · [의미와 제약](contracts.ko.md) · [월드 연결](integration.ko.md) · [실행 예제](verification.ko.md)

## 원본과 산출물

현재 [rendering.defineFeature](../../../../packages/rendering/src/ir/feature.ts#L58)는 `build`를 즉시 호출하고 생성한 객체와 함수를 `WeakMap`으로 연결한다. [Bloom](../../../../packages/rendering/src/features/post/bloom.ts#L87)은 이때 강도를 유니폼과 품질 조절 단계에 각각 기록한다. JSON에서 `parameters.intensity.value`만 변경하면 저장된 구현은 그대로다. 이 객체는 복원 후에도 실행할 수 있지만, 원래 함수를 다시 호출할 정보가 없다.

**제안은 호출을 저장하고, 편집할 때마다 호출에서 구현을 얻는 것이다.** [composition.library](../../../../packages/engine/src/composition/library.ts#L163)는 이름으로 기능을 찾아 옵션을 검사하고, 호스트가 등록한 함수로 전개한다. [composition.defineFeature](../../../../packages/engine/src/composition/dsl.ts#L70)는 임의의 데이터 출력을 허용한다. 두 함수를 그대로 사용해 [첫 실험](verification.ko.md)에서 렌더링 Feature를 만들었다.

| 자료 | 실제 내용 | 수정·재사용 규칙 |
| --- | --- | --- |
| 작성 문서 | 기능 호출, 명시한 옵션, 편집 순서, 월드 출력 참조 | 사람이 편집하는 유일한 원본. 저장 시 함수를 넣지 않는다. |
| 호스트 라이브러리 | 이름과 버전별 입력 스키마, 기본값, 확장 함수, 출처 매핑 | 호스트가 제공한다. 같은 버전의 의미와 기본값은 고정한다. |
| 전개 결과 | 기존 `Document`의 Feature, Material, Module, Pass, Order와 검증된 입력 계약 | 작성 문서에서 매번 재생성 가능한 산출물. 검사 도구에서 펼쳐 볼 수 있다. |
| 장치 계획 | 선택한 구현, 거절 이유, 패스 순서, 자원 버전과 수명 | [compilePlan](../../../../packages/rendering/src/compile/plan.ts#L59)이 만든다. 월드 값과 카메라 상태를 넣지 않는다. |
| 실행 상태 | 월드별 연산 세션, 뷰별 스케줄, 장치 핸들 | 저장 문서에 넣지 않는다. 폐기와 장치 복구를 분리한다. |

## 저장 예시

아래는 **제안 형식**이다. `program`은 기존 `library`가 직접 해석하는 문서다. `kind`로 작성 문서와 기존 `kind: "rendering"`인 전개 결과를 구별한다. 숫자 2는 문서 폴더 이름이며 런타임 버전에는 사용하지 않는다.

```json
{
  "kind": "rendering.source",
  "version": 1,
  "id": "yard",
  "program": {
    "version": 1,
    "compose": [
      { "use": "example.yardBase@1", "options": {} },
      { "use": "post.bloom@1", "options": { "intensity": 0.8, "levels": 5 } }
    ]
  },
  "bindings": []
}
```

`example.yardBase@1`은 [낮 장면](../../../../examples/rendering/physical/document.ts)의 Bloom을 제외한 구성을 예제 쪽에서 등록했다고 가정한다. `post.bloom@1`은 라이브러리 키이며 전개된 기능 ID는 기존 `bloom`이다. 이 구분 덕분에 다른 제작자가 만든 구현도 같은 기능을 교체할 수 있다. 한 프로그램에서 같은 키를 두 번 사용할 수 있지만, 결과 ID가 충돌하면 기존 합성 규칙을 적용한다.

1. 호스트는 `defineFeature(schema, options => bloom(options))`를 `library`에 등록한다. 입력 스키마는 [Parameter](../../../../packages/rendering/src/ir/feature.ts)에서 생성한다. 숫자 경계, 정수, 선택지, 벡터 길이, 기본값은 기존 검증과 공유한다. 알 수 없는 옵션과 버전을 거부한다. 사용자 패키지도 동일하게 등록한다.
2. TypeScript는 `lib.use`로, JSON·YAML은 [declarationReader](../../../../packages/engine/src/authoring.ts)로 같은 호출을 만든다. 도구는 `lib.catalog()`와 `lib.search()`로 등록된 옵션을 조회한다. `render.jsonSchema`는 전개된 문서용으로 유지한다.
3. 소스 외피를 엄격히 검사하고 `lib.expand(program, record)`를 한 번 실행한다. 각 호출의 옵션 파싱과 전개는 한 번만 한다. `expandGame`은 엔티티·시스템 조립용이므로 호출하지 않는다. 렌더링 쪽에서 `render.define(id, ...parts)`로 조립하고 `parseDocument`로 결과를 검사한다.
4. [연결과 구현별 제약](contracts.ko.md)을 검증한 뒤 `compilePlanResult`로 장치 계획을 얻는다. 기존 `Result`와 `EngineIssue`에 호출 경로를 붙인다. 구문 오류와 전개 오류에서는 장치 작업이 없어야 한다.
5. [view의 준비 과정](../../../../packages/rendering/src/host/view.ts#L249)을 이용해 파이프라인과 첫 입력을 준비한다. 작성 문서, 연결, 계획, 출처를 한 개정판으로 교체한다. 늦게 끝난 이전 요청은 폐기하고 실패한 판은 편집기에 진단만 반환한다. 첫 실행이 실패하면 준비된 뷰를 반환하지 않는다.

### 전개 함수의 한계

`library`는 호출의 개수와 데이터 트리 크기를 검사한다. 실제 [통합 장면](../../../../examples/rendering/physical/document.ts)도 이 한도 안에서 전개되는지 A 단계에서 확인한다. 큰 격자·메시·텍스처는 기존 월드 자료의 ID로 참조하고 `options`에 복제하지 않는다. 생성된 셰이더 때문에 출력 검사 한도를 넘으면 [library의 호출 해석](../../../../packages/engine/src/composition/library.ts#L181)에서 출력 검사만 인자로 분리해 렌더링의 데이터 검사로 교체한다. 한도를 전역으로 완화하지 않는다.

## 합성 결과도 다시 편집하기

**호출 목록이 편집 이력을 재현할 충분한 정보를 가져야 한다.** 현재 [Edit](../../../../packages/rendering/src/ir/types.ts#L427)는 작업명, ID와 출처만 보관한다. 교체 내용과 대상 구현을 원래 호출에 남긴다.

| 편집 | 작성 문서에 남기는 데이터 | 전개할 때 재사용할 연산 |
| --- | --- | --- |
| 묶음 합성 | 명명한 호출 목록 또는 펼친 목록과 출처 | `composition.compose`로 호출 순서를 보존하고 `render.define`으로 문서를 합친다. |
| 강도 변경 | 해당 호출의 `options.intensity` | 저장한 호출을 다시 전개한다. 인스턴스의 `WeakMap`은 필요 없다. |
| 기능 전체 교체 | `use: "render.override@1"`, 옵션에 교체할 호출 하나 | 교체 호출을 같은 라이브러리에서 전개하고 `render.override`를 적용한다. |
| 기능 내부 변경 | `use: "render.extend@1"`, 옵션에 `target`, 선택적인 `implementation`, 순서가 있는 `changes` | 기존 대상을 찾아 `render.extend`하고, 특정 구현은 `render.within`으로 한정한 뒤 원래 자리에 교체한다. |
| 제거와 순서 지정 | 종류와 ID 또는 패스 ID 목록 | `render.remove`, `render.order`로 처리한다. |
| 직접 만든 패스와 재질 | `use: "render.parts@1"`, 옵션에 직접 쓴 선언 | 기존 FeaturePart와 Material 스키마로 검사한다. 직접 작성한 코드는 이 호출에만 존재한다. |

위 편집용 등록 이름은 제안이다. 추가·교체·제거의 의미는 [현재 합성기](../../../../packages/rendering/src/ir/compose.ts#L63)를 따른다. `extend`처럼 앞선 결과가 필요한 호출은 순수한 편집 데이터를 반환한다. 확장된 목록을 왼쪽부터 적용하고, 기존 `define`의 테이블 처리에 대상 조회와 `extend` 적용을 연결한다. 중간 결과마다 전체 문서를 컴파일하지 않는다. `changes`의 요소는 기존 leaf 또는 `override`·`remove` 데이터다. 내부 호출을 허용하는 곳은 스키마에 명시한다. 이름 참조 순환, 누락된 대상, 모호한 종류, 같은 이름의 다른 정의는 경로를 붙여 거부한다.

예를 들어 `levels`를 7에서 3으로 줄이면 `bloom.down6`을 재정의하던 파생 선언은 실패해야 한다. 기존 패스가 사라진 후에도 성공으로 표시하면 제작자가 수정한 의도가 사라진다. 편집기는 실패한 호출과 참조가 끊긴 변경을 함께 보여 준다. 원본 묶음과 다른 파생 선언은 그대로 유지한다.

## 값이 변할 때 어느 정도까지 다시 계산하는가

| 바뀐 값 | 첫 구현 동작 | 재사용 조건 |
| --- | --- | --- |
| 저장한 `intensity` | Bloom을 다시 전개하고 `bloom.apply`와 `bloom.intensity`를 모두 갱신한다. | 프로그램 내용이 같으면 기존 파이프라인 캐시를 사용한다. |
| `levels`, `steady`, 구현 선택 | 자원, 의존성, 모듈과 패스를 다시 계획한다. | 수명과 크기가 맞는 자원만 재사용한다. |
| 틱별 월드 입력 | `input(id)`와 기존 호스트를 통해 값을 전달한다. | 입력값만 바뀌면 재전개하지 않는다. `onChange` 및 주기 정책을 지킨다. |
| 하늘의 저장 옵션 `rate`와 `parts` | [Execution 연결](execution.ko.md)에서 사용할 갱신 조건과 분할 계획을 전개 결과에서 다시 얻는다. | 진행 중인 분할에 새 설정을 섞지 않는다. 새 계획을 채택할 때 호환되지 않는 이력을 무효화한다. |
| 디버그 품질 조절 | 현재 계획의 [lever 범위](../../../../packages/rendering/src/compile/schedule.ts#L162) 안에서만 임시 적용한다. | 저장 옵션을 바꾸지 않는다. 기본 강도 0.02인 단계에 0.8을 억지로 주입하지 않는다. |

동적인 값을 옵션마다 자동으로 허용하면 `levels`처럼 구조를 바꾸는 값이 매 프레임 그래프를 재구성한다. 등록자가 입력으로 선언한 지점에만 동적 바인딩을 허용한다. 월드 입력과 품질 조절이 같은 유니폼을 소유하면 기본적으로 거부하고, 명시한 곱셈·범위 제한 등으로 조합한 결과를 하나의 입력으로 공급한다.

## 캐시와 출처

- 추가 전역 캐시 없이 시작한다. [기존 계획 캐시](../../../../packages/rendering/src/compile/plan.ts#L56)는 정규화한 전개 결과와 역량 전문을 비교한다. 원문 위치, 편집 이력, 실행 중 값은 계획 밖에 둔다. 새로운 의미 계약은 반드시 캐시 조회 전에 검사한다.
- 바인딩 계획의 동일성에는 정규화한 `operation.Document`, 입력·출력 계약, 참조한 라이브러리·연산·포트 버전, Field 정의와 변환 정책이 들어간다. 같은 이름의 다른 호스트 구현은 계획을 공유하지 않는다. 출처는 컴파일 요청별로 다시 묶어 이전 문서의 오류 위치가 노출되지 않게 한다.
- `expand`의 관찰자와 [resolveOrigin](../../../../packages/engine/src/origin.ts)을 활용해 `program.compose[1].options.intensity → bloom → bloom.apply → bloom_intensity`를 추적한다. 전개 시점의 옵션을 복제해 출처를 고정한다. 정확한 하위 경로를 모르면 호출 단위까지만 보고한다. `render.explain`과 CLI의 `explain`이 같은 경로와 교체 이전 출처를 사용한다.

## 기존 자료를 잃지 않는 전환

1. 기존 `Document`와 현재 TypeScript 조립 경로는 그대로 읽는다. 편집기는 전개 결과임을 표시하고, 생성 근거가 없는 매개변수 편집은 거부한다. 기존 [serializeDocument](../../../../packages/rendering/src/ir/document.ts#L68)의 의미를 바꾸지 않는다.
2. 자동 변환은 등록 정의와 버전이 있고 옵션으로 다시 만든 구현이 일치할 때만 제공한다. 필요한 비교에는 모듈 코드, `needs`, 옵션, 리소스, 순서, 사용자 변경이 포함된다. 같지 않으면 차이를 보고하고 원본을 보존한다. `edits`만 보고 누락된 호출을 추측하지 않는다.
3. 직접 작성한 저수준 선언은 그대로 편집할 수 있다. 이미 생성된 Field와 파도에 CPU용 텍스트와 셰이더가 공존하면 두 결과의 동등성을 확인하기 전까지 공유 입력으로 승격하지 않는다. 원본과 변환본은 별도로 저장한다.
