# Interface & Intent 개발 및 검증 기록

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

**현재 단계** — [P3 01 공동 편집과 위임 분석 완료](#p3-01-ultra-공동-편집과-위임-분석) · [재현 방법](bound-p3-analysis.ko.md#재현-방법) · [다음 단계 P3 02 Max](bound-prompt.ko.md#p3-02-max)

[P2 05 교차 검증 완료](#p2-05-ultra-교차-검증) · [P2 04B 개선 판정 완료](#p2-04b-persistent-개선-판정) · [P2 04A 기준 측정 완료](#p2-04a-persistent-기준-측정) · [P2 03 구현](#p2-03-ultra-표현과-도구-구현) · [실행 방법](p2-implementation.ko.md) · [설계 결정](p2-design.ko.md) · [기대 출력과 검산](bound-p2-contract.ko.md) · [P2 01 분석](#p2-01-ultra-표현과-도구-분석)

[03의 13개 완료 조건](#13개-완료-조건) · [04A 기준 측정](#첫-구현-04a-기준-측정) · [04B 개선 결과](#첫-구현-04b-개선-결과) · [05 교차 검증](#첫-구현-05-교차-검증) · [원문 B01~B14](#원문-시나리오별-확인-범위) · [P2 인계](#p2-01-ultra로-인계)

[완료 조건](bound-development.ko.md#p0-관측과-직접-행동) · [03 Ultra 지시문](bound-prompt.ko.md#첫-구현-03-ultra) · [회복 예제](../../../examples/interface-intent/scout.ts) · [구매 예제](../../../examples/interface-intent/shop.ts) · [공개 모듈](../../../packages/engine/src/interface/index.ts)

## 2026-12-26 · P0·P1 · 03 Ultra

물약을 한 병 사용한 정찰병은 체력 50에서 80에 도달했다. 1초 뒤에는 70이므로 **도달은 달성, 종료 시점은 미달**이다. 상점에서 UI로 승인한 주문은 도우미가 이어받았다. 20ms에 아직 보유량이 0으로 보여도 원래 주문을 확인해 **구매 1회, 지출 8코인**으로 끝났다. 50ms에는 보유량 2가 복제됐다.

기준은 `f3e3d7e71e35`다. `.worktrees/interface-intent-03`을 이 커밋에서 분리해 열었다. 기존 `feat/interface-intent`의 03 작업(`252df872` 시점)에서 해당 모듈·예제·시험·피처 문서와 공개 연결만 가져와 다시 검증했다. 기존 워크트리의 04 측정 및 최적화는 포함하지 않았다. Node.js 24.18.0을 사용하고 게임 시간과 입력 순서를 고정했다.

### 실행 방법

의존성이 설치된 워크트리 루트에서 실행한다. 첫 명령은 [01 분석의 Saltwake 회귀](analysis.ko.md#재현-방법)에 필요한 로컬 패키지를 준비한다. 이어서 코어와 API 목록을 생성한다. 예제는 화면이나 외부 서비스 없이 동작한다.

```sh
npm --prefix examples/saltwake run prepare-engine
npm run build
npm --prefix packages/cli run build
npm run test:interface
node --import tsx examples/interface-intent/direct.ts
npm run sample:interface
npm run sample:interface -- probe
npm test
npm run check:public-api
```

[직접 호출](../../../examples/interface-intent/direct.ts)은 기존 도메인과 Network v1만 읽는다. 기본 예제의 JSON에서 회복의 `command`, `plan.spent`, `delivery`, `evidence`, `reach`, `at`을 각각 확인할 수 있다. 구매는 `initial` 안에 승인 기록, 원래 요청·영수증, 효과, 전달 상태와 판정 근거가 있다. `delayed`와 `fresh`는 복제본에서 읽은 표본이다. 이 출력은 **호스트 검증용**이다. 실제 사용자는 현재 권한으로 허용한 값만 받아야 한다.

### 검증 결과

시험 집합은 서로 겹친다. 아래 로그 경로는 이 워크트리의 `artifacts/ii/` 기준이며 Git에는 포함되지 않는다. 재현에 필요한 명령과 기준값은 이 문서에 남긴다.

| 검사 | 결과와 근거 |
| --- | --- |
| `npm run build` | 타입 검사, 코어와 API 목록 생성 통과. 빌드한 `everlight-engine/interface`에서 값 7개를 가져오고 `judgeGoal` 호출 확인 (`final-build.log`) |
| `npm run test:interface` | 신규 5개 파일 50건 통과 (`interface.log`) |
| [계획의 11개 파일 명령](bound-development.ko.md#검증과-인계) | 변경 전후 각각 54건 통과 (`regression-before.log`, `regression-after.log`) |
| [회복과 UI](bound-README.md#회복-실험), [01 실험](analysis.ko.md#재현-방법), [구매·판정·위임 모형](verification.ko.md#실행-방법) | README의 두 명령, 분석 실험 10개와 검증 모형 3개 통과 (`readme0.log`, `readme1.log`, `analysis0.log`, `verification0.log`) |
| [01 분석 회귀 33개 파일](analysis.ko.md#재현-방법) | `node --import tsx --test --test-concurrency=3`으로 현재 사본의 193건 통과 (`analysis-recheck.log`) |
| `npm --prefix packages/cli run build` 후 `node --import tsx tests/multi-world-interfaces.mjs` | 기존 DSL·JSON·에디터·CLI·로컬 MCP의 계획, 요청, 판본, 관측이 일치 (`integration.log`) |
| `npm test` | 2,115건 통과. 실패·취소·건너뜀 0건 (`full.log`) |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts` | 문서 링크·목차와 입문 예제 5건 통과 (`docs.log`) |
| `node_modules/.bin/prettier --check packages/engine/src/interface/*.ts examples/interface-intent/*.ts tests/interface-*.test.ts` | 변경한 TypeScript 파일 형식 통과 |
| `npm run check:public-api` | **실패**. 같은 준비 절차를 거친 `f3e3d7e71e35`와 현재 사본의 진단 50건이 바이트 단위로 일치 (`stock-audit-built.txt`, `audit-final.txt`) |

공개 API 검사에서 미분류 진입점 2개(`everlight-engine/execution`, `@everlight/rendering/integration`)와 `worlds` 22개, 렌더링 계열 26개가 남았다. 새 모듈은 [공개 목록](../declaration-api/public-api.json)에 등록했다. 기존 모듈의 분류는 변경하지 않았다. 처음에는 Saltwake가 `@everlight/compose`를 찾지 못했다. 양쪽에서 `npm --prefix examples/saltwake run prepare-engine`으로 예제 의존성을 빌드한 뒤 해당 패키지의 `aggregation` 진단도 사라졌다.

### 처음 어긋난 동작과 수정

- **권한과 통지** — 한 구독자가 다음 구독을 해제해도 같은 갱신에서 호출되는 경우를 재현했다. 조회 전과 전달 직전에 구독 상태를 확인한다. 문자열이 아닌 행동 ID도 명령 실행 전에 거절한다.
- **승인과 소비** — 대기 피해를 적용하는 도중 구독자가 피해를 추가해도 물약을 쓰던 경우를 재현했다. 승인한 입력과 실제 확정 순서가 다르면 소비 전에 중단한다. 검사 오류와 유효하지 않은 비용은 거절하고 이미 보관한 결과는 조회자가 바꿀 수 없게 했다.
- **판정 근거** — 같은 요청 번호를 쓰는 다른 전투의 저장본을 섞으면 잘못 완료될 수 있었다. 신뢰하는 호스트가 저장한 전투 범위와 요청, 대상, 세대를 함께 대조한다. 관측 일부가 누락돼도 남은 목표 식별자가 다르면 거부한다.
- **비교 방법** — 정찰병을 27회 독립 실행하고 각 시점의 실제 조건을 읽은 뒤 일부를 누락시켰다. 도달·유지와 열린·닫힌 구간을 조합한 108개 결과를 가능한 완전 기록 전부와 대조했다. 상점에서는 실제 Network v1과 승인 호스트에 같은 48가지 변경 순서를 넣고 예약 유지도 별도로 검사했다.

### 13개 완료 조건

[포트 시험](../../../tests/interface-ports.test.ts) · [목표 시험](../../../tests/interface-goals.test.ts) · [승인 시험](../../../tests/interface-approval.test.ts) · [정찰병 시험](../../../tests/interface-scout.test.ts) · [상점 시험](../../../tests/interface-shop.test.ts)

| ID | 검사한 조건 | 실제 결과 | 판정 |
| --- | --- | --- | --- |
| P0-A | 선언 왕복, 같은 계획에서 독립 실행, 연결 오류 | 다른 정찰병·상점의 변경과 출력 0건. 의미·단위·대상·시계·세대·읽기 의존성 충돌 위치 확인 | 통과 |
| P0-B | HUD 반올림과 원본, 읽는 도중 확정본 변경 | 799/1,000과 800/1,000 모두 80%로 표시. 판정은 거짓→참. 서로 다른 확정본이면 값 묶음 폐기, 판정 미확인 | 통과 |
| P0-C | 버튼·패드·구조화 입력·직접 호출, 중복 입력 | 1병일 때 +30과 소비 1회. 0병이면 소비·마법 0회. 직접 호출과 결과·오류·출력 순서 일치 | 통과 |
| P0-D | 역할 변경·지연 패킷·해제 | Ada는 재고 8, 잔액 20, 보유 0, 수량 1~3을 조회. Bo는 재고만 조회. 비공개 값·관전자 쓰기·해제 후 통지 0건 | 통과 |
| P1-A | 세 초기 상태에서 물약 +30, 1초 뒤 피해 10 | 40/100→70→60, 50/100→80→70, 50/120→80→70. 세 명령 모두 성공. 둘째만 기한 내 도달, 1초 시점은 모두 미달 | 통과 |
| P1-B | 제안, 마나 금지, 특정 계획 승인, 이미 달성 | 미리보기와 금지된 마법은 소비 0. 승인한 물약만 1병 소비. 이미 80이면 위임 소비 0. 출력 실패 뒤에도 기존 소비 보존 | 통과 |
| P1-C | 같은 시각의 입력 순서와 불완전한 기록 | 80→60→80은 유지 실패, 80→100→80은 유지 성공. 중간 누락은 열린 구간에서 대기, 닫히면 판정 불가. 가능한 완전 기록과 108가지 대조에서 차이 0건 | 통과 |
| P1-D | 저장·복원한 지연 효과, 격리와 선행 입력 변경 | 요청 11·22 모두 체력 80. 연결 근거가 없으면 완료 미확인. 피해 15로 예상 80→65, 옛 계획 차단. 격리 불가 시 거절. 외부 효과 감시 지점 호출 0건 | 통과 |
| P1-E | UI 승인, 도우미 인계, 20Hz 보유량 | 0ms에 재고 6·잔액 12·보유 2. 20ms와 50ms의 보유/잔액은 각각 0/12, 2/12. 원래 요청 확인, 추가 주문 0건 | 통과 |
| P1-F | 정상·품절·출력 실패·응답 유실, 충돌·재접속·만료 | 품절에서 지출·출력 0. 나머지는 각 지출 8·출력 1회. 다른 원문은 충돌. 재접속 후 확인, 이력 만료 시 8 예약 유지 | 통과 |
| P1-G | 접수 경합·취소·회수·거절·미확인 | 승인 호스트에서 변경 12종 × 요청 순서 2종 × 변경 시점 2종 및 예약 사례 일치. 실제 Network v1에서도 48가지 확인. 접수 최대 1회, 변경 전후 지출 0 또는 8 | 통과 |
| P1-H | 영역·한도·인자·판본·세대·가격·만료 | 10,000→8,000 수정 후 오래된 패치와 승인 거절. 수량 감소, 가격 10, 만료 시각 900,000µs에도 변경 0건. 늦은 결과는 3판에 한 번만 정산 | 통과 |
| P1-I | 수량과 지출의 독립 판정 | 보유 4·지출 16이면 수량 달성, 종합 미달. 지출 근거 대기와 유실을 구분. 처음부터 두 개 보유 시 주문 0건 | 통과 |

### 구현 경계

- [관측과 행동](../../../packages/engine/src/interface/ports.ts)은 직렬화한 의미·단위·효과와 기존 조건식의 읽기 목록을 연결한다. 호스트가 인증과 정책, 실행 세대, 단조 증가하는 확정 순번을 제공한다. 읽기 전후의 기준이 달라지면 그 표본을 폐기한다. 입력 중복 기록은 세션을 닫을 때 폐기한다.
- [목표](../../../packages/engine/src/interface/goals.ts)는 시작 시점부터 각 확정 직후의 조건을 재사용한다. 같은 시각이라도 순번이 다르면 별도 입력이다. 끝 경계를 닫는 쪽은 그 시각까지의 처리를 완료한 소유자다. 확정된 반례와 복구 불가능한 누락을 구별한다.
- [승인](../../../packages/engine/src/interface/approval.ts)은 호스트 메모리에 보관한 한 단계만 집행한다. 현재 비용과 조건을 접수·변경 직전에 재검사한다. 변경 함수는 동기식이며 실제 효과의 상한을 보장하는 도메인 소유자가 제공한다. 호스트 객체와 원장은 클라이언트에 넘기지 않는다. 예제 주체는 로컬 호스트가 구별하며 실제 AI 서비스나 별도 인증 서버를 연결하지 않았다.
- 기존 조건식만으로는 같은 시각의 중간 위반을 알 수 없다. 기존 영수증만으로는 서로 다른 요청 번호가 같은 승인에 속하는지 알 수 없다. 그래서 승인별 예약과 확정 순서를 실행마다 보관한다. 공통 코드에는 회복·구매 규칙을 넣지 않았으며 기존 시나리오 Intent v1, Network v1, 표현식 IR은 유지했다.
- 미리보기는 정찰병 도메인의 저장본을 구독자 없이 복원한다. 파일·전송·지급은 실제 서비스 호출을 대신한 감시 함수와 양성 대조로 확인했다. 프로세스 간 승인 복구, 범위 위임, 임의 외부 효과의 격리와 범용 계획 선택은 이후 회차의 범위다.

### 변경 전후 직접 호출

변경 전에 기준 커밋에서 코어를 컴파일해 `artifacts/ii/before-core`에 따로 보관했다. 새 예제와 같은 입력을 비교하려고 [회복 도메인](../../../examples/interface-intent/scout-domain.ts)과 [상점 도메인](../../../examples/interface-intent/shop-network.ts)을 선택 기능 없이 두 코어에 연결했다. 명령 결과, 출력 순서, 상태와 복제 표본을 포함한 JSON이 기준 코어, 새 코어, 현재 소스에서 바이트 단위로 일치했다. 아래 두 명령 묶음을 연이어 실행한 결과는 `artifacts/ii/control-comparison.log`에 남겼다.

- 입력 순서는 회복 `(40,100,1)`, `(50,100,1)`, `(50,120,1)`, `(50,100,0)`과 구매 `buy(2)`다. 회복 인자는 현재 체력·최대 체력·물약 수다.
- 결과 파일의 SHA-256은 `be0db84fd4a2e70fa3237ef44e6054494093e7e2fd0a88631da4e28b63ca65aa`다. 개행을 포함한다.
- 아래 명령은 기준 커밋의 엔진 소스만 임시 경로에 풀어 원래 워크트리를 전환하지 않고 재현한다. 현재 빌드가 있어야 한다.

```sh
set -eu
mkdir -p artifacts
tmp=$(mktemp -d artifacts/interface-check.XXXXXX)
git archive f3e3d7e71e35 packages/engine/src tsconfig.json tsconfig.core.json package.json | tar -x -C "$tmp"
node_modules/.bin/tsc -p "$tmp/tsconfig.core.json"
for version in before after
do
  root="$tmp/$version"
  mkdir -p "$root/examples/interface-intent" "$root/packages/engine"
  for file in direct scout-domain shop-network
  do
    cp "examples/interface-intent/$file.ts" "$root/examples/interface-intent/"
  done
  core="$PWD/dist/core"
  if [ "$version" = before ]; then core="$PWD/$tmp/dist/core"; fi
  ln -s "$core" "$root/packages/engine/src"
  node --import tsx "$root/examples/interface-intent/direct.ts" > "$root.json"
done
node --import tsx examples/interface-intent/direct.ts > "$tmp/source.json"
cmp "$tmp/before.json" "$tmp/after.json"
cmp "$tmp/before.json" "$tmp/source.json"
shasum -a 256 "$tmp/before.json"
```

아래 명령은 같은 셸에서 실행한다. 기준 코어의 직접 호출 결과와 승인한 계획의 결과를 비교한다. 입력한 명령, 소유자의 상태, 두 복제 표본을 각각 대조한다.

```sh
npm run --silent sample:interface > "$tmp/demo.json"
node --input-type=module - "$tmp" <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = name => JSON.parse(readFileSync(process.argv[2] + '/' + name + '.json', 'utf8'))
const direct = read('before')
const { recovery, purchase } = read('demo')
const reference = direct.recovery[1]
assert.deepEqual(recovery.command, reference.command)
for (const key of ['immediate', 'final']) {
  const { values: { hp, potions }, condition: satisfied } = recovery[key]
  assert.deepEqual({ hp, potions, satisfied }, reference[key])
}
assert.deepEqual([recovery.reach, recovery.at], ['met', 'missed'])
assert.deepEqual(purchase.initial.receipt, direct.purchase.receipt)
assert.deepEqual(purchase.state, direct.purchase.state)
assert.deepEqual(purchase.outputs, direct.purchase.outputs)
assert.deepEqual([purchase.delayed, purchase.fresh], direct.purchase.frames)
assert.equal(purchase.initial.ledger.requests, 1)
assert.equal(purchase.initial.ledger.spent.coin, 8)
assert.equal(purchase.initial.evaluation.verdict, 'met')
NODE
```

### 04A로 인계할 입력

[다음 프롬프트](bound-prompt.ko.md#첫-구현-04a-persistent)는 기준 측정이다. `npm run sample:interface -- probe`는 [계측 코드](../../../examples/interface-intent/headless.ts)로 회복과 구매를 각각 한 번 준비한 뒤 동일한 소유자 판정을 8번씩 다시 읽는다. 각 입력의 관측값과 판정, 명령 수, 기록 수가 바뀌면 실패한다. 시간 측정과 최적화는 아직 수행하지 않았다.

| 단일 표본 | 확정 순번 | 확정 직후 평가 | 8회 조회 후 누적 평가 | 초과 | 보관한 관측 기록 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 회복 | 1 | 1 | 9 | 8 | 2 |
| 구매 | 1 | 1 | 9 | 8 | 2 |

`stats().commitEvaluations`는 가장 최근에 평가한 확정본에서 소유자 조건식을 실행한 횟수다. 04A에서는 표본마다 초기화하고 마지막 확정본의 `max(0, afterReads - 1)`만 합산한다. 승인 직전의 이전 확정본 검사, 접근 권한 검사, 복제 지연과 표시 비용을 구별한다. 표의 초과 8건은 단일 표본에서 계수가 동작함을 확인한 값이다. [측정 계획](bound-development.ko.md#persistent-완료와-중단)의 독립 실행 5회, 시간 분포와 상한 U, 최적화 및 05 교차 검증은 이후 단계다.

## 첫 구현 04A 기준 측정

**2026-12-26 · 완료 · 1세트 사용** — 회복·구매 모두 확정 시 조건을 한 번 계산한 뒤 같은 결과를 8회 읽는 동안 8번 더 계산했다. 본측정 1,000개에서 초과 평가 **K = 8,000건**이다. 기능 불일치와 누락은 0건이다. 제품 코드는 그대로 두었다.

[04A 지시문](bound-prompt.ko.md#첫-구현-04a-persistent) · [완료와 중단 기준](bound-development.ko.md#04a-기준-측정) · [환경·빌드·대조군·열 정의](../../measurements/interface-intent/bound/04a/context.json) · [집계와 파일 해시](../../measurements/interface-intent/bound/04a/summary.json) · [다음 04B](bound-prompt.ko.md#첫-구현-04b-persistent)

### 04B가 사용할 기준값

단위는 ns다. 표의 실행별 p95를 누르면 해당 프로세스의 예열과 본측정 원자료를 볼 수 있다. 상한 U는 소유자 측정 시간(`ownerNs`)의 p95 다섯 값 중 최댓값이다.

| 입력 | 1회 | 2회 | 3회 | 4회 | 5회 | 중앙값 | 최소 | 최대 U | 범위 | K |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 회복 P1-B | [363,083](../../measurements/interface-intent/bound/04a/recovery-1.jsonl) | [133,625](../../measurements/interface-intent/bound/04a/recovery-2.jsonl) | [136,458](../../measurements/interface-intent/bound/04a/recovery-3.jsonl) | [203,417](../../measurements/interface-intent/bound/04a/recovery-4.jsonl) | [147,542](../../measurements/interface-intent/bound/04a/recovery-5.jsonl) | 147,542 | 133,625 | **363,083** | 229,458 | 4,000 |
| 구매 P1-E | [3,715,792](../../measurements/interface-intent/bound/04a/purchase-1.jsonl) | [282,667](../../measurements/interface-intent/bound/04a/purchase-2.jsonl) | [341,000](../../measurements/interface-intent/bound/04a/purchase-3.jsonl) | [266,959](../../measurements/interface-intent/bound/04a/purchase-4.jsonl) | [591,208](../../measurements/interface-intent/bound/04a/purchase-5.jsonl) | 341,000 | 266,959 | **3,715,792** | 3,448,833 | 4,000 |

**구매의 변동 폭이 크다.** 첫 실행의 본측정 100개 중 11개가 1ms를 넘었다. 이후 네 실행에서는 각각 0·1·1·2개였다. 첫 실행의 p95에 해당하는 원자료 인덱스 85에서 명령 확정은 98,792ns, 여덟 번의 조회는 3,616,334ns였다. 시스템의 1분 평균 부하는 세트 직전 30.50, 직후 29.74였다. 이 자료만으로 지연의 원인을 특정할 수 없다. 첫 실행을 포함해 U를 고정했다. 구매 U는 중앙값의 약 10.9배이므로 04B에서 상한 준수와 실제 지연 변화는 따로 보고한다.

### 무엇을 어떻게 쟀나

- **실행본** — `.worktrees/interface-intent-03`의 `f3e3d7e71e35` 위에 있는 03 미커밋 구현을 사용했다. [준비 스크립트](../../../scripts/interface-bound/prepare.mjs)가 엔진 소스, 예제, 설정과 잠금 파일을 묶어 식별한 SHA-256은 `8416314c2a7b29fe3632e81df80a2b039be790d706cb3141169be3f5d00fa37d`다. 현재 소스를 별도 경로로 복사해 빌드했다. 도입 전 코어도 해당 커밋에서 재빌드하고 JS 해시가 03 보존본과 일치하는지 확인한 뒤 보존본 `artifacts/ii/before-core`를 직접 호출했다. 기존 `3ec8e81e`의 계측 코드를 이 작업 사본에 맞춰 사용했다. 이번 원자료는 모두 이 워크트리에서 수집했다.
- **환경** — Apple M1 Max, 논리 CPU 10개, 메모리 32GiB, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15, TypeScript 7.0.2, Zod 4.6.7. 자식 프로세스는 `node --import tsx`, 별도 Node 옵션과 난수 시드는 없다. 수동 게임 시계와 `process.hrtime.bigint()`를 분리했다. 준비 시간은 총 11.001초로 도입 전 빌드 3.083초와 03 빌드 2.562초를 포함한다.
- **순서** — [실행 스크립트](../../../scripts/interface-bound/measure.mjs)가 회복과 구매를 번갈아 5쌍, 매회 새 프로세스에서 순차 실행했다. 각 파일 첫 줄은 입력·실행 번호·PID·초기화 시간이다. 이후 인덱스 0~9는 예열, 10~109는 본측정이다. 상태는 매 표본마다 초기화하고 끝나면 닫았다. 예열 100개도 기능 대조를 거쳤고 K와 시간 집계에서는 제외했다.
- **측정 구간** — [표본 코드](../../../scripts/interface-bound/sample.mjs)에서 상태 생성·제안·승인·접수까지는 `setupNs`다. `ownerNs`는 승인한 명령의 실행 호출부터 8번째 조회 결과 반환까지이며 확정 직후 계수 조회를 포함한다. 상태 대조, 직접 호출, 복제, 정리와 파일 저장은 이 구간 밖이다. 두 직접 호출의 선후는 표본마다 바꿨다.
- **계수** — [소유자 조건 평가](../../../packages/engine/src/interface/ports.ts)의 `commitEvaluations`를 읽었다. 모든 표본에서 같은 주체·권한·목표·확정 순번 1을 유지했고 `onCommit=1`, `afterReads=9`, 관측 기록은 시작과 확정의 2개였다. `max(0, afterReads - 1)`을 각 본측정에서 더해 프로세스마다 800건을 얻었다. 이전 확정본의 승인 검사와 복제본 조회는 합산하지 않았다. `inputs`는 포트에 보관한 입력 ID 수다. 회복은 도메인 직접 집행으로 0개, 구매는 포트로 전달한 R1 한 개다. 두 승인 원장의 요청 수는 각각 1이다.
- **집계** — [프로토콜](../../../scripts/interface-bound/protocol.mjs)은 프로세스마다 시간 100개를 오름차순 정렬해 95번째를 택한다. [오프라인 시험](../../../tests/interface-bound-measurement.test.mjs)은 원자료에서 내림차순 여섯 번째를 골라 별도로 계산한다. 두 방법에서 10개 p95, K, 중앙값과 U가 일치했다. 별도 Python 계산에서도 회복 8개·구매 12개 시간 열 전체의 집계가 일치했다.

### 기능과 비용 대조

[13개 완료 조건](#13개-완료-조건)은 `npm run test:interface` 50건과 [기존 회귀 11개 파일](bound-development.ko.md#검증과-인계) 54건으로 재확인했다. P0-A~D와 P1-A~I의 기대값·실측값·판정은 위 03 표와 모두 일치한다. 권한 전환, 같은 시각의 순서와 누락 108가지, 구매 변경 순서 48가지와 예약 유지 사례도 포함한다.

| 대조 경로 | 기대값과 실제 결과 |
| --- | --- |
| 도입 전 빌드와 03 기능 미사용 | 직접 호출 JSON이 03과 바이트 단위로 동일했다. 매 표본에서 두 코어의 명령 결과를 비교했다. 회복은 체력과 판정, 구매는 영수증·상태·출력 순서가 일치했다. |
| P1-B 소유자 | Ada가 물약 계획을 승인하고 Helper가 `heal-1`을 실행했다. 체력 50→80, 물약 1→0, 마나 1 유지. 8번 모두 80% 달성이다. 별도 예제의 1초 뒤 피해 10은 도달 달성·시점 미달로 유지됐다. |
| P1-E 소유자 | UI 승인 후 helper가 R1로 `buy(2)`를 한 번 실행했다. 재고 6, 잔액 12, 보유 2, 지출 8. 8번 모두 같은 영수증, 판정 근거와 공개 범위를 반환했다. |
| P1-E 복제와 확인 | 20ms에 보유 0·잔액 12, 원래 요청 확인 결과 `applied`, 50ms에 보유 2·잔액 12. 20ms의 보유량은 0ms 표본이다. 새 주문과 추가 소비는 0건이며 소유자 판정은 유지됐다. |

각 시간 열에서 구한 실행별 p95의 중앙값은 다음과 같다. 열마다 순위를 따로 계산하므로 구간별 중앙값을 합쳐 U를 계산할 수 없다.

| 시간 구간 (ns) | 회복 | 구매 |
| --- | ---: | ---: |
| 준비 `setupNs` | 529,042 | 390,833 |
| 승인된 명령 확정 `commitNs` | 51,959 | 184,500 |
| 결과 8회 조회 `readsNs` | 90,292 | 143,834 |
| 도입 전 직접 호출 `beforeNs` | 35,167 | 70,625 |
| 03 기능 미사용 직접 호출 `offNs` | 31,667 | 80,791 |
| 20ms 조회·확인·50ms 조회 `replicaNs` | 해당 없음 | 149,000 |

복제 시간은 수동 시계에서 세 호출을 처리한 비용이다. 실제 통신망 지연과 사용자 인지 시점은 확인 불가다. 이 두 입력으로 원문 54절의 1% 목표나 엔진 전체의 성능을 판정하지 않는다.

### 재측정 없이 검산하기

워크트리 루트에서 아래 두 명령을 실행한다. 첫 명령은 원자료로 집계를 다시 계산해 저장값과 대조한다. 둘째는 원자료·실행 코드 해시, 독립 계산과 누락·중복·잘못된 판정을 주입한 검사를 포함한다. 6건 모두 통과했다.

```sh
node scripts/interface-bound/verify.mjs
node --test tests/interface-bound-measurement.test.mjs
```

이번에 사용한 준비 명령은 `node scripts/interface-bound/prepare.mjs`, 수집 명령은 `node scripts/interface-bound/measure.mjs 04a`였다. 수집 디렉터리를 만들면 중단된 실행도 한 세트로 계산한다. 기존 디렉터리를 덮어쓰지 않는다. 이번 세트는 시작한 실행 10회 모두 완료했고 최초 불일치·누락·중단이 없었다. 집계 파일 SHA-256은 `a977b85d0d99152df4a1cbc29639dc89d9760a66689fb8bba9b0902d0415053c`다.

기능 시험과 기존 회귀, 준비·수집·검산 명령은 모두 종료 코드 0이었다. 별도 전체 회귀 명령은 `node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts`다. 첫 실행은 샌드박스가 127.0.0.1 수신을 차단해 6건 실패했다(`listen EPERM`, 종료 코드 1). 로컬 통신이 가능한 환경에서 같은 회귀 명령을 실행해 **2,121건 통과**, 실패·건너뜀 0건을 확인했다(종료 코드 0). 회귀 시험은 저장된 원자료를 읽으며 새 측정 세트를 실행하지 않는다. 로컬 로그는 `artifacts/interface-intent/`의 `03-tests.log`, `03-regressions.log`, `prepare.log`, `measurement.log`, `verification.log`, `full.log`, `full-outside.log`에 있다.

### 다음 작업은 첫 구현 04B

[첫 구현 04B Persistent](bound-prompt.ko.md#첫-구현-04b-persistent)에서 시작한다. **04B 변경안 0개, 연속 미달 0회, 시작 K는 8,000건**이다. 04A에선 최적화와 05 교차 검증을 수행하지 않았다.

1. 저장된 기준을 먼저 검산한다. 같은 입력·환경·계측 코드로 원인 하나만 바꿔 변경안당 한 세트까지 비교한다. 준비 후 첫 변경안의 수집 명령은 `node scripts/interface-bound/measure.mjs 04b-1`이다. 04A의 U는 유지한다.
2. **완료** — 각 입력에서 K=0, 소유자 p95 중앙값이 회복 363,083ns 이하·구매 3,715,792ns 이하이고 13개 기능 조건과 품질이 유지되면 즉시 종료한다. 권한 검사, 소비, 순서, 판정 근거와 20ms·50ms 복제를 확인한다.
3. **중단** — 변경안 최대 3개다. 기능과 두 상한을 지킨 최저 K를 1건 이상 낮추지 못한 변경안이 2개 연속이면 더 일찍 멈춘다. 검증 실패·누락·상한 초과도 시도와 연속 미달에 포함한다. 목표 미달이면 미완료다. 비공개 정보 노출·중복 소비·외부 효과 유출은 즉시 중단하고 03에서 수정한다.
4. 중단 시 마지막 결과, 조건을 지킨 최저 K와 입력별 시간, 최초 차이·미달 조건, 시도와 연속 미달 횟수, 재개할 입력·명령을 남긴다. 같은 실험의 한도를 초기화하지 않는다.

## 첫 구현 04B 개선 결과

**2026-12-26 · 첫 변경안으로 완료** — 회복과 구매 모두 확정 시 조건을 한 번 평가하고 동일한 권한으로 8회 읽는 동안 추가로 평가하지 않았다. [04A 기준](#04b가-사용할-기준값)의 초과 평가 **8,000건이 0건**이 됐다. 두 입력 모두 소유자 p95 중앙값이 기존 상한 이하였다. 기능 검사도 통과해 한 세트로 실험을 종료했다.

[04B 지시문](bound-prompt.ko.md#첫-구현-04b-persistent) · [판정 규칙](bound-development.ko.md#04b-개선) · [환경과 대조군](../../measurements/interface-intent/bound/04b-1/context.json) · [04A 집계](../../measurements/interface-intent/bound/04a/summary.json) · [04B 집계](../../measurements/interface-intent/bound/04b-1/summary.json)

| 입력 | 본측정 | K (04A → 04B) | 04A p95 중앙값 | 04B p95 중앙값 | 고정 상한 U | 판정 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 회복 P1-B | 500 | 4,000 → 0 | 147,542ns | 128,750ns | 363,083ns | 통과 |
| 구매 P1-E | 500 | 4,000 → 0 | 341,000ns | 231,125ns | 3,715,792ns | 통과 |

실행별 p95의 단위는 ns다. 각 숫자는 해당 프로세스의 원자료로 연결된다.

| 입력 | 1회 | 2회 | 3회 | 4회 | 5회 | 최소 | 최대 | 범위 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 회복 | [129,500](../../measurements/interface-intent/bound/04b-1/recovery-1.jsonl) | [128,750](../../measurements/interface-intent/bound/04b-1/recovery-2.jsonl) | [117,917](../../measurements/interface-intent/bound/04b-1/recovery-3.jsonl) | [132,417](../../measurements/interface-intent/bound/04b-1/recovery-4.jsonl) | [107,292](../../measurements/interface-intent/bound/04b-1/recovery-5.jsonl) | 107,292 | 132,417 | 25,125 |
| 구매 | [223,666](../../measurements/interface-intent/bound/04b-1/purchase-1.jsonl) | [252,959](../../measurements/interface-intent/bound/04b-1/purchase-2.jsonl) | [222,209](../../measurements/interface-intent/bound/04b-1/purchase-3.jsonl) | [233,417](../../measurements/interface-intent/bound/04b-1/purchase-4.jsonl) | [231,125](../../measurements/interface-intent/bound/04b-1/purchase-5.jsonl) | 222,209 | 252,959 | 30,750 |

**해석 범위.** 소유자 p95 중앙값은 회복 12.7%, 구매 32.2% 낮게 관측됐다. 8회 조회 구간의 p95 중앙값은 각각 90,292→77,541ns와 143,834→122,500ns였다. 장비·런타임·옵션은 같지만 시스템의 1분 평균 부하는 04A 직전·직후 30.50·29.74, 04B 직전·직후 6.95·9.51이었다. 변경하지 않은 도입 전 직접 호출 시간도 달라졌다. 시간 차이 전체를 이번 변경의 효과로 귀속할 수 없다. 중복 평가 제거는 실제 호출 횟수와 별도 계수 시험으로 확인했다.

### 변경한 동작과 보존한 동작

**최초 차이.** 기준 소스에서 한 번 발행하고 8회 조회한 경우, 같은 확정본에서 조건식을 9회 호출했다. [포트 시험](../../../tests/interface-ports.test.ts)의 별도 호출 계수에서도 기대값 1회와 달랐다. 04A에서 기존 50건은 통과했고, 재사용 조건을 추가한 뒤 변경 전 사본에 적용하자 8건이 초과 평가를 검출했다. 이 대조는 제품 변경 전의 기능 검사다.

**변경안 1.** 제품 변경은 [관측 세션](../../../packages/engine/src/interface/ports.ts) 한 파일이다. 기존 `30d34dbf`의 조건식 재사용 변경을 03의 입력·구독 해제 처리와 함께 적용했다. 세션마다 직전의 정상 판정과 그 근거 한 건만 유지한다. 목표와 실행·세대는 세션에 고정한다. 확정 순번·시각, 주체·정책 판본, 공개 필드·행동 목록, 조건식 함수와 선언한 입력값이 모두 같아야 참 또는 거짓을 재사용한다. 조건식은 선언한 의존성과 해당 시점으로 결정되는 순수 함수여야 한다.

매번 필드 값을 읽고 조회 전후에 권한과 확정 시점을 확인한다. 읽기가 끊기거나 근거가 없으면 이전 판정을 넘기지 않는다. 세션을 닫으면 저장한 결과도 폐기한다. 행동 접수·승인·소비·알림과 복제 처리는 기존 경로를 유지했다.

| [03의 13개 완료 조건](#13개-완료-조건) | 기대값과 확인한 결과 |
| --- | --- |
| P0-A~D | 독립 실행·권한 전환·세대 교체·입력 중복 방지 유지. 두 필드의 최초 발행과 8회 조회에서 필드 읽기 총 18회, 확정 시점 확인 18회, 권한 확인 18회를 유지하고 조건식만 9→1회로 줄였다. 판정에 쓰지 않는 필드도 새 값을 전달했다. |
| P1-A~D | 물약 1병·마나 0 소비, 체력 50→80→70, 도달과 기한 시점 판정 분리, 108가지 기록 대조와 저장·복원·미리보기 결과 일치. 변경된 선행 피해로 무효가 된 계획은 소비 0건이다. |
| P1-E~I | 주문 R1 한 건·8코인, 보유 2·잔액 12. 20ms의 지연 표본 0/12와 50ms의 2/12를 받은 직후에도 소유자의 판정·증거·지출 기록을 확인했다. 응답 유실·전달 실패·재접속, 변경 순서 48가지와 예약 유지, 이전 판본 거절·총지출 판정도 통과했다. |

### 측정과 검산

- **실행본** — `.worktrees/interface-intent-03`의 `f3e3d7e71e35` 위에서 작업했다. 미커밋 소스 식별값은 04A `8416314c2a7b29fe3632e81df80a2b039be790d706cb3141169be3f5d00fa37d`, 04B `c3131bda7028d6c083b7a5477ed4546e208dd0b8141f294ee8640316eadb45e4`다. 사전 검산에서 기존 원자료와 04A 집계가 바이트 단위로 일치했다.
- **동일 조건** — [04A의 입력·환경·측정 구간](#무엇을-어떻게-쟀나)을 유지했다. Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, `--import tsx`, 수동 게임 시계, 난수 없음. 각 입력을 번갈아 새 프로세스에서 5회씩 실행하고 매회 초기화한 예열 10개·본측정 100개를 수집했다. 04A의 계측 파일 4개와 실행 예제, 설정, 도입 전 코어, 직접 호출 및 위임 결과가 모두 일치했다.
- **계수** — 모든 본측정에서 확정 순번 1, `onCommit=1`, `afterReads=1`, 관측 기록 2개를 유지했다. 직접 호출과 복제 확인은 소유자 측정에서 분리했다. 프로세스별 본측정 시간의 오름차순 95번째를 내림차순 6번째와 대조했다. 별도 Python 검산에서도 10개 파일의 표본 수·순서·계수와 20개 시간 열의 집계가 일치했다.
- **수집 이력** — `node scripts/interface-bound/prepare.mjs`와 `node scripts/interface-bound/measure.mjs 04b-1`이 각각 종료 코드 0으로 끝났다. 설치·준비와 계측을 분리했으며 빌드를 포함한 준비 시간은 4.837초였다. 04B 집계 파일 SHA-256은 `43c27b0317dc19cd461f1347dde161821fa1073d8e09e74d1d7b653e32dfb3e2`다. 후속 검사는 저장한 자료를 사용한다.

| 검증 명령 | 결과 |
| --- | --- |
| `npm run build`, `npm run test:interface`, [기존 회귀 명령](bound-development.ko.md#검증과-인계) | 종료 코드 0. 타입·빌드 통과, 기능 56건과 기존 회귀 54건 통과 |
| `npm run --silent sample:interface -- probe` | 종료 코드 0. 회복·구매 모두 8회 조회 후 초과 0건 |
| [두 빌드의 공개 관측 비교](../../../scripts/interface-intent/compare-observations.mjs) | 종료 코드 0. 주체·정책 조합 16개 × 시작·종료 체력 조합 9개 × 변경·오류 조건 6개에서 864개 경로, 관측 4,320개 일치 |
| `node --test tests/interface-bound-measurement.test.mjs tests/interface-bound-decision.test.mjs` | 종료 코드 0. [원자료 검산](../../../tests/interface-bound-measurement.test.mjs)과 [종료 규칙 검사](../../../tests/interface-bound-decision.test.mjs) 10건 통과 |
| `node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts` | 종료 코드 0. 전체 2,131건 통과. 실패·취소·건너뜀 0건 |
| `npm run --silent check:public-api` | 종료 코드 1. [03에서 확인한 기존 미분류 50건](#검증-결과)과 바이트 단위로 일치. 신규 진단 0건 |

### 05 교차 검증으로 인계

**[종료 판정](../../../scripts/interface-bound/decision.mjs)** — 마지막 변경안과 조건을 지킨 최저 K 변경안은 모두 1번이다. 시도 1/3, 연속 미달 0/2, K=0, 두 상한 충족, 미달 조건 없음. 비공개 정보 노출·중복 소비·외부 효과 유출은 관측되지 않았다. 2·3번 변경안은 실행하지 않았다.

다음 명령은 워크트리 루트에서 측정 없이 실행한다. 마지막의 `pass`는 위 기능 검사를 확인한 결과를 전달한다. 두 빌드의 실제 파일과 검사 로그는 이 워크트리의 `artifacts/interface-intent/` 아래에 보관했다. 빌드 간 비교는 이 로컬 보존본이 필요하다. 원자료 검산과 종료 판정은 저장소의 JSON·JSONL만 사용한다.

```sh
node scripts/interface-bound/verify.mjs 04a
node scripts/interface-bound/verify.mjs 04b-1
node --test tests/interface-bound-measurement.test.mjs tests/interface-bound-decision.test.mjs
node scripts/interface-intent/compare-observations.mjs 04b-1 \
  artifacts/interface-intent/build-PYAfrU/off/dist/core \
  artifacts/interface-intent/build-yNtvDK/off/dist/core
node scripts/interface-bound/decision.mjs pass
```

다음 블록은 [첫 구현 05 Ultra](bound-prompt.ko.md#첫-구현-05-ultra)다. 새 프로세스에서 독립적으로 수량·비용을 계산하는 05 검증과 B01~B14 최종 판정은 남아 있다.

## 첫 구현 05 교차 검증

**2026-12-26 · Ultra · P0·P1 13/13 통과.** 물약 사용은 세 번 모두 성공했지만 1초 안에 체력 80%에 도달한 경우는 한 번이었다. 상점은 보유량 표시가 늦어도 주문 한 건만 처리했다. [04 원자료 검산](#04-원자료-검산)에서도 초과 평가 0건과 두 상한 충족을 확인했다. 첫 회차를 완료하고 [P2 01 Ultra](bound-prompt.ko.md#p2-01-ultra)로 넘긴다.

### 대조 방법과 기준

- **사본** — `.worktrees/interface-intent-03`의 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`. 시작 시 03·04A·04B의 엔진, 예제, 시험, 빌드 연결, 피처 문서와 측정 자료 등 미커밋 경로 64개가 있었다. 04B의 소스 목록 해시 `c3131bda7028`와 다시 빌드한 코어 JS 해시 `a2a0344abe76`가 [보존한 값](../../measurements/interface-intent/bound/04b-1/context.json)과 일치했다.
- **환경과 입력** — Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15, TypeScript 7.0.2. 난수 시드 없음. 각 사례의 초기 상태와 입력 순서를 고정하고 게임 시계를 직접 진행했다.
- **독립 실행** — [실행 스크립트](../../../scripts/interface-bound/verify-examples.mjs)가 정찰병 단독, 상점 단독, 두 예제 동시 출력, 직접 호출, 계수 확인을 별도 프로세스 다섯 개로 실행한다. 단독 결과를 합친 값이 통합 출력 및 두 단계의 저장본과 같았다. 직접 호출은 도입 전 코어, 04A·04B의 기능을 끈 코어, 현재 사본에서 출력 순서와 실패 정보까지 바이트 단위로 같았다.
- **계산** — [회복 시험](../../../tests/interface-bound-recovery-crosscheck.test.ts)은 초기 병 수와 남은 병 수의 차이로 소비를 구한다. 한 병에 30을 더하고 피해를 입력 순서대로 빼며 각 확정 시점에 `5 × 체력 ≥ 4 × 최대 체력`을 확인한다. [구매 시험](../../../tests/interface-bound-purchase-crosscheck.test.ts)은 공급 출력 수와 수량을 먼저 확인한 뒤 재고 감소, 보유량 증가, 적용 시점 단가로 계산한 잔액을 실제 상태·영수증·원장과 대조한다.
- **검사 코드 출처** — 기존 `feat/interface-intent`의 05 검사 코드(`882ed002`, `0a364333`, `ad39f8d4`, `95a46f4f`)를 바탕으로 대조군을 늘렸다. 이 워크트리의 빌드 식별 방법과 원자료를 사용했다. 엔진, 실행 예제, 원문, 04 측정 파일은 변경하지 않았다.

### 05에서 다시 확인한 13개 조건

[관측·입력 격리 시험](../../../tests/interface-bound-isolation-crosscheck.test.ts) · [회복 교차 시험](../../../tests/interface-bound-recovery-crosscheck.test.ts) · [구매 교차 시험](../../../tests/interface-bound-purchase-crosscheck.test.ts) · [기존 다섯 시험 파일과 03 결과](#13개-완료-조건) · [완료 조건 원문](bound-development.ko.md#p0-관측과-직접-행동)

| ID | 기대한 동작 | 관측한 결과 | 판정 |
| --- | --- | --- | --- |
| P0-A | 선언 왕복과 실행 분리, 잘못된 연결 거절 | 두 정찰병과 두 상점에서 같은 입력 ID를 써도 상대 실행의 변경·출력 0건. JSON 왕복과 읽기 목록 일치. 마나·단위·시계·세대·실행 혼합은 해당 경로에서 거절 | 통과 |
| P0-B | 반올림 전 원본으로 판단하고 불일치한 두 값을 버린다 | 799→800→799/1,000에서 HUD는 계속 80%, 판정은 거짓→참→거짓. 미달 두 건의 799/1,000과 719/900을 섞은 799/900은 잘못된 달성이다. 실제 읽기는 값을 비우고 미확인 처리 | 통과 |
| P0-C | 입력 경로가 겹쳐도 직접 호출과 같은 명령 한 건 | 버튼·패드·구조화 호출의 순서 있는 6쌍에 1병·0병을 각각 적용. 한 병이면 +30과 소비 1회, 없으면 빈 재고 오류에 소비·마법 0회. 여분이 있어도 중복 사용 0회 | 통과 |
| P0-D | 역할별 공개 범위를 바꾸고 옛 통지를 폐기한다 | Ada는 재고 8·잔액 20·보유 0과 수량 1~3, Bo는 재고만 조회. 결제 통지 도중 전환하면 Bo에게 재고 6만 남음. 늦은 표본, 관전자 쓰기, 해제 뒤 전달 모두 차단 | 통과 |
| P1-A | 명령 적용과 직후·도달·기한 시점 판정을 분리한다 | 40/100→70→60, 50/100→80→70, 50/120→80→70. 세 명령 모두 적용. 70/100과 80/120은 미달, 둘째만 직후와 도달 성공. 1초에는 모두 미달 | 통과 |
| P1-B | 제안·금지된 마법·이미 달성한 위임은 소비하지 않는다 | 물약과 마법의 예측은 각각 80·90. 마나 한도 0에서 마법 차단. 승인한 물약만 1병 사용하고 마나 1 유지. 이미 달성했다면 새 요청 0건 | 통과 |
| P1-C | 같은 시각에도 중간 위반과 기록 누락을 구분한다 | 80→60→80은 유지 미달, 80→100→80은 유지 달성. 기한 시점은 둘 다 달성. 중간값 누락 시 열린 구간은 대기, 닫히면 판정 불가. 1µs 늦은 복구 제외. 108가지 대조 차이 0건 | 통과 |
| P1-D | 요청별 출처와 승인 입력을 재검사하고 미리보기를 격리한다 | 요청 11·22의 저장본에서 999,999µs에는 출력 0건, 1초에 해당 요청만 해결. 출처 유실 시 특정 요청 완료 미확인. 피해 15로 예측 80→65가 되거나 피해 순서만 바뀌어도 옛 승인 거절. 소비·발행 0건, 격리 불가 시 거절 | 통과 |
| P1-E | 늦은 보유량을 보고 재구매하지 않는다 | 0ms에 R1 한 건으로 재고 6·잔액 12·보유 2. 20ms와 50ms의 보유/잔액은 0/12와 2/12. 도우미가 R1을 확인하고 추가 주문 0건 | 통과 |
| P1-F | 적용된 주문과 전달 실패를 구분하고 재전송을 정산한다 | 단가 4에서 정상·전달 실패·응답 유실 모두 공급 1회·지출 8, 품절은 둘 다 0. 같은 요청의 다른 본문은 충돌. 재접속 후 확인 가능하며 이력 만료 시 8 예약 유지 | 통과 |
| P1-G | 하나의 승인으로 요청 하나만 접수하고 취소 시점을 지킨다 | 승인 호스트와 Network v1에서 변경 순서 48가지 일치. 접수 최대 한 건, 적용 전 취소는 0, 적용 후에는 8만 지출. 접수 후 거절은 1회·지출 0. 미확인 상태에서 재지출 차단 | 통과 |
| P1-H | 수정·판본·세대·금액·기한을 확인하고 원래 판본에 정산한다 | 영역·한도 편집 뒤 낡은 수정·승인 차단. 수량 감소, 대상 세대 변경, 총액 10, 만료 경계 900,000µs에서 적용 0건. 4판 전환 후 돌아온 3판 결과는 3판에만 한 번 반영 | 통과 |
| P1-I | 수량 외에 횟수·지출 근거까지 확인한다 | 직접 두 번 사면 수량 4로 목표 달성, 지출 16과 주문 2회로 종합 미달. 이미 2개면 주문 0회. 지출이 불명확하면 수량 달성과 별개로 대기 또는 판정 불가 | 통과 |

### 잘못된 결과를 잡아내는 대조군

- 3판에서 접수하고 판본을 바꿔 실행하면 공급 0건이다. 같은 상점에 승인 경로를 거치지 않는 직접 주문을 두 건 넣으면 한 건을 기대한 검사가 실패하고 실제 잔액은 4가 된다.
- 단가를 승인 시 4, 실행 시 3, 확인 시 5로 바꿨다. 응답 유실과 통지 실패가 겹쳐도 `committed: true`가 남고 6코인만 정산됐다. 별도 사례에서 64건의 거절 뒤 이력이 만료되면 8코인 예약을 유지했다.
- Bo의 공개 결과에 실제 잔액·보유량을 섞은 사본은 공개 범위 검사에서 탈락했다. 실제 조회와 재인증 후 늦게 들어온 표본에서는 누출이 없었다.
- 미리보기와 무효 승인에서 파일·전송·지급을 대신한 발행 계수는 0/0/0이다. 같은 실행에서 새로 승인해 적용하면 2/2/1이 된다. 실제 외부 서비스는 호출하지 않았다.

### 04 원자료 검산

[독립 검산 시험](../../../tests/interface-bound-results-crosscheck.test.mjs)은 계측기와 종료 판정기를 가져오지 않는다. [04A](../../measurements/interface-intent/bound/04a/summary.json)와 [04B 1안](../../measurements/interface-intent/bound/04b-1/summary.json)의 해시, 입력 순서, 실행별 프로세스와 표본을 확인했다. 각 단계에서 두 입력을 각각 5회 실행한 JSONL 10개를 읽고 예열 100개를 제외한 본측정 1,000개를 계산했다. 05에서 시간 측정을 반복하지 않았다.

확정 시 필수 평가 1회와 읽기 8회, 기록 2개를 먼저 확인했다. 각 표본의 누적 평가 횟수에서 1을 뺀 값을 합산해 K를 구했다. 시간 항목 20개의 실행별 95번째 값과 다섯 값의 중앙값·최소·최대·범위를 검산했다. 소유자 시간의 04A 최대 p95가 U다.

| 입력 | 04A K → 04B K | 04A p95 중앙값 | 04B p95 중앙값 | 고정 U | 판정 |
| --- | ---: | ---: | ---: | ---: | --- |
| 회복 | 4,000 → 0 | 147,542ns | 128,750ns | 363,083ns | 통과 |
| 구매 | 4,000 → 0 | 341,000ns | 231,125ns | 3,715,792ns | 통과 |

필수 평가를 없애거나 읽기 횟수를 줄인 표본, 소유자 시간과 복제 시간의 합이 맞지 않는 표본은 검사에서 탈락했다. 두 단계의 빌드로 동일한 864가지 입력을 비교해 관측 4,320건이 일치했다. 측정 당시 시스템 부하가 달라 시간 차이 전부를 변경 효과로 해석하지 않는다.

### 원문 시나리오별 확인 범위

[원문 B01~B14](proposal.ko.md)와 [회차별 인수 계획](bound-development.ko.md#검증과-인계)을 연결했다. 아래에서 ‘확인’은 이 워크트리의 명시한 사례에 한정한다.

| 원문 | 이번에 확인한 근거 | 남은 검증 |
| --- | --- | --- |
| B01 | 부분 확인. P0-B에서 같은 체력을 HUD와 구조화 조회로 읽었다. | P2-A·C의 실제 매체 전환, P5-A의 월드 표시 |
| B02 | 부분 확인. P0-C의 버튼·패드·구조화 입력은 한 명령에 연결된다. 기존 UI·AI·직접 호출도 일치했다. | P2-C·D의 입력 전환과 공개 설명만으로 행동 찾기 |
| B03 | 부분 확인. P1-B에서 같은 목표의 물약과 마법을 예측하고 마나 한도로 마법 실행을 차단했다. | P4-A·B에서 허용한 두 수단을 각각 선택·실행하고 결과 비교 |
| B04 | 확인. P1-A의 물약 명령은 성공해도 70/100과 80/120은 미달이다. P1-I의 수량과 예산도 독립적으로 판정했다. | P4-B에서 합성 목표로 확대 |
| B05 | 부분 확인. P1-H에서 서부→동부 해안과 10,000→8,000을 함께 편집하고 이전 판본을 거절했다. | P3에서 실제 편집기를 통한 제안 검토와 재승인 |
| B06 | 부분 확인. P0-D·P1-G·H에서 관전자 쓰기, 회수한 권한과 만료된 승인을 거부했다. | P2-B·P3에서 여러 매체의 권한 전환과 월드 변경 범위 대조 |
| B07 | 부분 확인. P1-G에서 같은 승인에 두 요청이 경합할 때 한 건만 접수했다. | P3에서 독립된 두 계획의 수정 영역 중첩과 예산 경합 검출 |
| B08 | 부분 확인. P1-D에서 격리 예측과 저장본 복원, 선행 피해 변경을 대조했다. | P4-C·D에서 복수 월드에 서로 다른 계획을 적용하고 비교 |
| B09 | 확인. 독립 프로세스와 통합 실행에서 화면 없이 같은 회복·구매 결과를 얻었다. | 다음 회차마다 같은 입력으로 회귀 검사 |
| B10 | 확인. Intent를 연결하지 않은 기존 UI 회복과 Saltwake 주문을 재실행했다. 은화는 98→56→56이었다. | 다음 회차마다 직접 호출과 일반 UI 경로 유지 |
| B11 | 미검증. 첫 회차에서는 사용자 위젯을 교체하지 않았다. | P5-B에서 공개 의존성만 사용한 교체 전후의 입력·표현 대조 |
| B12 | 부분 확인. P1-D의 미리보기에서는 발행 계수가 0이고 실제 적용 시 계수가 증가했다. | P4-C·D에서 분기별 외부 효과 차단과 실제 적용 직전 재검증 |
| B13 | 부분 확인. P1-F~H에서 4판으로 넘어가도 늦게 확인한 3판 결과를 3판에 정산했다. | P3-D·P4-D의 실행 중 재계획과 늦은 결과의 귀속 |
| B14 | 부분 확인. P0-D에서 Ada와 Bo의 공개 값·행동 차이를 대조했다. | P2-D의 소스 없는 기능 탐색과 실제 도구 호출 기록 |

### 05 재현 명령과 결과

워크트리 루트에서 Node.js 24.18.0을 사용했다. 아래 각 행의 시험 수는 일부 겹친다. 로컬 로그는 `artifacts/interface-intent/05/`에 있다. 직접 호출의 도입 전 비교와 빌드 간 대조에는 [03 보존본](#검증-결과)과 [04의 로컬 코어 두 개](#05-교차-검증으로-인계)가 필요하다.

| 명령 또는 실행 블록 | 종료 코드 | 확인한 결과 |
| --- | ---: | --- |
| `npm run build:core`, `npm --prefix packages/cli run build`, `npm run check` | 0 | 코어·CLI 빌드 및 타입 검사 통과 |
| `node scripts/interface-bound/verify-examples.mjs` | 0 | 새 프로세스 5개와 저장본 일치 |
| `node --import tsx examples/interface-intent/direct.ts`, `node --import tsx examples/interface-intent/headless.ts` | 0 | 각각 `artifacts/ii/before-build.json`, `artifacts/ii/sample.json`과 일치. 직접 호출은 `artifacts/ii/baseline`과 04 빌드의 각 `off/control`에서도 재실행 |
| `npm run test:interface`, `node --test tests/interface-*.test.mjs` | 0 | 인터페이스 72건, 계측·판정 12건 통과. 이번에 추가한 16건과 2건 포함 |
| [04의 재계산·빌드 대조·종료 판정 명령](#05-교차-검증으로-인계), `node --test tests/interface-bound-results-crosscheck.test.mjs` | 0 | 두 요약 파일의 재계산 결과 일치. 독립 검산 통과. 첫 변경안으로 완료 |
| [README의 두 실험](bound-README.md#회복-실험), [검증 사례](verification.ko.md#실행-방법), [01 실험](analysis.ko.md#재현-방법) | 0 | 회복 9개 조합과 Saltwake, 모형 3개, 분석 실험 10개 통과 |
| [계획의 11개 파일](bound-development.ko.md#검증과-인계), [01의 33개 파일](analysis.ko.md#재현-방법)과 `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 각 54건, 193건 통과. 33개 파일은 `--test-concurrency=3` 사용. 기존 DSL·JSON·에디터·CLI·로컬 MCP 결과 일치 |
| `node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts` | 0 | 2,149건 통과. 실패·취소·건너뜀 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts` | 0 | 문서 링크·목차·입문 예제 5건 통과 |
| `shasum -a 256 -c artifacts/interface-intent/05/original.sha256`, `git diff --check` | 0 | 원문·엔진 소스·예제·기존 시험·측정 자료 등 시작 시 기록한 파일 506개의 해시 일치. 공백 오류 없음 |
| `node_modules/.bin/prettier --check tests/interface-*crosscheck* scripts/interface-bound/verify-examples.mjs` | 0 | 추가한 시험과 스크립트 형식 통과 |
| `npm run --silent check:public-api` | 1 | **기존 실패**. 미분류 50건. `cmp artifacts/interface-intent/05/api.log artifacts/ii/stock-audit-built.txt`는 0으로 신규 진단 없음 |

필수 조건에서 최초 불일치가 발견되지 않았다. 별도 공개 API 전역 검사의 기존 미분류는 [03에서 확인한 항목](#검증-결과)으로 남는다. 브라우저·GPU 출력과 원격 MCP, 외부 지급은 검증하지 않았다.

### P2 01 Ultra로 인계

다음 블록은 **[P2 01 Ultra](bound-prompt.ko.md#p2-01-ultra)**다. [P2-A~D](bound-development.ko.md#p2-표현과-도구)에서 같은 R1 주문을 기존 HUD·CLI·로컬 MCP로 조회하고, Ada→Bo 전환 뒤 남는 값과 사건을 확인한다. 기능 설명 검색과 실제 쓰기 권한을 구분한다. 이때 후속 Semantic & Spatial Interface의 P0-A·P0-B를 병행할 수 있다. 이번 05에서는 두 피처의 다음 단계를 실행하지 않았다.

## P2 01 Ultra 표현과 도구 분석

**2026-12-26 · 01 분석 통과.** [P2-A~D](bound-development.ko.md#p2-표현과-도구)의 네 경로에서 현재 출력·누락·권한 검사 위치와 최소 입력을 확인했다. [상세 분석](bound-p2-analysis.ko.md)과 [재현 실험](p2-verification.ko.md)에 제품 인수 상태를 별도로 기록했다.

**기준** — 05와 동일한 `.worktrees/interface-intent-03`, 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`. 시작 때 03~05의 미커밋 경로 69개가 있었다. Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15. 05의 코어 JS 해시 `a2a0344abe76`, 소스 목록과 환경이 04B 보존본과 일치해 기존 코어·CLI 빌드를 사용했다. 난수 시드 없이 게임 시간과 입력 순서를 고정했다.

| ID | 기대한 동작 | 최초 차이와 실제 결과 | 01 판정 |
| --- | --- | --- | --- |
| [P2-A](bound-p2-analysis.ko.md#p2-a-같은-주문과-같은-문자열) | Ada의 주문 R1을 세 경로에서 추가 구매 없이 확인 | 확정 직후 잔액 12, CLI의 새 실행은 20, MCP에는 해당 주문 조회가 없다. 도우미 확인은 공급 1회, 다른 포트에 같은 문자열로 새 명령을 보내면 2회다. | 통과 |
| [P2-B](bound-p2-analysis.ko.md#p2-b-주체-변경과-늦은-응답) | Ada→Bo 뒤 옛 자료를 표시하지 않고 읽기 전용 MCP에서 쓰기 세션을 열지 않는다. | Bo의 새 관측은 재고 6뿐이다. Ada의 이전 사본과 CLI 오류는 잔액을 유지한다. 읽기 전용 MCP의 선언 세션 생성은 0회, 일반 대조군은 1회다. | 통과 |
| [P2-C](bound-p2-analysis.ko.md#p2-c-입력과-알림) | 입력 방식을 바꿔도 한 번 실행하고 알림 2건을 구별한다. | Tab·Enter 처리 뒤 영수증 0건. 버튼은 1건. 설정 변경으로 추가 발행 0건. 별도 경고 실험은 수신 3회·고유 키 2개다. | 통과 |
| [P2-D](bound-p2-analysis.ko.md#p2-d-공개-정보만-사용한-탐색) | 소스 없이 물약·구매를 찾고 권한·부족·대기를 구별한다. | CLI 단독으로는 대상 입력이 없다. 공개 자료 6개를 받은 뒤 두 행동과 상태를 구별했지만 요청별 완료는 확인하지 못했다. | 통과 |

### P2 01 재현과 회귀

아래 명령은 워크트리 루트에서 실행했다. 로그는 `artifacts/interface-intent/p2-01/`에 있다. CLI의 예상 거절은 [명령별 코드](bound-p2-analysis.ko.md#소스-없는-탐색-기록)와 실험의 단언으로 구별한다.

| 명령 | 종료 코드 | 결과 |
| --- | ---: | --- |
| [여섯 실험 실행 명령](p2-verification.ko.md#실행-방법) | 0 | 주문·CLI·MCP·HUD·알림·공개 자료 생성 모두 예상과 일치. `verification.log`에 기록 |
| `node scripts/interface-bound/verify-examples.mjs` | 0 | 독립 실행 예제와 04의 대조군 일치 |
| `npm run test:interface`, `node --test tests/interface-*.test.mjs` | 0 | 각각 72건·12건 통과. 04 재측정 없음 |
| `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 기존 DSL·JSON·에디터·CLI·로컬 MCP 대조 일치 |
| 아래 CLI·시나리오 Intent v1·Network v1·UI·알림 회귀 | 0 | 12개 파일 57건 통과. 실패·취소·건너뜀 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `git diff --check` | 0 | 문서·입문 예제 5건 통과. 공백 오류 없음 |

```sh
node --import tsx --test --test-concurrency=3 \
  tests/composition-intent.test.ts tests/composition-network-actions.test.ts \
  tests/composition-network-confirm.test.ts tests/composition-network-room.test.ts \
  tests/ui-flow.test.tsx tests/context-presentation.test.ts tests/context-impact.test.ts \
  tests/composition-publication.test.ts packages/cli/tests/action-discovery.test.ts \
  packages/cli/tests/service.test.ts packages/cli/tests/functions.test.ts \
  packages/cli/tests/intent-locations.test.ts
```

**미실행과 다음 단계** — 세 매체의 동일 실행 인계와 통합 알림은 지원 경로가 없다. 브라우저·실제 보조 기기·원격 MCP·외부 결제·전체 회귀는 이번 분석에서 실행하지 않았다. 다음 블록은 **[P2 02 Max](bound-prompt.ko.md#p2-02-max)**다. [공통 반례 네 개](bound-p2-analysis.ko.md#p2-02-max로-인계)에 두 가지 공개 결과 구성 방식을 대조하고 권한·인계·재전달 규칙을 정한다.

## P2 02 Max 공개 결과와 인계 결정

**2026-12-26 · 02 설계 통과.** [같은 반례로 두 방식 비교](p2-design.ko.md#같은-반례로-두-방식-비교)에서 주체·정책·확정본별 공개 관측과 행동을 공유하는 방식을 택했다. 원요청 확인 전후로 관측은 같고 예약과 지출은 달라졌다. [조회와 인계](p2-design.ko.md#조회와-인계)에서 읽기·정산·새 명령을 분리했다.

**기준** — P2 01의 `.worktrees/interface-intent-03`, 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`. 시작 시 미커밋 경로 71개의 목록과 내용을 해시로 보존했다. Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15. 01과 동일한 코어·CLI 빌드를 사용했다. 난수 시드는 없다. 실행 인스턴스, 입력 순서, 게임 시각과 역할을 [설계 검산](bound-p2-contract.ko.md#실행-방법)에 고정했다.

| ID | 02에서 결정할 내용 | 대조 결과와 최초 차이 | 02 판정 |
| --- | --- | --- | --- |
| [P2-A](p2-design.ko.md#주문-하나를-이어-보는-순서) | 같은 주체에서 공개 값과 원요청을 유지하고 재구매를 구별한다. | 16개 결과가 일치했다. 구성은 매번 16회, 공유 4회다. 원응답 유실 뒤 확인하면 확정본 1 그대로 예약/지출 8/0→0/8, 공급 1회다. 새 직접 구매에서만 공급 2회가 된다. | 통과 |
| [P2-B](bound-p2-contract.ko.md#권한과-실패의-기대-출력) | 늦은 성공·실패의 폐기, 검사 시점과 읽기 전용 범위를 정한다. | 주체를 키에서 뺀 모형은 2번째, 정책 판본을 뺀 모형은 9번째에 처음 달라졌다. 기존 MCP의 읽기 전용 세션 생성은 0회다. CLI 대역에서 읽기 전용 제출·정산은 처리기 진입 전에 거절됐다. | 통과 |
| [P2-C](p2-design.ko.md#입력과-알림) | 키 처리와 명령 접수, 설정 변경과 고유 경고를 구별한다. | 기존 Tab·Enter는 영수증 0건이다. 모형에서 중복과 충돌을 제외한 입력 두 건으로 50→80→피해 후 65→95가 됐다. 같은 경고 문구를 키로 세면 1건, 발행 키로 세면 2건이다. | 통과 |
| [P2-D](bound-p2-contract.ko.md#공개-설명만으로-탐색) | 등록·공개·실행을 구분하고 기존 이름과 충돌 없이 탐색과 인계를 정한다. | 기존 CLI의 입력 없는 행동 조회는 `input.required`다. 임시 리소스 세 개로 정상 명령 6건, 예상 거절 5건을 확인했다. 공개 설명에서 부족·권한 없음·결과 대기를 구별할 기준을 정했다. | 통과 |

### P2 02 검산과 회귀

워크트리 루트에서 실행했다. 로컬 로그는 `artifacts/interface-intent/p2-02/`에 있다. `CLI`는 `node artifacts/cli/dist/everlight.mjs`다.

| 명령 | 종료 코드 | 결과 |
| --- | ---: | --- |
| `CLI get guide`, `CLI get api --module interface`, `CLI get capabilities --json`, `CLI get actions --help`, `CLI get resources --json`, `CLI get verbs --json` | 0 | 가이드·API·등록 기능·행동 입력과 기존 리소스 146개 확인 |
| [01의 여섯 실험](p2-verification.ko.md#실행-방법) | 0 | `verification.log`에 주문·CLI·MCP·HUD·알림·공개 자료 생성 결과 기록 |
| [02의 세 검산](bound-p2-contract.ko.md#실행-방법) | 0 | `contract.log`에 공개 값·원장·입력·사건 및 CLI 검산 기록. 거절 5건의 개별 종료 코드 1, 처리기 호출 0회. 등록 해제 뒤 작업 공간 포함 149개 설명 복원 |
| `npm run test:interface`, `node --test tests/interface-*.test.mjs` | 0 | 각각 72건·12건 통과. 04 재측정 없음 |
| [01과 같은 12개 파일 회귀 명령](#p2-01-재현과-회귀) | 0 | CLI·시나리오 Intent v1·Network v1·UI·알림 57건 통과 |
| `node scripts/interface-bound/verify-examples.mjs`, `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 회복·구매와 보존 대조군 일치. 기존 DSL·JSON·에디터·CLI·MCP 대조 일치 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `git diff --check` | 0 | 문서·입문 예제 5건 통과. 공백 오류 없음 |

**미실행과 다음 단계** — 02는 계약과 모형의 검산까지다. 새 도구를 실제 실행에 연결하는 시험, 주체 전환 후 모든 출력의 유출 검사, 실제 키와 접근성 알림 통합, 새 도구만 사용하는 참가자 시험, 04A 시간 측정은 진행하지 않았다. 브라우저·실제 보조 장치·원격 접속·외부 결제·전체 회귀도 실행하지 않았다. 다음 블록은 **[P2 03 Ultra](bound-prompt.ko.md#p2-03-ultra)**다. [네 시험의 기대 결과와 실패 반례](p2-design.ko.md#03으로-넘길-시험)를 같은 호스트에서 검증한다.

## P2 03 Ultra 표현과 도구 구현

**2026-12-26 · P2-A~D 구현 통과.** [공개 계약과 실행 방법](p2-implementation.ko.md) · [실제 도구 기록](p2-discovery.jsonl) · [04A 입력](p2-implementation.ko.md#04a-반복-조회-입력)

P2 02와 같은 `.worktrees/interface-intent-03`, 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`. 시작할 때 미커밋 경로 73개의 목록과 해시를 기록했다. Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15. 게임 입력과 시각을 고정했다. 난수 시드는 없으며 호스트가 발급한 참조·제출 근거·커서만 실행마다 달라진다. 실제 외부 지급은 없다.

| 시험 | 기대값 | 확인한 결과 | 판정 |
| --- | --- | --- | --- |
| [P2-A](../../../tests/interface-bound-live.test.ts) | 한 상점의 관측·행동·단위·판정과 영수증을 세 매체에서 읽고 중복 소비 없이 인계 | HUD·실제 CLI·MCP에서 확정본 1, 재고 6·잔액 12·보유 2, `buy` 1~3개, `stockUp@1` 참. 같은 참조에서 미확정→적용·알림 실패, 예약/지출 8/0→0/8, 공급 1회. 새 직접 입력을 보내는 대조군에서만 4/4/4 | 통과 |
| [P2-B](../../../tests/interface-public-scope.test.ts) | 주체·권한·세대 변경과 늦은 성공·오류 뒤 이전 정보 노출 0건, 읽기 전용 쓰기 세션 0건 | Bo에게 재고만 남고 이전 근거와 커서는 무효다. 화면·인자·오류·도구 설명·응답·계수 기록에 이전 비공개 값이 남지 않았다. [실제 자식 프로세스의 V8 계수](../../../tests/interface-transport.test.ts)에서 읽기 전용 `run`·`Live` 각각 0회, 일반 양성 대조 각각 1회 | 통과 |
| [P2-C](../../../tests/interface-bound-hud.test.ts) | 새 누름당 명령 한 건, 같은 경고 재전달과 설정 변경으로 추가 소비·경고 0건 | Enter·Space·포인터·패드 각각 첫 활성화로 50→80, 중복 호출 뒤에도 1병만 소비. 피해 후 영문 미달, 새 입력으로 95. 799/1,000과 800/1,000은 같은 80%에서 판정이 갈렸다. [경고](../../../tests/interface-events.test.ts) 수신 3회, 고유 2건 | 통과 |
| [P2-D](../../../tests/interface-discovery.test.ts) | 소스·정답 파일 없이 두 행동을 찾아 권한·부족·대기 구별, 기존 CLI와 v1 유지 | 별도 참가자가 읽기 전용 두 접속에서 목록 2회와 호출 10회를 실행했다. 물약 0병, Ada 구매 1~3개, Bo 구매 권한 없음, 주문 미확정을 구별했다. 새 프로세스에서 [12개 응답](p2-discovery.jsonl)을 재생해 일치 확인. 참가 과정의 추가 지출 0 | 통과 |

**최초 차이와 수정.** 01에서 상점의 12코인을 읽어야 할 때 CLI는 20코인을 보였고 Tab·Enter를 처리해도 영수증이 없었다. 부모가 기존 실행을 보유하고 명령을 승인하는 구조로 연결했으며 키가 활성화될 때 입력 ID를 만든다. 추가 재현에서는 같은 주체의 두 번째 연결을 닫으면 첫 연결의 제출 근거가 사라졌다. 서로 다른 권한이 같은 정책 번호를 쓸 때도 충돌했다. 공개 범위에 실제 허용 집합을 포함하고 연결별 참조와 분리한 관측 사본을 보관한다. 원래 대리인의 권한과 외부에서 확정된 주문 상태를 매번 읽는다. 이 경계의 회귀 시험 7건 중 수정 전 실패한 6건이 모두 통과했다.

### P2 03 재현과 회귀

아래 명령은 워크트리 루트에서 실행했다. 로그는 `artifacts/interface-intent/p2-03/`에 있다. 01의 키 입력 미지원 단언과 02의 임시 등록기 검산은 당시 상태를 재현하는 자료다.

| 명령 | 종료 코드 | 결과 |
| --- | ---: | --- |
| `npm run build:core`, `npm --prefix packages/cli run build` | 0 | 코어·API 색인·CLI 갱신. `get api --module interface`와 `describe api createInterfaceHost,createInterfaceEvents --module interface`에서 새 공개 항목 확인 |
| `npm run check`, `npm --prefix packages/cli run check` | 0 | 코어·예제·시험과 CLI 타입 검사 통과 |
| `npm run test:interface`, `node --test tests/interface-*.test.mjs` | 0 | 기존 72건과 신규 37건을 합한 109건, 기존 측정 자료 검산 12건 통과 |
| `node scripts/interface-bound/verify-examples.mjs`, `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 회복·구매의 독립·통합·대조군 일치. 기존 DSL·JSON·에디터·CLI·MCP 일치 |
| 아래 CLI·시나리오 Intent v1·Network v1·선언·UI·발행 회귀 | 0 | 140건 통과. 실패·건너뜀 0건 |
| `npm run --silent sample:interface:live`, `npm run --silent sample:interface:reads` | 0 | 인계와 고정 입력 1회 검산. `live-example.log`, `counts.log` |
| `node --import tsx examples/interface-intent/discover.ts` | 0 | 소스 없는 참가자의 공개 질의·응답을 `discovery.jsonl`로 저장. 평가자의 두 접속에서 명령·정산 0회 |
| `npm run --silent check:public-api` | 1 | **기존 실패**. 미분류 50건. `cmp artifacts/interface-intent/p2-03/api-final.log artifacts/interface-intent/05/api.log` 종료 0. 이번 변경의 신규 미분류 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `git diff --check` | 0 | 문서와 입문 예제 5건 통과, 공백 오류 없음 |

```sh
node --import tsx --test --test-concurrency=4 \
  tests/composition-intent.test.ts tests/composition-network*.test.ts tests/ui-flow.test.tsx \
  tests/context-presentation.test.ts tests/context-impact.test.ts tests/composition-publication.test.ts \
  tests/multi-world-declaration*.test.ts packages/cli/tests/action-discovery.test.ts \
  packages/cli/tests/service.test.ts packages/cli/tests/functions.test.ts packages/cli/tests/intent*.test.ts \
  packages/cli/tests/registry*.test.ts packages/cli/tests/network*.test.ts \
  packages/cli/tests/requests.test.ts packages/cli/tests/live-world.test.ts
```

### P2 04A로 인계

[한 번의 고정 입력](../../../scripts/interface-bound/p2-sample.ts)은 확정 주문 1건에서 시작한다. Ada와 Bo가 각 8회 조회하고 각자의 4번째 뒤 재인증한다. 권한 검사 16회, 공개 값 구성은 Ada/0·Bo/0·Ada/1·Bo/1 각 1회, HUD 모델 8개, CLI JSON 4개, MCP 응답 4개와 별도 본문 4개였다. 추가 제출·정산과 한 입력의 초과 구성은 모두 0회다. [검산 시험](../../../tests/interface-sample.test.ts)에서 필수 조회·권한 검사·구성·직렬화가 누락되면 실패한다.

**미실행과 다음 단계** — 메모리에서 동작하는 실제 엔진 `Screen`과 전달 기록을 사용했다. 브라우저·GPU, 실제 화면 읽기 프로그램과 소리·섬광 장치, 원격 인증·복원 후 원장 유지, 외부 지급, 저장소 전체 시험은 확인하지 않았다. 시간 분포와 전체 K·U도 아직 측정하지 않았다. 다음 블록은 **[P2 04A Persistent](bound-prompt.ko.md#p2-04a-persistent)**다. 독립 5회, 각 예열 10회와 본측정 100회로 한 세트까지만 실행한다. 오류·누락·동작 불일치가 있으면 미완료로 중단하고 [04B](bound-prompt.ko.md#p2-04b-persistent)에 들어가지 않는다.

## P2 04A Persistent 기준 측정

**2026-12-26 · 기준 한 세트 완료.** 상점 조회 16회를 한 표본으로 삼았다. 본측정 500개에서 권한 검사 8,000회와 공개 값 구성 2,000회를 확인했다. 같은 주체·정책 판본·확정본에서 공개 값을 두 번 이상 만든 경우는 없었다. **초과 구성 합계 K=0**이다. 다섯 p95의 중앙값은 **5,462.496167 ms**, [04B에 넘길 상한](bound-prompt.ko.md#p2-04b-persistent)은 **U=8,652.707125 ms**다.

[빌드와 입력](../../measurements/interface-intent/bound/p2-04a/context.json) · [집계와 원자료 해시](../../measurements/interface-intent/bound/p2-04a/summary.json) · [측정 스크립트](../../../scripts/interface-bound/p2-measure.mjs) · [저장 자료 검산](../../../tests/interface-bound-p2-measurement.test.mjs)

### 어떤 동작을 쟀나

[03과 같은 워크트리](#p2-03-ultra-표현과-도구-구현)에서 시작했다. 분리된 HEAD는 `f3e3d7e71e354b9e21886299a1b62039142dd49e`다. 시작 당시 미커밋 100개 경로의 해시를 보존했고 P2 03에서 기록한 40개 경로가 모두 일치했다. 제품·예제는 그대로 두고 [기존 입력](../../../scripts/interface-bound/p2-sample.ts)에 시각을 기록할 수 있는 선택 인자를 추가했다. 첫 조회 직전과 마지막 응답 직후에만 호출된다. 인자 없이 호출하는 03의 검산은 시간과 표본 수에 포함하지 않았다.

- **매 표본을 초기화했다.** 새 상점에 읽기 전용으로 두 사람을 연결하고 주문 한 건을 적용했다. 확정본 1에서 예약 0·지출 8코인을 확인하고 조회 후에도 원장과 공급 내역이 유지되는지 검사했다. 게임 시각은 0µs다. 난수 시드는 쓰지 않았다. 호스트가 새로 발급하는 요청 참조는 해당 실행에서만 대조했다.
- **조회 16회의 경과 시간을 쟀다.** HUD → CLI → MCP → HUD 순서로 매체마다 Ada와 Bo가 한 번씩 읽었다. 각자 네 번째 조회를 마치고 두 접속을 재인증한 다음 정책 판본 1에서 같은 순서를 반복했다. 첫 HUD 호출에서 마지막 HUD 응답까지의 `readsNs`에는 CLI와 로컬 MCP 자식 프로세스 기동 각 4회, MCP 초기 협상, 조회 사이의 검산과 정책 전환이 들어간다. 한 건의 조회나 엔진 내부 구성 함수만의 시간으로 해석할 수 없다.
- **설정과 정리는 분리했다.** `process.hrtime.bigint()`로 나노초를 쟀다. 각 파일 첫 줄에 실행 번호·PID·모듈 적재 시간(`initNs`), 다음 110줄에 입력 준비와 주문(`setupNs`), 조회(`readsNs`), 최종 검산과 연결 종료(`finishNs`)를 따로 남겼다. 파일 기록은 모두 측정 구간 밖에서 했다.
- **환경을 고정했다.** Apple M1 Max 10코어, 32 GiB, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15, TypeScript 7.0.2, zod 4.6.7. 독립 실행마다 새 `node --import tsx` 프로세스를 하나씩 순서대로 시작했다. CLI와 MCP 자식에는 Node 추가 옵션이 없다. 코어 빌드 22.520초와 CLI 빌드 10.727초는 따로 기록했다. 다시 빌드하기 전후와 각 실행이 끝날 때 소스·설정·의존성 잠금 파일·측정 코드·실행 JS의 해시를 대조했다.

### 시간 분포와 초과 구성

인덱스 0~9의 예열도 검산하고 시간과 K 집계에서는 제외했다. 10~109의 `readsNs` 100개 중 오름차순 95번째가 각 실행의 p95다. 표의 단위는 ms이며 판정에는 정수 ns를 사용한다.

| 독립 실행과 원자료 | PID | 예열 | 본측정 | p95 (ms) | 초과 구성 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [1회차](../../measurements/interface-intent/bound/p2-04a/run-1.jsonl) | 43968 | 10 | 100 | 5,462.496167 | 0 |
| [2회차](../../measurements/interface-intent/bound/p2-04a/run-2.jsonl) | 16257 | 10 | 100 | 7,752.404958 | 0 |
| [3회차](../../measurements/interface-intent/bound/p2-04a/run-3.jsonl) | 14717 | 10 | 100 | 8,652.707125 | 0 |
| [4회차](../../measurements/interface-intent/bound/p2-04a/run-4.jsonl) | 63973 | 10 | 100 | 3,761.801375 | 0 |
| [5회차](../../measurements/interface-intent/bound/p2-04a/run-5.jsonl) | 6943 | 10 | 100 | 4,913.851167 | 0 |

다섯 p95의 최소 **3,761.801375 ms**, 중앙값 **5,462.496167 ms**, 최대 **8,652.707125 ms**, 범위(최대−최소) **4,890.905750 ms**다. 상한은 다섯 실행의 p95 중 최댓값으로 고정했다. 개별 표본의 최장 시간은 3회차의 12,830.768125 ms였다.

[호스트](../../../packages/engine/src/interface/host.ts)는 호출을 검사하고 해당 주체가 현재 읽을 수 있는 값을 다시 조회한다. [공개 값 구성](../../../packages/engine/src/interface/projection.ts)은 필드·단위·행동·목표를 실제로 만든 경우에만 증가한다. 측정 스크립트는 매 응답마다 권한 검사·조회·해당 매체 전달이 직전보다 각각 1회 늘었는지, 주체별 공개 값과 판정·참조가 맞는지 검사했다. 결과 본문과 요청 참조는 원자료에 저장하지 않았다.

| 본측정 계수 | 한 표본 | 합계 |
| --- | ---: | ---: |
| 조회와 권한 검사 | 각각 16회 | 각각 8,000회 |
| 공개 값 구성 | 네 조합에서 각각 1회 | 조합별 500회, 총 2,000회 |
| HUD 화면 모델 | 8개 | 4,000개 |
| CLI JSON | 4개 | 2,000개 |
| MCP JSON-RPC와 그 안의 텍스트 본문 | 각각 4개 | 각각 2,000개 |
| 추가 제출과 원요청 정산 | 각각 0회 | 각각 0회 |

공개 값 구성은 표본마다 `Ada/0`, `Bo/0`, `Ada/1`, `Bo/1`로 나눴다. 각 조합의 첫 조회에 필수 구성이 없으면 실패한다. [검산 코드](../../../scripts/interface-bound/p2-protocol.mjs)가 모든 조합의 `max(0, 구성 횟수 − 1)`을 합산했다. MCP 본문은 같은 응답의 별도 표현이다. 새 조회로 세지 않았다. 초기 협상 메시지와 내부 IPC 복사 횟수도 전달 계수에서 제외했다.

### P2 04A 동작 대조와 검산

기준 세트를 열기 전에 [P2 03의 시험과 회귀 명령](#p2-03-재현과-회귀)을 다시 실행했다. 네 항목 모두 기대와 일치했다.

| 시험 | 이번 대조와 판정 |
| --- | --- |
| [P2-A](../../../tests/interface-bound-live.test.ts) | 통과. 세 매체에서 같은 주문과 `buy` 1~3개, 재고 6·잔액 12·보유 2, 목표 달성을 확인했다. 응답을 잃은 별도 사례에서 예약/지출은 8/0에서 0/8이 됐고 공급은 1회였다. 반복 조회 중 추가 주문·정산은 없었다. |
| [P2-B](../../../tests/interface-public-scope.test.ts) | 통과. Bo는 재고만 읽었다. 주체·세대·공개 범위 변경 뒤 늦은 응답과 오류에서 이전 비공개 값 노출은 0건이었다. [실제 MCP 계수](../../../tests/interface-transport.test.ts)에서 읽기 전용 `run`·`Live` 각각 0회, 쓰기 허용 대조군 각각 1회였다. |
| [P2-C](../../../tests/interface-bound-hud.test.ts) | 통과. Enter·Space·버튼·패드에서 보낸 입력을 같은 ID로 다시 전달해도 물약은 한 병만 소비했다. 언어·접근성 변경으로 재발행된 명령·경고는 없었다. [첫 경고의 재전달](../../../tests/interface-events.test.ts)을 포함한 수신 세 건 중 고유 사건은 두 건이었다. |
| [P2-D](../../../tests/interface-discovery.test.ts) | 통과. 03의 [소스 없이 탐색한 기록 12건](p2-discovery.jsonl)을 새 읽기 전용 접속에서 재생했다. 새 참조·커서만 대응시킨 뒤 물약 부족, Bo의 구매 권한 없음, 주문 대기를 구별한 응답이 일치했다. 새 참가자 실험은 하지 않았다. |

워크트리 루트에서 아래 명령을 실행했다. 기준 세트는 22:11:46에 시작해 22:45:28에 마지막 표본을 기록했다(KST). 실행 로그는 `artifacts/interface-intent/p2-04a/`에 있다. 이미 사용한 한 세트를 다시 열지 않도록 `prepare`와 `measure`는 결과 폴더가 있으면 거부한다.

| 명령 | 종료 코드 | 결과 |
| --- | ---: | --- |
| `node scripts/interface-bound/p2-measure.mjs prepare` | 0 | `npm run build:core`, `npm --prefix packages/cli run build` 실행. P2 03 실행 파일과 일치 |
| `npm run check`, `npm --prefix packages/cli run check` | 0 | 두 타입 검사 통과 |
| `npm run test:interface`와 [CLI·v1 회귀 명령](#p2-03-재현과-회귀) | 0 | 각각 109건과 140건 통과. 건너뜀 0건 |
| `node scripts/interface-bound/verify-examples.mjs`, `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 회복·구매의 직접 호출과 기존 대조군, 다중 월드의 다섯 경로 일치 |
| `npm run --silent check:public-api` | 1 | 기존 미분류 50건. `cmp artifacts/interface-intent/p2-04a/public-api.log artifacts/interface-intent/p2-03/api-final.log` 종료 0, 신규 진단 0건 |
| `node scripts/interface-bound/p2-measure.mjs measure` | 0 | 기준 한 세트 1/1. 독립 실행 5회, 예열 50개와 본측정 500개 저장. 중단·누락 0건 |
| `node scripts/interface-bound/verify.mjs p2-04a`, `node --test tests/interface-*.test.mjs` | 0 | 원자료·집계·해시 일치. 기존 12건과 이번 6건 통과. 별도 검산에서 내림차순 여섯 번째 값과 조합별 구성 증가량을 다시 계산했다. |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `git diff --check` | 0 | 문서·입문 예제 5건 통과. 공백 오류 없음 |

별도의 Python 검산에서도 다섯 실행의 p95, K, U, 전달 계수와 소스·빌드·원자료 해시가 일치했다. 보관한 `summary.json`의 SHA-256은 `8f973fa44122f239a40e5d5b916730bd21b2077231c076b105bd9e2751c8dc6d`이다.

### P2 04B로 인계

**다음 블록은 [P2 04B Persistent](bound-prompt.ko.md#p2-04b-persistent) 하나다.** 먼저 아래 두 명령으로 저장 자료만 검산한다. 이번 세트의 K는 0이고 p95 중앙값 5,462,496,167 ns는 고정 상한 U=8,652,707,125 ns 이하다. 변경안 시도와 연속 미달은 모두 0회다. 기능과 품질까지 그대로면 04B는 변경안 0개로 즉시 종료한다.

```sh
node scripts/interface-bound/verify.mjs p2-04a
node --test tests/interface-bound-p2-measurement.test.mjs
```

[완료·중단 규칙](bound-development.ko.md#04b-개선)에 따라 목표는 K=0, 중앙값 ≤ U, P2-A~D와 기존 회귀 보존이다. 변경이 필요할 때만 한 번에 원인 하나, 변경안마다 같은 환경·입력으로 최대 한 세트를 쓴다. 변경안은 최대 3개다. 최저 K를 1건 이상 낮추지 못한 안이 2개 연속이면 더 일찍 중단한다. 중단 시점에 목표를 달성하지 못하면 미완료다. 실패·누락·상한 초과도 시도와 연속 미달에 포함한다. 비공개 정보 노출·중복 소비·외부 효과 유출은 즉시 미완료로 중단한다.

**범위** — 실제 엔진의 메모리 내 HUD와 로컬 CLI·MCP를 사용했다. 브라우저·GPU·보조 기기, 원격 네트워크, 실제 외부 지급, 저장소 전체 시험은 검증하지 않았다. 이번 결과는 이 입력의 기준값이다. 다른 장비의 지연이나 전체 엔진 성능, 변경 전후 개선률은 확인하지 않았다. 04B와 05는 아직 실행하지 않았다.

## P2 04B Persistent 개선 판정

**2026-12-26 · 변경안 0개로 완료.** [04A 기준 한 세트](#p2-04a-persistent-기준-측정)가 [완료 조건](bound-development.ko.md#04b-개선)을 이미 충족했다. 마지막으로 검증한 결과와 조건을 지킨 최저 K 결과는 모두 04A다. 제품·예제·시험·측정 도구와 원자료를 유지했다. 추가 측정은 0세트이며 개선률은 산출하지 않았다.

| 판정 기준 | 검산 결과 |
| --- | --- |
| 초과 구성 합계 K=0 | 통과. 본측정 500개에서 확정본 1의 `Ada/0`, `Bo/0`, `Ada/1`, `Bo/1` 각각 500회 구성했다. 필수 구성 누락 0건, 실행별 초과 0·0·0·0·0건 |
| p95 중앙값 ≤ 고정 상한 U | 통과. 16회 조회 묶음의 p95 중앙값 **5,462,496,167 ns ≤ 8,652,707,125 ns**. [실행별 p95](#시간-분포와-초과-구성)는 순서대로 5,462,496,167 · 7,752,404,958 · 8,652,707,125 · 3,761,801,375 · 4,913,851,167 ns. 최소 3,761,801,375 ns, 최대 8,652,707,125 ns, 범위 4,890,905,750 ns |
| 권한 검사와 전달 보존 | 통과. 조회와 권한 검사 각각 8,000회. HUD 모델 4,000개, CLI JSON 2,000개, MCP 응답 2,000개와 그 안의 텍스트 본문 2,000개. 공개 값 구성은 총 2,000회 |
| 필수 동작과 품질 보존 | 통과. 아래 P2-A~D와 기존 회귀가 일치했다. 비공개 정보 노출, 중복 소비, 외부 효과 유출은 관측되지 않았다. |

**변경안 시도 0개, 연속 미달 0회.** 미달 조건과 최초 불일치가 없어 재개할 실험도 없다. 시간은 [04A의 원자료](#시간-분포와-초과-구성)에서 재계산하고 [저장된 집계](../../measurements/interface-intent/bound/p2-04a/summary.json)와 대조했다. 각 실행에서 예열 10개를 제외한 100개의 시간을 오름차순으로 정렬해 95번째 값을 택했다. Python으로 내림차순 여섯 번째 값을 구해 같은 결과를 얻었고, K·U와 소스·실행 파일의 해시도 확인했다.

### P2 04B 기능 대조

04A와 같은 `.worktrees/interface-intent-03`의 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`에서 시작했다. 미커밋 경로 110개의 목록과 해시가 04A 종료 시점과 같았다. Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15에서 [환경·소스·빌드](../../measurements/interface-intent/bound/p2-04a/context.json)를 대조했다. 시드는 없고 게임 시각은 0µs다. [고정 입력](p2-implementation.ko.md#04a-반복-조회-입력)에서 두 사람이 번갈아 8회씩 읽고 각자 네 번째 뒤 정책 판본을 바꿨다.

| 시험 | 기대값과 실제 결과 |
| --- | --- |
| [P2-A](../../../tests/interface-bound-live.test.ts) | 통과. HUD·CLI·로컬 MCP에서 같은 주문과 `buy` 1~3개, 재고 6·잔액 12·보유 2, 목표 달성이 일치했다. 응답 유실 뒤 원요청만 확인해 공급 1회, 지출 8코인이었다. 읽기만 할 때 추가 제출·정산은 0회였다. |
| [P2-B](../../../tests/interface-public-scope.test.ts) | 통과. Bo에게는 재고만 보였고 늦은 관측·오류로 이전 정보가 복원되지 않았다. [실제 MCP 자식의 쓰기 세션](../../../tests/interface-transport.test.ts)은 읽기 전용에서 `run`·`Live` 각 0회, 쓰기 허용 대조군 각 1회였다. |
| [P2-C](../../../tests/interface-bound-hud.test.ts) | 통과. Enter·Space·버튼·패드 입력을 같은 ID로 재전달해도 물약은 한 병만 소비했다. [경고 1→2→1](../../../tests/interface-events.test.ts)은 고유 사건 2건이었다. 언어·접근성 변경에 따른 명령·경고 재발행은 0건이었다. |
| [P2-D](../../../tests/interface-discovery.test.ts) | 통과. 03에서 소스 없이 탐색한 [실제 도구 기록 12건](p2-discovery.jsonl)을 새 읽기 전용 접속에서 대조했다. 실행별 참조와 커서를 대응시킨 뒤 물약 부족·구매 권한 없음·주문 대기 응답이 일치했다. 신규 참가자 실험은 하지 않았다. |

<details>
<summary>시간을 재지 않은 실제 조회와 04A의 본측정 500개 대조</summary>

워크트리 루트에서 아래 명령을 실행했다. [실제 입력](../../../scripts/interface-bound/p2-sample.ts)은 매 응답의 공개 값을 검증하고 조회 전후의 원장을 대조한다. 각 파일에서 첫 줄과 예열 10개를 건너뛰고 본측정 행에서 표본 번호와 시간만 제외했다. 조회 순서와 공개 값 구성 증가량, 권한 검사와 매체별 출력 횟수가 500개 모두 일치했다. 종료 코드 0, `matched=500`, `checks=16`, 네 조합의 구성 각 1회였다.

```sh
node --import tsx --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hash } from './scripts/interface-bound/protocol.mjs'
import { runP2Sample } from './scripts/interface-bound/p2-sample.ts'
import { coreHash, environment, manifest } from './scripts/interface-bound/prepare.mjs'
const read = name => readFileSync('docs/measurements/interface-intent/bound/p2-04a/' + name, 'utf8')
const { original } = JSON.parse(read('context.json'))
const { cli, adapters, ...sources } = original.source
assert.deepEqual(environment(), original.environment)
assert.deepEqual(manifest(), sources)
for (const [file, digest] of Object.entries(adapters)) assert.equal(hash(readFileSync(file)), digest)
assert.equal(coreHash('packages/cli/src', '.ts'), cli)
assert.equal(coreHash('dist/core'), original.binaries.core)
assert.equal(coreHash('artifacts/cli/dist', '.mjs'), original.binaries.cli)
const current = await runP2Sample()
let matched = 0
for (let run = 1; run <= 5; run++) {
  const rows = read('run-' + run + '.jsonl').trimEnd().split('\n').slice(11)
  assert.equal(rows.length, 100)
  for (const line of rows) {
    const { index, setupNs, readsNs, finishNs, ...sample } = JSON.parse(line)
    assert.deepEqual(sample, current)
    matched++
  }
}
console.log({ matched, checks: current.stats.checks, builds: current.buildsByScope })
JS
```

</details>

### P2 04B 검증과 인계

워크트리 루트에서 실행했다. 인터페이스·기존 회귀·측정 자료 시험은 소요 시간을 제외한 출력이 04A와 일치했다. 로컬 로그는 `artifacts/interface-intent/p2-04b/`에 있다.

| 명령 | 종료 코드 | 결과 |
| --- | ---: | --- |
| `node scripts/interface-bound/verify.mjs p2-04a`, `node --test tests/interface-bound-p2-measurement.test.mjs` | 0 | 04A 집계와 바이트 단위로 일치. 원자료·서로 다른 PID 5개·계수·순위·해시 검산 6건 통과 |
| `npm run test:interface`, `node --test tests/interface-*.test.mjs` | 0 | 109건과 18건 통과. 18건에 위 검산 6건 포함 |
| [CLI·시나리오 Intent v1·Network v1 등 회귀 명령](#p2-03-재현과-회귀) | 0 | 140건 통과. 건너뜀 0건 |
| `node scripts/interface-bound/verify-examples.mjs`, `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 회복·구매 직접 호출과 대조군, 다중 월드의 다섯 경로 일치 |
| `npm run check`, `npm --prefix packages/cli run check` | 0 | 코어와 CLI 타입 검사 통과 |
| `npm run --silent check:public-api` | 1 | 기존 미분류 50건. `cmp artifacts/interface-intent/p2-04b/public-api.log artifacts/interface-intent/p2-04a/public-api.log` 종료 0. 신규 진단 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `git diff --check` | 0 | 문서·입문 예제 5건 통과. 공백 오류 없음 |

**다음 블록은 [P2 05 Ultra](bound-prompt.ko.md#p2-05-ultra)다.** 05에서는 [04A의 실행별 원자료](#시간-분포와-초과-구성)와 이 판정을 독립적으로 확인한다. 04B의 별도 시간 자료는 없다. 구매·회복의 세 경로와 실제 탐색 기록, 읽기 전용 무변경, 첫 회차 회귀까지 확인해야 P2가 끝난다. 이번에는 브라우저·GPU·보조 기기, 원격 실행·실제 지급, 저장소 전체 시험과 05 교차 검증을 수행하지 않았다.

## P2 05 Ultra 교차 검증

**2026-12-26 · P2-A~D 통과.** 같은 주문을 다른 경로에서 열어도 공급은 한 번이었다. 물약을 다시 전송해도 소비는 한 병이었다. [04A 원자료](#시간-분포와-초과-구성)와 첫 회차 회귀가 일치해 [04B의 변경안 0개 판정](#p2-04b-persistent-개선-판정)을 유지한다. **제품 동작·계약·측정 판정의 최초 불일치 없음.** [P3 01로 인계](#p3-01-ultra로-인계)한다.

04B와 같은 `.worktrees/interface-intent-03`의 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`에서 시작했다. 시작 시 미커밋 경로 110개와 04B 종료 때 기록한 해시를 대조했다. Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, tsx 4.23.15 환경에서 코어·CLI를 다시 빌드했다. [04A 환경](../../measurements/interface-intent/bound/p2-04a/context.json)의 엔진·CLI 소스와 두 빌드의 해시가 그대로였다. 게임 입력은 고정했고 난수 시드는 없다. 실행별 참조와 커서는 새로 발급받았다.

### P2 05 구매와 회복

같은 호스트에 연결한 HUD와 자식 CLI의 JSON, 로컬 MCP의 구조화 결과와 텍스트 본문을 대조했다. [구매 시험](../../../tests/interface-p2-shop-crosscheck.test.ts)은 초기 재고 8개·잔액 20코인·단가 4코인으로 기대 상태를 계산했다. [회복 시험](../../../tests/interface-p2-recovery-crosscheck.test.ts)은 체력 50/100, 회복량 30과 1초 뒤 피해 10을 사용했다.

| 시험 | 예상과 관측 결과 |
| --- | --- |
| P2-A · 구매와 거절 | 통과. `buy`의 인자는 정수 1~3개였다. 3개 구매 후 재고 5·잔액 8·보유 3으로 일치했다. 다음 3개에 필요한 12코인이 부족해 `supply.insufficient`가 보였다. 재고를 비운 뒤 1개 요청에는 공통 코드 `network.actionRejected`만 보였다. 두 거절 모두 추가 공급·차감 0회였다. |
| P2-A · 응답 유실과 인계 | 통과. 별도 게임에서 2개 주문 후 재고 6·잔액 12·보유 2였다. 보유 목표는 달성했지만 영수증 0판은 `unknown / unconfirmed`이고 원장은 예약 8·사용 0이었다. [위임받은 도우미](../../../tests/interface-bound-live.test.ts)가 원요청을 확인한 뒤 같은 참조의 1판은 `applied / failed`였다. 구매는 적용됐고 알림 전달은 실패했다. 예약 0·사용 8, 실제 확인 1회, 공급 1회였다. |
| P2-B · 주체 전환 | 통과. Ada→Bo 뒤 늦은 응답을 폐기했다. Bo는 재고 6개만 보고 행동·요청 목록은 비었으며 판정은 `null`이었다. 비공개 주문과 존재하지 않는 주문은 세 경로 모두 `interface.unavailable`로 같았다. [지연된 오류·이전 권한](../../../tests/interface-public-scope.test.ts)과 [화면](../../../tests/interface-bound-hud.test.ts)에서도 잔액·기본값·이력·비공개 사유가 다시 드러나지 않았다. |
| P2-C · 회복과 거절 | 통과. HUD의 Space로 `potion(1)`을 보내고 같은 입력 ID·근거를 CLI로 재전송했다. MCP에서도 같은 영수증을 읽었다. 보유량 1→0병, 체력 50→80→70이었다. 새 ID로 보낸 1병 요청은 `empty`로 거절됐다. 소비·회복 출력은 각각 1회, 마나는 1점 그대로였다. 최고 80으로 `reach` 달성, 1초 시점 70으로 `at` 미달이었다. 기존 Enter·버튼·패드 시험도 통과했다. |
| P2-C · 경고와 대체 출력 | 통과. 발행 키 `Alerts.1.0` → `Alerts.2.0` → 첫 키 재전달에서 세 경로의 고유 사건은 2건이고 커서가 일치했다. 음소거 시 ‘위험’ 낭독 요청과 시각 경고, 동작 줄이기 시 ‘Danger’ 낭독 요청과 음향 출력이 남았다. 한국어로 되돌리면 문구만 바뀌었다. 재조회·설정 변경으로 인한 추가 명령과 경고는 0건이었다. |

### P2 05 공개 도구 탐색

**P2-D 통과.** 이전 대화와 소스를 받지 않은 새 참가자에게 과제와 두 읽기 전용 접속의 호출 형식만 제공했다. 구현·예제·도구 이름 목록·기존 답안·호스트 원장은 제공하지 않았다. [실제 입출력 15건](p2-05-discovery.jsonl)은 Ada 9건, Bo 6건이다. 두 접속은 평가자가 구분하며 도구 인자로 주체를 지정할 수 없다.

| 기록 행 | 참가자가 공개 결과로 판단한 내용 |
| --- | --- |
| 1~4 | 각자 `tools/list`에서 도구 9개를 발견했다. 제출·정산 도구는 없었다. Ada는 정찰병과 상점을, Bo는 상점만 찾았다. |
| 5 | Ada의 물약 인자는 정수 1병이다. 보유 0병과 `insufficient`로 공개 자원 부족을 확인했다. 제출 권한도 없다. |
| 6~7, 14 | Ada의 구매 범위 1~3개에 2개가 들어간다. 가격은 보이지 않아 구매 가능 여부는 `unknown`이다. Bo에게는 구매 권한이 없고 잔액이나 자원 부족 여부는 알 수 없다. 두 접속 모두 `canSubmit:false`였다. |
| 8, 15 | Ada가 상점에서 받은 같은 참조를 두 번 조회했다. 2개 요청은 접수됐으나 두 번 모두 0판, 미확정·전달 미확인이었다. 보유 목표가 참이어도 이 주문의 최종 처리는 알 수 없다. 정산 권한이 있는 주체가 원요청을 확인해야 하며 구체적인 담당자는 공개 정보로 특정할 수 없다. |
| 9~13 | 양쪽의 상점 사건 조회와 Bo의 정찰병·Ada 주문 조회는 `interface.unavailable`이었다. Ada의 정찰병 사건 목록은 비었다. 참가자는 비공개 사유나 Bo의 보유량을 추정하지 않았다. |

**평가자 대조.** [재현 시험](../../../tests/interface-discovery.test.ts)에서 [03의 12건](p2-discovery.jsonl)과 이번 15건을 각각 새 게임·새 읽기 전용 접속에서 실행했다. 도구 설명과 입력, 결과의 구조와 텍스트는 공개 응답으로 발급받은 참조와 커서만 대응시키면 일치했다. 매 호출 전후 원장과 상점 상태는 그대로였다. 기존 1건의 예약 8·사용 0, 추가 제출·확인 0회, 정찰병 영수증 0건이었다. [별도 전송 시험](../../../tests/interface-transport.test.ts)에서 실제 MCP 자식의 V8 실행 계수를 확인했다. 읽기 전용에서 쓰기 세션을 여는 `run`과 `Live`는 각각 0회, 쓰기 허용 대조군에서는 각각 1회였다. 참가자 판단과 재현 결과 모두 [평가 기준](bound-p2-contract.ko.md#공개-설명만으로-탐색)과 처음부터 일치했다.

### P2 05 원자료 검산과 채택 근거

5개 JSONL에서 서로 다른 프로세스와 실행별 순번 0~109를 확인하고 앞 10개씩을 제외했다. 각 표본의 확정본 1에서 Ada·Bo와 정책 판본 0·1의 네 조합을 따로 셌다. 매 조합의 첫 조회에만 공개 값을 구성했다. **실행별 초과 0·0·0·0·0건, K=0**이다. 본측정 500개에서 조합별 500회씩 총 2,000회 구성했고 조회·권한 검사는 각각 8,000회였다. HUD 모델 4,000개, CLI JSON과 MCP 응답 각 2,000개, MCP 내부의 텍스트 본문 2,000개가 남았다.

실행별 100개 중 자신보다 작은 값이 95개 미만이고 자신 이하가 95개 이상인 시간을 찾았다. [저장된 집계](../../measurements/interface-intent/bound/p2-04a/summary.json)를 읽기 전에 구한 p95는 순서대로 **5,462,496,167 · 7,752,404,958 · 8,652,707,125 · 3,761,801,375 · 4,913,851,167 ns**였다. 중앙값 **5,462,496,167 ns ≤ 고정 U 8,652,707,125 ns**이고 범위는 4,890,905,750 ns다. 시간은 자식 프로세스 시작과 재인증이 포함된 16회 조회 묶음 전체에 해당한다.

기능과 권한 검사를 보존하면서 두 수치 조건을 모두 충족했다. 04B의 채택본은 04A와 같다. 새 시간 측정, 04B 별도 자료, 개선률 산출은 없었다.

<details>
<summary>측정 도구를 가져오지 않는 독립 검산 명령</summary>

```sh
python3 -B - <<'PY'
from collections import Counter
from hashlib import sha256
from itertools import product
from pathlib import Path
from statistics import median
import json
root = Path('docs/measurements/interface-intent/bound/p2-04a')
route = list(product((0, 1), ('hud', 'cli', 'mcp', 'hud'), ('Ada', 'Bo')))
assert json.loads((root / 'context.json').read_text())['plan']['commit'] == 1
pids, p95, excess, builds = set(), [], [], Counter()
for run in range(1, 6):
    head, *rows = map(json.loads, (root / f'run-{run}.jsonl').read_text().splitlines())
    assert head['run'] == run and head['pid'] > 0 and head['pid'] not in pids
    pids.add(head['pid'])
    assert [r['index'] for r in rows] == list(range(110))
    times, k = [], 0
    for r in rows[10:]:
        events = r['trace']
        assert [(e['revision'], e['medium'], e['subject']) for e in events] == route
        scopes = Counter()
        for e in events:
            key = f"{e['subject']}/{e['revision']}"
            assert e['builds'] == int(key not in scopes)
            scopes[key] += e['builds']
        assert len(scopes) == 4 and scopes == r['buildsByScope']
        builds.update(scopes)
        k += sum(max(n - 1, 0) for n in scopes.values())
        assert r['stats'] == dict(checks=16, reads=16, builds=4, submissions=0, confirmations=0,
                                  delivered=dict(hud=8, cli=4, mcp=4))
        assert r['outputs'] == dict(hudModels=8, cliJson=4, mcpJsonRpc=4, mcpContent=4)
        times.append(r['readsNs'])
    rank, = [x for x in set(times) if sum(t < x for t in times) < 95 <= sum(t <= x for t in times)]
    p95.append(rank)
    excess.append(k)
U = 8652707125
assert sum(excess) == 0 and median(p95) <= U == max(p95)
raw = (root / 'summary.json').read_bytes()
assert sha256(raw).hexdigest() == '8f973fa44122f239a40e5d5b916730bd21b2077231c076b105bd9e2751c8dc6d'
s = json.loads(raw)
assert all(sha256((root / f).read_bytes()).hexdigest() == h for f,h in s['hashes'].items())
assert (s['K'], s['excess'], s['byScope'], s['upperNs']) == (sum(excess), excess, builds, U)
assert s['readsNs'] == dict(p95=p95, median=median(p95), min=min(p95), max=max(p95),
                            range=max(p95)-min(p95))
print(builds, excess, p95, median(p95), U)
PY
```

</details>

### P2 05 원문 시나리오별 범위

[첫 회차의 B01~B14 근거](#원문-시나리오별-확인-범위)에 이번 결과를 더했다. 확인은 아래 사례의 범위에 한정한다.

| [원문](proposal.ko.md) | 이번까지의 근거 | 남은 범위 |
| --- | --- | --- |
| B01 | 정찰병의 같은 체력과 기준을 HUD·CLI·로컬 MCP에서 확인 | P5-A의 월드 표시 |
| B02 | 버튼·패드·키·구조화 입력이 같은 행동을 가리키며 중복 입력은 한 번만 소비. UI·AI·직접 호출의 결과도 일치 | 첫 회차와 P2의 해당 사례 확인 |
| B03·B04 | 물약과 마법의 예측과 비용 한도를 검증했다. 물약 실행은 성공해도 기한 시점에 미달하는 B04를 재현 | P4-A·B에서 두 계획을 각각 선택·실행하고 합성 목표 비교 |
| B05·B06·B07 | 이전 승인 거절과 단일 승인 경합을 재검증했다. P2-B에서 주체 변경 후 늦은 응답과 권한 없는 쓰기를 차단 | P3의 실제 편집기·위임 범위와 두 계획의 충돌·공유 예산 |
| B08·B12 | 첫 회차의 격리 예측·복원과 외부 발행 0건을 재확인 | P4-C·D에서 복수 월드별 효과 격리와 적용 직전 재검증 |
| B09·B10 | 화면 없는 실행, Intent를 끈 UI·직접 호출과 저장 대조군 일치. Saltwake의 은화 98→56→56 | 이후 회차에도 같은 대조군 유지 |
| B11 | 이번 검증에서는 사용자 위젯을 교체하지 않았다. | P5-B의 공개 의존성 및 교체 전후 대조 |
| B13 | 늦은 확인을 원래 승인 판본에 정산하고 다른 접속에서 중복 지출하지 않았다. | P3-D·P4-D에서 복원과 재계획 중 결과 귀속 |
| B14 | 소스 없는 참가자가 물약·구매·대기 요청을 공개 설명으로 찾아 원요청을 조회했다. | 두 읽기 전용 접속에서 확인. 일반적인 자율 계획 선택은 P4 범위 |

### P2 05 재현 명령과 결과

워크트리 루트에서 실행했다. 로컬 로그는 `artifacts/interface-intent/p2-05/`에 있다. 아래 시험 묶음에는 같은 시험이 포함돼 있으므로 합산하지 않는다.

| 명령 또는 실행 블록 | 종료 코드 | 결과 |
| --- | ---: | --- |
| `npm run build:core`, `npm --prefix packages/cli run build`, `npm run check`, `npm --prefix packages/cli run check` | 0 | 코어·CLI 빌드와 타입 검사 통과. 가이드 `presentation/game-ui`·`gameplay/network`, 공개 모듈 `composition`·`interface`, `createInterfaceHost`·`createInterfaceEvents`의 설명과 실제 예제를 대조 |
| `npm run --silent sample:interface:live`, `node --import tsx examples/interface-intent/discover.ts` | 0 | 인계 전후 같은 참조. 새 참가자 15회 호출 후 `quit`. 저장한 JSONL은 원출력과 바이트 단위로 일치 |
| `npm run test:interface` | 0 | 114건 통과. 구매·회복 교차 시험 4건과 05 탐색 재현 1건을 추가 |
| `node --import tsx --test tests/interface-discovery.test.ts tests/interface-p2-*-crosscheck.test.ts tests/interface-transport.test.ts` | 0 | 탐색·구매·회복과 실제 전송 대조 13건 통과 |
| `node scripts/interface-bound/verify.mjs p2-04a`, 위 독립 검산, `node --test tests/interface-*.test.mjs` | 0 | 04A 집계와 바이트 단위로 일치. 18건 통과. [첫 회차](#첫-구현-05-교차-검증)의 회복·구매 초과 평가도 각각 4,000→0으로 재확인 |
| [P2 03의 CLI·시나리오 Intent v1·Network v1 등 회귀](#p2-03-재현과-회귀) | 0 | 140건 통과 |
| `node scripts/interface-bound/verify-examples.mjs`, `node --import tsx examples/interface-intent/direct.ts`, `node --import tsx examples/interface-intent/headless.ts` | 0 | 독립·통합 실행 일치. 직접 호출과 화면 없는 실행이 각각 `artifacts/ii/before-build.json`, `artifacts/ii/sample.json`과 일치 |
| [회복](bound-README.md#회복-실험)·[건설 주문](bound-README.md#건설-주문-실험), [검증 사례](verification.ko.md#실행-방법), [01 실험](analysis.ko.md#재현-방법) | 0 | 회복 9개 조합과 Saltwake, 판정 모형 3개와 분석 실험 10개 통과 |
| [첫 회차 11개 파일](bound-development.ko.md#검증과-인계), [01의 33개 파일](analysis.ko.md#재현-방법)에 각각 `--test-concurrency=3` 적용, `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 각각 54건, 193건 통과. DSL·JSON·에디터·CLI·로컬 MCP 일치 |
| `node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts` | 1 → 0 | 첫 실행에서 로컬 포트 열기가 `listen EPERM 127.0.0.1`로 거부돼 6건 실패. 로컬 통신을 허용하고 같은 명령을 재실행해 2,197건 통과. 실패·취소·건너뜀 0건 |
| `npm run --silent check:public-api` | 1 | 기존 공개 API 미분류 50건. `cmp artifacts/interface-intent/p2-04b/public-api.log artifacts/interface-intent/p2-05/public-api.log` 종료 0. 추가 진단 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `node_modules/.bin/prettier --check tests/interface-discovery.test.ts tests/interface-p2-*crosscheck.test.ts`, `git diff --check` | 0 | 문서와 입문 예제 5건 통과. 변경한 시험의 서식과 공백 검사 통과 |

### P3 01 Ultra로 인계

**다음 블록은 [P3 01 Ultra](bound-prompt.ko.md#p3-01-ultra)다.** [P3-A~D](bound-development.ko.md#p3-공동-편집과-위임)에 따라 패널 위치와 주문 수량을 각각 수정해 이전 승인의 유효성을 대조한다. 한도 8에서 각각 6을 요청하는 두 계획, 접수 전후 취소, 저장·재접속 때의 기한·예약·사용액과 결과 귀속을 추적한다. 같은 주문을 읽을 권한과 정산할 권한이 다른 이번 사례를 대조군으로 둔다. 최소 재현 기록과 복구 공백을 확인하면 01을 마친다.

P3 구현과 후속 피처의 세 HUD 연결은 이번 범위에 포함되지 않는다. 실제 브라우저·GPU, 스피커·스크린 리더, 원격 MCP와 외부 지급은 시험하지 않았다. 접근성은 HUD 노드와 출력 요청까지 대조했다.

## P3 01 Ultra 공동 편집과 위임 분석

**2026-12-26 · 01 분석 통과.** [P3-A~D의 현행 동작과 최초 차이](bound-p3-analysis.ko.md)를 여덟 실험으로 재현했다. [P2 05 인계](#p3-01-ultra로-인계)의 조회·정산 권한 대조도 유지했다. 네 제품 인수 시험의 통합 동작은 미완료다. 이번 변경은 분석과 인계 문서에 한정한다.

**기준과 입력** — P2 05와 같은 `.worktrees/interface-intent-03`, 분리된 HEAD `f3e3d7e71e354b9e21886299a1b62039142dd49e`다. 시작 시 미커밋 113개 경로가 직전 종료 목록과 일치했고 P2 05에서 기록한 10개 경로의 해시를 확인했다. Darwin 25.2.0 arm64, Node.js 24.18.0에서 기존 코어와 CLI 빌드를 사용했다. 게임 입력은 고정했고 시드는 없다. 실험마다 편집기·상점·정찰병 또는 메모리 저장소를 새로 열었다.

| ID | 기대한 동작 | 실측과 최초 차이 | 01 판정 |
| --- | --- | --- | --- |
| [P3-A](p3-editing.ko.md) | 화면 이동과 의미 수정을 구분하고 새 판본에 이전 승인으로 쓰지 않는다. | 패널 이동 8회에 게임 판본 0, 설치 0회였다. 해안·한도 10,000→8,000 수정은 4판을 반환하지만 도우미는 읽을 수 없다. 별도 구매에서 2→1개 수정본을 전달하지 않으면 2개 공급·8코인 지출, 소유자에게 반영하면 0개·0코인이다. | 재현 통과. 편집과 실행 간 판본 공유 미지원 |
| [P3-B](p3-delegation.ko.md) | 허용한 수단만 바꿀 수 있고 제안·선행 단계의 누락으로 실행 권한을 얻지 못한다. | 고정 승인은 계획 판본만 바꿔도 충돌한다. 읽기 전용의 제안 요청은 `schema.invalid`다. 소유자가 선행 조건을 검사하지 않으면 물약 1병이 적용되고, 검사하면 누락 또는 접수 뒤 철회 모두 소비 0병이다. | 재현 통과. 범위 위임과 제안 전용 호출 미지원 |
| [P3-C](p3-budget.ko.md) | 한도 8에 6씩 두 요청이 들어오면 하나만 접수된다. 중단 시점에 따라 예약과 접수 횟수를 보존한다. | 단일 승인에서 둘째 요청은 충돌한다. 승인 두 개를 같은 상점에 연결하니 양쪽 순서 모두 둘째 접수 때 예약 12, 최종 사용 12였다. 상대 원장도 검사하는 대조군은 6이었다. 접수 전·후 취소는 횟수 0·1, 모두 사용 0이었다. | 재현 통과. 승인 간 자동 합산 미지원 |
| [P3-D](p3-recovery.ko.md) | 이전 쓰기를 막고 승인·기한·비용과 실제 결과를 복구한다. | 접수 전후 방 저장 내용이 같았다. 구매 확정 후 원장 미정산과 정산 완료도 같은 내용이었다. 방을 다시 열면 옛 쓰기는 `network.epoch`로 거절되고 새 승인 호스트에는 접수·예약·사용이 0으로 표시된다. | 재현 통과. 방 단독으로 위임 내역 복원 불가 |

**기존 인계 대조군.** [변경 직전 취소와 늦은 확인](p3-budget.ko.md#원요청을-넘기던-중-취소)을 구분했다. 같은 실행의 재접속은 승인 기한을 연장하지 않았다. 899,999µs에 허용된 쓰기는 900,000µs에 거절됐다. 이미 확정된 구매의 응답을 잃은 경우에는 취소가 거절되고 예약 8이 남았다. 의도와 계획을 바꾸고 1,100,000µs에 조회해도 Ada는 정산할 수 없었다. 도우미가 두 번 확인했지만 원래 3판에만 8코인이 한 번 정산됐다.

### P3 01 재현과 회귀

워크트리 루트에서 실행했다. 로컬 로그는 `artifacts/interface-intent/p3-01/`에 있다. 아래 묶음에는 중복 시험이 있다.

| 실행 | 종료 코드 | 결과 |
| --- | ---: | --- |
| 기존 CLI의 `get guide`, `describe guide`, `get api`, `describe api` | 0 | `language/intent`·`gameplay/network`·`gameplay/persistence`를 조회했다. `composition`·`interface`·`network`·`intent`·`persistence`의 승인·수정·원자적 변경·저장 관련 함수와 실제 예제를 대조했다. |
| [여덟 블록 실행](bound-p3-analysis.ko.md#재현-방법) | 0 | 편집 2개, 위임 2개, 예산·취소·인계 3개, 복구 1개. 각 블록을 독립 실행하고 재실행한 출력도 일치했다. |
| [편집기](p3-editing.ko.md#실행-명령)·[승인과 정찰병](p3-delegation.ko.md#단계-이름과-선행-근거)·[저장형 방](p3-recovery.ko.md#재현-명령) 대조 | 0 | 각각 26건·27건·24건 통과 |
| `npm run --silent sample:interface:live`, `node scripts/interface-bound/verify-examples.mjs`, `node --import tsx tests/multi-world-interfaces.mjs` | 0 | 같은 참조의 결과 미확정→적용. 직접 호출과 화면 없는 예제, 보존한 대조군과 다중 월드의 다섯 경로 일치 |
| `npm run test:interface`, `node --test tests/interface-*.test.mjs`, 아래 관련 회귀 | 0 | 각각 114건·18건·111건 통과. 실패·취소·건너뜀 0건. 04 재측정 없음 |
| `npm run check`, `npm --prefix packages/cli run check` | 0 | 코어와 CLI 타입 검사 통과 |
| `npm run --silent check:public-api` | 1 | 기존 미분류 50건. `cmp artifacts/interface-intent/p2-05/public-api.log artifacts/interface-intent/p3-01/global.log` 종료 0. 신규 진단 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`, `git diff --check` | 1 → 0, 0 | 색인 연결 전 새 문서 5개가 누락됐다. 연결 후 문서와 입문 예제 5건 통과. 공백 오류 없음 |

```sh
node --import tsx --test --test-concurrency=3 \
  tests/composition-intent.test.ts tests/composition-network*.test.ts \
  tests/composition-persistence.test.ts tests/composition-room-review.test.ts \
  tests/composition-declaration-boundaries.test.ts tests/ui-flow.test.tsx \
  packages/editor/tests/commands.test.ts packages/editor/tests/composer.test.ts \
  packages/editor/tests/live-world.test.ts packages/cli/tests/intent*.test.ts \
  packages/cli/tests/action-discovery.test.ts packages/cli/tests/service.test.ts
```

### P3 02 Max로 인계

**다음 블록은 [P3 02 Max](bound-prompt.ko.md#p3-02-max)다.** [분석에서 남긴 네 질문](bound-p3-analysis.ko.md#p3-02-max로-인계)에 고정 계획 승인과 범위 위임을 대조한다. 판본을 반영하는 시점, 허용한 수단·효과·대상·비용, 공동 예산과 취소 순서, 미확정 예약과 늦은 결과의 귀속을 사례별로 확정하면 02를 마친다.

**미실행 범위** — 브라우저에서의 공동 편집, 실제 프로세스 종료와 디스크 장애, 다중 프로세스의 동시 접수, 외부 지급, 저장소 전체 시험은 실행하지 않았다. 패널 이동 실험에서 센 값은 월드 설치 횟수다. P3 04A의 계획 재생성 횟수는 제품 구현 뒤 측정한다.
