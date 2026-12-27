# 03 Ultra · 모션·리깅·형상 변형 구현 기록

이 문서는 통합 당시의 동작과 수치를 보존한다. 후속 개선의 측정값과 예산은 [04 Persistent 기록](performance.ko.md)에서 확인한다.

[통합 설계](contract.ko.md) · [인수 기준 A~G](../character-animation/contract-verification.ko.md) · [인수 기준 H~U](verification.ko.md) · [실행 가능한 식물 레시피](../../../examples/motion/reed.ts)

2026-12-27 · 기준 커밋 `7a650d61` 위 작업 트리 · 엔진 `0.2.0` · 선택 패키지 `0.1.0` · 원본 `animation.source` 1판. 같은 체크아웃의 Execution·렌더링·API 색인 변경을 포함해 검사했다.

**03 Ultra 통합 구현 마감** · [원문 628행](acceptance.tsv)의 실행과 선택 설치, [움직이는 삼각망 충돌](#collision), [분할 그림자와 편집한 식물의 실기 출력](#split)을 확인했다. WebGL 2의 화면 검사는 통과했다. [GPU 경과 시간](#timing)은 최종 71건 중 1건만 유효했다. 원시 쿼리에서 제외가 발생하는 단계까지 확인했다. 드라이버 내부 원인의 확정과 두 API의 성능 비교는 보류한다. 04와 05의 측정·채택을 이 결과로 대신하지 않는다.

제품 경로를 연결한 시험 36건도 소스와 설치본에서 각각 실행했다. [판과 별칭 5건](../../../tests/motion-source-revisions.test.ts), [표본과 복호 12건](../../../tests/motion-extended-sampling.test.ts), [메시 충돌 10건](../../../tests/motion-mesh-collision.test.ts), [승하차 4건](../../../tests/motion-contact-journey.test.ts), [월드와 정책 5건](../../../tests/motion-policy-world.test.ts)이다. `dist/motion/acceptance.json`의 `probes`에 제목과 출처를 별도로 저장한다. 행의 누락을 검사하는 시험 자체는 이 숫자에서 제외했다.

## 첫 표본을 얻는 방법

같은 줄기를 다른 바람에 노출해도 모델링 원본과 스킨의 기준은 바뀌지 않는다. 바람이 0·5·10 m/s라면 굽힘은 0·45·90°다. [실제 모델링 통합 시험](../../../tests/motion-garden.test.ts)은 절차적으로 만든 띠에서 점 B의 높이를 0.125 m 올린다. B에서 Root와 Stem이 절반씩 기여하므로 Stem을 90° 돌리면 B가 (1, 0, 0.125)에서 (0.5, 0.5, 0.125)로 간다. 소켓과 표면은 한 표본의 같은 누적 자세를 읽는다.

```text
modeling.source → sculpt → evaluate → geometry ───┬─→ skin.bind ───────┐
                                     skeleton ──┘                    ↓
field.sample → curve.sample → angle → pose.drive → pose.forward → deform.skin → stem
                                                        └───────────────────→ sockets
```

아래 코드는 저장소 루트에서 `node --import tsx --input-type=module`의 표준 입력으로 실행할 수 있다. 한 점만 넣어 계산을 확인한다. 전체 띠의 코너·UV·선택 시험은 [형상 시험](../../../tests/motion-shape.test.ts)에 있다.

```js
import { readFileSync } from 'node:fs'
import { declarationReader } from 'everlight-engine/authoring'
import { compileAnimationSource } from 'everlight-engine/animation'
import { geometry } from 'everlight-engine/geometry'
import { garden } from './examples/motion/reed.ts'

const value = r => {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const document = readFileSync('docs/features/character-animation/reed.source.json', 'utf8')
const linked = declarationReader(doc => value(compileAnimationSource(doc, garden))).json(document)
const plant = geometry.create({ key: 'stem', revision: 7, positions: [[1, 0, 0.125]] })
const bound = value(linked.bind({ plant: { revision: 7, value: plant } }))
for (const angle of [0, 45, 90]) {
  const sample = value(bound.evaluate({ angle }, ['sockets', 'stem']))
  console.log(angle, sample.values.stem.positions[0], sample.executed)
}
```

- [공통 연결기](../../../packages/engine/src/animation/source.ts)는 `defineFeature`, `library`, `executionOrder`를 사용한다. 저장 문서에는 호출·버전·참조만 둔다. 실제 옵션 스키마, 포트 의미, 계산 함수는 호스트의 `AnimationProvider`가 준다. [JSON Schema](../../schemas/animationSource.schema.json)는 외피를 검사한다. 설치한 호출의 옵션·단위·시계·호환성은 연결 단계에서 검사한다.
- `animationCall`과 `animationRecipe`로 조립한다. 다른 프로그램을 한 호출로 등록할 때는 `animationSubgraph`를 쓴다. 안쪽 입력은 바깥 소켓과 이름으로 대응한다. 중첩 16단계, 전개한 원시 호출 4,096개, 한 목록 1,024개가 상한이다. 역순으로 써도 오류는 원본 인수의 위치를 가리킨다.
- 같은 `evaluate` 안에서는 호출마다 한 번 계산한다. 다른 조회 간 캐시는 공유하지 않는다. `@everlight/motion-runtime`의 `animation.batch`에서 선행 표본을 나눠 쓸 때는 호출자가 같은 입력·이력에만 같은 `key`를 발급한다. 발 잠금은 배치별로 다시 푼다.
- [동적 파일 경로](../../../tests/motion-exchange.test.ts)는 `decodeAnimatedGltf` → `exchange.bind` → `sampleAnimatedGltf` → `bound.sample` → `deformWorld` 순이다. 렌더링 통합은 기존 `@everlight/rendering/integration`에서 연결한다. 그리기에는 `characterGeometry` 또는 `openCharacterView`를 사용한다.
- [시간과 확정](../../../packages/motion-runtime/src/index.ts)은 `compileExecution`에 등록한 동기식 작업에 붙인다. `advance(through, seq)`의 기한은 마이크로초다. 해석기는 각 틱에 이전 값의 사본과 초 단위 간격을 받는다. `read`로 미전달분을 읽고 수신 확인 후 `acknowledge`한다. 명시한 일시 실패만 동일 요청으로 한 번 재시도할 수 있다. 저장본은 새 세대에 연다.

## 공개 함수와 설치 검증

`npm run build:motion`으로 [엔진 빌드](../../../package.json), [선택 패키지 빌드](../../../tsconfig.motion.json), [소비자 검사](../../../scripts/motion-packages.mjs)를 실행한다. 루트 모듈과 28개 패키지의 산출물 및 매니페스트를 임시 소비자에 복사하고 기존 외부 의존만 연결한다. 소비자는 저장소의 paths 없이 NodeNext로 타입을 검사하고 ESM으로 호출한다. 식물 JSON·YAML·함수 선언 세 가지를 실제로 계산한다. 별도로 각 패키지와 그 피어만 둔 28개 독립 소비자의 타입 검사와 모듈 로딩을 확인했다. 패키지는 로컬용이며 레지스트리에 게시하지 않았다.

| 빌드 결과 | 읽는 법 |
| --- | --- |
| `dist/motion/install.json` | 선택한 패키지에서 매니페스트의 피어 의존을 따라 도달하는 모듈. 엔진은 공통이다. 누락된 피어와 순환은 빌드 실패다. |
| `dist/motion/exports.json` | [원문 함수 표](catalog.ko.md)의 B행 번호, 사전 파일·분류, 이름, 설치 경로, 실제 멤버, CLI 정식 ID, 시그니처·설명·구현 위치와 관련 시험 파일. 628행에서 함수를 찾고 설명과 경로를 확인했다. `clip.compress`는 두 행이 한 구현을 가리킨다. |
| `dist/core/api.json` | 타입과 호출법을 CLI에서 조회한다. `node --import tsx packages/cli/src/main.ts describe api compileAnimationSource,skin.bind`로 확인한다. |
| `dist/motion/acceptance.json` | [실행기](../../../scripts/motion-acceptance.mjs)가 소스와 설치본을 각각 실행해 실제로 통과한 시험과 거절 코드가 같은지 대조한다. [보관본](acceptance.tsv)의 마지막 열은 시험 파일과 시작 줄이다. |

37개 영역의 628행에서 정상 628건, 경계 628건, 거절 616건을 확인했다. 두 환경 각각 **1,872건**이다. 거절 중 615건은 예외, B538은 실패 반환값을 확인했다. 나머지 12행은 입력이 없거나 유효한 도메인의 모든 입력에 대해 값이 정의된다. 예컨대 일치하는 관절이 없으면 빈 선택을 돌려준다. 사유를 거절 열에 기록하고 거절 시험 수에서 제외했다.

기존 `signal` 생성 함수와 파형의 이름이 겹쳐 파형은 `everlight-engine/signals`의 `waveform`을 쓴다. B1037~1040은 각각 `@everlight/articulation`, `@everlight/skinning`, `@everlight/motion`, `@everlight/deformation`의 실제 멤버를 호출한다. B431과 B1039는 같은 압축 함수를 두 소비 경로에서 확인한다. `entry`는 호출 경로, `canonical`은 CLI가 같은 구현을 묶은 ID다.

표에서 `condition`은 원문 요구이고 `tests`는 현재 공개 호출로 실행한 사례다. [수치·거절 시험](../../../tests/motion-extended-sampling.test.ts)을 더해 아래 조건도 검사했다.

| 원문 행 | 공개 호출과 판정 |
| --- | --- |
| B372~402 | 가중 베지어의 단조 시간축을 역산하고 3차 곡선의 도함수와 역상을 검사한다. `time.scale({ numerator: 30000, denominator: 1001 }, 8, tick)`은 원점 8을 유지한다. 정수 틱 표현 범위를 넘기면 거절한다. |
| B405~406 | `time.resample`은 두 시계의 원점과 주파수를 사용해 원본 시각·다음 시각·나이를 보존한다. `time.delay(0.5, 0, { sample, capacity: 2, state })`를 0.25초마다 호출하면 4·1·6·2·1 입력에 0·0·4·1·6이 나온다. 매번 상태를 JSON으로 복원하고 초과 입력이 원래 대기열을 바꾸지 않는지 확인했다. |
| B426·431·1039 | 구간별 선형 시간 지도의 방향 전환과 표식의 복수 역상을 처리한다. 역행 STEP은 키 한쪽에서 값이 바뀌는 규칙을 보존할 수 없어 거절한다. 두 압축 경로에서 복호한 뒤 관절의 월드 위치와 접촉 오차를 검사한다. |
| B496~508 | 루트의 X·Z 이동과 수직축 회전, 남겨 둔 자세를 재합성한다. 승인된 이동을 제외하고 남은 구간에만 보정을 준다. `motion.project`는 경로 접선과 평면을 고려하며 유효한 접선이 필요하다. |
| B683·693 | 닫힌 삼각망의 변 방향, 점 주위 연결, 연결 성분의 부피를 검사하고 입체각으로 내부를 구별한다. 필드 좌표는 역매핑하고 점·벡터·기울기·법선을 구분해 변환한다. 입력 단위와 공간 판을 검사한다. 자체 교차의 전수 검출과 자동 복구는 지원하지 않는다. |

## 절차적 모델과 물리의 접점

[깃발 예제](../../../examples/motion/pennant.ts)는 `modeling.source → modeling.evaluate → cloth.define`에서 한 번 얻은 삼각형·UV 코너와 휴지 길이를 유지한다. 매 틱 `pose.forward`의 소켓으로 두 고정점을 옮긴다. [cloth.windLoads](../../../packages/cloth/src/wind.ts)는 현재 삼각형의 무게중심에서 같은 시계·공간의 속도장을 읽고 천의 속도를 뺀다. 법선 속도 `v`, 공기 밀도 `ρ`, 면적 `A`일 때 법선력은 `ρ A v |v| / 2`다. 세 점에 1/3씩 배분해 `cloth.step`의 외력으로 보낸다. 마지막 단계가 변형한 면의 방향을 다시 계산한다.

[수치 시험](../../../tests/motion-pennant.test.ts)에서 2 m × 0.5 m 천, 밀도 1 kg/m³, 바람 +Z 2 m/s일 때 1·2·8구간 모두 총힘 (0, 0, 2) N, 원점 기준 모멘트 (0.5, −2, 0) N·m다. 같은 속도로 움직이는 천에는 힘이 0이다. 24틱 상태를 JSON으로 복원해 25틱의 전체 결과를 대조했다. 만료 시각, 다른 공간과 표시 시계는 거절한다. 이 예제는 CPU에서 재현한다.

<a id="collision"></a>

## N · 움직이는 임의 삼각망과 천

[충돌 후보](../../../packages/dynamics/src/broadphase.ts)는 각 하위 스텝의 처음·끝 정점과 양의 두께로 만든 경계 상자를 사용한다. 오목한 형상과 빈 곳을 보존하려고 실제 점–삼각형, 모서리–모서리를 [최초 접촉 계산](../../../packages/dynamics/src/sweep.ts)에 보낸다. 양 끝에서 모든 정점 쌍을 분리하는 같은 축이 있으면 그 구간을 제외한다. 그렇지 않으면 앞 구간을 먼저 나누고, 축이 퇴화하면 변과 점까지 거리를 검사한다. 천 자체는 이웃한 요소를 제외한다.

```ts
const wall = { key: 'wall', from: previousMesh, to: nextMesh }
const draped = cloth.step(sheet, loads, links, 1, 4, {
  self: true, budget: 64, friction: 0.2, colliders: [wall],
})
const falling = dynamics.step(points, forces, constraints, dt, 1, 4, {
  rules: [], budget: 64,
  mesh: { space: previousMesh.space, thickness: 0.01, colliders: [wall] },
})
```

[독립 시험 10건](../../../tests/motion-mesh-collision.test.ts)은 두께 0.1일 때 점이 중심면을 통과하는 0.5보다 이른 0.45의 접촉, 공면 스침·평행·퇴화, 이동량 10⁶과 두께 10⁻⁴, L자 빈 곳, 양방향 충돌, 반발·마찰과 질량별 운동량을 대조한다. [서로 접근하는 모서리](../../../tests/motion-advanced-shape.test.ts)에서는 중심선 교차 0.4보다 이른 0.36에 닿는다. [투영기](../../../packages/dynamics/src/mesh.ts)는 하위 스텝 번호, 그 내부의 시각 0~1, 법선 충격량과 상대 운동에 따른 반작용을 기록한다. 외부 메시의 경로는 미리 주며 같은 공간·토폴로지에서 정점별 선형 운동을 가정한다. 자유 강체의 운동을 이 반작용으로 자동 적분하지 않는다.

명시 규칙과 생성한 쌍이 함께 예산을 초과하면 `motion.stepBudget`으로 거절한다. 두께가 좌표계의 수치 분해능 이하이거나 구간을 판정하지 못하면 `dynamics.sweepRange`, 한 쌍에서 8,192개 구간을 넘으면 `dynamics.sweepBudget`이다. 무접촉으로 처리하거나 일부 결과만 게시하지 않는다. 여러 접촉의 동시 수렴은 반복 횟수에 의존한다.

## 인수 결과와 범위

아래 표의 마지막 열은 구현이 적용되는 범위와 아직 검증하지 않은 조건이다. 개별 사례 통과 수를 원문 전체의 모든 가능한 입력에 대한 보장으로 해석하지 않는다.

| 단계·기준 | 제품에서 확인한 동작 | 적용 범위와 제한 |
| --- | --- | --- |
| P0 · A | [선언](../../../tests/motion-source.test.ts)과 [판 충돌](../../../tests/motion-source-revisions.test.ts)에서 중첩 경로, 별칭, 동일 판의 다른 본문, 실패한 연결의 원자적 거절과 틱별 가변 입력을 확인 | 기본은 한 계획이다. `animationRevisionScope()`를 공유하면 프로젝트 안에서 원본·정의·에셋 판을 비교한다. 호스트 함수의 내부 상태는 비교하지 않는다. |
| P0~1 · B/H/I | [자세·리그](../../../tests/motion-rig.test.ts)에서 38키, 단일 마디·공선·고정 피벗 IK, 폐곡선의 이음과 비틀림, 점 고정·거리·축·단면 접촉·부피·굽힘 PBD/XPBD를 확인 | 자세 트랙은 STEP/LINEAR 중심이다. 해의 반복 한도와 불능을 구별한다. |
| P0~1 · C/D/K/Q | [형상](../../../tests/motion-shape.test.ts)과 [정원](../../../tests/motion-garden.test.ts)에서 LBS/DQS, 잠금 충돌, 재분할·코너 모프 전이, 편집·취소와 선택을 확인 | 새 면별 부모 삼각형과 대응이 필요하다. 임의 토폴로지끼리의 대응 추정은 남아 있다. |
| P1 · C/R | [GLB](../../../packages/rendering/tests/animated-gltf.test.ts)와 [교환](../../../tests/motion-exchange.test.ts)에서 두 팔레트·108개 위치를 독립 기준과 대조 | BVH와 UsdSkel은 호스트 표와 정의한 채널의 부분집합이다. 일반 파일 왕복과 모든 변형 채널의 무손실을 보장하지 않는다. |
| P1~4 · E/F/P | [실행](../../../tests/motion-runtime.test.ts)에서 60 Hz 180틱, 0·1·2뷰, 천과 표시 보정, 45틱 복원, 디딤 15·45·75·105, 인계 135·165와 실패 격리를 확인했다. [접촉](../../../tests/motion-contact-journey.test.ts)은 두 체형과 두 경사에서 양손·양발, 입력 시각 ±1 µs와 벽에 막힌 승차를 검사한다. | 접촉 승인 기준과 바람의 허용 나이는 게임이 정한다. 장치의 제출·보관과 월드의 비동기 응답은 각각 G와 U에서 검사했다. |
| P1 · G | [장치별 이력](../../../packages/rendering/tests/character-retention.test.ts)과 [분할 시험](../../../packages/rendering/tests/character-shadow-history.test.ts)에서 뷰별 수락, 선예약, 크기·표본·제출 한도, 거절·완료·손실·미상 제출과 분할 도중의 바인딩 교체 확인 | 두 API의 실제 점광원 6면은 2면씩 갱신한다. 자원 부족·장치 손실 주입은 기록 장치에서 확인했다. |
| P1 · J/L | [곡선과 코덱](../../../tests/motion-clip.test.ts), [클립과 신호](../../../tests/motion-composition.test.ts), [전달](../../../tests/motion-transfer.test.ts)에서 표시 시각, 관성, 마커, 단체 혼합, 공간장 미분과 필터 복원을 확인 | 혼합 트랙과 폐쇄 삼각망을 포함한다. 일반 비선형 시간 지도와 임의 비선형 공간 변환은 별도다. |
| P2 · M | [이동](../../../tests/motion-travel.test.ts)과 [제어](../../../tests/motion-advanced-control.test.ts)에서 다족·상대 발판, 동적 균형과 1,024행 × 16질의의 k-d 트리 결과를 전수 검색과 대조 | 균형은 수평 지지면과 일정한 무게중심 높이를 전제한다. 탐색을 조기 종료하면 `exact`를 확인한다. |
| P2~3 · N/K | [동역학과 제어](../../../tests/motion-advanced-control.test.ts), [물성과 형상](../../../tests/motion-advanced-shape.test.ts)에서 연속 충돌, 마찰, 회전 보정 탄성, 조직 내력, 능동 근육과 회복을 독립 수치와 대조 | 다관절 해는 고정 베이스 회전축 트리다. [이동 삼각망](#collision)의 두께와 후보 예산은 명시한다. |
| P2 · O | [표정·가닥](../../../tests/motion-appearance.test.ts)에서 입술 0.4, 턱 소유권, 8→4 뿌리 보존과 누락 가이드 거절, 하위 스텝과 구 접촉 후 가이드 길이를 확인 | 가이드는 국소 구 충돌과 길이 투영을 지원한다. |
| P1~2 · P/R | [저작](../../../tests/motion-edit.test.ts)에서 원시각 보존, 공백 한도, 중복 패킷, 잠긴 키와 취소 확인 | 고정 방향의 마커 병진, 선형 제어 역산까지 지원한다. |
| P2~4 · S/T/U | [인계·계획·정책](../../../tests/motion-composition.test.ts)에서 A 7판→B 8판, 중복 무효와 비용 3·4 경로를 확인했다. [독립 월드](../../../tests/motion-policy-world.test.ts)에서 역순 완료, 정책 교체, 만료, 취소, 세대 검사와 기록 재생을 확인했다. [학습 잔차](../../../tests/motion-shape.test.ts)는 모델과 형상 판을 검사 | `policy.connect`는 기존 Execution 티켓과 WorldRuntime 이벤트를 쓴다. 재생 대상은 승인된 입력이다. `AbortSignal`을 무시한 공급자의 늦은 결과는 거절한다. 외부 장치의 실행 자체를 강제 중지하지 않는다. |

## 전환과 복호 오차

[전환 시험](../../../tests/motion-transition.test.ts)은 두 클립의 채널과 단위를 맞추고 시각·속도·사건 소유권을 검사한다. `animation.crossfade`가 시작 시각과 인계 비율을 기록한다. `animation.transition`의 `advance`만 진행 구간의 사건을 내고 표본 조회와 복원은 조용하다. 교체할 때는 직전 합성 결과와 목표의 값·속도 차를 감쇠한다. 즉시 전환, 중단 거절, 연속 교체, 동기 표식과 일반 사건의 구분, 초에서 비율로 가는 곡선을 시험했다.

[코덱](../../../packages/motion/src/codec.ts)은 선형 전용 `linear-f32/f64`의 1판을 보존하고, `tracks-f32/f64` 2판으로 선형·계단·Hermite의 모드와 양쪽 기울기를 저장한다. 모든 시각은 배정밀도다. `clip.decompress` 후 채널별 최대 오차·시각과 마커 오차를 기록한다. 손상된 튜플·중복 채널·잠금 양자화 손실·지정 한도 초과는 거절한다. `clip.bake`는 원본 판과 실제 표본 시각을 반환한다. [검산](../../../tests/motion-clip.test.ts)에서 양 끝의 오차가 0이어도 중간의 최대 오차 √3/18과 계단의 좌극한 오차 1을 검출했다.

`clip.compress(codec, limit, source, { skeleton, bindings })`는 관절과 m·rad 축을 연결한 단위 배율 강체 골격에서 `loss.world`를 돌려준다. 원본 키·복호 키·채널 오차 극값·표식에서 측정한 최대 거리와 구간 전체의 보수적인 상한을 구별한다. 길이 2 m의 팔에서 각도 0.125 rad를 지우면 말단 오차는 `4 sin(0.0625)` m, 상한은 0.25 m다. 접촉은 지정한 표식에서 확인한다. 직렬화 바이트 감소는 보장하지 않는다.

## G · 실제 장치에서 확인한 범위

[수치 요약](gpu-evidence.json) · [장면과 독립 래스터 검사](../../../examples/rendering/execution/measure/motion-scene.ts) · [순차 실행기](../../../examples/rendering/execution/measure/motion-run.ts) · [원시 기록 대조](../../../scripts/motion-evidence.mjs)

Apple M1 Max, Chrome 159.0.8154.113, DPR 1에서 WebGPU Metal과 WebGL 2 ANGLE Metal을 차례로 열었다. 두 어댑터 모두 소프트웨어 대체가 꺼져 있었다. API마다 Field 0.2→0.8, 작은 하늘 평가 61회와 완료 판 1·1·1·1·5·5, 셀 16개를 확인했다. 낮 장면은 320×180 1장과 7장, 160×90 및 320×180 각 31장, 1280×720 1장을 원래 해상도로 검사했다.

| 실기 대조 | WebGPU | WebGL 2 |
| --- | ---: | ---: |
| CPU·정점 × 불투명·알파 절단, 수락한 표면 읽기 | 64 | 64 |
| B 뷰 11번의 의도한 제출 거절 | 4 | 4 |
| 12번 X 모션 A / B / C | 0.0625 / 0.125 / 0.125 | 0.0625 / 0.125 / 0.125 |
| 모프만 / 카메라만 | +0.0249939 / −0.0249939 | +0.0249939 / −0.0249939 |
| 전 픽셀 최대 UV 성분 오차, 한도 2⁻¹⁰ | 0.0000610352 | 0.0000610352 |
| 깊이·그림자 내부 누락 / 바깥 잔상 | 0 / 0 | 0 / 0 |
| 마지막 장면 해제 후 텍스처 / 버퍼 | 0 / 0 | 0 / 0 |
| 낮 장면 GPU 시간 유효 / 시도 | 71 / 71 | 1 / 71 |
| 분할 그림자 면별 읽기 / 누락·잔상 | 120 / 0 | 120 / 0 |
| 절차적 식물의 표면 선택 대조 | 52 | 52 |

참조식과 동일하게 Z=0 평면에서 가로 4 m가 보이도록 원근 카메라의 시야각을 고정했다. 직교 카메라 자체와 깊이가 서로 다른 원근 삼각형은 이 수치 시험의 범위 밖이다. 동일한 `scene_deform`을 호출하는 RGBA32F 표본에서 위치·이전 위치·법선·접선을 읽었다. 19번은 두 관절 가중치 0.75/0.25와 90° 회전이다. 채널 최대 절대 오차는 CPU 경로 3.052×10⁻⁵, 정점 경로 2.385×10⁻⁸ 이하다. 광원 행렬만 장치에서 읽어 CPU 삼각형을 투영하고 윤곽 1픽셀 띠 밖의 마스크를 검사했다. 첫 표시·바인딩 교체·탐색, 유효 정지, 지터만 바꾼 경우의 모션과 반응도도 확인했다.

`deformationRetention: {}`로 [장치별 한도](../../../packages/rendering/src/host/deformation-retention.ts)를 선택했다. 장면 종료 후 모든 이력 계정이 0인지 확인했다. 바이트 수는 추적하는 스트림과 정렬의 합이다. 드라이버 전체 상주량은 측정하지 않았다.

공용 잠금은 `graphics-v1-04`가 보유한 동안 기다렸고 소유자와 프로세스를 변경하지 않았다. 최초 WebGL 2 실행에서 B11 거절 주입 코드가 인코더를 펼쳐 복사해 프로토타입의 `raster`를 잃었다. 직전 정상 요청은 A11이었다. 이 시험 코드만 원본 인코더의 `submit`을 교체하도록 고쳤다. 시간 초과나 장치 손실은 없었다. 두 관절과 장치별 보관 검사를 추가한 판으로 기록 장치 8조합을 거쳐 두 API를 처음부터 다시 확인했다.

<a id="split"></a>

### 분할 그림자와 절차적 표면

[그림자 장면](../../../examples/rendering/execution/measure/motion-shadow.ts)은 한 점광원 주위의 여섯 삼각형을 매 틱 옮긴다. 본체의 첫 정점 Z는 매번 달라져야 한다. [보관 코드](../../../packages/rendering/src/host/shadow-snapshot.ts)는 한 주기에 정점·인덱스·팔레트·인스턴스·가시성 판정에 필요한 상태를 함께 고정한다. 렌더러는 [직전 완성본](../../../packages/rendering/src/features/shadow/host.ts)을 별도 타일에 유지한다.

| 틱 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 갱신 기준 틱 | 1 | 1 | 1 | 4 | 4 | 4 | 7 | 7 | 7 | 10 | 10 | 10 |
| 남은 면 | 4 | 2 | 0 | 4 | 2 | 0 | 4 | 2 | 0 | 4 | 2 | 0 |
| 공개된 여섯 면의 기준 틱 | — | — | 1 | 1 | 1 | 4 | 4 | 4 | 7 | 7 | 7 | 10 |
| 완료 후 보관 표본 | 1 | 2 | 1 | 1 | 2 | 1 | 1 | 2 | 1 | 1 | 2 | 1 |

두 API 각각 CPU·정점 경로로 24틱을 제출해 48면을 갱신하고, 직전 완성본을 재검사한 경우까지 합쳐 120면을 읽었다. 256×256 타일 안의 깊이는 `0.05 / 2`, 최대 절대 오차는 `3.73×10⁻¹⁰` 이하였다. 윤곽 1픽셀 띠 밖에서 내부 누락과 외부 잔상은 0개다. 같은 윤곽을 쓰므로 면 번호만 바꾼 오류는 이 마스크로 구별할 수 없다. 아틀라스에 새 타일이 부족하거나 기존 배치가 무효면 완성 전 0면을 공개한다. 기록 장치에서는 2광원·혼합 제출 거절·장치 완료 지연·공간 부족·배치 교체도 검사했다.

[장기 회귀](../../../packages/rendering/tests/character-shadow-history.test.ts)에서는 기록 장치의 정점 경로로 600틱 동안 틱당 한 면을 갱신했다. 자세는 5틱, 그림자는 6틱마다 반복시켜 갱신 시작 때마다 다른 자세를 읽었다. 100주기 모두 각 단계의 보관량, 이력 크기, 고정 버퍼 개수, 전체 살아 있는 장치 자원 개수를 첫 주기와 대조했다. 완료 후 보관 표본은 한 주기에서 1·2·2·2·2·1개, 종료 후 자원과 보관량은 0이다. 이는 기록 장치에서의 수명 검사다.

| 한 주기의 보관량 | CPU 경로 | 정점 경로 |
| --- | ---: | ---: |
| WebGPU의 고정 버퍼 | 1,904 B | 3,632 B |
| WebGL 2의 고정 버퍼 | 1,856 B | 3,584 B |
| WebGL 2의 첫 제출 중 임시 복사 | 704 B | 2,432 B |

[입력 생성기](../../../examples/motion/garden-capture.ts)가 줄기와 잎을 모델링 선언으로 만들고 JSON 7판과 YAML 8판을 다시 연다. 바람 0·5·10 m/s를 0·45·90°로 바꾼다. [실기 대조](../../../examples/rendering/execution/measure/motion-garden.ts)에서 고정한 서쪽은 651픽셀로 유지됐다. 동쪽은 651→541→401픽셀, 잎 추가·취소·재적용 후에는 409→401→409픽셀이었다. CPU에서 변형한 면의 키와 교차점을 선택한 뒤 두 API 각각 52개 화면 좌표에서 깊이를 읽었다. 최대 절대 오차는 `1.54×10⁻⁸` 이하였다. 선택 광선이 변에 닿았을 때 첫 무게중심 좌표가 음수로 반올림되던 문제는 포함 검사와 같은 `1 - (x + y)` 순서로 고쳤다.

<a id="timing"></a>

### WebGL 2 장치 시간의 제외 원인

[쿼리 수집](../../../packages/rendering/src/device/webgl2/timer.ts)에서 제출 전체를 한 번 측정한다. 수집할 때 `nanoseconds / 10⁶ > collectionMs + 0.35`이면 `query`에서 제외한다. 이 검사를 통과한 값도 [원래 제출의 기록](../../../examples/rendering/execution/measure/timing.ts)에 연결한 뒤 `completionMs + 0.35`를 넘기면 `completion`에서 제외한다. 두 구간은 시작점과 끝점이 다르다. 첫째는 인코딩 시작부터 쿼리 회수까지, 둘째는 장면의 프레임 요청부터 장치 유휴까지다. 제외한 결과는 `gpu: null`이며 원시 나노초, 두 경과 시간, 제외 단계는 [실기 요약](gpu-evidence.json)에 남는다.

| 최종 WebGL 2 조건 | 시도 | 유효 | 수집 상한 초과 | 두 상한 모두 초과 |
| --- | ---: | ---: | ---: | ---: |
| 320×180 첫 장 | 1 | 0 | 1 | 0 |
| 320×180 연속 | 7 | 0 | 7 | 6 |
| 160×90 | 31 | 1 | 30 | 28 |
| 320×180 | 31 | 0 | 31 | 30 |
| 1280×720 | 1 | 0 | 1 | 1 |
| 합계 | 71 | 1 | 70 | 65 |

이전 기록은 69건의 제외 이유만 남았다. 원시값을 추가한 첫 실행은 68건이 수집 단계에서 제외됐고 최종 실행에서는 70건이었다. 예를 들어 마지막 320×180 구간의 27번 프레임, 제출 120의 원시값은 74,608,333 ns였다. 수집까지 32.20 ms, 유휴까지 36.32 ms였다. 원시 카운터가 이미 두 상한보다 컸다. 최종 실행의 중복·고아·마감 뒤 응답은 0건이고 완료 검사에서만 거절한 경우도 0건이었다. 앱의 패스별 시간 합산과 최신 프레임 값 복사는 이 실행에 쓰이지 않았다.

[독립 대조](../../../examples/rendering/execution/measure/motion-timer.ts)는 같은 컨텍스트에서 장면을 모두 닫은 후 엔진 타이머와 별개의 64비트 `TIME_ELAPSED_EXT` 쿼리를 썼다. 160×90 출력 24장에 각각 한 번 그렸다. 마지막에만 `flush`한 A와 매번 추가한 B를 ABBA 두 번으로 비교했다. 여덟 번 모두 시계 단절 신호는 없었고 검사한 픽셀은 RGBA (34, 255, 64, 255)였다. A는 1.015~1.093 ms, B는 2.339~2.523 ms였다. 명령 제출 방식에 따른 차이는 확인했지만 이 작은 대조군에서 상한 초과는 재현되지 않았다.

ANGLE의 Metal 구현은 [명령 버퍼별 끝과 시작의 차](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/mtl_command_buffer.mm#L665-L671)를 [같은 쿼리 항목에 더하고](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/mtl_command_buffer.mm#L776-L790) [나노초로 변환한다](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/QueryMtl.mm#L126-L145). 실행 구간이 겹치면 같은 시간을 여러 번 셀 수 있다. 이것은 현재 공개 소스에서 가능한 설명이다. 이 Chrome 빌드에서 버퍼마다 실제로 얼마나 겹쳤는지는 Metal 추적이 없어 확정할 수 없다. 확인하려면 동일 제출의 네이티브 시작·종료 구간 합과 합집합을 각각 원시 쿼리와 대조해야 한다. 0.35 ms 허용치를 늘리거나 CPU 시간을 대입하지 않았다. [RD-02의 신뢰도 판정](../character-animation/references.ko.md#measure)과 04의 성능 채택은 보류한다.

## 재현과 재개

**최종 검증** · 루트 회귀를 시작할 때 열거된 4,110건이 모두 통과했다. 이후 추가한 [승하차·접촉 4건](../../../tests/motion-contact-journey.test.ts)은 같은 Node 24에서 별도로 통과했다. 최종 모션 전용 실행은 이 네 건을 포함해 2,012건이다. 렌더링 CPU·기록 장치 503건, 시간 귀속·측정 검증 13건, 설계 검산 34건도 통과했다. 실패·취소·건너뜀은 0건이다. 루트와 모션 전용, 소스와 설치본의 중복 실행은 합산하지 않는다. 엔진·렌더링·실기 예제의 타입 검사와 28개 독립 소비자 빌드를 통과했다. 원문 두 파일의 함수 628행, 별도 이름 36개, 주제·우선순위 187행과 재사용 11행을 대조했다.

Node 24.18.0과 루프백 수신이 가능한 환경에서 루트 회귀를 실행했다. Node 22.16.0에서는 별도 스레드의 TypeScript 로딩이 실패한 이력이 있다. CLI 예제 근거 생성 중에는 조사하는 입력 파일을 수정하지 않는다.

```sh
npm run check
npm run build:motion
npm run test:motion
node_modules/.bin/tsc --noEmit -p packages/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.joint.json
node --import tsx --test --test-concurrency=3 packages/rendering/tests/*.test.ts
node --import tsx --test --test-concurrency=2 examples/rendering/execution/measure/{timing.test.ts,timing-05.test.mjs,audit-v3.test.mjs}
node docs/features/motion-deformation/check.mjs
node docs/features/motion-deformation/check.mjs "$DOMAIN_TEXT" "$FUNCTION_TEXT"
node --import tsx --test docs/features/character-animation/{contract.check,*.probe}.mts docs/features/motion-deformation/cases.mts
node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts
```

[실기 보호 절차](../character-animation/references.ko.md#measure)와 [모션 측정 조건](../character-animation/contract-verification.ko.md#measure)에 따라 아래 기록 검사를 먼저 수행한다.

```sh
mkdir -p artifacts/motion-03
npm run bench:execution -- record artifacts/motion-03/record.json
npm run bench:execution -- cells artifacts/motion-03/cells.json
npm run bench:execution -- mock artifacts/motion-03/compute.json base 1 compute
npm run bench:execution -- mock artifacts/motion-03/fallback.json base 1 fallback
export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json
node --import tsx examples/rendering/execution/measure/motion-run.ts record
```

담당자 한 명이 같은 실행기에 `record` 대신 `webgpu`를 지정하고 통과 기록을 확인한 뒤 `webgl2`를 별도 실행한다. 잠금 충돌 시 기존 작업을 유지한다. 이번에도 다른 헤드리스 브라우저가 감지된 시도는 장치 시작 전에 차단됐다. 소형 25초, 장면 시작 55초, 프레임 15초 초과나 장치 손실·정지 신호가 있으면 실기를 중단하고 자동 재시도하지 않는다. 원시 결과는 `artifacts/motion-03/motion-*.json`에 남는다.

두 API가 성공하면 `node scripts/motion-evidence.mjs`로 시험표와 실기 요약을 생성한다. `node scripts/motion-evidence.mjs --check-rejections`는 원시 기록의 메모리 복사본에 잘못된 장치 세대, 빈 유효값, 시계 단절, 잘못된 제외 단계, 원본 틱 변경, 그림자 잔상, 보관 자원 누수, 편집 취소 오류, 다른 뷰의 응답을 하나씩 넣는다. 아홉 경우 모두 거절됐고 이 명령은 요약을 쓰거나 브라우저를 열지 않는다. 첨부 대조에는 `DOMAIN_TEXT`와 `FUNCTION_TEXT`에 두 원문 경로를 지정한다.

1080p·야간·전체 GPU 시험은 실행하지 않았다. 04의 성능 예산과 05 독립 검증, [데모 12건](demos.ko.md)의 실제 화면 제작은 별도다.
