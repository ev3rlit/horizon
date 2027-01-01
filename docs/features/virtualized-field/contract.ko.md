# Virtualized Field System 통합 설계

**02 Max · 2027-01-01 · P0~P4 전체**　[피처 안내](README.md) · [개발 순서](development.ko.md) · [검증 기준](acceptance.ko.md) · [03 Ultra 요청](prompt.ko.md#start)

**같은 세계를 개체의 정체성, 집합의 관계, 위치와 시각에 따른 값으로 각각 읽는다.** 모래가 100 g 떠오르면 한 번만 지표에서 차감한다. 공중의 몫을 입자로 그리거나 복셀 밀도로 읽거나 그림자에 사용해도 질량은 늘지 않는다. 어느 위치에서 얼마나 정확하게 읽을 수 있는지와 누가 그 양을 옮길 수 있는지를 각각 검증한다.

이 문서의 v1은 03에서 구현할 범위다. 현행 동작의 근거는 [01 실제 코드 대조](analysis-engine.ko.md)에 있다. 아래에서 **신규**로 표시한 선언과 호출은 아직 실행할 수 없다.

<a id="decisions"></a>

## 1. 01의 결론을 적용하는 범위

[네 가지 대안](analysis.ko.md#alternatives) 중 기존 함수의 합성(D)을 먼저 사용한다. 도메인 경계를 넘을 때 공유해야 하는 의미와 변환 조건에 C를 적용한다. 기존 공간장 확장(B)은 읽기 공급자로 한정한다. 전용 커널은 허용하되 독립 실행 체계(A)가 필요하다는 근거는 없다.

| [01 쟁점](analysis.ko.md#decisions) | v1에서 결정한 내용 | 이 선택을 깨는 입력과 검사 |
| --- | --- | --- |
| P0 · 의미 | 이름 있는 원천과 순수 파생식, 유한한 물리량 표, 읽기와 변경의 효과 구분 | Y 없는 단면, 단위만 바꾼 소광, 두 작성자 → [A0](acceptance.ko.md#a0) |
| P1 · 정밀도 | 질문별로 오차와 정보 손실을 검사한다. 판정이 모호하면 같은 판에서 한 번 정밀화한다 | 광선 일부, 위치가 뒤바뀐 두 개체 → [A1](acceptance.ko.md#a1) |
| P2 · 확정 | 같은 월드·시계의 한 소유자가 공동 확정한다. 저장은 대응하는 단일 복구 지점을 사용한다 | 한쪽 실패, 저장 응답 유실, 전송 중 퇴출 → [A2](acceptance.ko.md#a2) |
| P3 · 순환 | 순방향은 같은 후보 안에서, 되먹임은 한 구간 뒤에 읽는다. 강결합은 한 소유자 안의 지정된 반복식만 허용한다 | 흡수와 산란 혼동, 발산, 중복 기여 → [A3](acceptance.ko.md#a3) |
| P4 · 실행 | 상태 변경 순서는 고정한다. 관측 공급자만 같은 품질 조건 안에서 교체한다 | 장치 손실, 변경 중인 판, 다른 월드의 타일, 부하 초과 → [A4](acceptance.ko.md#a4) |

### 세 관점과 한 원본

- **Entity**는 발생·소멸·이력을 추적할 때의 개체다. 재사용된 슬롯은 같은 개체가 아니다. 원천 키에 월드 계보, 원본 ID, 발생 세대를 포함한다.
- **Collection**은 같은 판에서 어떤 개체·행·구간이 포함되는지를 정한다. 기존 선택·그룹화·집계를 사용한다. 행 순서가 달라져도 기여 키로 중복을 검출한다. 합의 반올림 순서도 고정한다.
- **Field**는 `F(source, revision, t, q) → value`라는 부분 함수다. `q`는 점, 셀, 영역 또는 방향을 가진 광로다. 범위 밖·시점 불일치·미상은 값 0과 구별한다. 절차식은 매개변수 판과 시드, 상태장은 소유자가 확정한 판을 참조한다.
- 예를 들어 입자 행의 질량을 셀 부피로 나누어 더하면 부피 밀도를 얻는다. 구간 합산에는 셀 측도가 필요하다. 재표본화로 잃은 충돌 이력을 되살릴 수 없다. 개체별 응답이 계속 필요하면 원래 행이나 무손실 대응표를 보유한다.

<a id="meaning"></a>

## 2. 최소 선언과 호환성

**선언에서 고정할 의미**, **실행할 때 허가받는 판**, **관측자가 요구하는 증거**를 분리한다. 그래야 컴파일한 식을 다른 월드와 장치에서 재사용할 수 있다. 아래 레코드는 닫힌 스키마로 검사하며 유한한 수와 안전한 정수만 받는다. 생략 가능한 항목은 조건이 성립하는 시점에 필수가 된다.

| 위치 | 필수 내용 | 검사 규칙 |
| --- | --- | --- |
| 원천 `id, owner, domain` | 문서 안에서 유일한 이름, 원천을 발행하는 역할, `space, axes, unit, clock, boundary` | `xz` 또는 `xyz`, 길이 단위, 기준 좌표계, 생산 시계, 경계 정책을 명시한다. 실제 범위와 유효 시각은 바인딩한다 |
| 값 `value` | `shape, quantity, unit, support` | 스칼라·3성분 벡터, 물리적 의미, 단위, 점·셀 평균·셀 총량·면 유량·경로 적분 중 하나. 방향량은 기준 방향·입체각, 광학량은 대역과 선형 색 기준을 추가한다 |
| 결합 조건 | 기준 원점과 판, 축 순서, 변환 ID, 공간 범위, 생산 틱과 유효 구간, 원천별 기여 범위 | 서로 다른 기준은 명시적 변환 후에만 결합한다. 같은 시점의 서로 다른 생산자는 공통 확정 판이나 기록된 시간 대응이 필요하다 |
| 읽기 요청 | 목적, 대상과 범위, 요구 채널, 기준 및 최대 오차, 지연 한도, 손실 허용 여부 | [관측 계약](runtime.ko.md#read)에서 권한과 증거를 각각 검사한다. 권한·핸들·기기 정보는 저작 데이터에 넣지 않는다 |
| 변화 규칙 | 단일 소유자, 읽기·쓰기 집합, 시간 창, 양·경계·외부 교환, 보존량, 잃어서는 안 되는 정보, 적용 법칙과 버전 | 원천의 쓰기 범위가 겹치면 동일 소유자의 단일 변경 집합으로 묶는다. 그 밖의 중복 쓰기와 알 수 없는 효과는 거절한다 |

**좌표와 측도**　`xz`를 `xyz`로 읽으려면 고정 Y와 단면, 두께를 갖는 돌출, 방향을 따른 적분 중 하나를 명시한다. 단면의 미분은 접평면 성분만 준다. 위치는 평행이동을 포함하고 속도는 선형부, 기울기는 역전치로 바꾼다. 부피 밀도는 보존 대상 질량을 변환된 부피로 다시 나눈다. 역변환이 없거나 움직이는 좌표계의 상대 속도가 빠지면 거절한다. 타일은 하한 포함·상한 제외로 소유하고 전역 끝점은 마지막 셀에 귀속한다. 보간용 이웃은 읽기 전용이다. 표본 경계 `reject, clamp, wrap`과 물질 경계 `closed, periodic, open`은 별도다. 공급자가 지원하지 않는 경계를 암묵적으로 바꾸지 않는다.

**단위**　[기존 단위표](../../../packages/engine/src/units/catalog.ts#L6)의 변환과 온도점·차이 구분을 유지한다. v1에 필요한 `m^3, kg/m^3, kg/s, kg/(m^2*s), m^2/kg, 1/m, K/m, J, W, J/kg, J/K, W/m^2, W/(m^2*sr)`를 기존 카탈로그와 변환 검사에 추가한다. 기존 체적 입력 `m^-1`은 어댑터에서 의미가 소광일 때만 `1/m`로 정규화한다. 각 운동량·토크·에너지는 물리량 태그로 구별한다. `N*m`로 선언한 토크를 에너지로 읽지 않는다. `kg/m^3 × m^2/kg → 1/m`에는 같은 성분·대역의 계수가 있어야 한다. 광도 단위에서 복사 에너지로의 암묵 변환은 허용하지 않는다.

**통계와 특수 값**　표본에는 모집단·측도·가중치 합·시드 규칙·지지 영역, 통계에는 추정량과 잃은 채널을 붙인다. 공간 상관이 필요한 확률장에 독립 난수를 대신 쓰지 않는다. 부호 거리에는 내부 부호, 거리 단위와 실제 거리 보증을 요구한다. 임의의 변형 뒤에는 거리 보증을 지운다. 위상 공간, 텐서, 전 파장, 임의의 의미 분류는 v1의 범용 수치 타입에서 제외한다. 고정 방향·대역, 성분별 스칼라와 개체별 행으로 표현 가능한 부분만 지원한다. [확장 조건](coupling.ko.md#extend)을 따른다.

<a id="api"></a>

## 3. 공개 표면과 호출

[공개 경로 조사](analysis-engine.ko.md#discovery)와 `패키지명.함수명` 호출 규칙에 따라 `everlight-engine/field`에 추가한다. 루트의 기존 이름, [단위 표본과 XZ 읽기](../../../packages/engine/src/field/index.ts#L12), [XYZ 객체](../../../packages/engine/src/field/volume.ts#L112), 행의 열을 읽는 `operation.field`는 그대로 둔다. 새 선언은 모듈 네임스페이스를 사용한다.

| 신규 공개 이름 | 입력과 반환 | 책임과 제한 |
| --- | --- | --- |
| `field.define(id, spec)` | 원천 설명 → `Source<T>` | 이름과 의미만 선언한다. 소유권과 실데이터는 호스트가 대조한다 |
| `field.derive(id, rule, inputs, parameters)` | 버전 있는 순수 규칙, 순서 있는 원천·파생 참조, 유한한 데이터 → `Derived<T>` | 두 결과 모두 `Ref<T>`로 다시 합성한다. 등록한 서명에서 결과 의미를 추론한다 |
| `field.at(ref, point)` | 축별 숫자 또는 수치 Operation → `operation.Operation<T>` | 원천 좌표 단위의 점 읽기다. 물리적 시점은 열린 읽기 문맥에서 한 번 고정한다. 영역·광로는 해당 영역·광로 규칙으로 먼저 변환한다 |
| `field.exchange(id, spec)` | [변경 선언](runtime.ko.md#change) → `Exchange` | 수신자와 보존 규칙을 선언한다. 호출 자체는 아무것도 변경하지 않는다 |
| `field.compile(document, options)` | 선언 또는 저장 형식과 규칙 목록 → `Result<Program>` | 순수한 링크와 검사를 수행한다. 성공 후 `program.document`와 `program.explain()`으로 정규형과 근거를 얻는다 |
| `program.open(binding)` | 유효한 관측, 원천별 읽기 제공자, 요구 조건 → `Result<Reader>` | `reader.read(inputs)`는 `Result<Reading<T>>`, `reader.release()`는 중복 호출 가능하다. 거절·해제 후 재사용하지 않는다 |
| `program.link(binding)` | 소유 역할·월드 범위·상태 스키마·법칙 구현 → `Result<Contribution>` | 기존 Execution에 넣을 단위 선언, 동기 단계, 저장 기여자를 제공한다. 권한 확인과 시간 전진은 기존 호스트가 맡는다 |

**신규 저작 예시**　아래는 단위가 같은 두 소광장을 더하고 한 점의 두 배 값을 읽는 03의 타입·직렬화 시험 입력이다. `add@1`은 두 원천의 실제 기여가 겹치지 않을 때만 성립한다.

```ts
import * as field from 'everlight-engine/field'
import * as operation from 'everlight-engine/operation'

const domain = { space: 'Room', axes: 'xyz', unit: 'm', clock: 'game', boundary: 'reject' } as const
const value = {
  shape: 'scalar', quantity: 'extinction', unit: '1/m', support: 'point',
  band: 'visible', basis: 'linear',
} as const
const mist = field.define('mist', { owner: 'weather', domain, value })
const dust = field.define('dust', { owner: 'matter', domain, value })
const total = field.derive('total', 'add@1', [mist, dust], {})
const local = field.at(total, { x: 0.5, y: 0.5, z: 0.5 })
const compiled = field.compile({
  fields: [mist, dust, total],
  outputs: { twice: operation.math.multiply(local, 2) },
  exchanges: [],
}, {})
```

`outputs`는 이름별 Operation이다. `Reading`은 `{ values, evidence, revision, at }`를 갖는다. 각 출력은 같은 이름의 단위와 근거에 대응한다. 위 성공 결과의 `values.twice`는 원천이 각각 0.2와 0.1이면 허용 반올림 내 0.6이다. 같은 먼지를 두 번 공급하면 0.6을 반환하기 전에 실패한다. 상수 배수는 무차원이다. 외부 입력은 `options.inputs`에 이름별 물리량·단위·형상 스키마를 넣고 기존 `operation.inputs`로 참조한다. 일반 Operation의 결과 의미를 추론할 수 없으면 원시 숫자로만 쓸 수 있고 물리량이 필요한 출력·변경에 다시 연결할 수 없다.

**신규 읽기 예시**　호스트가 [승인한 관측과 공급자](runtime.ko.md#read)를 `binding`으로 건넨다. 예시에는 외부 숫자 입력이 없다. `open`은 관측의 소유권을 가져가지 않으며 `release`는 이 읽기가 잡은 세션과 페이지 참조만 닫는다. 호스트가 관측을 해제하면 이후 읽기는 실패한다.

```ts
if (compiled.ok) {
  const opened = compiled.value.open(binding)
  if (opened.ok) {
    try {
      const result = opened.value.read({})
      if (result.ok) console.log(result.value.values.twice, result.value.evidence.twice)
    } finally {
      opened.value.release()
    }
  }
}
```

**신규 변경 예시**　다음 항목은 `exchanges`에 넣는 규칙이다. 이벤트가 주는 충격량과 계산한 이동량을 구분한다. 실제 사건 식별자와 기준 판은 [호스트 입력](runtime.ko.md#change)에 있다.

```ts
const lift = field.exchange('lift', {
  owner: 'matter', clock: 'game', rule: 'sand.lift@1',
  from: 'groundA', to: 'airA', input: 'contact',
  quantity: 'mass', unit: 'kg', preserve: ['mass', 'component', 'history'],
  boundary: 'closed', timing: 'window',
})
```

`groundA, airA, contact`는 동일 문서의 선언 ID다. `input`은 읽기 전용이며 `from, to`는 소유자가 쓰는 몫이다. 규칙별 추가 읽기·쓰기는 등록 서명의 명명된 슬롯과 선언의 `bindings`에서 확장한다. 서명에 없는 접근은 금지한다. 표본을 생성하는 공급자는 이 인터페이스로 원본 변경 권한을 얻지 못한다.

이 예에서 `groundA`는 XZ 지표 셀, `airA`는 XYZ 공중 셀의 **질량 총량**이다. 면적이나 부피가 달라도 kg 단위의 이동량은 같다. `sand.lift@1`은 지표 셀과 그 위 공중 셀을 잇는 명시적 공간 대응을 요구한다. `contact`는 Physics가 작용점별로 발행한 접촉 사건이다. 선언의 `quantity, unit`은 옮기는 양이고, 규칙 서명의 입력은 법선 충격량 N·s다. [접촉 반응표](coupling.ko.md#sand)로 양을 결정한다. `timing: 'window'`는 해당 시계의 사건 창을 요구한다. 시간 평균 힘이나 한 시점의 최신 사건과 호환되지 않는다.

<a id="ir"></a>

## 4. 저장 문서에서 실행까지

1. **검사**　저작 배열은 변경 없이 복사하고, `kind: "field", version: 1`인 문서로 정규화한다. `fields`는 ID 순의 원천 또는 `{id, rule, inputs: id[], parameters}`, `outputs`는 이름별 [Operation 문서](../../../packages/engine/src/operation/normal.ts#L21), `inputs`는 이름별 데이터 스키마, `exchanges`는 ID 참조만 갖는 변경 배열이다. 옵션의 입력 스키마를 저장하며 재링크 시 모순을 거절한다. 중복 ID, 누락·가려진 참조, 비유한 수, 미지 버전·키·순환 객체, 함수·버퍼·세션은 거절한다. 입력 피연산자 순서는 보존한다.
2. **의미 해석**　버전별 규칙 서명은 입력·출력 물리량, 허용 측도와 축, 시점, 효과, 정보 손실, 오차 전파법을 갖는다. 모든 도달 가능한 원천과 변경 집합을 도출한다. 정의되지 않은 파생 순환은 실패한다. 시간 지연과 공동 반복은 [결합 경계](coupling.ko.md#cycle)에서만 허용한다. ID가 같아도 규칙의 서명 버전이 다르면 재링크한다.
3. **기존 연산에 연결**　`field.at`은 [Operation의 호출 형식](../../../packages/engine/src/composition/record-language.ts#L87)으로 내린다. 내부 query 포트 `vfAtXZ`는 `[id,x,z]`, `vfAtXYZ`는 `[id,x,y,z]`를 받는다. 첫 인자는 문서에 등록된 리터럴 ID다. 이름을 이어 붙이지 않아 [최대 길이 ID](../../../packages/engine/src/identifier.ts#L3)도 그대로 쓴다. 위 예시의 `local`은 `{ op: 'vfAtXYZ', args: ['total',0.5,0.5,0.5] }`다. 동적 원천 ID·예약 포트 덮어쓰기·인자 수·축 누락은 거절한다. [기존 읽기 포트](../../../packages/engine/src/field/operations.ts#L12)와 [operation.compile](../../../packages/engine/src/operation/compile.ts#L8)을 사용한다. `inputs`는 검증 스키마로 복구한다. 산술·행·함수식의 정규화와 공통 부분 공유를 다시 구현하지 않는다.
4. **세션 격리**　검사된 계획에는 원천의 실제 값이나 월드가 없다. [기존 세션 문맥](../../../packages/engine/src/operation/session.ts#L29)의 `processor`를 통해 읽기 전용 바인딩을 얻는다. 첫 `reader.read(inputs)`가 유효성을 확인한 뒤 연산 세션을 열고 후속 호출은 입력을 갱신한다. 실패 시 과거 성공값을 새 결과로 내지 않는다. 전역 가변 포인터를 두지 않는다. 한 번의 읽기 안에서 같은 공급자·시점·범위·정밀도·피연산자에 대해서만 중복 접근을 줄인다. 미사용 분기는 계산·적재하지 않는다. [호스트 포트가 있는 기존 경로](../../../packages/engine/src/operation/plan.ts#L184)의 결합 최적화가 꺼질 수 있으므로 최적화 여부를 실제 계획에서 확인한다.
5. **설명과 교체**　`explain()`은 입력 경로, 정규형, 연산과 포트, 원천·기여·읽기·쓰기 집합, 변환식, 요구 증거, 거절한 후보와 이유를 반환한다. 실측·선택 결과는 별도 세션 기록이다. 편집은 새 정규형을 검사한 뒤 틱 경계에서 교체한다. 단위·상태 스키마·소유자 변경에는 명시적 이전 경로가 없으면 이전 판을 유지한다.

`options.rules`는 키와 버전, 직렬화할 수 있는 서명, 호스트의 순수 전개 함수 또는 도메인 단계 구현을 짝지은 지역 등록표다. 같은 이름의 덮어쓰기, 저작 데이터가 지정하는 동적 코드 적재, 암묵적인 전역 등록은 금지한다. 첫 외부 확장 시험은 농도×계수 식과 폐쇄계의 두 저장량 교환이다. 컴파일·실행·저장에는 같은 서명 식별자를 확인한다.

### 첫 연결에 필요한 규칙 서명

| 순수 규칙 키 | 입력과 매개변수 | 결과 |
| --- | --- | --- |
| `add@1` | 두 동일 좌표·시점·물리량·측도와 호환 단위 | 공통 단위의 합. 같은 물질의 중첩 기여는 합산 전에 검사 |
| `slice@1` | XYZ 원천과 고정 Y 길이 | 같은 시각의 XZ 단면. 기울기는 X·Z 성분으로 제한 |
| `density@1` | 셀 총질량과 셀별 양의 부피 | `kg/m^3` 셀 평균. 점 복원에는 셀 내부의 균일 가정 또는 지정한 재구성 규칙이 필요 |
| `extinction@1` | 밀도, 계수, 성분·대역, 복원 방식 | `1/m` 소광. 균일 셀은 구간별 상수로 복원하고 경계는 원천과 동일 |
| `transmittance@1` | 소광과 길이 단위가 있는 변위 벡터, 광로·대역 ID | `field.at`에 준 시작점부터 지정한 변위까지의 무차원 투과율. 가림 깊이가 변하면 광로와 증거도 다시 계산 |

v1의 기본 규칙은 위 다섯 가지다. 물질 이동과 열 교환은 [변경 법칙](coupling.ko.md)으로 등록한다. 레거시 체적 자료는 [유효 시각 검사](../../../packages/engine/src/field/volume.ts#L112)에 생산자의 실제 시각을 전달한다. `sampledAt ≤ t ≤ expiresAt`을 통과하더라도 읽기 권한의 상한은 제외한다. 시각이 없는 미분·적분 경로는 먼저 같은 판에서 유효성을 확인하고 그 판의 불변 표본에만 적용한다.

<a id="algebra"></a>

## 5. Field Algebra의 공개 경계

[제안서 §8의 70개 후보 대조](analysis-algebra.ko.md#inventory)에 대한 배치다. 각 행의 이름은 요구하는 의미다. 공개 함수를 70개 추가하지 않는다.

| 후보 | v1에서 처리할 위치 |
| --- | --- |
| `constant`, `field`, `fromFunction` | 기존 상수·순수 함수 선언과 원천 참조. 직렬화할 수 없는 콜백은 거절 |
| `fromCollection`, `fromSamples`, `fromGeometry`, `fromTexture` | 집계·격자·거리·표본 어댑터. 좌표, 측도, 필터와 유효 범위를 지정 |
| `fromDistribution`, `fromSpectrum` | 가중치 있는 제한된 모집단·고정 대역만 지원. 임의 분포 복원과 전 파장은 미지원 |
| `compose`, `combine`, `add`, `subtract`, `multiply`, `divide`, `blend`, `mask`, `remap` | 기존 함수·산술·조건 합성. 물리량, 0 분모, 기여 중복과 혼합 가중치 검사 |
| `transform`, `warp`, `project`, `convolve`, `filter` | 명시적 좌표 변환·단면·투영과 유한한 이웃 필터. 판정에 필요한 보증이 사라지면 재평가 |
| `sample`, `gradient`, `divergence`, `curl`, `laplacian`, `integrate`, `interpolate` | 기존 공간 연산과 유한차분·합산을 조합한다. 축, 시각, 간격, 경계, 적분 측도가 맞을 때만 연결 |
| `distance`, `falloff`, `restrict`, `extend` | 거리·감쇠 식과 정의역 제한·확장. 영역 밖 값을 임의의 0으로 채우지 않음 |
| `uniform`, `gaussian`, `poisson`, `weighted`, `mixture`, `condition`, `correlate` | 고정 키 균등 표본과 유한 가중·조건부 혼합을 우선한다. 정규·포아송·상관 모델은 지정된 공급자가 없으면 거절 |
| `expectation`, `variance`, `covariance`, `histogram`, `resample`, `estimate` | 행 집계·모멘트·통계 공급자. 가중치와 표본 규칙을 기록한다. 독립성·오차 상한은 별도 입증 |
| `evolve`, `advect`, `diffuse`, `transport`, `accumulate`, `decay`, `react`, `source`, `sink`, `relax`, `oscillate`, `propagate` | 시간식·기존 이류·구간 합산 또는 [도메인 법칙](coupling.ko.md). 보존 수송과 열 교환에는 지정된 해법이 필요하다. 범용 반응·확산·파동 솔버는 제공하지 않는다 |
| `materialize`, `aggregate`, `reconstruct`, `refine`, `coarsen`, `partition`, `stream`, `cache`, `invalidate`, `quantize`, `observe` | 기존 Observation·Representation과 저장 계층에 맡긴다. 손실을 기록하고 상태를 넘길 때만 변경 절차를 적용한다 |

[기본 연산 심사](analysis-algebra.ko.md#primitive) 결과를 유지한다. 점의 역추적만으로 압축 유동의 양을 지킬 수 없고, 두 셀의 독립 저장만으로 부분 복구를 막을 수 없다. 전자는 도메인의 면 수송식, 후자는 한 소유자의 공동 확정과 [단일 저장 항목](runtime.ko.md#save)으로 해결한다. 따라서 v1에서 신규 전역 opcode와 분산 확정 연산은 채택하지 않는다. 독립된 쓰기 권한 둘을 반드시 함께 확정해야 하는 실제 사례가 생기면 기존 합성의 실패 입력, 대안, 비용, 직렬화와 검증 방법을 갖춰 헌법 §5.1·§15 심사를 다시 거친다.
