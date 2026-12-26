# 2. 값의 의미와 실행 제약을 보존하는 연결

[개요](README.md) · [선언과 전개](proposal.ko.md) · [월드 연결](integration.ko.md)

## 시계와 실행 시점

값의 `port.clock`과 [Execution의 소비 시점](execution.ko.md)은 따로 검사한다. 예를 들어 60 Hz에서 확정된 바람을 144 fps로 읽을 때 포트 양쪽은 같은 월드 시계를 가리킨다. 호스트가 표시 시각에 대응하는 월드 틱 상한을 제공하고 `hold`가 그 이하의 완성본을 선택한다. 대응이 없거나 다른 세대의 판만 남아 있으면 연결 오류 또는 첫 입력 대기로 처리한다. `hold`로 단위·좌표·시계 불일치를 무시할 수 없다.

## 검증할 경계

[기존 슬롯](../../../../packages/rendering/src/ir/types.ts#L210)의 `unit`과 `space`는 설명용이다. [select](../../../../packages/rendering/src/compile/select.ts#L33)는 같은 ID의 중복 선언을 비교하면서 `meaning`을 제외한다. 한편 [환경 슬롯](../../../../packages/rendering/src/features/common/environment.ts#L8)은 섭씨를 기대하고 [현재 테스트](../../../../packages/rendering/tests/field.test.ts#L307)는 켈빈 Field를 같은 이름에 연결한다. 셰이더 서명만 보면 둘 다 `f32`다.

v2에서 **값을 쓸 수 있는지, 누가 어떤 시점에 제공하는지, 장치에서 실행할 수 있는지**를 순서대로 확인한다. 같은 단위라도 토양 습도와 눈 덮임 비율은 다른 양이다. 반대로 설명 문구가 다른 두 선언이 같은 물리량을 가리킬 수도 있다.

| 경계 | 검증 주체 | 비교할 내용 |
| --- | --- | --- |
| 외부 데이터 → 선언 | Zod와 기존 파서 | 종류·버전, 필수 필드, 유한값, 알려진 옵션, 트리 제약 |
| 월드 출력 → 렌더 입력 | [checkConnection](../../../../packages/engine/src/composition/ports.ts#L46)과 도메인 연결 검사 | 방향, 값의 범위와 단위, 공간, 시계, 물리량, 성분 |
| Field → 슬롯 | Field 컴파일러와 기존 셰이더 링커 | 위치의 공간과 축, 값의 단위와 차원, 범위, 샘플 방식, 함수 서명 |
| 패스 → 자원 | [선택기](../../../../packages/rendering/src/compile/select.ts), [접근 분석](../../../../packages/rendering/src/compile/access.ts) | 채널별 의미, 포맷, 읽기 버전, 쓰기 단계, 수명 |
| 기능 → 구현 | [needsOf](../../../../packages/rendering/src/ir/feature.ts#L196)와 장치 검사 | 필수 역량, 선택한 구현의 제공값, 선택적 패스 제외 이후의 의존성 |

## 제안하는 데이터

기존 [PortContract](../../../../packages/engine/src/composition/schema.ts#L291)는 단일 수치의 방향, `Range`, 공간 식별자, 시계를 갖는다. 이 스키마는 엄격하므로 렌더링 메타데이터는 바깥에 둔다. 다음은 제안하는 **출력 하나**의 예다. 입력은 방향이 `input`이며 허용 범위가 같거나 넓다.

```json
{
  "id": "valley.wind",
  "quantity": "air.velocity",
  "components": ["x", "y", "z"],
  "port": {
    "direction": "output",
    "range": { "unit": "m/s", "min": -100, "max": 100 },
    "space": "valley",
    "clock": {
      "kind": "cadence", "id": "weather",
      "trigger": { "kind": "frequency", "count": 4, "window": 1 }
    }
  }
}
```

- `quantity`는 양의 식별자다. `components`는 배열의 순서와 각 성분의 의미를 고정한다. 위 속도 범위는 성분별 범위다. 속력의 상한이 필요하면 별도 연산으로 크기를 계산하고 그 결과를 검사한다.
- 위치를 받는 Field는 값과 별도로 `domain: { space: { id: "valley", unit: "m" }, axes: ["x","z"] }`를 가진다. 격자는 [Field의 lattice](../../../../packages/engine/src/field/scalar.ts#L50)에서 도출한다. 온도의 값 공간은 `scalar`여도 조회 위치에는 좌표계가 있다. 카메라 상대 좌표는 렌더링 경계에서만 계산한다.
- `PortContract`는 공통 단위를 가진 월드 값에 적용한다. `rgba`에 서로 다른 물리량을 넣은 G-buffer는 채널별 식별자·인코딩·좌표 기준을 별도 렌더링 스키마로 검사한다. 예를 들어 `gbuffer.normal`의 xy는 팔면체 인코딩 월드 노멀, z는 거칠기, w는 금속성이다. `scene.color`의 선형 휘도와 `display.color`의 화면 부호화 색은 같은 형식이어도 호환되지 않는다.
- [단위 목록](../../../../packages/engine/src/units/catalog.ts)에 없는 `cd/m²`, `1/m` 등은 버전이 붙은 렌더링 의미 ID로 정확히 비교한다. 공통 연산에서 변환이 필요하다는 사례가 생길 때만 단위 카탈로그 확장을 검토한다. 모르는 단위를 `ratio`로 치환하지 않는다.

## 연결 알고리즘

1. **입력과 출력 해석.** 등록한 공급자와 소비자의 계약을 읽는다. 작성자가 연결에 써 넣은 단위로 공급자의 타입을 바꿀 수 없다. [matchPort](../../../../packages/engine/src/composition/ports.ts#L112)의 원칙대로 공개된 포트 참조는 전체 서명이 같아야 한다. 공급자가 없는 필수 입력, 복수 작성자, 현재 틱의 순환을 거부한다.
2. **변환 전개.** ECS의 시계 변경은 `signals.atTick`, 단위 변환은 `signals.convert`, 의미를 바꾸는 범위 대응은 `signals.remap`, 1차원 축 이동은 `signals.reframe`으로 작성한다. [signals의 실제 지원 범위](../../../../packages/engine/src/signals/schema.ts#L196)를 따른다. 변환 결과를 월드 출력으로 노출한다. 고정 수치는 `measureResult(convert(...))`로 먼저 계산한다. `compileSignals`는 ECS 규칙을 만들므로 렌더 프레임마다 실행하지 않는다.
3. **직결 검사.** 변환 후 `quantity`, 성분, 위치 도메인을 비교하고 `checkConnection({ source: out.port, target: in.port })`을 호출한다. 성분별 범위가 다르면 성분마다 검사한다. `source.range ⊆ target.range`를 요구한다. `port.clock`은 확정된 월드 값을 샘플하는 시계다. 가변 프레임 간격은 [소비 정책](integration.ko.md)에 속한다.
4. **실행 시 검사.** `Operation<number>`의 타입은 단위 증명이 아니다. `sampleField`의 원본, 등록된 읽기 포트, `units`와 `signals`에서 검증한 변환의 출처를 따라 계약을 결정한다. 추론할 수 없는 사용자 수식은 출력 계약과 단위 있는 입력·검증 규칙을 등록해야 공유할 수 있다. 유한성, 폭, 실제 값의 범위는 실행 결과에도 검사한다. 범위 초과를 감추는 암묵적 클램프는 금지한다.
5. **렌더링 검증.** 모듈의 `fills`와 대상 슬롯의 의미를 비교한다. Field의 생산 계약은 `declareField` 전개 시 함께 전달한다. 입력값의 소비 위치는 [inputUses](../../../../packages/rendering/src/compile/inputs.ts)에서 가져온다. 이 함수가 수집하지 못하는 호스트 코드 내부의 `context.input` 읽기는 호스트 등록 시 의존성을 명시한다. 선택한 구현의 연결을 검증한 다음 기존 셰이더 서명과 자원 검사를 수행한다.

### 전환 중 허용 범위

| 연결 | 결과 |
| --- | --- |
| 온도 280 K → 섭씨 입력 | 직결 시 `unit.mismatch`. 명시적 변환을 넣으면 약 6.85 °C |
| 절대온도 K → 온도 차 deltaK | 단위 변환 거부. 두 온도의 차를 먼저 계산한다. |
| `weather.wind`의 xyz → 구름의 xz | `lookup`으로 0, 2번 성분을 선택해 `list`로 조합한다. 축 순서를 검사한다. |
| 공간 이름만 다른 두 지형 | 거부. 축의 원점·방향·길이 변환을 명시한다. 지원하지 않는 회전이면 변환 구현이 필요하다. |
| 같은 자원 ID에 속도와 온도 | 포맷이 같아도 전개 시 양쪽 경로를 포함해 거부한다. |
| 의미가 없는 기존 사용자 슬롯 | 기존 실행 경로는 유지한다. 새 공유 연결에는 계약을 요구한다. |

기존 `meaning`은 사람이 쓴 자유 문장이다. v2에서 구조화한 계약이 있으면 그 값을 비교한다. 양쪽에 구조화한 계약이 없고 같은 ID의 `meaning`이 서로 다르면 v2 전개는 명시적 계약을 요구한다. 설명만 파싱하여 단위를 추정하지 않는다. 한쪽만 구조화한 경우에도 상대의 의미를 추측하지 않는다.

## 합성해도 보존할 제약

- **스키마별 검증 캐시.** [document.ts](../../../../packages/rendering/src/ir/document.ts#L20)의 단일 `WeakSet`을 스키마별로 나눈다. 파서가 검증하고 동결한 반환 객체만 같은 스키마와 버전에서 신뢰한다. Feature, Material, Document를 서로 다른 파서에 연속으로 넣어도 순서와 복제 여부에 따라 결과가 달라지면 안 된다.
- **정의의 요구 조건 보존.** [withParameters](../../../../packages/rendering/src/ir/feature.ts#L102)는 정의의 속성을 다시 골라 만들면서 `needs`를 잃는다. 정의를 만들 때 보관한 불변 설명자 전체에서 기본값만 바꾼다. `FeatureDefinition`에도 `needs`를 공개한다. 전개된 각 구현에는 공통 요구, 개별 요구, 필수 패스에서 유도한 요구의 합집합을 적용한다. `extend`로 추가한 구현도 같은 공통 요구를 받는다. 기존 데이터의 구현별 교집합으로 공통 요구를 추정하지 않는다.
- **대체 구현의 의미.** 같은 기능을 제공하는 두 구현은 외부에서 관측하는 필수 출력과 단위가 같아야 한다. 내부 버퍼, 패스 배열과 계산 방법은 달라도 된다. `describeFeature`의 전체 구현 합집합은 탐색용이다. 실제 검사는 구현별로 다시 한다. 장치 역량이 부족하면 다음 후보를 선택하되, 잘못된 의미 계약을 역량 부족으로 숨기지 않는다.

## 진단

제안하는 오류 예시다. 기존 [EngineIssue](../../../../packages/engine/src/result.ts)의 `path`, `context`와 `cause`를 사용한다. CLI·MCP·편집기는 같은 진단을 읽는다.

```json
{
  "kind": "rejection",
  "phase": "compile",
  "code": "unit.mismatch",
  "path": ["bindings", 0, "target", "range", "unit"],
  "context": {
    "actual": "K", "expected": "degC",
    "source": "valley.temperature", "target": "environment.temperature",
    "origin": ["program", "compose", 2, "options", "unit"]
  }
}
```

연결에 `target`이 ID로만 저장되면 실제 `path`는 `["bindings", 0, "target"]`에서 끝난다. 펼친 계약 내부의 경로는 원인 진단에 둔다. 오류를 클릭하면 실제로 수정할 수 있는 입력 위치가 열려야 한다.
