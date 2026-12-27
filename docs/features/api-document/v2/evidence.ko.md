# API Document v2 · 03 통합 검증

[실행 지침](prompt.ko.md#implementation) · [14개 인수 기준](contract.ko.md#acceptance) · [검사 수치와 전체 해시](evidence.json) · [진행 기록](progress.ko.md#phase03)

2026-12-27 KST에 가이드, 색인, CLI, 검증을 나눠 병렬로 개발하고 P0 → P1 → P2 순서로 통합했다. **14개 인수 항목을 확인했다.** 기존 공개 API 분류 누락 62건은 그대로 남아 있다. 실제 모델 비교와 실기 GPU 측정은 하지 않았다.

## 무엇을 찾을 수 있게 됐나

루트에서 아래 순서로 읽으면 지형을 생략한 바다와 시간축 복원을 적용한 해안을 구별할 수 있다. 예제 코드와 검사기는 조회 중에 실행되지 않는다.

```sh
node artifacts/cli/dist/everlight.mjs find guide '검은 모래' --limit 3
node artifacts/cli/dist/everlight.mjs describe guide 'rendering/shore#resolve' --json
node artifacts/cli/dist/everlight.mjs find example --api '@everlight/rendering/features#terrain'
node artifacts/cli/dist/everlight.mjs describe example rendering/water/calm,rendering/water/shore --json
node artifacts/cli/dist/everlight.mjs describe example passage@temporal,passage@frame-temporal --json
node artifacts/cli/dist/everlight.mjs describe api AbilitySystem.grant --module gameplay --json
```

- `calm`과 `shore`는 같은 [waterScene의 지형 호출](../../../../examples/rendering/water/stage.ts#L89)을 공유한다. `calm`은 `ground=omitted`와 `excluded`, 해안 원본은 `candidate`다. 실제 패스 유무는 입력별 검사 결과에서 읽는다.
- [해안 가이드](../../../guides/rendering/shore.ko.md)는 기본 보간을 제거한 뒤 시간축 복원으로 교체한다. `passage@temporal`은 예상한 실패를 재현해 `status=matched`, `observed.outcome=rejected`다. Passage의 원본 호출 목록에 검사기로 추가한 복원은 들어가지 않는다.
- [DESK WAR 보완 절](../../../guides/gameplay/gameplay.ko.md)은 조건부 능력 부여, 보유 중 지급, 기본 수입을 구분한다. 조회 결과의 `incomplete`에 [plan.create](../../../../examples/deskwar/arsenal.ts#L251)와 [recruit](../../../../examples/deskwar/battle.ts#L49) 두 위치가 남았다. 추출기가 대상을 확정하지 못해 공개 호출 건수에서 뺐다.

## 입력과 변경 범위

- macOS arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15, Vite 8.4.2. [01의 입력](baseline.json)과 03 착수 시점의 HEAD가 `8368ed77`에서 `7a650d618a7c61f4c368bba6d62d66829743a2e5`로 바뀌었다. 136개 해시 중 134개가 같았고 차이는 02의 개발 계획과 프롬프트였다. 작업 중 다른 렌더링 측정 파일도 바뀌었다. 기존 수정·미추적 파일을 보존하고 공개 비교에는 허용한 입력만 사용했다.
- **P0**에서 [목차](../../../guides/README.md), 정식 가이드 두 곳, [해안 입력](../../../../examples/rendering/water/shore.ts)과 [진입점](../../../../examples/rendering/water/shore.scene.ts)을 추가·보완했다. 기존 물 구성 함수와 Passage의 장면·셰이더는 유지했다.
- **P1**에서 [8개 진입점](../../../../examples/catalog.json), [TS 프로젝트 수집](../../../../packages/capability/src/catalog.ts), [호출 추적](../../../../packages/capability/src/trace.ts), [참조 검증](../../../../packages/capability/src/references.ts), [발행](../../../../packages/capability/src/publish.ts), [조회](../../../../packages/capability/src/example-query.ts), [CLI 등록](../../../../packages/cli/src/api.ts), [출처 선택](../../../../packages/cli/src/node.ts), [명령 도움말](../../../../packages/cli/guides/commands.ko.md)과 [사용 절차](../../../../rules/engine-usage/README.md)를 연결했다. 동명 게임 기능 등록부와 API 색인은 독립적이다.
- **P2**에서 [검사 선언](../../../../scripts/api-example-cases.json)과 [실행기](../../../../scripts/check-api-examples.mjs)가 물·Passage·DESK WAR의 `checks.ts`를 해당 프로젝트에서 실행한다. [입력 대조](../../../../packages/capability/src/evidence.ts)는 입력, 예제 소스, 엔진, 설정, 검사기, 환경을 따로 비교한다. [공통 제출 보관](../../../../evals/capability/submissions.ts)과 [과제별 모의 채점](../../../../evals/capability/api-document/mock.mts)을 분리했다. 기존 [평가 작업공간](../../../../evals/capability/workspace.ts)도 비공개 경로와 검색 실패를 검사한다.

<a id="acceptance"></a>

## 시험별 관측

| ID와 시험 | 기대한 판별 | 실제 관측 |
| --- | --- | --- |
| [Q1](../../../../packages/cli/tests/shore-guide.test.ts) | 검색 상위 3개 안의 본문을 다시 연다. | A 0/4, B·C 각 4/4. 검은 모래, 체적 구름, 시간축 렌더링, temporalResolve 순으로 B·C 모두 2·2·2·1위였다. |
| [Q2](../../../../packages/cli/tests/shore-guide.test.ts) | 다섯 공개 경로에서 교체 안내로 돌아간다. | A 0/5, B·C 각 5/5. 제거와 추가 선언을 모두 읽었다. 원문 발췌와 독립 코드 블록도 대조했다. `terrain.draw`는 지형 호출 근거에서 빠진다. |
| [R1](../../../../examples/passage/composition.test.ts) | 전용 출력 위에 복원을 더할 때 첫 진단을 구별한다. | 두 프로필 모두 원본 6패스. 복원만 넣으면 `render.unknownModule / frame.position`, 프레임도 넣으면 `render.missingProducer / scene.color`였다. |
| [R2](../../../../packages/rendering/tests/shore.test.ts) | 보간 두 개를 동시에 쓰면 거부하고 교체하면 성공한다. | `render.ambiguousOrder`에서 `scene.resolved`, `resolve`, `resolve.bilinear`, `temporal.sharpen`을 확인했다. 교체 후 이전 보간은 사라졌다. |
| [R3](../../../../packages/rendering/tests/shore.test.ts) | 지형 없이도 물을 유지하고 교체한 해안을 두 번 제출한다. | WGSL 계산·GLSL 래스터 기록 장치에서 각각 2프레임 제출. 둘째 프레임 10패스와 복원 입력을 확인했다. `open`과 `calm`은 지형 없이 수면을 유지했다. |
| [G1](../../../../examples/deskwar/gather.test.ts) | 진입·체류·이탈·재진입과 기본 수입을 구별한다. | 보유 0·1·1·0·0·1·1, 재고 65·71·79·79·79·87·93, 무명령 65·65·67·67·67·69·69. 재진입 시 새 핸들을 받았고 이전 핸들은 거부됐다. |
| [I1](../../../../packages/capability/tests/catalog.test.ts) | 발췌 길이와 표시 수에 관계없이 같은 선언을 추적한다. | 3개 프로젝트, 예제 8개, 고유 위치 614개 중 공개 API 437개, 로컬 175개, 미확정 2개. 지형 3곳, 166자 호출, 별칭·재노출·객체 축약·인스턴스 경로를 확인했다. |
| [I2](../../../../packages/capability/tests/publish.test.ts) | 동일 빌드와 절 이동을 허용하고 오류 때 이전 파일을 보존한다. | 동일 UTF-8 바이트, 이동한 절 키 유지. 중복·깨진 참조·잘못된 인용·쓰기 실패를 거부했고 이전 파일이 유지됐다. |
| [I3](../../../../packages/cli/tests/example.test.ts) | 필터·페이지와 가이드 ↔ API ↔ 예제 이동이 일치한다. | 렌더링 모듈로 찾은 예제는 6개. `waterShading`은 총 2개, 첫 페이지는 `calm` 1곳. 텍스트와 JSON을 대조했다. 정식 ID·별칭과 예제의 397쌍을 역조회해 예제 집합과 호출 위치 수가 일치했다. |
| [I4](../../../../packages/cli/tests/example-loader.test.ts) | 두 CLI × 두 형식, 위치와 오류, 읽기 전용 경계를 확인한다. | 구 CLI는 형식 3을 거부하고 새 CLI는 형식 2에서 기존 조회만 허용했다. 누락·손상·버전·해시·모호성·부분 누락·0건을 구별했다. 예외를 던지는 시험 예제의 실행 표식은 0건이었다. |
| [E1](../../../../tests/api-example-evidence.test.ts) | 렌더링 원자료와 CLI의 변형별 근거가 같다. | 18건 중 컴파일 10건, 예상 거부 6건, 기록 제출 2건. 각 검사 ID·프로필·관측·원자료 해시가 일치했다. |
| [E2](../../../../packages/capability/tests/evidence.test.ts) | 결과 없음·일치·실패·오래된 결과를 구별한다. | P1은 20건 모두 `unverified`, P2는 모두 `matched`. 여섯 축과 셰이더 변경, 영향 없는 입력, 새 실패, 요약·파일 변조, 중복·고아 결과를 검사했다. |
| [E3](../../../../tests/api-example-gameplay.test.ts) | 보유와 지급을 따로 검사한다. | `readGrants/grant/revoke`에서 같은 예제로 이동했다. 명령·무명령 2개 기록과 G1이 일치했고 T3의 중복·누락·상태 공유 등 결함 해법을 거부했다. |
| [E4](../../../../tests/api-document-eval.test.ts) | 공개 입력, 시점별 제출과 종료 후 채점·재집계를 재현한다. | 공개 사본 검사 통과, 11개 공통 표본과 3개 모의 세션 재생. 통과 도달 2/3, 최종 1/3, 도달한 두 건의 최초 통과 시간 중앙값 300초. 중복·역순·중단 후 재집계가 일치했다. |

<a id="rebuild"></a>

## 검사와 색인 빌드

Horizon 루트에서 Node 24.18.0과 설치된 저장소 의존성을 사용한다. 새 실행은 빈 경로를 쓴다. 이번 실행의 원자료는 로컬 `artifacts/api-document/v2/` 아래에 두고, 저장소에는 [축약 결과](evidence.json)와 재현 코드를 남겼다.

```sh
out=$(mktemp -d)
node --import tsx packages/capability/src/main.ts --output "$out/P1.json"
node --import tsx scripts/check-api-examples.mjs --output "$out/checks.json"
node --import tsx packages/capability/src/main.ts --checks "$out/checks.json" --output dist/core/api.json
cp dist/core/api.json "$out/P2.json"
npm --prefix packages/cli run build
node --import tsx scripts/check-api-examples.mjs --case passage@temporal \
  --merge "$out/checks.json" --output "$out/recheck.json"
cmp "$out/checks.json" "$out/recheck.json"
```

`checks.json`과 `records/`는 함께 보관한다. 단일 변형 재검사·병합 뒤 이번 입력의 보고서는 바이트까지 같았다. 일반 `npm run build:core`는 검사기를 실행하지 않으므로 검사 결과가 필요한 경우 위의 `--checks` 발행을 마지막에 수행한다. `matched`는 색인의 입력 기준이다. 이후 변경한 작업 파일과 비교하려면 재빌드한다.

**배포 경로.** 이 저장소의 빌드 출력은 `artifacts/cli/dist/everlight.mjs`와 `artifacts/cli/everlight-cli-0.1.0.tgz`다. 계약에 적힌 패키지 상대 경로 `packages/cli/dist`가 비어 있어 검사 중에만 실제 출력 디렉터리를 연결하고 제거했다. [여섯 명령](contract.ko.md#query)의 `node packages/cli/dist/everlight.mjs`와 소스 실행 결과를 대조했다. 텍스트 전체와 JSON의 `value` 6/6이 일치했다.

| 실행 위치 | 소스 CLI | 배포 CLI |
| --- | --- | --- |
| 루트와 `examples/rendering` | `project` | `project` |
| `examples/passage`와 `examples/deskwar` | 기본 조회는 `api.index`. `--project ../..`로 `project` 확인 | `cli`에서 같은 색인 선택 |

성공한 네 위치의 파일 해시는 모두 `bbbe8ff99866…`였다. 원본을 확인할 수 없는 호스트는 경로를 참고용으로 표시한다. 로컬 실행의 `queries/`에 명령별 원문을 남겼다.

<a id="copies"></a>

## 대조군과 모의 평가 재현

[사본 빌더](../../../../evals/capability/api-document/prepare.mjs)는 고정 커밋의 `git archive`에 세 조건이 공유할 엔진·예제와 조건별 파일을 명시적으로 덧씌운다. macOS의 `cp -cR`과 `rsync`를 사용하며 루트와 `packages/compose`에 설치된 의존성이 필요하다. A/B는 기존 형식 2 빌더에서 추론 타입의 `import()`에 들어간 빌드 루트 절대경로만 형식 3과 동일하게 상대화한다. A/B의 CLI는 그대로다. 초기 격리 사본에서 빠졌던 compose 의존성과 DESK WAR의 모듈 경로를 확인한 뒤 다시 빌드했다.

| 조건 | 허용한 차이 | 공개 파일 | 가이드와 절 | 색인 내부 해시 앞부분 |
| --- | --- | ---: | --- | --- |
| A | 기존 CLI와 가이드, 공통 8개 예제 | 2,571 | 47편 423절 | `804bf615d1c8` |
| B | 정식 해안, 목차, 게임플레이 절, 재생성 색인 | 2,572 | 48편 428절 | `65e3195a0b72` |
| C | 동일한 글과 예제에 형식 3, CLI와 검사 요약 | 2,572 | 48편 428절 | `ebadbdf63252` |

A↔B에서 4개, B↔C에서 29개 파일이 달랐다. [공개 사본 검사](../../../../evals/capability/api-document/public.ts)는 허용 경로, 링크와 비공개 표식, 최종 바이트, 의존성, CLI의 실제 색인 출처와 예제 8개를 대조한다. 세 조건에서 기존 선언·서명·발췌의 비교 해시가 `3ba69bb94e2b…`로 같았다. 비교 시 CLI 자체의 위치 이동과 새 선택 포트만 정규화한다. 로컬 전체 작업 트리의 P2와 공개용 입력만 조립한 C의 **파일 해시는 다르다**. 서로 대체하지 않는다. 20개 관측은 양쪽에서 동일한 원자료와 대조했다.

아래 명령은 앞 절의 `out`과 검사 보고서를 사용한다. `public`과 `mock`은 매번 새 디렉터리로 생성한다. 비교 참가자에게 제공할 단위는 한 조건의 디렉터리 하나다. 상위 폴더와 형제 폴더는 호스트 전용이다.

```sh
for condition in A B; do
  node evals/capability/api-document/prepare.mjs --output "$out/built" --condition "$condition"
done
node evals/capability/api-document/prepare.mjs --output "$out/built" --condition C --checks "$out/checks.json"
node --import tsx evals/capability/api-document/public.ts --input "$out/built" --output "$out/public"
node --import tsx evals/capability/api-document/mock.mts --public "$out/public" --output "$out/mock"
EVERLIGHT_PUBLIC_COPIES="$out/public" node --import tsx --test tests/api-document-eval.test.ts
audit=0
npm run check:public-api > "$out/public-api.log" 2>&1 || audit=$?
test "$audit" -eq 1
node --import tsx evals/capability/api-document/verify.mjs "$out" "$out/public-api.log" > "$out/evidence.json"
cmp docs/features/api-document/v2/evidence.json "$out/evidence.json"
```

[재검사 도구](../../../../evals/capability/api-document/verify.mjs)는 01의 공개 API 진단 목록과 이번 실행의 내부 일관성을 검사한다. 별도 `cmp`가 03의 저장된 해시·순위·집계와 비교한다. 이번에는 일치했다. 별도 사본의 T2 제출에 한 바이트를 더한 음성 대조에서는 `Corrupt artifact`로 거부했다. 분류나 입력이 달라지면 첫 차이와 원인을 확인한 뒤 새 기록으로 분리한다.

- `public/manifest.json`에 파일별 해시, 차집합과 조회 증명이 있다. 빌드용 원본 트리와 채점기는 공개 폴더에 넣지 않았다.
- `mock/run.json`은 시드 20261227로 섞은 18칸의 **계획**이다. 각 시도마다 입력과 채점기 해시를 고정했다. `mock/attempts.json`, `scripted-*.jsonl`, `objects/`, `findings.jsonl`, `mock.json`에 모의 제출, 시각, 바이트, 판정과 집계를 저장했다.
- 모의 시계에서 120초마다, 정상 종료 시 한 번 더 고정했다. 세 세션의 제출 14개에서 중복을 제거한 5개를 종료 후 새 프로세스에서 채점했다. T1은 240초에 통과하고 최종 주장 3개에서 오류가 없었다. T2는 360초에 통과했다가 고도를 고정한 최종본에서 실패했다. 주장 5개 중 고도와 실기 측정 2개가 틀렸다. T3는 시간 초과로 최종 제출이 없었다. 누락을 오류 0건으로 계산하지 않았다.
- 03 채점 프로세스는 고정한 모의 풀이만 받는다. [실측 조건](contract.ko.md#evaluation)인 외부 제출 격리, 시도별 새 홈과 권한, 120초 주기 일관성, 시도당 900,000ms 미만, 캐시 포함 2,000,000토큰의 요청 전 차단은 04A에서 먼저 입증한다. 실측 권한과 `--allow-ai` 확인 또는 이 보장이 빠지면 시작하지 않는다. 18회와 인프라 재시도 2회 모두 남아 있다. 모델 사용 가능성과 탐색 효율은 미측정이다.

<a id="regression"></a>

## 회귀와 실패 대조

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  packages/capability/tests/*.test.ts packages/cli/tests/functions.test.ts \
  packages/rendering/tests/temporal.test.ts tests/start-guide.test.ts
node --import tsx --test --test-name-pattern='resource point grants' examples/deskwar/battle.test.ts
npm --prefix examples/passage test
npm run check
npm --prefix packages/capability run check
npm --prefix packages/cli run check
for p in packages/rendering examples/rendering examples/passage examples/deskwar; do
  node node_modules/typescript/bin/tsc --noEmit -p "$p/tsconfig.json"
done
(cd evals && node --import tsx capability/self-test.ts)
```

```sh
export EVERLIGHT_OLD_CLI="$out/built/B/artifacts/cli/dist/everlight.mjs"
for phase in P1 P2; do
  EVERLIGHT_API_INDEX="$out/$phase.json" EVERLIGHT_TEST_INDEX="$out/$phase.json" \
    node --import tsx --test --test-concurrency=1 packages/cli/tests/{shore-guide,example,example-loader}.test.ts
done
EVERLIGHT_CHECKED_INDEX="$out/P2.json" EVERLIGHT_CHECKS="$out/checks.json" \
  node --import tsx --test --test-concurrency=1 packages/rendering/tests/shore.test.ts \
  examples/deskwar/gather.test.ts tests/api-example-*.test.ts tests/capability-eval.test.ts \
  evals/capability/api-document/*.test.*
```

| 묶음 | 결과 |
| --- | --- |
| P0 형식 2 | 별도 B 빌드에서 Q1·Q2·발췌 3/3, 해안 4/4, 채집 1/1, Passage 22/22. 초기 분리 사본에서 DESK WAR 자체 패키지 해석이 실패해 그 사본에서만 composition과 gameplay를 로컬 엔진 소스로 연결했다. 루트에서도 원래 설정으로 재검사했다. |
| P1과 P2 | P1의 가이드·조회·로더 11/11, 최종 P2에서 같은 시험과 E1~E3를 묶어 16/16. 구 CLI 바이너리를 지정해 호환 검사를 포함했다. |
| 기존 기능 | 기존 46건에 새 시험을 더한 회귀 54/54, 기존 DESK WAR 1/1, Passage 22/22, 렌더링·게임·평가 합동 38/38, 공개 사본을 지정한 E4 4/4. 중복 묶음은 합산하지 않았다. |
| 최종 통합 | 구 CLI와 최종 P2 파일·보고서·세 공개 사본을 함께 지정한 단일 실행에서 107/107, 건너뜀 0건. 아래 명령과 로컬 `logs/final-integrated.log`를 대조한다. |
| CLI 전체 추가 회귀 | 271개 파일에서 970건 중 첫 실행 969건 통과, 1건 시간 초과, 건너뜀 0건. [PCM 시험](../../../../packages/cli/tests/pcm.test.ts#L122)에서 [자식 프로세스 제한 15초](../../../../packages/cli/tests/process.ts#L26)를 넘겨 `spawnSync ETIMEDOUT`이 발생했다. 같은 시험 단독 1/1, 전체 실행 종료 뒤 같은 파일 직렬 4/4 통과. 코드와 제한을 바꾸지 않았다. 전체 병렬 실행의 시간 초과 원인은 확정하지 못했다. |
| 타입 | 루트, capability, CLI, rendering, 예제 세 프로젝트 통과. 01의 `examples/rendering/execution/measure/yard-masks.test.ts(51,19)` 오류 `TS2352`는 해당 파일의 별도 변경 이후 재현되지 않았다. |
| 기존 평가 | 01의 공개 사본 경로 노출을 막고 검색 도구 자체의 오류도 전파했다. macOS 중첩 샌드박스 제약으로 자체 시험을 외부에서 재실행해 통과했다. |
| 공개 API 분류 | 종료 1. 새 CLI 타입과 호스트 포트를 [분류표](../../declaration-api/public-api.json)에 등록했다. 01과 최종의 기존 누락은 진입점 2개, worlds 30개, 렌더링 30개로 경로·이름 양방향 차집합 모두 0건이다. |

```sh
EVERLIGHT_API_INDEX="$out/P2.json" EVERLIGHT_TEST_INDEX="$out/P2.json" \
EVERLIGHT_OLD_CLI="$out/built/B/artifacts/cli/dist/everlight.mjs" \
EVERLIGHT_CHECKED_INDEX="$out/P2.json" EVERLIGHT_CHECKS="$out/checks.json" \
EVERLIGHT_PUBLIC_COPIES="$out/public" \
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  packages/capability/tests/*.test.ts \
  packages/cli/tests/{functions,example,example-loader,shore-guide}.test.ts \
  packages/rendering/tests/{shore,temporal}.test.ts examples/deskwar/gather.test.ts \
  tests/{start-guide,api-example-evidence,api-example-gameplay,api-document-eval,capability-eval}.test.ts \
  evals/capability/api-document/*.test.*
```

추가 회귀의 원문은 로컬 `logs/cli-complete.log`, `logs/pcm-retry.log`, `logs/pcm-serial.log`에 있다. 검사 대상 색인과 구 CLI를 명시해 호환성 시험까지 실행한다.

```sh
EVERLIGHT_API_INDEX="$out/P2.json" EVERLIGHT_TEST_INDEX="$out/P2.json" \
EVERLIGHT_OLD_CLI="$out/built/B/artifacts/cli/dist/everlight.mjs" \
node --import tsx --test --test-reporter=spec --test-concurrency=4 packages/cli/tests/*.test.ts
node --import tsx --test --test-name-pattern='validate PCM rate' packages/cli/tests/pcm.test.ts
node --import tsx --test --test-concurrency=1 packages/cli/tests/pcm.test.ts
```
