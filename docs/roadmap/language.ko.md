# 기반 타입과 게임 언어

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

거리와 시간처럼 의미가 다른 값을 구분하고, 조건·이벤트·효과를 조합해 새로운 규칙을 만든다.

[Foundation](#foundation) · [Game Algebra](#game-algebra) · [오류 처리](#오류-처리)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Foundation

**현재 범위** — [시간·확률 타입](../../packages/engine/src/composition/schema.ts), [시드 기반 노이즈](../../packages/engine/src/field-noise.ts), [위상 정렬](../../packages/engine/src/composition/graph.ts)과 JSON 검증을 사용한다. 아래 거리와 시간의 차원 연산은 설계 예시다.

식별자·단위·스키마와 자료구조를 공유한다. 100 m를 5초로 나누면 속도 20 m/s가 된다. 거리와 시간을 더하는 식은 타입 검사나 선언 검증에서 거부한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/foundation/core` | `@engine/core` | 공통 타입, 식별자, 기본 선언 규격 |
| `@engine/foundation/types` | `@engine/types` | 제네릭, 타입 추론, 타입 제약 |
| `@engine/foundation/schema` | `@engine/schema` | 스키마 정의, 합성, 검증 |
| `@engine/foundation/collections` | `@engine/collections` | 배열, 집합, 맵, 큐, 우선순위 큐 |
| `@engine/foundation/binary` | `@engine/binary` | 바이너리 인코딩 및 디코딩 |
| `@engine/foundation/math` | `@engine/math` | 벡터, 행렬, 쿼터니언, 수치 연산 |
| `@engine/foundation/units` | `@engine/units` | 거리, 질량, 속도, 시간, 온도 단위 |
| `@engine/foundation/random` | `@engine/random` | Seed, PRNG, 결정론적 난수 |
| `@engine/foundation/statistics` | `@engine/statistics` | 확률분포, 표본 추출, 가중치 |
| `@engine/foundation/geometry` | `@engine/geometry` | 기하학, 교차 검사, 공간 변환 |
| `@engine/foundation/graph` | `@engine/graph` | DAG, 그래프 탐색, 위상 정렬 |
| `@engine/foundation/hash` | `@engine/hash` | 해시, 콘텐츠 식별, 변경 감지 |
| `@engine/foundation/serialization` | `@engine/serialization` | 직렬화, 역직렬화, 스키마 버전 |
| `@engine/foundation/diagnostics` | `@engine/diagnostics` | 오류, 경고, 진단 정보 |
| `@engine/foundation/noise` | `@engine/noise` | Perlin, Simplex, Worley, FBM |
| `@engine/foundation/field` | `@engine/field` | Scalar, Vector, SDF Field |
| `@engine/foundation/sdf` | `@engine/sdf` | Signed Distance Field |

```ts
const velocity = divide(
    meters(100),
    seconds(5),
);

// Velocity: 20 m/s
```

## Game Algebra

**현재 범위** — [공개 DSL](../../packages/engine/src/composition/dsl.ts)에서 compose, override, when, wait, sequence, parallel 등을 사용할 수 있다. [작동하는 예제](../guides/language/composition.ko.md)의 emit은 호스트에 수치 출력을 전달한다. 아래 애니메이션·음향 호출은 제안이다.

모든 도메인이 공유하는 기본 요소와 합성 연산을 정의한다. 예를 들어 전투와 UI는 같은 `sequence`와 `parallel`로 순서와 동시 실행을 표현하고 각 효과에 맞는 타입을 검사한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/algebra/laws` | `@engine/algebra` | 합성 규칙, 항등원, 결합 연산 |
| `@engine/algebra/primitive` | `@engine/primitive` | 최소 선언 단위 및 등록 규격 |
| `@engine/algebra/composition` | `@engine/composition` | `compose`, `extend`, `override`, `remove` |
| `@engine/algebra/combinators` | `@engine/combinators` | `pipe`, `map`, `flatMap`, `fold` |
| `@engine/algebra/expression` | `@engine/expression` | 계산식, 값, 변수, 연산 그래프 |
| `@engine/algebra/predicate` | `@engine/predicate` | 조건, 비교, 논리 연산 |
| `@engine/algebra/control` | `@engine/control` | 분기, 반복, 선택, 패턴 매칭 |
| `@engine/algebra/effect` | `@engine/effect` | 부수 효과, 상태 변경, 실행 결과 |
| `@engine/algebra/temporal` | `@engine/temporal` | 시간, 지연, 주기, 지속시간 |
| `@engine/algebra/concurrency` | `@engine/concurrency` | 병행 실행, 취소, 동기화 |
| `@engine/algebra/reactive` | `@engine/reactive` | Signal, Computed, Binding, 변경 전파 |
| `@engine/algebra/stream` | `@engine/stream` | 이벤트 스트림, 변환, 병합 |
| `@engine/algebra/event` | `@engine/event` | 타입 기반 이벤트 발행 및 구독 |
| `@engine/algebra/state` | `@engine/state` | 상태 조회, 변경, 스냅샷 |
| `@engine/algebra/statechart` | `@engine/statechart` | 상태 머신, 계층적 상태 전이 |
| `@engine/algebra/relation` | `@engine/relation` | 관계, 연결, 소유권 |
| `@engine/algebra/constraint` | `@engine/constraint` | 제약 정의 및 해결 |
| `@engine/algebra/query` | `@engine/query` | 선언형 데이터 조회 |
| `@engine/algebra/context` | `@engine/context` | 실행 범위, 의존성, 환경 |
| `@engine/algebra/resource` | `@engine/resource` | 리소스 획득, 사용, 해제 |
| `@engine/algebra/lifecycle` | `@engine/lifecycle` | 생성, 활성화, 비활성화, 제거 |
| `@engine/algebra/module` | `@engine/module` | 모듈, 심볼, import, export |

```ts
sequence(
    wait(seconds(1)),
    parallel(
        playAnimation("appear"),
        fadeIn(),
        playSound("appear"),
    ),
    emit(Appeared),
);
```

### 오류 처리

**엔진 필수 · 공통 합성 연산.** [설계 헌법 제6장](../../rules/constitution/README.md)에서 정한 원칙에 따라 오류와 결과를 데이터로 표현한다. 복구 규칙을 적용한 효과도 다른 `sequence`나 `parallel` 안에 넣을 수 있어야 한다. 아래 연산 이름과 규칙은 [오류 모델 설계안](../guides/architecture/error-model.ko.md)이며, 현재 공개 API는 [합성 가이드](../guides/language/composition.ko.md)를 따른다.

| 책임 | 연산 후보 | 합성 규칙 |
| --- | --- | --- |
| 결과와 원인 | `ok`, `err` | 결과에 성공 값 또는 오류 데이터를 담는다. 오류를 감쌀 때 최초 원인과 선언 경로를 보존한다. |
| 조건과 실패 | `ensure`, `reject`, `fail` | 조건 불충족에 따른 규칙 거부와 실행 실패를 구별한다. 기존 `guard`는 조건이 거짓이면 본문을 건너뛴다. |
| 선택적 복구 | `matchError`, `onError`, `recover`, `fallback` | 지정한 실패에만 대응한다. 일치하지 않는 오류는 바깥으로 전파한다. |
| 상태 확정 | `atomic` | 묶은 작업이 성공한 경우에만 변경과 출력을 함께 확정한다. |
| 시간과 취소 | `retry`, `backoff`, `timeout`, `cancel` | 재시도 조건과 한도를 선언한다. 취소된 작업은 재시도하지 않는다. |
| 범위와 정리 | `boundary`, `using`, `finalize` | 실패가 영향을 주는 범위를 정하고 성공·실패·취소 시 획득한 자원을 해제한다. |

기존 후보 중 `foundation/types`와 `foundation/diagnostics`가 결과와 오류 정보를, `algebra/control`과 `algebra/effect`가 실패 분기와 복구를 담당한다. 시간과 자원 정책은 `algebra/temporal`, `algebra/concurrency`, `algebra/resource`에 연결한다.

## 검증 예시

등장 연출 전체를 다른 시퀀스에 넣어도 대기 시간과 완료 이벤트의 순서가 유지되는지 확인한다. 합성의 결합 법칙과 항등원은 [기존 합성 테스트](../../tests/composition.test.ts)에서 다룬다.
