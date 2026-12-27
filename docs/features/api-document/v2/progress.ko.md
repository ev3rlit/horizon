# API Document v2 진행 기록

**현재 위치** · [05 Ultra 교차 검증](#phase05) · [범위별 판정](review.ko.md) · [04A 실측 미완료 · 20회 한도 종료](#phase04a)

[개발 계획과 인계 기준](development.ko.md#handoff) · [모드별 프롬프트](prompt.ko.md) · [01 조사](analysis.ko.md) · [01 대조 자료](baseline.json)

## 01 Ultra · 2026-12-26 KST

**조사와 재현을 완료했다.** 기존 도구에서 찾을 수 있는 범위와 실제 실패를 분리했다. 공개 사본 격리 이후의 E4 검증은 미완료다. 02 계약과 03 구현, 04 실측, 05 검토는 시작하지 않았다.

- **입력** — `8368ed7776f97b3c7f0549421bbf268b489485e0`과 [미커밋 입력](baseline.json#L813). macOS arm64, Node 22.16.0, npm 10.9.2, TypeScript 7.0.2, tsx 4.23.15, Vite 8.4.2. 루트 `dist/core/api.json` 형식 2, 내부 해시 `17770319b3a4…`. 메모리 재생성과 일치했다. [전체 해시와 위치별 로더 대조](analysis.ko.md#inputs)를 참조한다.
- **기록** — `v2/analysis.ko.md`, `v2/baseline.json`, 이 파일을 추가하고 [목차](../README.md)에 연결했다. 엔진, CLI, 정식 가이드, 배포 색인과 예제는 그대로 뒀다.
- **실행** — Horizon 루트에서 [CLI 명령](analysis.ko.md#queries), [프로젝트별 심볼 대조](analysis.ko.md#symbols), [기존 실험](verification.ko.md)의 여섯 셸 블록, [추가 게임 대조](analysis.ko.md#gameplay)와 [검사 명령](baseline.json#L686)을 실행했다. Passage 장면 로딩은 `examples/passage`, 평가 모의 시험은 `evals`에서 진행했다.

| 시험 | 기대 | 관측과 판정 |
| --- | --- | --- |
| [Q1](analysis.ko.md#queries) | 네 검색의 상위 세 결과 안에서 조합을 설명한 절을 다시 연다. | 현행 0/4로 미충족. 초안 한 편을 메모리에 주입하면 4/4다. |
| [Q2](baseline.json#L269) | 다섯 상세에서 가이드로 돌아가 보간 교체를 확인한다. | 현행 상세 5/5, 역참조 0/5로 미충족. 초안 주입 시 5/5, `terrain.draw`의 과잉 연결도 발생했다. 신규 `example` 명령 세 가지는 미등록이다. |
| [R1](baseline.json#L465) | Passage 원본은 성공하고 추가 선언에 따라 두 진단이 구별된다. | 원본 6패스, 복원만 넣으면 `render.unknownModule`과 `frame.position`, 프레임도 넣으면 `render.missingProducer`와 `scene.color`를 재현했다. |
| [R2](baseline.json#L485) | 두 보간의 충돌을 검출하고 교체하면 성공한다. | `render.ambiguousOrder`와 `scene.resolved / resolve`를 확인했다. 기본 보간 제거 뒤 새 계획이 성공했다. |
| [R3](analysis.ko.md#rendering) | `ground`에 따라 지형 유무가 바뀐다. 두 장치 설정에서 해안을 각 2회 제출한다. | 지형을 빼도 물이 유지됐다. 해안은 각각 2회 제출됐고 두 번째 프레임의 10개 패스와 복원 입력 연결을 확인했다. 실기 GPU는 미측정이다. |
| [G1](baseline.json#L631) | 진입·체류·이탈 시 보유 수 0 → 1 → 1 → 0과 재고 71 → 79 → 79를 확인한다. | 기대와 일치했다. 40~80틱 채집 +6, 기본 수입 +2. 재진입 시 새 핸들을 받았고 이전 핸들은 거부됐다. |
| [E4 선행 점검](analysis.ko.md#checks) | 공개 사본과 채점 자료 분리, 제출 보존 능력을 확인한다. | 단위 시험 24/24. 모의 통합은 `workspace.ts:141`에서 종료 1로 이전 실패를 재현했다. 기존 코드는 종료 후 한 파일만 복사한다. 격리 뒤 채점·재집계는 미확인이다. |

### 재개 조건

1. **02**에서 [설계 쟁점](analysis.ko.md#questions)을 결정한다. 첫 불일치는 현행 가이드에서 장면을 시작할 예제로 이동하지 못하는 점이다. API 설명, 실제 호출과 특정 입력의 계획을 구분해야 한다. `I1~I4`와 `E1~E3`의 제품 검사는 03에 남아 있다.
2. **03**의 회귀 기준은 기존 46건, DESK WAR 1건, Passage 20건 통과와 capability·CLI 타입 검사 통과다. 별도 22건은 46건과 중복된다. 렌더링 예제 타입 검사 `TS2352` 한 건과 [공개 API 미분류 62건](baseline.json#L745)은 현행 실패다. 다음 검사에서 추가·해소된 항목을 구분한다.
3. **04 진입 전**에 `(cd evals && node --import tsx capability/self-test.ts)`부터 재검사한다. 공개 사본에 `docs/features/engine-skills/proposal.ko.md`의 평가 참조가 남았다. 공개 입력 누락과 누출, 주기별 제출 고정, 독립 재채점이 해결돼야 한다. 실측 0회로 04A 본 시도 18회와 인프라 재시도 2회가 모두 남았다. 회당 15분, 총 20회에서 판정 가능한 18건이 부족하면 미완료로 중단한다. 04B는 미선택이다.

### 01에서 넘긴 프롬프트 · 02 Max 실행 완료

```text
docs/features/api-document/v2/prompt.ko.md의 공통 지침과 02를 실행해주세요. 01의 반례를 바탕으로 P0~P2의 데이터, 조회, 검증과 평가 계약을 한 번에 확정해주세요.
```

<a id="phase02"></a>

## 02 Max · 2026-12-27 KST

**P0~P2 통합 설계를 완료했다.** [계약 한 곳](contract.ko.md)에 원본, ID, 분기, 형식 호환, 입력별 관측과 평가 조건을 확정했다. [목차](../README.md), [계획](development.ko.md), [프롬프트](prompt.ko.md#start)와 [결정 이력](../../../records/history.ko.md#엔진-사용법-조회)을 연결했다. 엔진·CLI·예제·정식 가이드·배포 색인은 변경하지 않았다.

**입력과 실행.** `8368ed7776f97b3c7f0549421bbf268b489485e0`의 작업 트리에서 시작했다. [01의 해시](baseline.json#L813) 136개가 모두 일치했다. 이번 문서 작업으로 그 목록의 `development.ko.md`와 `prompt.ko.md`만 달라졌다. `baseline.json`은 01 당시 값으로 보존한다. macOS arm64, Node 22.16.0과 패키지 기준 Node 24.18.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다.

| 시험 ID | 02에서 확인할 것 | 실제 확인한 결과와 03에 남은 일 |
| --- | --- | --- |
| Q1·Q2 | 누락 원인과 정식 절을 연결할 수 있다. | 현행 `get guide` 7주제·`get api` 82모듈과 `waterShading`·`temporalResolve`·`AbilitySystem.grant@instance` 상세를 대조했다. [정식 절 5개](contract.ko.md#authoring)와 4/4·5/5 기준을 확정했다. 정식 발행 결과는 미검증이다. |
| R1·R2·R3·G1 | 같은 형식에 거부·성공·지형 생략·반복 지급을 넣을 수 있다. | [01 원자료](baseline.json#L449)를 [변형별 기대값](contract.ko.md#cases)에 대응시켰다. 02에서는 새 장면·게임 실행을 하지 않았다. |
| I1·I2 | 서로 다른 심볼, 동일 별칭, 조건부 경로와 발행 오류를 구별한다. | `terrain`의 정식 후보 2개, `render.define`의 정식 ID와 `calm`의 호출 위치를 확인했다. 목록 8개 중 7개는 현재 파일이고 신규 해안 1개는 03 산출물이다. 참조 파손과 원자적 교체 시험은 03에 남아 있다. |
| I3·I4 | 새 요청을 기존 명령 형식으로 표현하고 옛 형식의 오판을 막는다. | 계약의 JSON 4개와 메타데이터 주석 3개 파싱, 요청의 `commandSchema` 검사, 타입 블록 2개를 합친 `tsc --strict --noEmit` 검사를 통과했다. 현행 `get example`은 `resource.unknown`, `describe api waterScene`은 `api.missing`이다. 형식 3의 CLI 응답은 예상값이다. |
| E1·E2·E3 | 관측과 판정, 이전 결과와 새 실패를 구분한다. | [입력 지문 6개 축과 상태 4개](contract.ko.md#evidence)를 정했다. 형식 2의 내부 해시와 사후 재직렬화 해시가 다름을 확인했다. 도메인 검사기의 결과 발행과 무효화 시험은 미실행이다. |
| E4 | 반복·과제·조건이 18개 고유 칸이 되고 기존 표본의 기대값을 재계산할 수 있다. | [공개 표본 11개](../../../../tests/fixtures/api-document-samples.json)의 최초·최종 판정을 독립 계산해 11개 모두 일치했다. 대표 3건의 도달 2/3, 최종 1/3, 중앙값 300초를 확인했다. 격리·스냅샷·실제 채점기의 통합 성공은 아직 확인하지 않았다. |

### 핵심 대조 재현

루트에서 Node 24.18.0으로 실행한다. 아래는 **02 당시 형식 2**와 일정 생성 검증이다. 03 이후에는 [보존한 대조군](contract.ko.md#integration)에서 실행한다.

```sh
node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { compileIndex } from './packages/capability/src/compile.ts'
import { apiDescribe, indexSchema } from './packages/capability/src/index.ts'
import { schedule } from './evals/capability/report.ts'
const disk = JSON.parse(readFileSync('dist/core/api.json', 'utf8'))
assert.deepEqual(compileIndex(process.cwd()), disk)
assert.equal(indexSchema.safeParse({ ...disk, schemaVersion: 3 }).success, false)
const { hash, ...body } = disk
console.log(hash, createHash('sha256').update(JSON.stringify(body)).digest('hex'))
assert.deepEqual(apiDescribe(disk, ['terrain']).items.map(i => i.id).sort(),
  ['@everlight/rendering/features#terrain', 'everlight-engine/composition#terrain'])
const order = schedule(['A','B','C'], 6, 20261227).map(x => x.task).join('')
assert.equal(order, 'CABACBBACBACBCAABC')
NODE
```

**경계와 재개.** [01의 기존 실패](analysis.ko.md#checks)인 공개 분류 62건과 렌더링 예제 `TS2352`, `capability/self-test.ts`의 공개 사본 실패는 02에서 수정하거나 해결로 처리하지 않았다. 03의 첫 구현 경계는 P0의 A/B 입력 사본 보존과 Q1~G1이다. [14개 인수 시험](contract.ko.md#acceptance)을 따라 같은 요청에서 P1·P2까지 통합한다. 실측 0회이며 04A의 18회와 인프라 재시도 2회가 모두 남았다. 04B는 미선택이다. [120초 주기의 제출 일관성과 시간·토큰 상한](contract.ko.md#evaluation)을 보장하지 못하면 04 실측을 시작하지 않는다.

[03에서 실행한 요청](prompt.ko.md#implementation)

<a id="phase03"></a>

## 03 Ultra · 2026-12-27 KST

**P0~P2 통합과 모의 검증을 마쳤다.** [시험별 기대값·실측값과 소유 파일](evidence.ko.md#acceptance) · [재현 명령](evidence.ko.md#rebuild) · [파일·색인·채점기 해시](evidence.json) · [남은 실패](evidence.ko.md#regression)

- **입력** — `7a650d618a7c61f4c368bba6d62d66829743a2e5`와 미커밋 변경, macOS arm64, Node 24.18.0, TypeScript 7.0.2. [사본 구성](evidence.ko.md#copies)에서 비교군마다 별도 코어와 CLI를 빌드했다. 작업 트리의 P1·P2와 실험의 A·B·C를 분리했다.
- **병렬 작업** — 가이드와 해안·채집 예제, capability의 수집·검증·발행, CLI 등록·로더·출력, 도메인 검사와 모의 평가를 나눴다. [정식 가이드](../../../guides/rendering/shore.ko.md), [예제 목록](../../../../examples/catalog.json), [명령 설명](../../../../packages/cli/guides/commands.ko.md), [검사 선언](../../../../scripts/api-example-cases.json)과 [평가 과제](../../../../evals/capability/api-document/tasks.ts)가 각 원본이다. Passage 본편은 유지했다.

| 경계 | 기대 | 관측과 결과 위치 |
| --- | --- | --- |
| P0 · Q1·Q2 | 가이드 검색 4건, 공개 API 역참조 5건 | 형식 2의 A는 0/4·0/5, B는 4/4·5/5. C도 4/4·5/5였다. [순위와 대상](evidence.json) |
| P0 · R1~R3·G1 | 세 합성 오류 구별, 두 장치의 제출, 능력과 재고 대조 | 두 프로필에서 오류 3종과 교체 성공, 각각 2프레임 제출. 7틱 표본에서 기본 수입과 채집을 구별했다. [관측 표](evidence.ko.md#acceptance) |
| P1 · I1~I4 | 전체 호출 위치와 분기, 이전 파일 보존, 읽기 전용 조회, 호환성 | 형식 3 `bb8007c579e3…`. 3개 프로젝트의 8개 예제, 고유 위치 614개 중 대상 미확정 2곳. 구 CLI 포함 11/11. [출처와 위치별 차이](evidence.ko.md#rebuild) |
| P2 · E1~E3 | 원자료와 요약 일치, 시효 판별, 지급과 보유 분리 | 형식 3 `51644d99e997…`. 컴파일 10·예상 거부 6·기록 제출 2·게임 재생 2건 일치. 최종 통합 16/16. [원자료 재생성](evidence.ko.md#rebuild) |
| P2 · E4 | 누출 차단, 일관된 제출, 독립 채점과 재집계 | 공개 사본과 공통 11표본을 대조했다. 모의 제출 14개, 고유 5개. 도달 2/3·최종 1/3·조건부 중앙값 300초. [모의 실행과 한계](evidence.ko.md#copies) |

**회귀와 재개.** 최종 통합 107/107, 기존 DESK WAR 1/1, Passage 22/22와 타입 검사를 통과했다. 추가 CLI 전체 실행은 969/970이었다. PCM 자식 프로세스 한 건이 15초를 넘겼고, 같은 시험 단독 1/1과 같은 파일 직렬 4/4는 통과했다. 01의 평가 도구 자체 시험은 통과했고, 별도 수정이 있던 렌더링 예제의 `TS2352`는 재현되지 않았다. `npm run check:public-api`는 기존 분류 누락 62건으로 여전히 종료 1이다. 이번 변경으로 추가·삭제된 누락은 없다. 03에서 미통과한 인수 ID는 없다.

**다음 경계.** 로컬 `artifacts/api-document/v2/`의 `public/manifest.json`과 `mock/run.json`을 [검증 요약](evidence.json)과 대조한다. 실기 GPU와 모델 실측은 0회다. 04A는 실측 권한, 모델, 요청 전 토큰 한도, 격리와 120초 주기 제출 보존을 보장할 때만 시작한다. 18칸과 인프라 재시도 2회가 남았다. 04B는 선택하지 않았다.

### 03 종료 당시 다음 프롬프트 · 04A Persistent

```text
docs/features/api-document/v2/prompt.ko.md의 공통 지침과 04A를 실행해주세요. A/B/C 세 조건으로 독립 과제 18건을 비교하고 성공과 실패의 근거를 남겨주세요. 실행당 15분, 인프라 재시도를 포함해 총 20회가 상한입니다.
```

<a id="phase04a"></a>

## 04A Persistent · 2026-12-27 KST

**누적 20회에서 중단했다. 18칸 중 16칸 판정으로 실측 미완료다.** [비교표와 실패 근거](measurements.ko.md) · [시도별 로그·제출 해시](measurements.json) · [재현 명령](measurements.ko.md#evidence)

- **입력과 실행** — `7a650d618a7c61f4c368bba6d62d66829743a2e5`에 03에서 반영한 변경을 포함한 [A/B/C 공개 사본](evidence.ko.md#copies)을 사용했다. 원래 판정기 `5a921e99b425…`, 04A 계획 `e9f46eb40db6…`, Codex CLI `0.180.0-alpha.5.1`의 `f1216cc853ff…`, `gpt-6.3-astra`와 `medium`, macOS arm64, Node 24.18.0, esbuild 0.28.2, 시드 `20261227`을 고정했다. 첫 시작은 02:30:07, 마지막 종료는 02:48:50 KST였다.
- **변경 범위** — [04A 실행기](../../../../evals/capability/api-document/live/run.mts), [요청·예산 관리](../../../../evals/capability/api-document/live/codex.mts), [제출 수집](../../../../evals/capability/api-document/live/session.mts), [격리 판정](../../../../evals/capability/api-document/live/judge.mts), [재집계](../../../../evals/capability/api-document/live/report.mts)와 [요약 생성](../../../../evals/capability/api-document/measurements.mts)을 추가했다. 기존 공개 CLI·가이드·엔진·과제·정답을 수정하지 않았다. 결과 원본은 `artifacts/api-document/v2/measurements/`에 있다.

| ID | 기대 | 확인한 결과 |
| --- | --- | --- |
| E4 사전 검사 | 독립 사본, 03 해시와 CLI 응답 일치, 기준 해답·결함 구분 | 사본 3개와 CLI 응답 10개 일치. 기준 해답 3건 통과, 오답 3건 거부. 모의 실행은 실측에서 제외 |
| T1 | 출발점과 변경 세 건 진단·복구 | 5건 모두 예제 발견. 추가 필드로 5건 거부. C 반복 2는 두 시도 모두 인프라 오류 |
| T2 | 새 장면을 조합해 두 기록 장치에서 두 프레임 제출 | 동작 6/6, 최종 0/6. 입력 세 가지에 추가 인용, 프레임은 미확인. B 반복 2의 자체 검사에 타이머 제약 |
| T3 | 두 액터의 보유·회수·재지급과 원장 일치 | 동작 5/5, 최종 0/5. 지정 근거에 추가 출처를 함께 인용. B 반복 2는 인프라 오류 |
| E4 재집계 | 같은 제출을 새 사본에서 독립 판정해 원자료와 일치 | 16개 판정 전부 일치. 정상 종료 16회, 중단 4회. 전체 통과 0/16, 지원 주장 오류 48/54, 나머지 6개는 `unknown` |

**검증 경계.** 평가 회귀 18/18, 로컬 전송 시험 1/1, 평가 범위와 루트 타입 검사를 통과했다. 동시 작업 중 생긴 `tests/motion-acceptance/`와 `packages/engine/src/field/volume.ts`의 일시적인 타입 오류는 이 작업에서 건드리지 않았고 최종 재검사에서 사라졌다. 03의 공개 API 분류와 CLI 전체 시험은 이번 단계에서 다시 실행하지 않았다. 120초 이상 이어진 실측은 없었으며 주기별 수집은 모의 검증에 한정된다. 새 예제 조회 명령의 자발적 사용과 실기 GPU 성능은 입증하지 못했다.

**중단과 인계.** [중단 기록](measurements.ko.md#stop)의 네 요청은 약 30초에 종료됐다. A·T1 반복 1은 새 ID로 채웠으나 C·T1 반복 2와 B·T3 반복 2는 보류다. 본 시도 18회와 재시도 2회를 모두 사용했다. 마지막 `C-T3-2-1`은 동작 통과·최종 실패다. 같은 실행을 추가로 시작하지 않는다. 04B는 미실행이다. 05는 새 모델 호출 없이 원자료에서 확인 가능한 범위를 검토한다.

### 04A 종료 당시 다음 프롬프트 · 05 Ultra

```text
docs/features/api-document/v2/prompt.ko.md의 공통 지침과 05를 실행해주세요. 04A의 20회 한도와 판정 보류 두 칸을 유지하고, 새 모델 호출 없이 보존한 원자료부터 재집계한 뒤 조회·합성·실패 검출과 범위별 채택 여부를 독립적으로 검증해주세요.
```

<a id="phase05"></a>

## 05 Ultra · 2026-12-27 KST · 교차 검증

**검증을 마쳤다.** P0 가이드와 실행 예제, P1 조회와 호환성, P2 입력별 실행 근거를 [검증한 범위](review.ko.md)에서 채택할 수 있다. 에이전트의 합성 개선 효과와 T1 설명의 의미 검증은 미완료다. 04B와 새 모델 실험은 실행하지 않았다.

- **입력과 산출물** — `7a650d618a7c61f4c368bba6d62d66829743a2e5`, macOS arm64, Node 24.18.0, TypeScript 7.0.2. 미추적 예제 92개를 포함한 5,416개 파일을 독립 사본에서 대조했다. [변경 파일과 해시](review.json), [시험별 기대값과 관측값](review.ko.md#시험별-판정), [루트 실행 명령](review.ko.md#rebuild)을 기록했다. 이전 원자료는 `artifacts/api-document/v2/measurements/`, 이번 기록은 `artifacts/api-document/v2/review/`에 있다.
- **Q1·Q2, R1~R3, G1** — 검색 4/4, 역참조 5/5, 발췌와 실행 블록 일치. 원본·교체·충돌·지형 생략·두 프레임을 두 프로필에서 재현했다. Passage 22/22, 채집 1/1이다.
- **I1~I4** — 필수 가이드 연결 누락, 중첩 호출과 분기, 별칭을 통한 쓰기, 동명 API의 모듈 범위와 설명 수집 오류를 보완했다. 소스와 배포 CLI의 값·실패 23쌍이 일치했고 공개 함수에 예제 정의는 없었다. [사용 안내](../README.md)도 실제 명령과 형식별 한계에 맞췄다.
- **E1~E3** — 지형이 빠진 실행과 지형을 요구한 명세가 일치로 표시되는 반례를 재현했다. 실제 입력과 기대값을 대조해 두 프로필 모두 거부했고, 기록 제출을 실기 측정으로 바꾼 색인도 거부했다. 이전 검사 보고서는 20건 모두 시효 만료였고, 재실행한 20건은 기대와 일치했다.
- **E4** — 저장 판정 16/16 재현, 동작 11/16, 전체 0/16, 지원 주장 오류 48/54다. 그중 35건은 추가 출처를 함께 적었다. 설명이 진단과 모순돼도 통과하는 [반례](review.ko.md#반복해서-얻은-판정을-어떻게-해석할-것인가)가 남는다. 고정한 04A의 입력·판정·성적은 보존했다.
- **회귀와 한계** — 첫 통합 검사 120/121에서 모듈 설명 34개가 비었다. 수정 후 관련 시험 31/31, 최종 미검증 색인 11/11, 근거 포함 색인 14/14 통과. [공개 API 분류 실패](review.ko.md#회귀-검사와-남은-문제)는 01 대비 71건 증가, 05 수정 전후 모두 133건이다. 전체 CLI 970건과 실기 GPU 화질·비용은 미실행이다.

**인계.** 04A의 18회와 재시도 2회를 모두 소진했다. `C-T1-2`와 `B-T3-2`는 보류 상태로 유지한다. 새 예산과 비교 조건을 정하기 전에는 추가 실측을 시작하지 않는다. 다음 검토는 기존 판정을 보존한 채 평가 기준을 분명히 하는 데 한정한다.

### 다음 프롬프트 · 평가 계약 검토

```text
docs/features/api-document/v2/review.ko.md의 반례를 바탕으로 04A 원본과 성적을 보존하고, 모델 호출 없이 T1 제출 스키마와 유지·추가 설명의 의미, 필수 인용과 추가 인용을 구분할 차기 평가 계약과 대조 표본만 설계해주세요.
```
