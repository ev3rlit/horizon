# Everlight Gameplay Ability System

**게임플레이 피처 설계안 · Everfense의 `gas-ts` 이식과 선언형 전환**

[피처 목록](../README.md) · [설계 헌법](../../../rules/constitution/README.md) · [현재 능력 API](../../guides/gameplay/gameplay.ko.md) · [개발 순서와 인수 테스트 · 11~18절](development.ko.md) · [세 작품을 완성하는 Persistent 개발 프롬프트](prompt.ko.md)

마법사가 화염구를 시전한다. 마나를 한 번 지불하고, 투사체가 적중하면 피해와 화상을 적용한다. 화상이 세 번 겹친 상태로 저장했다가 다시 열어도 남은 피해, 만료 시점, 연출의 종료가 일치해야 한다. 게임 제작자는 화염구의 비용이나 적중 효과만 교체해 다른 주문을 만들 수 있어야 한다.

이 문서는 그 경험을 구현할 **설계와 인수 조건**을 다룬다. 기존 구현은 소스 링크로, 목표 API는 의사 코드로 구분한다. 첫 비교 대상은 원본의 [세 가지 공통 전투 사례](development.ko.md#11-원본-테스트-이전과-차등-검증)다. 실제 게임 전환은 [Foxglove](development.ko.md#12-foxglove-전환)에서 검증한다.

## 1. 목표와 범위

Everfense의 TypeScript 패키지 `@everfense/gas`가 구현한 Gameplay Ability System(GAS)의 동작과 도메인 지식을 Everlight에 이식한다. 게임 제작자가 능력, 효과, 상태, 비용, 대상, 시간, 연출을 데이터로 선언하고 함수로 합성한다. 컴파일러가 의존성과 제약을 검증하고 공통 런타임이 실행한다.

| 구분 | 달성할 결과 |
| --- | --- |
| 원본 동작 보존 | 같은 초기 상태와 명령에서 속성, 태그, 비용, 효과, 실행 순서, 실패와 정리 결과를 대조할 수 있다. |
| Everlight 통합 | 기존 게임플레이 API를 사용하는 게임이 계속 동작한다. 공통 IR로 표현한 능력은 다른 시스템과 동일한 시간·트랜잭션·관측 계약을 따른다. |
| 제작 경험 | 한 능력의 일부를 검사·교체해 새 능력을 만든다. 기본 기능과 사용자 확장은 같은 공개 규격을 사용한다. |
| 실제 적용 | 기존 Foxglove를 전환하고 타워 디펜스와 턴제 전략 로그라이크를 새로 제작한다. 세 작품의 플레이와 저장·복원을 검증하고 별도 소비자 프로젝트와 비전투 시험에서도 같은 합성을 사용한다. |

원본 API의 이름과 내부 클래스 경계는 변경할 수 있다. 보존할 동작, 의도적으로 바꿀 동작, Everlight에서 추가할 기능은 테스트에서 구분한다. 저장·복원과 네트워크 연동은 Everlight에서 별도로 입증할 범위다.

## 2. 설계 원칙과 판단 기준

작업 전에 [저장소 지침](../../../AGENTS.md), [헌법 전문](../../../rules/constitution/README.md), 원본 저장소의 `AGENTS.md`를 읽는다. 헌법 제14장을 설계와 리뷰의 기준으로 삼고 제15장의 절차에 따라 기본 연산을 검토한다.

- **도메인과 의미 우선** — 값의 단위, 상태 전이, 소유 관계, 사건, 제약, 실패 시 확정 범위를 먼저 정의한다.
- **선언과 합성** — 규칙과 실행 흐름을 분석 가능한 데이터로 표현한다. 합성 결과를 다시 합성하고, 내부 구성을 탐색·편집하며 원본과 변경 출처를 추적한다.
- **도메인 독립성과 교차 합성** — 코어는 구체적인 전투 규칙을 전제하지 않는다. 도메인 간 연결에 필요한 시간, 좌표, 값의 범위 변환을 명시한다.
- **동일한 확장 체계** — 기본 패키지도 사용자에게 공개한 타입, 스키마, 합성 연산과 검증 규격으로 구성한다. 읽기·쓰기와 외부 효과를 선언한다.
- **표현 독립성과 실행** — TypeScript, JSON, YAML의 의미를 공통 IR로 보존한다. 결정론 범위를 밝히고 성능은 측정값으로 판단한다.

리뷰에서는 원자료에서 놓친 경계 조건, 적용한 방법과 도구, 구현과 독립적인 판정 근거, 같은 연산으로 새롭게 표현할 수 있는 사례를 확인한다.

## 3. 원본 코드와 동작 기준

두 저장소가 같은 상위 폴더에 있을 때 대상 루트는 `horizon/`, 원본은 `../everfense/packages/gas-ts/`다. 조사한 패키지 버전은 `0.5.0`이다. 작업 시작 시 양쪽의 버전과 미커밋·미추적 파일을 다시 확인한다. 원본의 현재 작업본을 읽기 전용으로 취급하고 생성물이 생기는 검사는 임시 복사본에서 수행한다.

| 원본 패키지 기준 경로 | 확인할 계약 |
| --- | --- |
| `package.json`, `README.md`, `docs/RFC-0001-portable-gas.md`, `docs/RFC-0002-gas-extensions.md` | 공개 진입점, 의도, 선택 확장, 범위 경계 |
| `src/index.ts`, `src/definitions.ts`, `src/content.ts`, `schema/definition.schema.json` | 선언 형식, 등록과 봉인, 번들 검증, 버전과 참조 오류 |
| `src/runtime.ts`, `src/contracts.ts`, `src/ability-policy.ts` | 세션과 개체 수명, 활성화 정책, 상태 전이, 거절·오류·확정 경계 |
| `src/attributes.ts`, `src/resources.ts`, `src/tags.ts`, `src/unicode15.ts` | 수치 집계, 기여별 소비, 계층 질의, 문자 판정 |
| `src/tasks.ts`, `src/events.ts`, `src/completions.ts`, `src/deadlines.ts` | 구독, 재진입, 완료 큐, 시간 진행과 취소 순서 |
| `src/cues.ts`, `src/cue-router.ts`, `src/targeting.ts`, `src/host.ts` | 연출과 대상 선택 수명, 외부 자원 소유권 |
| `src/extensions.ts`, `src/profiles/*` | 계산, 지불, 보상, 조건, 스택 키, 선택 프로파일 |
| `tests/`, `tests/fixtures/`, `examples/`, `demo/`, `benchmarks/` | 경계 조건, 실제 사용 방식, 관측 결과, 부하 분포 |

Unreal Engine GAS의 용어는 도메인을 이해하는 데 활용한다. 호환성은 현재 gas-ts 구현과 테스트로 판정한다. README, RFC, 코드가 서로 다르면 최소 재현 사례로 차이를 확인한다. 예를 들어 원본의 Live 캡처 설명은 범위 안내와 일치하지 않으므로 실제 갱신과 출처 폐기를 각각 시험한다. 원본 결함을 개선할 때는 기존 결과와 변경 이유를 회귀 테스트에 남긴다.

## 4. Everlight에서 재사용할 기능

| 기존 구현 | 먼저 확인할 사항 |
| --- | --- |
| [능력](../../../packages/engine/src/gameplay/ability.ts) · [전투](../../../packages/engine/src/gameplay/combat.ts) | `ability`의 동기 원자성, `spend`의 잔액 조건, `cooldown`의 절대 시각, `damage`의 하한, `combatant`와 `strike`의 조합 |
| [대수](../../../packages/engine/src/composition/algebra.ts) · [DSL](../../../packages/engine/src/composition/dsl.ts) · [관계](../../../packages/engine/src/composition/relations.ts) | 조건, 값, 실행 순서, 대상, 출처와 소유 관계를 표현하는 연산 |
| [수치 변경](../../../packages/engine/src/composition/modifiers.ts) · [이벤트](../../../packages/engine/src/composition/events.ts) | 기본값과 기여, 변경 알림, 효과 수명, 실패 시 누출 여부 |
| [실행 계획](../../../packages/engine/src/composition/plan.ts) · [시뮬레이션](../../../packages/engine/src/composition/simulation.ts) · [스냅샷](../../../packages/engine/src/composition/snapshot.ts) | 실행 상태의 소유자, 검증과 확정, 복원 가능한 상태 |
| [예약](../../../packages/engine/src/composition/schedule.ts) · [실행 재개](../../../packages/engine/src/composition/continuation.ts) · [시간](../../../packages/engine/src/chrono/) | 마감 시각, 같은 틱의 순서, 중단된 작업과 예약 복원 |
| [도메인](../../../packages/engine/src/domains/) · [플러그인](../../../packages/engine/src/plugins/) · [스키마](../../../packages/engine/src/schemas/) · [검사](../../../packages/engine/src/inspection/) | 공개 등록 규격, 참조, 입력 검증, 원문 위치와 디버깅 |
| [신호](../../../packages/engine/src/signals/) · [단위](../../../packages/engine/src/units/) · [AI](../../../packages/engine/src/ai/) · [물리](../../../packages/engine/src/physics/) | 상태 변화, 명시적 변환, 대상 선정, 실제 적중 판정 |
| [애니메이션](../../../packages/engine/src/animation/) · [오디오](../../../packages/engine/src/audio/) · [VFX](../../../packages/engine/src/vfx/) · [UI](../../../packages/engine/src/ui/) | 같은 사건에 반응하는 표현 채널과 자원 정리 |
| [저장](../../../packages/engine/src/persistence/) · [네트워크](../../../packages/engine/src/network/) | 확정된 상태의 저장, 복원, 권한과 복제 범위 |

각 기능을 **기존 연산 사용 → 기존 연산 합성 → 도메인 패키지 확장 → 공통 연산 검토** 순서로 판단한다. 호스트가 필요한 기능과 기존 의미에 충돌하는 기능을 별도로 식별한다. 예를 들어 현재 `spend`는 수정되지 않은 이산 잔액을 전제한다. 보너스가 섞인 자원 지불은 기여별 차감과 환급을 먼저 정의해야 한다.

## 5. 아키텍처와 패키지 경계

```text
TypeScript · JSON · YAML
  → 게임플레이 선언과 함수 합성
  → 타입·단위·참조·제약·의존성 검증
  → 공통 Game IR → 컴파일러 → 실행 계획
  → Everlight 런타임
  → 확정된 상태·이벤트·효과
  → 표현 어댑터 · 저장 · 네트워크
```

원본의 `GasSession`과 `AbilitySystem`이 맡던 책임을 위 경로에 배치한다. 게임 월드, 시계, 이벤트 전달, 상태 저장의 기준은 한 곳에 둔다. 특화된 실행 계획과 데이터 배치는 공통 런타임의 수명, 트랜잭션, 관측, 복원 계약을 따른다.

[기존 게임플레이 패키지](../../../packages/engine/src/gameplay/)에서 시작한다. 분리 후보는 속성·태그, 능력·효과·수치 변경, 자원·지급, 대상·작업, 연출, 실행·프로파일, 질의·검증이다. 실제 의존성과 불변식을 기준으로 모듈을 나눈다. 파일 배치와 공개 이름은 구현 검토 때 확정한다.

- 원본 전체를 감싼 래퍼, 두 런타임의 영구 병행, 형제 저장소에 대한 빌드·실행 의존성을 남기지 않는다.
- 선언에 임의의 함수나 무검증 실행 문자열을 저장하지 않는다. 외부 구현은 식별자, 버전, 파라미터 스키마와 명시적 권한으로 연결한다.
- 전역 가변 상태, 숨은 난수·시간 참조, 코어의 게임별 분기, 게임 규칙의 DOM·Three.js·Web Audio 직접 호출을 피한다.
- 기존 기능과 검증 강도를 유지한다. 임시 호환 경로는 소비자 전환과 회귀 확인 후 제거한다.

## 6. 이식할 도메인과 불변식

아래 항목에 더해 원본의 공개 API와 테스트에서 확인하는 동작도 이식 범위에 포함한다.

### 6.1 Gameplay Tags

계층과 정확 일치, 조상 포함 개수, 사전 등록, 소유 토큰, 독립적인 TagStack, 중첩 All·Any·None 질의, 태그 관계와 변화 이벤트를 지원한다. 활성화에 요구되는 태그와 차단·취소 조건을 구별한다. 두 장비가 같은 태그를 지급하면 한 장비를 해제해도 다른 기여가 남는다. 사전 모드의 미등록 태그와 문자 판정도 검증한다.

### 6.2 Gameplay Attributes

AttributeSet에 기본값(Base), 현재값(Current), 범위, 동적 최대값, KeepValue·KeepRatio 정책, Meta 속성, 규칙과 임계값 태그를 선언한다. 최대값 의존성의 순환을 검출하고 기여 출처와 최종 변경을 관측한다.

원본 `aggregate`의 집계 순서를 다음 식으로 대조한다. 각 합과 곱은 해당 연산의 입력값에 적용한다.

```text
분자 배율 = 1 + Σ(MultiplyAdditive 값 − 1)
분모 배율 = 1 + Σ(DivideAdditive 값 − 1)
계산값 = ((Base + ΣAdd) × 분자 배율 ÷ 분모 배율) × ΠMultiply + ΣAddFinal
결과 = Override가 있으면 마지막 Override 값, 없으면 계산값
```

음수 Multiply, 0 이하의 분모, 유한하지 않은 중간값은 거절한다. Override가 있어도 계산 검증을 건너뛰지 않는다. 범위 제한 시점, 최대값 변경, 여러 Override의 순서와 알림 횟수를 별도로 시험한다.

### 6.3 Gameplay Effects

- **수명** — Instant·Duration·Infinite, 주기 실행과 적용 즉시 실행, 기간 변경, 자연 만료와 조기 제거, 각 시점의 후속 효과를 구분한다.
- **기여** — 스택 키, 상한, 갱신, 만료, 출처별 기여와 제거 순서를 정의한다. 억제와 재개, 면역, 조건부 적용, 태그·능력 지급과 회수, 질의와 일괄 제거를 검증한다.
- **계산** — Scalar, Attribute, SetByCaller, Custom, 공유 Curve, 레벨 배율과 범위 제한을 지원한다. Snapshot은 캡처 시점의 값을 유지한다. Live는 선언한 출처의 변화를 추적하고 출처 폐기 시 관련 기여와 구독을 정리한다.

### 6.4 Gameplay Abilities

**능력 정의**, **개체에 부여한 능력**, **개별 시전**의 식별자와 수명을 분리한다. 부여·회수·레벨 변경, 사전 검사, 활성화·실행·종료·취소·재시작, 활성 그룹, 차단과 상호 취소, 자동·패시브·입력·이벤트 발동을 다룬다.

`canActivate`는 허용 여부와 수집 가능한 실패 이유를 돌려준다. `tryActivate` 성공은 시전 수락을 뜻한다. 시전 도중 비용 확정 전 취소와 확정 후 중단을 따로 표현한다. 종료한 시전은 활성 목록에서 빠지고 이미 확정한 영수증은 정해진 보상 수명 동안 조회할 수 있다.

### 6.5 비용과 재사용 대기시간

자원 존재와 잔액, BaseDebit, 복수 자원, 공유 쿨다운, 보너스 우선 소비, 사용자 지불 정책을 다룬다. 비용과 쿨다운을 각각 확정하거나 같은 원자적 명령에 묶을 수 있다.

- 실패한 확정은 부분 차감, 예약, 태그, 외부 알림을 남기지 않는다. 같은 확정 키의 재시도는 중복 지불을 만들지 않는다.
- 영수증에 실제 차감액과 출처별 기여를 남긴다. 부분 환급의 합은 영수증 한도를 넘지 않으며 같은 보상 키를 다시 제출해도 중복 환급되지 않는다.
- 환급은 해당 시전의 쿨다운 기여만 회수한다. 이후 다른 시전이 지급한 공유 태그를 보존한다.
- 명령이 확정된 뒤 발생한 관찰자 오류는 별도로 보고한다. 성공한 지불과 효과는 유지한다.

### 6.6 Ability Tasks

WaitEvent, WaitDelay, WaitTag, WaitAttribute, WaitInput, WaitEffectEnd, WaitNotice, TargetSelection, HostAction과 All·Any를 공통 실행 흐름에 연결한다. 부모·자식 Scope, 병렬 완료와 경쟁, 실패·취소, 같은 시점의 완료 순서, 중복 완료 방지를 검증한다. 시전 종료·회수·소유자 소멸 시 구독과 예약을 해제한다. 대기 상태는 시뮬레이션 시간으로 진행하고 복원한다. 실제 시간과 브라우저 타이머는 호스트 경계에 둔다.

### 6.7 Targeting

시전자·소유자·출처·대상과 위치·방향·Hit Data·Combat Context를 구분한다. 공간 질의, 관계, 물리, AI를 합성해 단일·복수 대상과 필터를 정한다. 미리보기, 확정, 취소를 분리하고 확정 시 대상의 생존, 세대와 자격을 다시 검사한다. 미리보기 이후 대상이 사라졌을 때의 비용 처리도 검증한다.

### 6.8 AbilitySet과 장비

속성·능력·효과 묶음을 원자적으로 지급·회수한다. 장비 교체, 임시 지급, RemoveOnEnd, 지급 내용 조회를 지원한다. 장비별 출처와 기여를 보존하고 실행 종료까지 필요한 속성의 수명을 유지한다. 일부 지급이 실패하면 앞서 적용한 기여도 되돌린다.

### 6.9 Gameplay Cues

단발 Executed와 지속 Added·WhileActive·Updated·Removed를 구분한다. 억제·재개와 초기 상태 복원 시 중복 재생을 막는다. 가장 가까운 부모 태그의 레시피, 다중 채널과 선택적 프레임 병합을 지원한다. 애니메이션, 음향, VFX, UI, 카메라, 씬은 사건과 필요한 데이터만 받아 각 어댑터에서 자원을 만들고 정리한다.

### 6.10 계산 확장과 선택 프로파일

ExecutionCalculation, AttributeRule, MagnitudeCalculation, ApplicationRequirement, StackKey, ResourceSpend, Compensation, AbilityRegistration의 입력, 읽기 범위, 출력, 변경 권한을 명시한다. 순수 계산 중 변경 재진입을 거절하고 등록 시 파라미터를 검증한다.

| 선택 프로파일 | 확인할 기능 |
| --- | --- |
| `gas.attribute-reciprocal`, `gas.tag-count` | 속성과 태그 기반 수치 계산 |
| `gas.bonus-then-base` | 기여별 소비와 보상 |
| `gas.damage`, `gas.heal`, `gas.damage-mitigation`, `gas.health` | 피해와 회복, 감쇠, 방패, 체력 적용 |
| `gas.event-effect` | 이벤트에 반응하는 효과 |

모듈을 불러온 것만으로 게임 규칙을 활성화하지 않는다. 사용자가 선택한 프로파일만 같은 공개 확장 규격으로 설치한다.

### 6.11 실행 수명과 안전성

월드 소속과 세대 번호를 검사해 다른 월드의 핸들과 재사용 전 핸들을 거절한다. 지연 초기화, 패시브 시작, 비활성화, 풀 재사용, 세션 종료를 구분한다. 구독 중 해제, 중첩 전달, 관찰자 오류, 난수 초안의 실패와 재사용, 로컬 시간 배율과 일시정지를 시험한다.

원본의 속성 변경 → 태그 개수 변경 → 수명·실행 알림 순서와 Activated 전달 후 본문 진입을 확인한다. 명령 거절, 실행 오류, 확정 후 알림 오류는 관측 가능한 별도 결과로 유지한다.

## 7. 선언형 API와 재합성

아래는 **표현 목표를 보여 주는 의사 코드**다. 이름과 호출 규격은 기존 [공개 API](../../../packages/engine/src/gameplay/index.ts)와 타입 검토 후 결정한다.

```ts
const Burning = effect(
  duration(seconds(5)),
  every(seconds(1), damage(10)),
  grantTag('State.Burning'),
  stack({ maximum: 5, refresh: true }),
)

const Fireball = ability(
  requireTag('State.Alive'),
  excludeTag('State.Stunned'),
  cost(mana(20)),
  cooldown(seconds(3)),
  sequence(
    playAnimation('Cast'),
    wait(seconds(0.3)),
    launchProjectile(
      onHit(damage(50), apply(Burning), emitCue('Combat.Fire.Impact')),
    ),
  ),
)

const EmpoweredFireball = compose(
  Fireball,
  increaseDamage(percent(50)),
  extendDuration(seconds(2)),
)

const FireMage = compose(
  character(),
  health(100),
  mana(200),
  grant(Fireball),
  grant(EmpoweredFireball),
)
```

파생 주문은 어떤 피해와 기간을 수정하는지 경로로 식별해야 한다. 예컨대 직접 피해 50을 75로, 화상 기간 5초를 7초로 바꿀 때 주기 피해 10과 쿨다운 3초는 유지한다. 후보가 여러 개인 변경은 대상 선택이 모호하다는 진단을 제공한다.

원본의 일부를 교체·제거하거나 조건을 더하고, 대상 선택과 실행 순서를 바꾼 뒤 다시 합성한다. 원본과 파생 선언의 출처를 추적한다. 같은 선언을 TypeScript와 JSON·YAML에서 컴파일해 동일한 의미와 결과를 확인한다.

## 8. 공통 기본 연산의 발전

먼저 입력과 출력, 제약, 의존성, 효과를 명시하고 기존 연산으로 합성한다. 표현할 수 없는 의미를 구체적 사례로 남긴 뒤 그 의미만 담당하는 연산을 검토한다. 비용 문제는 의미를 보존하는 실행 계획 최적화부터 검토한다.

| 사례 | 공통으로 검토할 의미 |
| --- | --- |
| 버프·디버프·상태 이상 | 시간과 조건을 가진 값 기여와 상태 |
| 쿨다운·시전 | 실행 가능 시점과 취소 가능한 흐름 |
| 스택·장비 | 출처별 집계, 소유권에 따른 지급과 회수 |
| 패시브·면역 | 조건에 반응하는 규칙과 적용 제약 |
| 비용·환급 | 자원의 원자적 소비와 확정 기록에 근거한 보상 |
| 연출·타겟팅 | 외부 표현 효과와 관계·조건 기반 질의 |

헌법 제5.1절의 원자성, 독립성, 합성 가능성, 직교성, 비중복성, 예측 가능성, 분석 가능성을 검토한다. 원래 사례와 다른 도메인의 재사용 사례를 함께 검증한다. 자주 쓰는 조합은 내부를 펼쳐 수정할 수 있는 편의 함수로 제공한다.

## 9. 직렬화, 복원과 결정론

| 상태 | 복원 후 판정 |
| --- | --- |
| 속성, 기여, 태그, 장비, 지급 관계 | Base와 Current, 출처별 개수와 회수 결과가 같다. |
| 활성 효과와 스택 | 남은 시간, 다음 주기, 억제 상태, 출처와 만료 순서가 같다. |
| 시전, 대기 작업, 예약 명령 | 같은 사건에 정확히 한 번 재개되고 취소된 작업은 살아나지 않는다. |
| 비용, 쿨다운, 영수증, 보상 원장 | 같은 키를 재시도해도 이중 결제·환급이 없다. |
| 난수와 시간 | 같은 외부 입력과 시간 진행에서 다음 표본, 사건 순서와 최종 상태가 같다. |
| 지속 연출 | 논리 상태로 표현 자원을 재구성하고 과거의 단발 연출을 반복하지 않는다. DOM·그래픽·음향 장치 객체는 저장하지 않는다. |

**복원 시험** — 화염구 시전 → 마나 차감 → 적중 → 화상 3중첩 → 주기 피해 2회 → 저장 → 새 런타임 복원 → 잔여 피해 → 만료. 대조군은 저장 없이 진행한다. 저장 시점 이후의 상태, 이벤트, 효과 순서, 비용과 난수 커서를 비교한다.

원본의 초 단위 진행을 Everlight의 정수 틱으로 변환할 때 정밀도와 경계 처리 규칙을 명시한다. 마지막 주기와 만료가 겹치면 주기가 먼저다. 원본은 여러 효과를 하나의 전역 마감 순서로 섞지 않으므로 큰 시간 진행 한 번과 작은 진행 여러 번의 결과가 다를 수 있다. 우선 동일한 진행 구간으로 대조하고, 진행 단위 독립성은 별도 시험으로 판단한다.

## 10. 데이터 지향 실행과 성능 검증

먼저 동등한 결과를 확인하고 원본과 새 구현을 같은 환경에서 측정한다. 부하에 따라 SoA·TypedArray, 안정적 인덱스와 세대, 태그 ID와 비트셋, 사전 컴파일한 질의, 의존성 그래프와 변경 추적, 증분 계산, 만료 예약, 이벤트 배치, 메모리 풀과 임시 할당 감소를 검토한다.

- **부하** — 1,000개와 10,000개 개체에서 지속·주기 효과, 동시 만료, 발동·취소, 태그 질의, 장비 지급·회수, 속성 갱신, 저장·복원을 각각 측정한다. 원본에서 지원하지 않는 작업은 Everlight 단독 결과로 구분한다.
- **조건** — 원본의 `benchmarks/core.ts`, `benchmarks/periodic-stress.ts`, `benchmarks/stress.ts`를 참고한다. 기기, 런타임 버전, 시드, 입력, 진행 단위, 예열, 반복 횟수, 알림과 실행 예산을 명시한다.
- **측정** — 실행 시간, 처리량, p50·p95·p99 지연시간, 메모리, 할당과 GC 영향, 종료 후 남은 예약·구독·자원을 확인한다. 표본이 부족한 백분위와 미측정 항목은 명시한다. 단일 힙 변화량만으로 누수나 개선을 판정하지 않는다.

[다음 문서 · 원본 차등 검증, Foxglove 전환, 단계별 작업과 완료 기준 →](development.ko.md)
