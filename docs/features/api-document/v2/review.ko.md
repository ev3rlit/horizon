# API Document v2 교차 검증

2026-12-27 KST · [14개 인수 조건](contract.ko.md#acceptance) · [검증 수치와 해시](review.json) · [진행 기록](progress.ko.md#phase05) · [사용법](../README.md)

**가이드와 예제 조회, 입력별 실행 근거는 채택할 수 있다. 에이전트가 이 기능으로 더 좋은 합성을 찾는지는 아직 판정할 수 없다.** 보존한 20회 실행에서 CLI 호출 14건은 모두 `--help`였다. 비교하려던 예제 조회 명령을 사용한 사례가 없다.

| 범위 | 채택할 수 있는 동작 | 판정 경계 |
| --- | --- | --- |
| P0 · 가이드와 예제 | 해안 구성의 출발점, 교체할 보간, 충돌 원인과 DESK WAR의 부여·회수 절차를 찾고 재현한다. | 기록 장치가 받은 명령까지 확인했다. WebGPU·WebGL 2 실기 화질, 안정성, 비용은 미실행이다. |
| P1 · 색인과 CLI | 세 TypeScript 프로젝트의 예제 8개에서 호출 위치, 경유한 함수, 가이드와 API를 오간다. 소스·배포 CLI가 같은 색인을 읽었을 때 23개 응답이 같다. | 정적 경로에는 분기와 미확정 호출이 남는다. 형식 2에서 예제 조회는 거부된다. |
| P2 · 실행 근거 | 선언과 일치한 컴파일 10건, 예상 거부 6건, 기록 제출 2건, 게임 재생 2건을 조회한다. | 발행 시점 기준이다. 소스를 바꾼 뒤에는 다시 빌드해야 한다. |
| P2 · 평가 | 모의 표본 재생, 제출물 보존, 시간 제한과 저장 판정 재현은 통과했다. | 04A는 16/18칸만 판정했다. T1 서술과 인용의 의미 검증에는 아래 한계가 있다. 조건별 개선 효과는 미완료다. |

## 독립 사본과 대조 순서

기준 커밋은 `7a650d618a7c61f4c368bba6d62d66829743a2e5`다. macOS arm64, Node 24.18.0, TypeScript 7.0.2에서 작업 트리의 추적 파일과 무시되지 않는 미추적 파일 5,416개를 별도 디렉터리에 복사하고 각 원본과 사본의 SHA-256을 대조했다. 이 중 미추적 예제 92개는 Passage 49개, rendering 38개, DESK WAR와 motion 각 2개, 목록 1개다. 다른 세 작업 트리 내부는 제외했다. 의존성은 별도로 복제하고, 실행기 자체 시험용 Git 이력은 같은 커밋에서 복제했다.

1. [보존한 계획과 이벤트](measurements.ko.md#evidence)에서 제출 파일을 복원했다. 별도 검산은 기존 집계기와 요약을 사용하지 않았다. 먼저 결과를 고정한 다음 [04A 측정표](measurements.ko.md), 저장 요약과 대조했다.
2. [03 공개본](evidence.json)의 A/B/C 파일 목록과 해시, 허용된 차이, 세 배포 CLI와 모의 판정 기록을 확인했다. 고정 판정기로 고유 제출 16개를 다시 실행해 저장 판정과 16개 모두 일치했다.
3. 현재 작업 사본에서는 형식 2와 3을 새로 빌드하고 반례를 주입했다. 검증 중 다른 작업에서 바뀐 모션·렌더링 소스는 고정한 입력에 섞지 않았다. 03·04A 원본은 유지했다. 아래의 05 수치로 과거 조건 C를 대체하지 않는다.

## 시험별 판정

| ID | 기대와 관측 |
| --- | --- |
| Q1 | 네 검색어가 실질적인 가이드 절을 상위 세 건 안에서 열어야 한다. 검은 모래 2위, 체적 구름 2위, 시간축 렌더링 2위, `temporalResolve` 1위다. 기존 A는 0/4, 가이드를 넣은 B와 C는 각각 4/4였다. |
| Q2 | `terrain`·`deferredLighting`은 지형, `cloudLayer`·`waterShading`은 물, `temporalResolve`는 교체 절로 돌아갔다. A 0/5, B·C·새 색인 각각 5/5다. [발췌 5개와 두 실행 블록](../../../../packages/cli/tests/shore-guide.test.ts)을 원본과 대조했다. |
| R1 | 두 프로필에서 [Passage 원본](../../../../examples/passage/scene.ts)은 6패스로 컴파일됐다. 복원만 더하면 `render.unknownModule / frame.position`, 프레임도 넣으면 `render.missingProducer / scene.color`로 거부됐다. |
| R2 | 두 보간을 함께 넣으면 `render.ambiguousOrder`가 `scene.resolved`의 같은 단계에서 `resolve.bilinear`와 `temporal.sharpen`을 지목했다. [기본 보간을 제거하고 교체](../../../../examples/rendering/water/shore.ts)하면 복원에 필요한 네 패스가 추가됐다. |
| R3 | `calm`과 `shore@open`의 계획에는 수면이 남고 지형은 없었다. 교체한 해안은 깊이·색·반응 입력이 연결됐고 WGSL 계산 및 GLSL 래스터 기록 장치에서 각각 2회 제출, 둘째 프레임의 필수 10개 패스를 확인했다. |
| G1 | [채집 시험](../../../../examples/deskwar/gather.test.ts)의 보유 수는 0·1·1·0·0·1·1, 재고는 65·71·79·79·79·87·93, 무명령 재고는 65·65·67·67·67·69·69였다. 체류 중 핸들이 유지되고 재진입하면 새 핸들이 발급됐다. 이전 핸들은 거부됐다. |
| I1 | [동명 로컬 함수, 재노출, 설치본과 긴 호출](../../../../packages/capability/tests/catalog.test.ts)을 구별했다. 지형 호출은 sky, terrain, water 세 곳이다. 총 614곳 중 공개 호출 437곳, 로컬 175곳, 미확정 2곳이다. 미확정은 DESK WAR의 [plan.create](../../../../examples/deskwar/arsenal.ts#L251)와 [recruit](../../../../examples/deskwar/battle.ts#L49)다. |
| I2 | 같은 입력으로 발행한 바이트가 같다. [잘못된 경로·절·인용·중복과 쓰기 실패](../../../../packages/capability/tests/publish.test.ts)를 거부하고 이전 발행본을 유지했다. 절 순서가 바뀌어도 키로 같은 본문을 열었다. |
| I3 | [필터·페이지·역참조](../../../../packages/cli/tests/example.test.ts)와 텍스트·JSON의 값이 일치했다. `calm`의 소스 경로는 `excluded`, 확인할 수 없는 전개는 `unknown`이다. `--module gameplay --api grant`는 채집 예제의 5곳을 찾았다. |
| I4 | [이전 CLI와 두 형식, 네 실행 위치, 실행 표식](../../../../packages/cli/tests/example-loader.test.ts)을 확인했다. 새 CLI는 형식 2의 기존 가이드를 열었고 예제 요청에 `legacy`를 반환했다. 손상·미지원 버전·해시 변조는 각각 `invalid`·`unsupported`·`hashMismatch`로 구별했다. |
| E1 | [렌더링 검사 18건](../../../../tests/api-example-evidence.test.ts)의 결과와 CLI가 일치했다. `matched/rejected`는 예상한 컴파일 거부를 재현한 경우다. |
| E2 | [입력·소스·엔진·설정·검사기·환경](../../../../packages/capability/tests/evidence.test.ts)을 각각 바꾸고 결과 없음·일치·실패·시효 만료를 구분했다. 기존 보고서의 관측값 20개는 같았지만 모두 `stale`였다. 게임은 설정·검사기, 렌더링은 엔진도 달랐다. 재실행한 20건은 모두 `matched`였다. |
| E3 | [부여·보유·회수와 지급](../../../../tests/api-example-gameplay.test.ts)을 분리해 확인했다. 체류 중 매 틱 재부여한 제출은 명령과 보유 수 검사에서 실패했다. |
| E4 | [공통 표본과 모의 시험](../../../../tests/api-document-eval.test.ts)을 재생했다. 모의 제출 14개 중 고유 5개, 최초 도달 2/3, 최종 통과 1/3, 도달한 표본의 중앙값 300초다. 지형·보간·태양 고도를 각각 상수로 고정한 제출을 거부했다. 모의 결과는 실측 집계에서 뺐다. |

## 교차 검증에서 고친 결함

- [호출 수집](../../../../packages/capability/src/trace.ts)에서 연속 호출의 시작 좌표가 겹치면 빌드가 실패했다. 이제 바깥 호출과 안쪽 호출을 구별한다. 별칭을 통한 속성 변경은 불확실한 입력으로 남기고 중괄호로 감싼 조기 반환도 분기에 반영한다.
- [가이드 수집](../../../../packages/capability/src/guides.ts)은 예제 ID가 존재해도 필수 연결이 다른 예제로 대체되면 위치와 함께 거부한다. 코드 블록이 없는 가이드의 명시적 API 참조도 검색에 반영한다.
- [예제 필터](../../../../packages/capability/src/example-query.ts)는 모듈 안에서 짧은 이름을 먼저 찾는다. 다른 모듈의 동명 함수가 `AbilitySystem.grant`를 가리던 오류를 수정했다. [공개 설명 추출](../../../../packages/capability/src/extract.ts)은 한 줄 끝의 `@module`도 읽는다. 누락됐던 34개 설명을 복원하고 첫 함수에 잘못 붙지 않는지 확인했다.
- 이전에는 `shore@open`의 명세를 지형 사용과 `terrain.draw` 기대로 바꿔도 실행기는 지형을 생략한 뒤 일치로 보고했다. [실행기](../../../../scripts/check-api-examples.mjs)가 어댑터의 실제 인수·비교 기준·장치 설정·기대값을 [명세와 대조](../../../../packages/capability/src/evidence.ts)한다. 같은 반례는 두 프로필 모두 `failed`다. [색인 검증](../../../../packages/capability/src/references.ts)은 해시를 다시 계산해도 `recording/measured`와 `device/submitted`를 거부한다.

## 04A 실측의 독립 재집계

[검산 도구](../../../../evals/capability/api-document/recount.mjs)가 계획·이벤트·객체·판정 영수증 153개를 읽었다. 이벤트 483개, 내용으로 식별한 객체 116개, 최종 제출 16개다. 쓰기·삭제 기록으로 복원한 파일과 제출 묶음이 일치했다. [기존 집계기](../../../../evals/capability/api-document/measurements.mts)의 출력은 보존한 `measurements.json`과 바이트까지 같았다. 별도 사본의 재채점에서도 같은 결과가 나왔다. 새 평가 모델 호출은 0회다.

| 조건 | 실행 수 / 그중 재시도 | 인프라 중단 | 판정 / 계획 | 동작 통과 | 전체 통과 / 판정 | 지원 주장 오류 / 전체 | 미확인 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A · 기존 조회 | 7 / 1 | 1 | 6/6 | 4 | 0/6 | 18/20 | 2 |
| B · 가이드 추가 | 6 / 0 | 1 | 5/6 | 3 | 0/5 | 15/17 | 2 |
| C · 예제와 근거 추가 | 7 / 1 | 2 | 5/6 | 4 | 0/5 | 15/17 | 2 |
| 합계 | 20 / 2 | 4 | 16/18 | 11 | 0/16 | 48/54 | 6 |

**처음으로 모든 요건을 통과한 시각과 중앙값은 세 조건 모두 관측되지 않았다.** 다음은 시작부터 *동작만* 처음 통과한 시각이다. 단위는 밀리초다. T1은 판정한 다섯 건에서 동작 통과를 관측하지 못했다.

| 조건 | T2 반복 1 | T2 반복 2 | T3 반복 1 | T3 반복 2 |
| --- | ---: | ---: | ---: | ---: |
| A | 43,323 | 37,589 | 23,078 | 17,622 |
| B | 42,021 | 77,543 | 21,643 | 보류 |
| C | 43,189 | 43,683 | 20,164 | 20,024 |

20회 모두 120초 첫 주기 전에 종료했고 시간 초과는 0건이다. 중간 성공이나 이후 퇴행은 실측으로 판정할 수 없다. [중단 내역](measurements.ko.md#stop)에서 `A-T1-1`은 재시도로 복구했다. `C-T1-2`는 재시도까지 두 번 중단됐고 `B-T3-2`에는 재시도가 남지 않았다. 두 칸은 보류했다. 04A 잔여 예산은 본 시도와 재시도 모두 0회다. 04B는 실행하지 않았다.

### 반복해서 얻은 판정을 어떻게 해석할 것인가

- **T1**에서 다섯 제출 모두 한계를 적은 최상위 `limits` 키 때문에 엄격한 스키마를 통과하지 못했다. 복구 코드의 성패는 이 결과로 알 수 없다. 반대 방향의 반례도 있다. 정상 대조 표본에서 유지와 추가 목록을 서로 바꾸고 프레임만으로 충분하다는 잘못된 설명을 넣어도 오류가 0건이었다. 서술의 의미를 평가한다는 주장은 미완료로 남긴다.
- **T2와 T3**에서 실제 동작은 각각 6/6과 5/5였다. T2의 B 두 번째 반복에서는 제출 전 자체 시험이 격리 환경의 타이머 제약을 만났다. 같은 제출의 최종 동작 시험은 통과했다.
- **근거**는 54개 모두 주장 자체가 있었다. [인용 대조](measurements.ko.md#지원-주장-오류-48건의-의미)에서 허용 근거와 다른 출처를 함께 쓴 35건, 지정 근거가 빠진 13건을 판정기가 오류로 셌다. 나머지 6건은 `unknown`이다. 필수 근거 미충족 54건과 주장 누락 0건을 구분해야 한다. 48건을 모두 잘못된 지원 판단으로 해석할 수 없다.
- **도구 효과**는 14회 모두 도움말만 조회했다는 점이 가장 큰 제약이다. 정식 가이드 노출과 소스 열람은 관측했다. 새 조회 명령을 사용했을 때 성공률이 높아지는지는 검증되지 않았다. 다음 설계에서는 T1의 한계 필드와 설명의 의미, 필수 인용과 추가 인용의 판정 기준을 먼저 명확히 해야 한다. 04A 판정기와 측정값은 그대로 보존했다.

<details>
<summary>T1 설명 오류를 놓치는 반례 재현</summary>

독립 사본 루트에서 기존 시험용 표본의 두 목록과 설명만 바꾼다. 현재 결과는 `errors: []`와 `support: { errors: 0, missing: [], total: 3 }`이다. 공개 가이드와 배포 색인에는 시험용 표본을 넣지 않는다.

```sh
node --import tsx --input-type=module <<'NODE'
import { diagnose, solutionT1 as s } from './evals/capability/api-document/render.mts'
import { requirements, assessClaims } from './evals/capability/api-document/tasks.ts'
const claims = requirements('T1')
const diagnoses = structuredClone(s.diagnoses)
diagnoses['frame-temporal'].reason = 'Adding frame() alone is enough.'
const errors = await diagnose({ ...s, keep: s.add, add: s.keep, diagnoses, claims })
console.log({ errors, support: assessClaims(requirements('T1'), claims) })
NODE
```

</details>

## 회귀 검사와 남은 문제

| 검사 | 이번 실행 결과 |
| --- | --- |
| 통합 시험 | 첫 실행 121건 중 120건 통과, 1건 실패. [모듈 설명 검사](../../../../packages/capability/tests/engine.test.ts)가 빈 설명 34개를 검출했다. 수집기 수정과 시험 추가 후 해당 검사를 포함한 31/31이 통과했다. |
| 색인별 재검사 | 형식 2 가이드 3/3, 최종 형식 3의 미검증 색인 11/11, 근거를 넣은 색인 14/14. 최종 색인을 두 번 생성한 결과와 단일 사례를 다시 병합한 검사 보고서가 각각 바이트까지 같았다. |
| CLI 배포 | [실제 프로세스 비교](../../../../evals/capability/api-document/review-cli.mjs) 23쌍에서 성공 값 또는 오류와 종료 코드가 일치했다. 별도로 배포 압축을 풀고 선언된 의존성을 연결해 문서 링크 158개와 인스턴스 메서드 조회를 확인했다. |
| 도메인과 실행기 | Passage 22/22, DESK WAR 채집 1/1, 로컬 전송 1/1, 평가 실행기 자체 시험 통과. 루트·capability·CLI·렌더링과 세 예제 프로젝트의 타입 검사 통과. |
| 기존 실패 | 03에서 제한 시간을 넘겼던 PCM 파일은 이번에 직렬 4/4 통과. 이번에 CLI 전체 970건과 수정 후 통합 세트 전체를 다시 돌리지는 않았다. 표의 시험들은 범위가 겹친다. |
| 공개 API 분류 | **실패, 종료 코드 1.** [01의 62건](baseline.json)은 그대로 남아 있다. 05 시작 시 이미 133건이었고, 수정 후에도 진단이 바이트까지 동일하다. 이번 변경으로 추가·삭제된 진단은 각각 0건이다. |

01 이후 늘어난 71건은 진입점 34개와 animation 18개, modeling 6개, time 5개, field 3개, signals 2개, 렌더링 host 2개와 features 1개다. [정확한 이름과 차집합](review.json)은 `publicApi`에 있다. 다른 기능의 공개 여부를 이 검토에서 결정하지 않았다. 모듈 설명을 복원해도 분류표 누락은 남는다.

최종 색인의 가이드는 48개, 절은 428개다. 117개 모듈의 함수 2,617개 중 예제에서 정의한 함수는 0개다. 호출 614곳 중 공개 API는 437곳, 예제 내부는 175곳, 나머지 2곳은 [arsenal](../../../../examples/deskwar/arsenal.ts#L251)과 [battle](../../../../examples/deskwar/battle.ts#L49)의 미확정 경로다. 실행 근거를 비운 P2와 P1은 색인 자체 해시를 제외하고 일치했다. 보존한 형식 2 생성기는 설명 34개가 비어 있던 상태까지 재현한다.

<a id="rebuild"></a>

## 재현 방법

아래 명령은 **독립 사본의 저장소 루트**에서 Bash 또는 zsh로 순서대로 실행한다. 현재 예제의 실행 근거만 보고 싶으면 첫 블록으로 충분하다. 기본 빌드만 실행하면 예제 검사는 `unverified`다. 이 과정은 사본의 `dist/core/api.json`을 갱신한다.

```sh
set -e
O="$(mktemp -d)"
E=evals/capability/api-document
R=artifacts/api-document/v2
V=docs/features/api-document/v2
npm run build:core
npm --prefix packages/cli run build
node --import tsx packages/capability/src/main.ts --output "$O/unchecked.json"
node --import tsx scripts/check-api-examples.mjs --output "$O/checks.json"
node --import tsx packages/capability/src/main.ts --checks "$O/checks.json" --output "$O/checked.json"
cp "$O/checked.json" dist/core/api.json
node --import tsx packages/cli/src/main.ts describe example shore@open,shore@default --json --read-only
```

형식 2에는 당시 생성기만 사용한다. 입력은 같은 작업 사본을 사용한다. 이전 버전을 체크아웃해 현재 예제까지 사라지지 않도록 한다.

```sh
builder="$(mktemp -d "$PWD/artifacts/review-builder.XXXXXX")"
git archive 7a650d618a7c61f4c368bba6d62d66829743a2e5 packages/capability | tar -x -C "$builder"
node --import tsx "$builder/packages/capability/src/main.ts" --root "$PWD" --output "$O/P0.json"
EVERLIGHT_API_INDEX="$O/P0.json" node --import tsx --test packages/cli/tests/shore-guide.test.ts
node "$E/review-cli.mjs" "$O/P0.json" > "$O/cli-final.json"
node --import tsx scripts/check-api-examples.mjs --case passage@temporal \
  --merge "$O/checks.json" --output "$O/recheck.json"
cmp "$O/checks.json" "$O/recheck.json"
node --import tsx packages/capability/src/main.ts --checks "$O/checks.json" --output "$O/rebuilt.json"
cmp "$O/checked.json" "$O/rebuilt.json"
```

아래 대조에는 03의 [보존한 공개본·원자료](evidence.ko.md)와 04A의 [호스트 자료](measurements.ko.md#evidence)가 필요하다. 이 파일은 Git에 포함되지 않는다. 먼저 독립 검산을 끝내고 그다음 저장 요약을 읽는다. `--audit`와 실행기 자체 시험에는 macOS의 격리 기능이 필요하다. 로컬 전송 시험은 루프백을 사용한다. 새 모델을 호출하는 명령은 없다.

```sh
node "$E/recount.mjs" > "$O/recount.json"
node --import tsx "$E/measurements.mts" > "$O/measurements.json"
cmp "$O/measurements.json" "$V/measurements.json"
node --import tsx "$E/live/run.mts" --report
node --import tsx "$E/live/run.mts" --audit
node --import tsx "$E/verify.mjs" "$R" "$R/public-api.log" > "$O/evidence.json"
cmp "$O/evidence.json" "$V/evidence.json"
node --import tsx "$E/mock.mts" --public "$R/public" --output "$O/mock"
cmp "$O/mock/mock.json" "$R/mock/mock.json"
EVERLIGHT_CODEX_LOOPBACK=1 node --import tsx --test "$E/live/transport.test.mts"
(cd evals && node --import tsx capability/self-test.ts)
```

통합과 재검사는 같은 작업 사본에서 아래와 같이 실행한다. 마지막 분류 검사는 위의 실패를 재현한다. 05 사본과 소스가 다르면 생성물 해시와 진단 개수도 달라질 수 있다.

```sh
npm run check
for package in capability cli rendering; do npm --prefix "packages/$package" run check; done
for example in rendering deskwar passage; do node_modules/.bin/tsc --noEmit -p "examples/$example/tsconfig.json"; done
npm --prefix examples/passage test
node --import tsx --test --test-concurrency=1 packages/cli/tests/pcm.test.ts
export EVERLIGHT_OLD_CLI="$PWD/$R/public/B/artifacts/cli/dist/everlight.mjs"
export EVERLIGHT_CHECKED_INDEX="$O/checked.json" EVERLIGHT_CHECKS="$O/checks.json"
export EVERLIGHT_PUBLIC_COPIES="$PWD/$R/public"
export EVERLIGHT_API_INDEX="$O/checked.json" EVERLIGHT_TEST_INDEX="$O/checked.json"
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  packages/capability/tests/*.test.ts packages/cli/tests/{functions,example,example-loader,shore-guide}.test.ts \
  packages/rendering/tests/{shore,temporal}.test.ts examples/deskwar/gather.test.ts \
  tests/{start-guide,api-example-evidence,api-example-gameplay,api-document-eval,capability-eval}.test.ts \
  "$E"/*.test.* "$E/live/live.test.mts"
node --import tsx --test packages/capability/tests/{api,engine,extract,query}.test.ts
EVERLIGHT_API_INDEX="$O/unchecked.json" EVERLIGHT_TEST_INDEX="$O/unchecked.json" \
  node --import tsx --test packages/cli/tests/{example,example-loader,shore-guide}.test.ts
node --import tsx --test packages/cli/tests/{example,example-loader,shore-guide}.test.ts \
  tests/{api-example-evidence,api-example-gameplay}.test.ts
npm run check:public-api
```

05의 검증 기록은 로컬 `artifacts/api-document/v2/review/`에 두었다. `inputs.json`은 최초 입력, `sources.json`은 검증한 소스와 CLI 안내 파일의 SHA-256 목록이다. 이후 작성한 피처 보고서는 이 목록에 넣지 않았다. `checks.json`과 `records/`는 실행 근거, `open/`은 지형 반례의 수정 전후, `logs/`는 시험 기록이다. [영구 요약](review.json)에 입력 목록의 해시, 변경 대상, 세 색인의 해시와 진단 차집합을 남겼다. 정확한 재현에는 기준 커밋과 함께 미추적 파일과 진행 중이던 변경까지 필요하다.
