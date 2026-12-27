# Interface & Intent 검증 기록

[완료 조건](development.ko.md#p0-관측과-직접-행동) · [03 Ultra 통합 구현](prompt.ko.md#03-ultra-통합-구현) · [회복 예제](../../../examples/interface-intent/scout.ts) · [구매 예제](../../../examples/interface-intent/shop.ts) · [공개 모듈](../../../packages/engine/src/interface/index.ts)

**[워크트리 통합과 검증](integration.ko.md)** · [연결별 구현의 기존 기록](bound-progress.ko.md) · [전체 설계 확인표](development.ko.md#전체-설계-확인표)

**[05 Ultra 완료](#05-ultra-통합-결과)** · [29개 조건 대조](integrated-05.ko.md#29개-조건-대조) · [B01~B14](integrated-05.ko.md#원문-시나리오별-검증-범위) · [04 Persistent 결과](#04-persistent-통합-결과)

**[P3 03 구현 통과](#p3-03-구현-결과)** · [검증 명령](#p3-03-실행-기록) · [계획 재생성 횟수](../../measurements/interface-intent/p3-03/panels.json) · [프로세스 간 복구](../../measurements/interface-intent/p3-03/restart.json) · [통합 후 측정할 패널 입력](#p3-04a-인계)

**[P3 02 설계 통과](#p3-02-설계-결과)** · [승인과 재계획](p3-contract.ko.md) · [경합과 복원](p3-settlement.ko.md) · [검산](p3-cases.ko.md) · [03에 넘긴 시험](#p3-03-ultra-인계)

**[P3 01 분석 통과](#p3-01-분석-결과)** · [공동 편집과 위임](p3-analysis.ko.md) · [P3-A~D 재현](p3-analysis.ko.md#재현-방법) · [02에 넘긴 반례](#p3-02-max-인계)

**[P2 05 교차 검증 통과](#p2-05-교차-검증-결과)** · [실제 도구 탐색](#p2-d-실제-탐색과-재생) · [성능 검산](#p2-성능-원자료와-종료-판정) · [B01~B14](#p2-완료-시점의-시나리오별-검증-범위) · [P3 분석 출발 자료](#p3-01-ultra-인계)

**[P2 04B 변경 없이 완료](#p2-04b-재검증-결과)** · [P2-A~D와 기존 회귀](#p2-04b-기능과-회귀) · [종료 판정](#p2-04b-종료-판정)

**[P2 04A 기준 측정 완료](#p2-04a-기준-측정-결과)** · [원자료 검산](#p2-04a-실행과-재개) · [04B 판정 기준](development.ko.md#p2-04b-판정-기준)

**[P2 03 구현 통과](#p2-03-구현-결과)** · [에이전트의 판단](#공개-도구-시험에서-내린-판단) · [반복 조회 입력과 구성 횟수](#p2-04a-인계)

**[P2 02 설계 통과](#p2-02-설계-결과)** · [관측과 인계](p2-contract.ko.md) · [매체별 기대 출력](p2-outputs.ko.md) · [P2-A~D 완료 조건](development.ko.md#p2-표현과-도구)

[P2 01 분석 통과](#p2-01-분석-결과) · [P2-A~D의 현황과 누락](p2-analysis.ko.md)

**[첫 회차 05 교차 검증 통과](#05-교차-검증-결과)** · [13개 조건](#13개-조건의-독립-대조) · [04A·04B 검산](#성능-원자료-독립-검산) · [B01~B14](#원문-시나리오별-검증-범위)

## 2026-12-26 · P0·P1 · 03 Ultra

물약을 한 병 사용한 정찰병은 체력 50에서 80에 도달했다. 1초 뒤에는 70이므로 **도달은 달성, 종료 시점은 미달**이다. 상점에서 UI로 승인한 주문은 도우미가 이어받았다. 20ms에 아직 보유량이 0으로 보여도 원래 주문을 확인해 **구매 1회, 지출 8코인**으로 끝났다. 50ms에는 보유량 2가 복제됐다.

기준은 `708aa0f936d4`다. 새 워크트리의 `feat/interface-intent`에서 작업했다. 기존 작업 트리에서 이 피처의 제안서·분석·계획과 해당 목차·결정 이력만 가져왔다. 원문은 변경하지 않았다. 제품과 실행 예제의 검증 대상은 `cf424fbb`까지다. Node.js 22.16.0으로 도입 전 코어를 빌드했고 최종 검증에는 Node.js 24.18.0을 사용했다. 입력은 고정값이며 난수와 벽시계를 사용하지 않는다.

### 실행 방법

저장소 루트에서 실행한다. 첫 명령은 코어와 API 목록까지 생성한다. 예제는 화면이나 외부 서비스 없이 동작한다.

```sh
npm run build
npm run check:public-api
npm run test:interface
node --import tsx examples/interface-intent/direct.ts
npm run sample:interface
npm run sample:interface -- probe
npm test
```

[직접 호출](../../../examples/interface-intent/direct.ts)은 기존 도메인과 Network v1만 읽는다. 기본 예제의 JSON에서 회복의 `command`, `plan.spent`, `delivery`, `evidence`, `reach`, `at`을 각각 확인할 수 있다. 구매는 `initial` 안에 승인 기록, 원래 요청·영수증, 효과, 전달 상태와 판정 근거가 있다. `delayed`와 `fresh`는 복제본에서 읽은 표본이다. 이 출력은 **호스트 검증용**이다. 실제 사용자는 현재 권한으로 허용한 값만 받아야 한다.

### 검증 결과

아래 각 명령의 최종 종료 코드는 0이다. 시험 집합은 서로 겹친다. 전체 시험에는 신규 시험도 포함된다.

| 검사 | 결과 |
| --- | --- |
| `npm run build`와 `npm run check` | 타입 검사, 코어와 API 목록 생성 통과 |
| `npm run check:public-api` | 94개 공개 진입점 일치. 별도로 빌드된 `everlight-engine/interface`의 값 7개와 판정 호출 확인 |
| `npm run test:interface` | 신규 5개 파일 42건 통과 |
| [계획의 11개 파일 명령](development.ko.md#검증과-인계) | 구현 전 54건, 구현 후 54건 통과 |
| `npm test` | 2,014건 통과. 실패·취소·건너뜀 0건 |
| [01 분석 회귀 목록](analysis.ko.md#재현-방법) 중 이 브랜치의 31개 파일 | `node --import tsx --test --test-concurrency=3` 뒤에 해당 경로를 전달해 161건 통과 |
| `npm --prefix packages/cli run build` 후 `node --import tsx tests/multi-world-interfaces.mjs` | 기존 DSL·JSON·에디터·CLI·로컬 MCP에서 계획, 요청, 판본과 관측 일치 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts` | 문서 링크·목차와 입문 가이드 5건 통과 |
| `node_modules/.bin/prettier --check packages/engine/src/interface/*.ts examples/interface-intent/*.ts tests/interface-*.test.ts` | 변경한 TypeScript 파일 형식 통과 |

**처음 발견한 차이와 조치.** 초기 전체 실행에서 7건이 실패했다. 외부 작업 트리만 가진 자료로 연결되던 링크 18개를 당시 경로 표기로 바꿨다. 기존 모듈에 추가한 전역 경로 매핑 때문에 입문 예제에서 소스와 빌드의 타입이 달라져 새 공개 모듈의 매핑만 유지했다. Node.js 22.16.0에서 기존 TypeScript 워커 관련 5건이 실패해 24.18.0에서 전체를 다시 확인했다. 워커와 기존 시험 코드는 변경하지 않았다.

**범위.** 01 분석 당시의 미커밋 Execution 코드와 `tests/execution-clock.test.ts`, `tests/multi-world-execution.test.ts`는 기준 커밋에 없다. 따라서 별도 W2 실험과 이 두 파일은 이번 브랜치의 통과 건수에서 제외했다. P1-D에서는 실제 도메인 저장본과 순서가 있는 대기 입력을 사용했다. 기존 CLI·MCP 검사는 호환성 확인이며 P2의 신규 도구 연동은 남아 있다.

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

빌드 전에 기록한 기준 커밋에서 코어를 컴파일해 `artifacts/ii/before-core`에 따로 보관했다. [기존 회복 대조군](README.md#회복-실험)과 [구매 대조군](verification.ko.md#실행-방법)을 먼저 확인했다. 새 예제와 같은 입력을 비교하려고 [회복 도메인](../../../examples/interface-intent/scout-domain.ts)과 [상점 도메인](../../../examples/interface-intent/shop-network.ts)을 선택 기능 없이 두 코어에 연결했다. 명령 결과, 출력 순서, 상태와 복제 표본을 포함한 JSON이 기준 코어, 새 코어, 현재 소스에서 바이트 단위로 일치했다.

- 입력 순서는 회복 `(40,100,1)`, `(50,100,1)`, `(50,120,1)`, `(50,100,0)`과 구매 `buy(2)`다. 회복 인자는 현재 체력·최대 체력·물약 수다.
- 결과 파일의 SHA-256은 `be0db84fd4a2e70fa3237ef44e6054494093e7e2fd0a88631da4e28b63ca65aa`다. 개행을 포함한다.
- 아래 명령은 기준 커밋의 엔진 소스만 임시 경로에 풀어 원래 워크트리를 전환하지 않고 재현한다. 현재 빌드가 있어야 한다.

```sh
set -eu
mkdir -p artifacts
tmp=$(mktemp -d artifacts/interface-check.XXXXXX)
git archive 708aa0f936d4 packages/engine/src tsconfig.json tsconfig.core.json package.json | tar -x -C "$tmp"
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

### 04A로 인계할 입력

[04A 프롬프트](prompt.ko.md#첫-구현-04a-persistent)에 인계한 `npm run sample:interface -- probe`는 [계측 코드](../../../examples/interface-intent/headless.ts)로 회복과 구매를 각각 한 번 준비한 뒤 동일한 소유자 판정을 8번씩 다시 읽는다. 각 입력의 관측값과 판정, 명령 수, 기록 수가 바뀌면 실패한다. 03에서는 시간 측정 없이 계수만 확인했다.

| 단일 표본 | 확정 순번 | 확정 직후 평가 | 8회 조회 후 누적 평가 | 초과 | 보관한 관측 기록 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 회복 | 1 | 1 | 9 | 8 | 2 |
| 구매 | 1 | 1 | 9 | 8 | 2 |

`stats().commitEvaluations`는 가장 최근에 평가한 확정본에서 소유자 조건식을 실행한 횟수다. 04A에서는 표본마다 초기화하고 마지막 확정본의 `max(0, afterReads - 1)`만 합산한다. 승인 직전의 이전 확정본 검사, 접근 권한 검사, 복제 지연과 표시 비용을 구별한다. 표의 초과 8건은 단일 표본에서 계수가 동작함을 확인한 값이다.

## 04A 기준 측정 결과

**2026-12-26 · Persistent · 완료.** 회복과 구매를 각각 500회 측정했다. 소유자는 매번 확정 직후 한 번, 이어진 조회마다 한 번씩 같은 조건을 평가했다. 각 표본의 필수 평가 1회를 빼면 **초과 평가 K는 회복 4,000건과 구매 4,000건, 합계 8,000건**이다. 정해진 한 세트에서 측정 오류·표본 누락·동작 불일치는 없었다. 엔진과 예제는 03 통과본 그대로이며 최적화와 05 교차 검증은 실행하지 않았다.

[환경·빌드·대조 출력](../../measurements/interface-intent/04a/context.json) · [10개 실행 원자료](../../measurements/interface-intent/04a/) · [집계와 파일별 SHA-256](../../measurements/interface-intent/04a/summary.json) · [표본 코드](../../../scripts/interface-intent/sample.mjs) · [집계 코드](../../../scripts/interface-intent/protocol.mjs)

| 입력 | 실행 순서대로 본 p95 다섯 값 (µs) | 중앙값 (µs) | 최소 (µs) | 최대 U (µs) | 범위 (µs) |
| --- | --- | ---: | ---: | ---: | ---: |
| P1-B 회복 | 136.000, 127.417, 147.042, 140.792, 137.292 | 137.292 | 127.417 | **147.042** | 19.625 |
| P1-E 구매 | 264.250, 245.375, 226.667, 233.875, 325.959 | 245.375 | 226.667 | **325.959** | 99.292 |

04B는 **승인된 행동 실행부터 여덟 번째 조회 응답까지**의 시간인 `ownerNs`로 판정한다. 100표본 중 오름차순 95번째를 실행마다 구했다. 다섯 값 중 세 번째로 작은 값이 중앙값이고 최댓값이 U다. 계산에는 반올림하지 않은 정수 ns를 사용한다. 구매의 상한은 중앙값보다 80.584µs 높다. 상한 통과만으로 빨라졌다고 판단하지 않는다.

### 입력과 관측 경계

- **회복**은 정찰병 `probe`에서 Ada가 승인한 물약을 Helper가 `heal-1`로 접수한다. `commit`으로 체력 50/100이 80/100이 되고 물약 1병을 쓴다. 마나는 1 그대로다. 출력은 `consumed(0) → healed(80)` 순서이고 확정 순번 1에서 `port.observe()`를 8회 호출한다.
- **구매**는 상점 `Shop`에서 Ada의 UI 승인 후 helper가 `R1`을 접수한다. `execute`로 물품 2개를 사면 재고 8→6, 잔액 20→12, 보유량 0→2다. `order.report()` 8회 모두 원래 영수증, 요청 1건, 지출 8코인, 출력 1회, 전달 성공과 목표·주문·비용 달성을 반환했다. 이후 20ms에 보유/잔액 0/12를 읽고 원주문을 확인해 `applied`를 받았다. 50ms에는 2/12였고 추가 주문·지출은 없었다.
- **보관량**은 두 입력 모두 초기와 확정 직후의 판정 근거 2개, 승인 원장에 요청 1개다. 8회 조회 전후에 증가하지 않았다. [포트](../../../packages/engine/src/interface/ports.ts)가 중복 방지용으로 보관한 입력은 회복 0개, 구매 1개다. 회복은 도메인 명령을 직접 집행하고 구매는 `invoke`를 거친다. 두 직접 호출 대조군은 Interface 관측 기록을 만들지 않는다. 복제 확인에는 원요청 한 건을 사용한다. Network v1의 내부 보관량과 20ms의 두 값이 같은 확정본에서 왔는지는 이 예제의 공개 경로에서 **확인 불가**다. 실제 보유량 표본 시각은 0ms였다.
- **계수**는 Ada의 같은 권한·목표·확정본에서 `onCommit=1`, `afterReads=9`였다. 두 입력 모두 매 실행에서 `100 × (9 − 1) = 800`건을 더했다. 이전 확정본의 승인 재검사, 접근 권한 검사, 직접 호출과 복제본 확인은 K에서 제외했다. 조건 평가를 생략하거나 권한이 다른 결과를 재사용하면 기능 실패다.

### 실행 비용 대조

아래 값은 각 구간 자체의 p95 다섯 개를 집계한 결과다. 구간별 p95를 더해 전체 p95를 만들지 않는다. 단위는 µs이고 괄호는 최소~최대다.

| 구간 | 회복 중앙값 (최소~최대) | 구매 중앙값 (최소~최대) |
| --- | ---: | ---: |
| 도입 전 직접 호출 | 29.583 (26.417~34.917) | 58.875 (52.459~64.333) |
| 현재 빌드에서 기능을 끈 직접 호출 | 28.667 (26.375~43.750) | 60.125 (50.375~68.083) |
| 소유자 행동 실행과 확정 | 47.750 (44.542~56.083) | 121.875 (107.667~153.083) |
| 확정 직후 8회 조회 | 91.000 (86.166~111.917) | 136.375 (127.959~166.166) |
| 복제본 20ms 조회 → 원주문 확인 → 50ms 조회 | 해당 없음 | 121.125 (94.292~136.000) |
| 위 구간 중 원주문 확인만 | 해당 없음 | 23.000 (19.000~30.917) |
| 소유자 초기화·제안·승인·접수 | 408.417 (382.292~465.166) | 312.875 (291.916~436.750) |

직접 호출은 도입 전 빌드와 현재 빌드에서 같은 어댑터의 물약 사용 또는 `buy(2)`부터 명령 결과 수신까지만 쟀다. 표본마다 먼저 실행할 빌드를 바꿨다. 두 입력 모두 다섯 실행에서 전후 차이의 부호가 바뀌었다. 이 자료로 기능 미사용 시 1% 목표나 엔진 전체의 성능을 확정할 수 없다. 복제본 시간은 수동 게임 시계를 진행하는 로컬 처리 시간이다. 실제 망 지연이나 50ms의 대기를 측정하지 않았다.

### 재현과 검산

기존 `feat/interface-intent` 워크트리에서 03의 `252df872`와 같은 제품 소스, 측정 도구 `eb16a8ee`로 실행했다. 시작 당시 미커밋 변경은 없었다. Apple M1 Max 10코어, 32GiB, macOS 26.2 arm64, Node.js 24.18.0, tsx 4.23.15, TypeScript 7.0.2를 사용했다. 난수가 없어 시드는 없다. 게임의 두 행동은 모두 0µs에서 확정한다. 원자료와 검산 시험은 `f2c71dbf`, 04B 판정 도구와 합성 시험은 `b2e0d047`에 기록했다.

1. [준비 도구](../../../scripts/interface-intent/prepare.mjs)가 `git archive`와 `tsc -p tsconfig.core.json`으로 도입 전 `708aa0f936d4`와 측정 시점 코어를 별도 경로에 빌드했다. 각각 1.991초, 2.898초가 걸렸다. 빌드와 대조를 포함한 준비는 6.882초였다. 두 코어의 JavaScript 해시는 각 03 보관본과 일치했고, 두 빌드와 소스의 직접 호출 JSON도 03과 일치했다.
2. [실행 도구](../../../scripts/interface-intent/measure.mjs)는 `node --import tsx`로 회복 1 → 구매 1 → … → 회복 5 → 구매 5 순서로 새 프로세스 10개를 한 번에 하나씩 실행했다. 각 JSONL의 첫 줄은 입력·회차·PID·모듈 준비 시간이다. 나머지 줄의 열 순서는 `context.json`의 `protocol.columns`이며 구매는 `purchaseOnly`를 뒤에 붙인다. 표본 0~9는 예열, 10~109는 본측정이다.
3. 매번 새 실행에서 시작해 승인과 접수까지 준비했다. 단조 시계 `process.hrtime.bigint()`로 잰 `ownerNs`에는 행동과 조회 사이의 통계 조회 1회가 포함된다. 마지막 통계 조회, 결과 비교, 복제 확인, 두 직접 호출, 해제 및 파일 기록은 구간 밖이다. 도입 전·후의 직접 호출 초기화 시간도 별도 열에 저장했다.

아래는 **이미 실행한** 기준 명령이다. 04A는 재실행하지 않는다. 결과 폴더를 만들면 그 세트가 소진되며 중단된 세트도 덮어쓸 수 없다.

```sh
node scripts/interface-intent/prepare.mjs
node scripts/interface-intent/measure.mjs 04a
```

기준을 확인할 때는 아래 명령으로 저장한 원자료만 검산한다. 10개 실행의 해시, 모든 표본의 순서·계수, 시간 분포와 U를 대조한다. 별도 계산에서도 100개 중 여섯 번째로 큰 값과 p95가 모두 일치했다.

```sh
node scripts/interface-intent/measure.mjs verify
node --test tests/interface-measurement.test.mjs tests/interface-decision.test.mjs
node scripts/interface-intent/decision.mjs
```

### 04A 검증과 인계

아래 검사의 종료 코드는 모두 0이다. 겹치는 시험 집합이 있으므로 건수를 합산하지 않는다.

| 명령 | 기대와 실제 결과 |
| --- | --- |
| `npm run test:interface` | 42건 통과. [13개 조건의 기대와 실제 결과](#13개-완료-조건)가 모두 03과 일치했다. P1-C의 108가지 판정, P1-G의 48가지 위임 순서, 관전자·회수·응답 유실 대조를 포함한다. |
| [기존 회귀 11개 파일](development.ko.md#검증과-인계) | 54건 통과. 기존 관측·Intent v1·네트워크·UI·도구 경로에 차이 없음 |
| 위 준비·측정·검산 명령 | 양쪽 빌드, 직접 호출과 예제 대조 통과. PID 10개, 예열 100개와 본측정 1,000개, 본측정 조회 8,000회. 원자료를 다시 집계한 JSON과 저장한 집계가 바이트 단위로 일치했다. |
| [측정 시험](../../../tests/interface-measurement.test.mjs)과 [판정 시험](../../../tests/interface-decision.test.mjs) | 5건과 3건 통과. 합성 자료에서 예열 오염·누락·중복·도중 판정 변경을 검출했다. 한쪽 U를 1ns 넘기면 탈락하고, 세 번째 시도에 목표를 충족하면 완료했다. |
| `npm run check`, `npm run check:public-api` | 타입 검사와 공개 진입점 94개 통과 |
| `npm test` | 2,022건 통과. 실패·취소·건너뜀 0건 |

**04A에서 확인한 원인.** [관측 포트의 `observe`](../../../packages/engine/src/interface/ports.ts)는 필수 필드를 읽을 수 있으면 매번 `owner.condition()`을 호출했다. 구독 통지 1회와 여덟 번의 조회가 같은 경로를 거쳤다. [04B](prompt.ko.md#첫-구현-04b-persistent)에 최저 K 8,000건, 시도 0/3, 연속 미달 0/2로 인계했다.

## 04B 개선 결과

**2026-12-26 · Persistent · 첫 변경안 채택 후 종료.** 회복과 구매에서 초과 평가가 각각 **4,000건 → 0건**으로 줄었다. 본측정 1,000개에서 확정 시 한 번씩 평가하고, 이후 8,000회의 조회에서는 조건식을 다시 실행하지 않았다. [13개 조건](#13개-완료-조건)과 기존 회귀를 통과했고, 두 입력의 p95 중앙값이 모두 [04A의 상한](development.ko.md#첫-구현의-04b-판정-기준) 이하였다.

[환경·빌드와 대조 출력](../../measurements/interface-intent/04b-1/context.json) · [10개 실행 원자료](../../measurements/interface-intent/04b-1/) · [집계와 파일별 SHA-256](../../measurements/interface-intent/04b-1/summary.json) · [04A 집계](../../measurements/interface-intent/04a/summary.json)

| 입력 | 실행 순서대로 본 p95 다섯 값 (µs) | 중앙값 (µs) | 최소 (µs) | 최대 (µs) | 범위 (µs) | 고정 상한 U (µs) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| P1-B 회복 | 138.125, 124.750, 202.875, 110.584, 113.917 | **124.750** | 110.584 | 202.875 | 92.291 | 147.042 |
| P1-E 구매 | 360.375, 880.000, 214.250, 251.791, 222.833 | **251.791** | 214.250 | 880.000 | 665.750 | 325.959 |

승인한 행동의 실행부터 여덟 번째 응답까지 잰 `ownerNs`에서 실행별 p95 다섯 값의 중앙값을 구했다. 회복은 **124,750ns ≤ 147,042ns**, 구매는 **251,791ns ≤ 325,959ns**로 각각 22,292ns와 74,168ns의 여유가 있었다. 04A의 중앙값과 비교하면 회복은 9.1% 낮고 구매는 2.6% 높았다.

**실행 간 차이.** 회복 3회차, 구매 1·2회차의 p95는 개별적으로 U를 넘었다. 특히 구매 2회차에는 소유자 구간이 880.000µs였고, 도입 전 직접 호출도 292.542µs로 다섯 실행 중 가장 높았다. 모든 표본을 유지하고 사전에 정한 다섯 p95의 중앙값으로 판정했다. 구매 지연이 줄었다거나 매번 상한 이내라고 보장할 수 없다. 이 결과는 지정한 두 입력에 한정한다.

### 변경과 동작 보존

기존 `feat/interface-intent` 워크트리의 `3ec8e81e`에서 출발했다. 변경안 `30d34dbf`의 엔진 수정은 [관측 포트](../../../packages/engine/src/interface/ports.ts) 한 곳이다. 두 도메인의 규칙이나 계수기 정의, 예제, 측정 도구와 04A 원자료는 그대로 두었다.

- **평가를 재사용하는 범위.** 한 세션에서 마지막으로 일관성을 확인한 순수 조건식의 참·거짓 한 건만 보관한다. 실행·세대와 목표는 세션에 묶인다. 확정 순번·시각, 주체·정책 판본·허용 필드와 행동, 조건식 함수와 의존 값이 모두 같아야 한다. 매 조회에서 권한과 확정 정보를 앞뒤로 확인하고 허용된 필드를 다시 읽는다. 필수 값 누락·판정 실패·읽기 중 변경 때는 이전 근거를 쓰지 않는다. 세션을 닫으면 보관한 결과를 지운다.
- **계수와 보관량.** 모든 표본이 확정 순번 1, `reads=8`, `onCommit=1`, `afterReads=1`, `records=2`였다. 포트의 보관 입력은 회복 0건, 구매 1건이다. 확정본마다 `max(0, afterReads − 1)`을 더해 두 입력 모두 다섯 실행의 K가 각각 0이었다. [호출 수 대조](../../../tests/interface-ports.test.ts)에서도 두 필드를 읽는 구독 1회와 조회 8회당 실제 조건식 1회, 필드 읽기 18회, 권한 확인 18회, 확정 정보 확인 18회를 확인했다.
- **회복과 구매.** [04A와 같은 입력](#입력과-관측-경계)에서 물약 1병으로 체력 50→80, 마나 1, `consumed → healed` 순서를 유지했다. 구매는 원주문 `R1` 한 건에 8코인을 쓰고 2개를 받았다. 20ms에 보유량이 0으로 표시돼도 원주문 확인은 `applied`였다. 50ms에는 보유량 2, 잔액 12였다. 추가 주문·지출은 없었다. 두 빌드의 직접 호출과 소스 실행 결과가 기존 대조 출력과 일치했다.
- **실행 격리와 권한.** [빌드 간 대조](../../../scripts/interface-intent/compare-observations.mjs)에서 변경 전후 권한 4×4종, 변경 전후 체력 3×3종, 사건 6종을 조합했다. 같은 확정 정보, 새 확정 순번, 시각 변경, 읽기 실패, 도중 권한 회수, 도중 쓰기를 검사했다. 864가지 순서에서 각각 다섯 개씩 비교한 공개 관측 4,320개가 일치했다. 관전자에게는 재고만 허용하고, 읽기가 깨진 경우와 정상화된 다음 조회도 따로 확인했다.

### 구간별 시간

각 구간 자체의 p95 중앙값과 괄호 안의 최소~최대다. 단위는 µs다. 구간별 p95를 합산하지 않는다. 복제 확인은 수동 게임 시계에서 처리에 든 시간이다.

| 구간 | 회복 | 구매 |
| --- | ---: | ---: |
| 도입 전 직접 호출 | 31.000 (22.708~68.875) | 61.458 (50.542~292.542) |
| 변경안에서 기능을 끈 직접 호출 | 27.875 (22.667~35.375) | 62.833 (52.916~119.916) |
| 소유자 행동 실행과 확정 | 53.416 (42.416~107.375) | 115.334 (114.417~459.125) |
| 확정 직후 8회 조회 | 78.542 (68.500~84.583) | 138.041 (110.459~301.375) |
| 20ms 조회 → 원주문 확인 → 50ms 조회 | 해당 없음 | 222.458 (103.375~556.000) |
| 위 구간 중 원주문 확인 | 해당 없음 | 27.209 (20.042~101.500) |
| 초기화·제안·승인·접수 | 465.375 (361.125~727.292) | 443.167 (279.458~979.583) |

### 검증과 종료 기록

04A와 같은 Apple M1 Max 10코어, 32GiB, macOS 26.2 arm64, Node.js 24.18.0, tsx 4.23.15, TypeScript 7.0.2에서 진행했다. 본측정 전에 다른 검사를 모두 마쳤다. 예제·빌드 설정·의존성 잠금 파일·표본 코드와 입력 순서는 04A와 일치했다. 난수는 사용하지 않았다. `node scripts/interface-intent/prepare.mjs` 후 `node scripts/interface-intent/measure.mjs 04b-1`을 **한 번** 실행했다. 회복과 구매를 번갈아 새 프로세스 10개에서 각각 예열 10개와 본측정 100개로 실행했다.

아래 검사는 모두 종료 코드 0이었다. 시험 집합에는 겹치는 항목이 있다.

| 명령 | 결과 |
| --- | --- |
| `npm run test:interface` | 46건 통과. [13개 조건](#13개-완료-조건)의 P0-A~D, P1-A~I를 모두 확인했다. 108가지 도달·유지 이력, 48가지 위임 순서와 예약 중인 경우도 일치했다. 비공개 정보 노출·중복 소비·격리 밖 효과를 관측하지 않았다. |
| `npm run sample:interface -- probe` | 회복과 구매 모두 확정 직후와 조회 8회 뒤에 평가 1회, 초과 0건, 근거 2개 |
| [지정 회귀 11개 파일](development.ko.md#검증과-인계) | 54건 통과 |
| [01 분석 회귀 목록](analysis.ko.md#재현-방법) | 03과 같은 31개 파일을 `node --import tsx --test --test-concurrency=3`으로 실행해 161건 통과. 이 브랜치에 없는 `tests/execution-clock.test.ts`와 `tests/multi-world-execution.test.ts`는 미실행 |
| `npm run build`, `npm run check:public-api` | 타입 검사, 코어 빌드, API 목록 생성, 공개 진입점 94개 통과 |
| `npm --prefix packages/cli run build` 후 `node --import tsx tests/multi-world-interfaces.mjs` | DSL·JSON·에디터·CLI·로컬 MCP의 계획, 요청, 판본과 관측 일치 |
| `npm test` | 측정 전 2,026건, 04B 저장본 검산 시험을 추가한 뒤 2,027건 통과. 두 실행 모두 실패·취소·건너뜀 0건 |
| 아래 원자료 검산과 판정 시험 | 9건 통과. 원자료를 다시 집계한 JSON과 저장본이 바이트 단위로 일치했다. 별도 계산으로 예열을 제외한 100개 중 여섯 번째로 큰 값도 각 실행의 p95와 일치했다. |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts tests/interface-measurement.test.mjs tests/interface-decision.test.mjs` | 문서와 입문 가이드 5건 및 위 9건 통과. 별도로 새 링크 18개와 측정표 숫자를 확인하고 30개 프롬프트 본문과 04B 판정 기준이 유지됐는지 대조했다. |

**마지막 안과 최선의 유효한 안은 모두 1번이다.** `decision.mjs pass` 결과는 `complete`, 시도 **1/3**, 연속 미달 **0/2**, 최저 K **8,000 → 0**이다. 미달 조건과 최초 동작 불일치는 없었다. 완료 즉시 실험을 종료해 2·3번은 실행하지 않았다. 같은 실험을 재개하거나 상한을 변경하지 않는다.

### 저장본 검산과 다음 작업

원자료와 검산 시험은 `c8e9c115`, 빌드 간 비교 도구는 `4486924f`에 있다. 다음 명령은 저장한 자료만 읽는다. `pass`는 위 기능 검증의 결과이며 판정 도구가 기능 시험을 대신 실행하지 않는다.

```sh
node scripts/interface-intent/measure.mjs verify
node scripts/interface-intent/measure.mjs verify 04b-1
node scripts/interface-intent/decision.mjs pass
node --test tests/interface-measurement.test.mjs tests/interface-decision.test.mjs
```

아래 명령은 저장한 두 커밋에서 코어를 빌드하고 실행 파일의 해시를 확인한 뒤 관측을 대조한다. 성능 세트를 추가로 실행하지 않는다.

```sh
set -eu
mkdir -p artifacts
tmp=$(mktemp -d artifacts/ii-matrix.XXXXXX)
for stage in 04a 04b-1; do
  ref=$(node -p "require('./docs/measurements/interface-intent/$stage/context.json').head")
  mkdir "$tmp/$stage"
  git archive "$ref" packages/engine/src tsconfig.json tsconfig.core.json package.json | tar -xf - -C "$tmp/$stage"
  node_modules/.bin/tsc -p "$tmp/$stage/tsconfig.core.json"
done
node scripts/interface-intent/compare-observations.mjs 04b-1 "$tmp/04a/dist/core" "$tmp/04b-1/dist/core"
```

**04B 당시 인계.** 첫 변경안으로 실험을 종료하고 아래 05에 교차 검증을 넘겼다.

## 05 교차 검증 결과

**2026-12-26 · Ultra · P0·P1 첫 회차 통과.** 회복과 구매의 13개 완료 조건, 기존 회귀, 04A·04B 원자료가 모두 사전 기준과 일치했다. 동작 불일치와 측정 누락은 없었다. [원문 시나리오별 검증 범위](#원문-시나리오별-검증-범위)를 구분하고 [P2 01 Ultra](#p2-인계)로 넘긴다.

기존 `feat/interface-intent` 워크트리의 `028678e8`에서 미커밋 변경 없이 시작했다. Apple M1 Max, macOS 26.2 arm64, Node.js 24.18.0, tsx 4.23.15, TypeScript 7.0.2에서 고정 입력과 수동 게임 시계를 사용했다. 난수 시드는 없다. 새 시험과 재현 도구는 `8f53f8f6`, `0a364333`, `ad39f8d4`, `882ed002`, `95a46f4f`에 나눠 기록했다. 엔진·예제·04의 측정 도구와 저장본은 변경하지 않았다.

### 13개 조건의 독립 대조

[실행 격리](../../../tests/interface-isolation-crosscheck.test.ts) · [회복 교차 검증](../../../tests/interface-recovery-crosscheck.test.ts) · [구매 교차 검증](../../../tests/interface-purchase-crosscheck.test.ts) · [기존 13개 조건과 시험 파일](#13개-완료-조건)

초기 체력에서 출발해 물약 한 병당 30을 더하고 피해량을 뺐다. 입력 시각이 같으면 확정 순번을 따랐다. 판정 기준은 정수식 `5 × 체력 ≥ 4 × 최대 체력`이다. 상점의 지출은 실행 당시 단가에 주문 수량을 곱했다. 잔액·재고·보유량과 출력 횟수를 대조한 뒤에 소유자의 판정과 승인 원장을 확인했다.

| ID | 검증할 조건 | 외부 관측과 대조 결과 | 판정 |
| --- | --- | --- | --- |
| P0-A | 선언 호환성과 실행 격리 | 두 선언을 JSON으로 왕복했다. 같은 단위의 체력과 마나를 비율로 묶으면 `goal.ratio.1`에서 거절됐다. 두 정찰병과 두 상점에서 같은 입력 ID를 사용해도 다른 실행의 값·출력은 그대로였고 섞인 근거는 거절됐다. | 통과 |
| P0-B | 표시 반올림과 확정 시점 | 799/1,000과 800/1,000을 모두 80%로 표시해도 원본은 미달→달성이다. 읽는 동안 확정 순번이 달라지면 값 묶음은 비고 판정은 미확인이다. | 통과 |
| P0-C | 버튼·패드·구조화 입력과 직접 호출 | 1병이면 30 회복, 0병이면 `empty`로 소비와 마법 실행이 없었다. 2병을 둔 대조에서도 패드와 포트로 같은 입력을 전달하자 1병만 줄고 `consumed → healed`가 한 번 발생했다. | 통과 |
| P0-D | 권한 회수와 늦은 전달 | Ada의 구매 직후 첫 구독자 안에서 Bo로 전환했다. 다음 구독자에게 재고 6만 보였다. 늦은 프레임과 쓰기를 거절했고 구독 해제 후 통지가 없었다. 숨긴 잔액과 보유량을 끼워 넣은 대조는 검사가 잡아냈다. | 통과 |
| P1-A | 명령 성공과 도달·기한 구분 | 40/100→70→60, 50/100→80→70, 50/120→80→70이었다. 세 명령 모두 적용됐으나 둘째만 80%에 도달했고 1초 시점은 모두 미달이다. | 통과 |
| P1-B | 제안과 특정 수단 승인 | 물약과 마법의 예상치는 80과 90이었다. 제안·금지한 마법·이미 달성한 위임의 소비는 0이었다. 새로 승인한 물약을 재전송해도 1병만 쓰고 마나는 1이었다. | 통과 |
| P1-C | 같은 시각의 순서와 근거 누락 | 80→60→80은 유지 실패, 80→100→80은 유지 성공이다. 복구를 1µs 늦추면 기한에 포함하지 않았다. 중간 누락은 대기와 판정 불가로 구별했고 가능한 완전 기록과의 108가지 대조에서 차이가 없었다. | 통과 |
| P1-D | 복원·전제 변경·효과 격리 | 요청 11·22 모두 체력 80이지만 연결 근거가 없으면 완료 미확인이다. 피해 15를 추가하거나 피해 순서만 5·10→10·5로 바꿔도 옛 승인을 차단했다. 미리보기의 파일·전송·지급 감시 횟수는 0·0·0, 실제 행동을 연결한 양성 대조는 2·2·1이었다. | 통과 |
| P1-E | UI에서 도우미로 인계한 주문 | `R1`에 2개 × 4코인, 잔액 12·재고 6·보유 2였다. 20ms의 보유 0은 시각 0의 표본이었다. 원주문 확인은 `applied`, 50ms의 보유는 2, 추가 주문은 0건이었다. | 통과 |
| P1-F | 실패 전후의 주문 귀속 | 품절은 지출·출력 0건이었다. 적용 뒤 알림 오류와 응답 유실을 함께 넣었을 때 확인 전에는 미확인, 확인 뒤에는 적용과 전달 실패가 함께 기록됐다. 다른 본문은 충돌했고 재접속 후 재정산은 없었다. 영수증 만료 시 8코인 예약을 유지했다. | 통과 |
| P1-G | 서로 다른 요청과 취소·회수의 순서 | 12가지 변경 × 요청 순서 2종 × 확정 전후 2종을 승인 호스트와 실제 상점에서 각각 검사했다. 한 승인당 접수 최대 1회, 확정 전 차단 시 지출 0, 확정 뒤 회수 시 기존 8만 남았다. 미확인 상태의 새 지출도 차단했다. | 통과 |
| P1-H | 판본·세대·가격·만료 재검사 | 영역을 서해안에서 동해안으로, 한도를 10,000에서 8,000으로 고친 뒤 옛 수정과 승인을 거절했다. 수량 감소·세대 변경·비용 10·900,000µs 만료도 차단했다. 별도 단가 4→3→5 사례에서는 8을 예약해 실제 6만 3판에 정산했다. 4판에서 다시 확인해도 잔액은 14였다. | 통과 |
| P1-I | 수량 달성과 비용·주문 한도 | 직접 주문 두 건으로 보유 4·지출 16을 만들자 한 건만 허용한 검사가 실패하고 수량 달성·종합 미달이 분리됐다. 비용 근거 대기·유실은 각각 대기·판정 불가, 초기 보유 2의 위임 주문은 0건이었다. | 통과 |

### 성능 원자료 독립 검산

[04A 원자료](../../measurements/interface-intent/04a/)와 [04B-1 원자료](../../measurements/interface-intent/04b-1/)를 [독립 검산 시험](../../../tests/interface-results-crosscheck.test.mjs)에서 Node 표준 모듈만으로 읽었다. 기존 측정·집계·판정 함수는 사용하지 않았다. 두 집계의 해시를 고정하고, 환경과 표본 코드·대조 출력, 실행 파일별 기록, 각 JSONL과 설정의 해시를 확인했다. 두 단계 모두 10개 프로세스의 예열 100개와 본측정 1,000개를 확인했다. 새 성능 표본을 만들지 않았다.

본측정마다 확정 시 필수 평가 1회, 읽기 8회, 근거 2개를 먼저 확인했다. 확정 후 누적 평가가 9회에서 1회로 줄었다. 허용한 1회를 넘긴 횟수만 합산했다. 필수 평가를 0회로 바꾼 대조는 거부했다. 각 실행에서 예열 10개를 제외한 100개 중 95번째 값을 구하고, 모든 시간 열의 다섯 p95·중앙값·최소·최대·범위가 집계와 맞는지 확인했다.

| 입력 | K 변화 | 04A p95 중앙값 | U · 04A p95 최댓값 | 04B p95 중앙값 | 04B 중앙값과 U의 차이 | 판정 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 회복 | 4,000 → 0 | 137,292ns | 147,042ns | 124,750ns | 22,292ns 여유 | 통과 |
| 구매 | 4,000 → 0 | 245,375ns | 325,959ns | 251,791ns | 74,168ns 여유 | 통과 |

**해석 범위.** 승인한 행동의 실행부터 여덟 번째 응답까지의 `ownerNs`가 대상이다. 구매 중앙값은 04A보다 2.6% 높았다. [개별 실행](#04b-개선-결과)에서 회복 3회차와 구매 1·2회차가 U를 넘었다. 이를 모두 포함한 중앙값을 [사전 기준](development.ko.md#첫-구현의-04b-판정-기준)과 비교했다. 두 입력의 K가 모두 0이고 중앙값도 각각 상한 이하여서 첫 변경안이 완료 조건을 충족했다. 기존 도구도 `complete`, 시도 1/3, 연속 미달 0/2를 반환했다.

### 05 실행 기록

아래 실행은 모두 종료 코드 0이었다. 시험 집합은 서로 겹친다.

| 명령 또는 재현 절차 | 결과 |
| --- | --- |
| `npm run build`, `npm run check:public-api`, 새 시험 반영 후 `npm run check` | 타입 검사, 코어 및 API 목록 생성, 공개 진입점 94개 일치 |
| `npm run sample:interface`, `npm run sample:interface -- probe`, `node --import tsx examples/interface-intent/direct.ts` | 두 예제와 직접 호출을 재현했다. 두 표본 모두 확정과 8회 조회 후 평가 1회, 근거 2개를 유지했다. |
| `node scripts/interface-intent/verify-examples.mjs` | [새 프로세스 4개](../../../scripts/interface-intent/verify-examples.mjs)에서 회복 단독·구매 단독·통합·직접 호출을 실행했다. 단독 결과와 통합 결과가 같고 통합·직접 출력이 두 단계의 저장본과 일치했다. |
| [03의 직접 호출 대조](#변경-전후-직접-호출)와 [04B 빌드 비교](#저장본-검산과-다음-작업) | 도입 전 `708aa0f9` 코어·현재 코어·현재 소스에서 JSON 바이트가 같았다. 04A·04B 코어를 별도로 빌드해 실행 파일 해시와 864가지 순서의 관측 4,320개를 대조했다. 차이 0건 |
| `npm run test:interface` | 기존 46건과 새 교차 검증 8건, 총 54건 통과. 실행 로그의 ID를 개발 계획의 13개 조건과 대조했다. |
| `node --test tests/interface-{results-crosscheck,measurement,decision}.test.mjs`과 `node scripts/interface-intent/decision.mjs pass` | 독립 검산 2건, 기존 측정·중단 판정 9건 통과. 저장본 판정 일치 |
| [지정 회귀 11개 파일](development.ko.md#검증과-인계) | 54건 통과. Intent v1·관측·행동·네트워크·UI·CLI·편집기 포함 |
| [01의 확장 회귀](analysis.ko.md#재현-방법) | 아래 두 파일을 뺀 31개 파일을 `node --import tsx --test --test-concurrency=3`으로 실행해 161건 통과 |
| `npm --prefix packages/cli run build`, `node --import tsx tests/multi-world-interfaces.mjs` | DSL·JSON·편집기·CLI·로컬 MCP의 계획·요청·판본·관측 일치 |
| [회복·건설 실험](README.md#회복-실험), [01 실험](analysis.ko.md#재현-방법), [02 검증](verification.ko.md#실행-방법) | 각각 새 프로세스에서 2건, W2를 제외한 9건, 3건 통과. 기존 시나리오와 새 판정의 차이도 재현했다. |
| `npm test` | 2,037건 통과, 실패·취소·건너뜀 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts tests/interface-{results-crosscheck,measurement,decision}.test.mjs` | 문서·입문 가이드 5건과 위의 성능·판정 11건 통과. 추가로 원문과 계획의 ID, 새 링크와 앵커, 표의 정수 ns를 대조했다. 기존 프롬프트 본문 30개와 고정한 성능 기준은 그대로다. |

**미실행 범위.** 01 분석 당시 미커밋 상태였던 `packages/engine/src/execution/index.ts`, `packages/engine/src/worlds/execution.ts`와 `tests/execution-clock.test.ts`, `tests/multi-world-execution.test.ts`는 도입 전 커밋과 이 워크트리에 없다. 따라서 [W2](execution.ko.md)와 두 파일은 확장 회귀의 통과 건수에서 제외했다. P1-D의 실제 저장·복원과 대기 입력 변경 검사는 실행했다.

### 원문 시나리오별 검증 범위

[원문 53절](proposal.ko.md#53-기능-벤치마크-시나리오)의 B01~B14는 전체 개발 단계의 검증 항목이다. 첫 회차의 합격 범위는 위 13개 조건이다. 원문 시나리오 중 **4개는 재현, 9개는 부분 확인, 1개는 미검증**이다. ‘재현’은 명시한 입력과 실행 경로에서 확인했다는 뜻이다.

| ID · 원문 요구 | 이번에 확인한 범위와 근거 | 남은 검증 |
| --- | --- | --- |
| B01 · 체력의 화면·월드·CLI 표현 | 부분. P0-B에서 HUD와 구조화된 읽기가 같은 체력과 원본 판정을 가리켰다. | P2-A·C에서 CLI와 매체 전환, P5-A에서 카메라와 월드 마커를 비교한다. |
| B02 · 버튼·패드·AI의 같은 행동 | 부분. P0-C의 버튼·패드·구조화 입력과 [기존 회복 실험](README.md#회복-실험)의 행동 트리가 같은 물약 명령을 실행했다. | P2-A·D에서 소스 없이 발견한 공개 행동을 같은 권한으로 실행하고 P2-C에서 입력 전환을 검사한다. |
| B03 · 하나의 목표와 두 계획 | 부분. P1-B에서 물약과 마법을 제안하고 한도에 맞는 물약만 집행했다. [W1](execution.ko.md)에서 두 수단을 따로 실행했다. | P3-B·P4-A에서 허용된 두 계획의 선택과 교체, 같은 기한·누적 비용 유지까지 검사한다. |
| B04 · 명령 성공과 목표 미달 | 재현. P1-A의 70/100·80/120, P1-C의 유지 실패, P1-I의 수량 충족·비용 초과가 서로 구분됐다. | P4-B에서 여러 목표의 동시 충족과 개별 도달을 비교한다. |
| B05 · 사람이 편집기에서 AI 의도 수정 | 부분. P1-H에서 영역·한도 편집과 구판 충돌을 구조화된 요청으로 확인했다. | P3-A에서 실제 편집기와 도우미가 같은 판본을 읽는지, 패널 이동이 의도를 바꾸지 않는지 검증한다. |
| B06 · 승인 없는 변경 차단 | 재현. P0-D, P1-G·H에서 관전자 쓰기, 회수·취소·만료 뒤 집행을 차단했다. | P2-B의 모든 공개 경로에서 잔존 정보, P3-B·C에서 위임 범위와 경합을 검사한다. |
| B07 · 같은 영역의 두 계획 충돌 | 부분. [건설 주문](README.md#건설-주문-실험)의 두 번째 변경은 거절됐다. P1-G에서는 같은 승인에 접수 1회만 허용했다. | P3-C에서 독립 계획 두 건이 한도를 공유할 때의 예약을 시험한다. 동일 영역 충돌의 원인 설명은 별도 근거가 필요하다. |
| B08 · 여러 월드에서 계획 비교 | 부분. W1의 같은 저장본에서 물약·마법 결과와 원본 불변을 확인했고 P1-D에서 대기 입력을 재검사했다. | P4-A·C·D에서 선택 규칙, 지원하지 않는 저장 방식, 실제 적용 전 재검사를 연결한다. |
| B09 · UI 없는 Intent | 재현. 두 도메인에서 화면 없이 제안·승인·접수·확인과 종료가 가능했다. 구매 예제의 인계 경로는 렌더러 없이 `Screen.press`를 쓰고, [독립 구매 시험](../../../tests/interface-purchase-crosscheck.test.ts)은 화면 객체 없이 승인한다. | 후속 단계마다 두 경로의 공개 결과와 종료 시점 회귀를 유지한다. |
| B10 · Intent 없는 일반 UI | 재현. P0-C에서 위임 계획 없이 물약을 사용했다. 기존 건설 주문과 기능을 끈 직접 호출의 결과·실패·출력이 유지됐다. | 이후에도 직접 호출 대조를 유지한다. 원문 54절의 엔진 전체 비용 목표는 별도 측정이 필요하다. |
| B11 · 공개 API로 사용자 위젯 구현 | 미검증. 기본 HUD와 포커스·패드 사용은 확인했지만 외부 제작자가 위젯을 교체하지 않았다. | P5-B에서 내부 경로를 쓰지 않는 외부 예제로 입력·포커스·접근성·상태 보존을 검증한다. |
| B12 · 격리 월드의 외부 효과 차단 | 부분. P1-D에서 미리보기의 감시 호출은 0건이고 실제 행동은 같은 감시 지점을 통과했다. W1에서 원본 구독으로 전달된 미리보기 출력도 없었다. | P4-C에서 실제 어댑터별 경계와 미상 효과의 사전 거부를 검사한다. 이번에는 파일·전송·지급을 감시 함수로 대체했다. |
| B13 · 실행 중 변경·재계획 | 부분. P1-D·G·H에서 전제 변경으로 옛 승인을 막고 늦게 확인한 원주문을 3판에 한 번만 귀속했다. | P3-D·P4-D에서 저장·복원 후 재계획과 남은 권한·기한·사용액을 확인한다. |
| B14 · AI의 의미 기반 탐색 | 부분. [A1](authority.ko.md)에서 CLI와 복제본의 공개 행동이 일치했고 구매 권한과 재고 부족이 구분됐다. | P2-D에서 소스 없는 주체가 공개 설명만으로 두 행동을 찾고 권한·자원·지연을 구별한 실제 도구 기록을 남긴다. |

### P2 인계

**다음 작업은 [P2 01 Ultra](prompt.ko.md#p2-01-ultra) 한 블록이다.** [P2-A~D](development.ko.md#p2-표현과-도구)를 기준으로 현재 HUD·CLI·로컬 MCP의 읽기와 요청 경로를 조사한다. 이번 05에서 P2 구현이나 분석을 시작하지 않았다.

- 기준 입력은 정찰병 799/1,000→800/1,000과 상점 `R1`의 확정 직후·20ms·50ms다. 같은 주체·확정본에서 행동 ID, 인자, 단위, 판정과 근거가 매체별로 일치하는지 확인한다. 주문·알림의 재전달과 새 사건을 구분한다.
- Ada→Bo 전환 전의 패킷과 오류를 늦게 전달해 이력·출력·요약까지 추적한다. 관전자가 볼 수 있는 재고와 볼 수 없는 잔액·보유량을 대조한다. 호스트용 `order.report()`와 예제 JSON 전체는 공개 응답으로 사용하지 않는다.
- `get api`, `get capabilities`, `get actions`의 출력과 실행 직전 권한 검사의 위치를 구분한다. 기존 CLI·MCP 회귀 통과는 새 포트가 세 매체에 모두 연결됐다는 근거로 쓰지 않는다.

## P2 01 분석 결과

**2026-12-26 · Ultra · 분석 통과.** 기존 `feat/interface-intent`의 `4966aa6f`에서 시작했다. [경로별 출력·권한 검사와 재현 입력](p2-analysis.ko.md)에 첫 회차의 [인계 사례](#p2-인계)를 대조했다. 01에서 제품 코드와 공개 API, 성능 원자료는 변경하지 않았다. 아래 판정은 현행 동작과 최초 차이를 재현했는지에 대한 것이다.

| 항목 | 기대한 비교와 확인한 최초 차이 | 01 분석 |
| --- | --- | --- |
| P2-A | [같은 구매를 다시 열기](p2-analysis.ko.md#구매-한-건을-세-경로에서-열기). 포트는 보유 2를 읽지만 CLI는 이 관측을 거절하고 MCP는 실행을 열지 못한다. 독립된 저장 방의 확인은 성공했다. 별도 포트에 직접 쓰면 같은 문자열로도 구매가 추가됐다. | 통과 |
| P2-B | [이전 주체의 값과 늦은 오류 차단](p2-analysis.ko.md#사용자를-바꾼-뒤-남는-정보). Bo는 재고만 받았다. 이전 호출에 보관된 잔액과 오류 응답까지 철회할 연결은 없다. 읽기 전용 MCP의 쓰기 세션은 0개다. | 통과 |
| P2-C | [같은 입력과 고유 사건 구분](p2-analysis.ko.md#입력을-바꾸고-사건을-다시-받기). 새 ID 없는 Enter는 실행 0건, 동일 ID의 세 경로는 실행 1건이었다. 별도 알림의 전달 3회가 사건 2건으로 남았다. | 통과 |
| P2-D | [소스 없이 두 행동과 거절·대기 구분](p2-analysis.ko.md#도구-사용-기록). 조회 명령과 표본을 제공한 시험에서 두 행동과 결과 종류를 구별했다. 정확한 회복량·구매 인자 단위는 공개 결과에서 알 수 없었다. | 통과 |

### P2 01 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다. 시험 집합은 겹치므로 합산하지 않는다.

| 명령·근거 | 결과 |
| --- | --- |
| `npm run build`, `npm run check:public-api`, `npm --prefix packages/cli run build` | 타입 검사·코어·CLI 빌드 통과, 공개 진입점 94개 일치 |
| [세 경로 재현](p2-analysis.ko.md#재현-방법)과 `node_modules/.bin/prettier --check scripts/interface-intent/p2-{hud,cli,mcp}.mjs` | 세 스크립트 각각 재실행 출력 일치. 별도 에이전트가 읽은 표본 7개와 생성한 JSON 일치. 포맷 검사 통과 |
| `npm run test:interface`와 [지정 회귀 11개 파일](development.ko.md#검증과-인계) | 각각 54건 통과. 시나리오 Intent v1, 직접 호출과 Network v1 포함 |
| `node scripts/interface-intent/verify-examples.mjs`, `node --import tsx --test tests/multi-world-interfaces.mjs` | 두 예제 단독·통합·직접 호출 및 기존 저장본 대조 통과. 별도 런타임 방의 CLI·MCP 등 대조 1건 통과 |
| [첫 회차 문서 실행 절차](#05-실행-기록) | README 예제 2건, 기존 분석 실험 9건, 판정·위임 예제 3건 통과. W2는 이 사본에 실행 모듈이 없어 제외 |
| 아래 두 명령 | CLI 행동·권한·방·시나리오, 문맥·표현·사건, 렌더링 도구 75건 및 CLI 도메인·세션 10건 통과 |
| `npm test` | 처음에는 샌드박스가 tsx IPC 파이프 생성을 막아 시험 시작 전에 중단됐다. 같은 명령을 허용된 환경에서 다시 실행해 2,037건 통과, 실패·취소·건너뜀 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts tests/interface-{results-crosscheck,measurement,decision}.test.mjs` | 문서·입문 가이드 5건과 기존 측정·판정 검산 11건 통과. 별도로 새 링크와 앵커, P2 시험 ID와 프롬프트 30개 본문, 고정한 성능 기준의 보존을 확인했다. |

```sh
node --import tsx --test --test-concurrency=3 \
  packages/cli/tests/{action-discovery,action-values,service,network-actions,network,room-delivery,rooms,intent}.test.ts \
  tests/{context-impact,context-presentation,composition-domain,composition-signal-observation,composition-publication}.test.ts \
  tests/{ui-signal,ui-navigation,ui-impact}.test.tsx packages/rendering/tests/tools.test.ts
node --import tsx --test --test-concurrency=2 packages/cli/tests/{domain,session}.test.ts
```

**미실행.** 세 매체가 같은 실행을 열어 인계하는 P2 제품 시험, 실제 인증 및 매체별 이력·요약·추적의 지연 오류 차단, 실장치 접근성·알림 재전달과 소스 없는 에이전트의 자율적인 세션 탐색은 남았다. P2 성능 측정은 시작하지 않았다.

**다음 블록은 [P2 02 Max](prompt.ko.md#p2-02-max)다.** [판단할 사례](p2-analysis.ko.md#다음-결정)에서 매체별 계산과 공개 결과 공유를 비교한다. 특히 `R1` 재조회와 새 행동의 구분, 권한 전환 뒤 응답 폐기, 기존 CLI 명령과 읽기 전용 접속의 범위를 정한다.

## P2 02 설계 결과

**2026-12-26 · Max · 설계 통과.** 기존 `feat/interface-intent`의 `0f5dac325dab`에서 시작했다. [두 방식의 비교](p2-contract.ko.md#두-방식의-비교)에 따라 소유자가 같은 주체와 공개 범위에서 관측을 구성해 공유한다. 주문 기록과 사건은 별도로 조회한다. [세 경로의 출력](p2-outputs.ko.md)과 [시험별 합격 조건](development.ko.md#p2-03의-시험-방법)은 03의 구현 기준이다. 아래 판정은 02의 결정과 기대값에 한정한다.

| 시험 | 원자료에서 확인한 차이와 결정 | 02 |
| --- | --- | --- |
| P2-A | 최초 차이는 실제 관측을 `get actions --stdin`으로 넘겼을 때의 `schema.invalid`다. 새로 연 상점의 재고는 8, 원래 상점은 6이었다. [실행 ID와 원래 참조](p2-contract.ko.md#원래-주문-인계)로 결과를 읽는다. 20ms에 복제본이 0이어도 보유 2가 보인다. 응답 유실 시에는 수량 달성과 비용 대기가 동시에 성립한다. | 통과 |
| P2-B | Bo는 재고 6만 봤지만 이전 호출자는 잔액 12를 보관했다. [권한 변경 시 무효화](p2-contract.ko.md#권한-변경-시-무효화)는 주체·정책·세대와 수신 연결을 검사하고 늦은 성공과 오류를 모두 차단한다. 조회와 정산 권한을 분리한다. | 통과 |
| P2-C | 799와 800은 모두 80%로 보이지만 판정은 거짓과 참이다. 기존 Enter 입력은 ID 없이 0회 실행됐다. [입력과 사건](p2-contract.ko.md#입력과-사건의-수명)의 키를 나눠 새 누름은 1회 실행하고 전달 3회에서 고유 경고 2건을 보존한다. | 통과 |
| P2-D | `interface` 모듈의 작성용 함수 5개와 제작 기능 8개로는 현재 실행의 행동·비용·결과를 알 수 없었다. [등록에서 실행까지](p2-outputs.ko.md#공개와-실행의-네-단계)의 공개 설명과 거절·대기 출력을 정했다. 소스나 정답을 주지 않은 실제 호출 기록을 요구한다. | 통과 |

### P2 02 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다. 제품 코드와 이전 측정 원자료는 그대로 두었다. 아래 시험 집합은 겹치므로 합산하지 않는다.

| 명령과 비교 근거 | 실제 결과 |
| --- | --- |
| [01 재현 명령](p2-analysis.ko.md#재현-방법)의 `p2-hud.mjs`·`p2-cli.mjs`·`p2-mcp.mjs` | 세 출력 모두 01에서 남긴 출력과 바이트 단위로 일치했다. `R1` 재전달은 `[2]`, 별도 포트의 직접 구매는 `[2,2]`다. 로컬 비교본은 `artifacts/ii/p202/{hud,cli,mcp}.json`이다. |
| `node artifacts/cli/dist/everlight.mjs --help --json`, `get guide`·`get api`·`describe api`·`get capabilities`, [옵션 검사](../../../packages/cli/src/options.ts#L25)와 기존 MCP 목록 | CLI 명령 562개와 별칭에 `interface`·`interfaces` 충돌 0건, 새 인자와 예약 옵션 충돌 0건이다. 기존 MCP 일반 13개·읽기 전용 6개와 새 도구 이름도 겹치지 않았다. |
| [기대값 대조](p2-outputs.ko.md#기대값의-원자료-확인), [표현](representation.ko.md)·[권한](authority.ko.md)의 `js` 블록을 각각 `node --import tsx --input-type=module`로 실행 | 5개 블록 통과. [JSON](p2-expected.json)의 기존 관측 필드·단위·행동 범위, 정상·유실·확인·자원 부족 결과를 대조했다. 예시 응답 13개가 기존 CLI 응답 형식과 맞았다. `node_modules/.bin/prettier --check docs/features/interface-intent/p2-expected.json` 통과. |
| `npm run test:interface`, [지정 회귀 11개 파일](development.ko.md#검증과-인계), `node scripts/interface-intent/verify-examples.mjs` | 각각 54건·54건 통과. 두 예제의 독립 실행과 통합 실행, 직접 호출과 저장본이 일치했다. |
| `node --import tsx --test tests/multi-world-interfaces.mjs`와 [01의 추가 회귀 두 명령](#p2-01-실행-기록) | 기존 런타임 CLI·MCP 1건, 행동·권한·표현 75건, CLI 도메인·세션 10건 통과 |
| `npm test` | 처음에는 tsx의 IPC 파이프 권한 오류로 시험 시작 전에 중단됐다. 같은 명령을 허용된 환경에서 다시 실행해 2,037건 통과, 실패·취소·건너뜀 0건 |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts`와 문서 변경 대조 | 문서·입문 가이드 5건 통과. 변경 문서의 새 링크와 앵커 89건을 확인했다. P2 시험 네 항목, 프롬프트 30개 본문과 기존 Persistent 기준도 보존됐다. |

**미실행.** P2 어댑터와 인증 연결, 같은 실행에서의 세 매체 인계·무효화, 실제 접근성 장치 전달, 공개 도구만 쓰는 에이전트의 자율 탐색은 제품 검증이 남았다. [반복 조회 16건에서 구성 4회](development.ko.md#p2-반복-조회-입력)는 목표다. P2의 K·p95·U를 측정하지 않았다.

**다음 블록은 [P2 03 Ultra](prompt.ko.md#p2-03-ultra)다.** 소유자의 공개 관측과 주문 처리, CLI·로컬 MCP 연결, HUD 입력·알림을 구현한다. 한 실행에서 P2-A~D와 기존 회귀를 검증하고 반복 조회의 재현 명령과 구성 횟수를 남긴다.

## P2 03 구현 결과

**2026-12-26 · Ultra · P2-A~D 통과.** 기존 `feat/interface-intent`의 `dc14bb619172`에서 시작해 제품과 시험을 `c6745616`까지 검증했다. [회복과 구매 실행 소유자](../../../examples/interface-intent/live.ts)가 [공개 관측과 권한](../../../packages/engine/src/interface/connection.ts)을 관리한다. [엔진 HUD](../../../examples/interface-intent/hud.ts), [CLI](../../../packages/cli/src/interface.ts), [로컬 MCP](../../../scripts/runtime-mcp.mjs)는 [같은 실행의 연결](../../../scripts/interface-intent/channels.mjs)을 사용한다. [직접 실행 방법](README.md#같은-실행에서-직접-확인하기)

| 시험 | 기대값과 실제 결과 | 판정 |
| --- | --- | --- |
| P2-A | [세 경로 통합](../../../tests/interface-channels.mjs)에서 확정 직후와 20·50ms에 공개 관측과 `R1`이 [기대값](p2-expected.json)과 같았다. 지연된 복제본은 0→2, 세 경로의 보유량은 계속 2였다. 요청 1회, 지출 8코인, 지급 출력 `[2]`였다. 응답 유실 시 수량 달성·비용 대기, 도우미의 확인 뒤에만 예약 8→0과 기록 2→3이 관측됐다. [별도 표본](../../../tests/interface-live.test.ts)에서 재고 소진, 선물, 취소·만료, 알림 실패, 후속 거절 64회도 대조했다. | 통과 |
| P2-B | [권한 교체와 세대 시험](../../../tests/interface-connection.test.ts)에서 Ada→Bo→Ada, 정책 판본을 유지한 축소와 확대, 읽는 중 회수, 중첩 오류, 대상 세대 교체를 재현했다. Bo에게는 재고만 남았다. 화면·기본값·연결에 남은 정보와 두 도구의 응답에서 이전 계좌와 비공개 사유 노출 0건이다. [MCP](../../../tests/interface-mcp.test.mjs)의 일반·읽기 전용 도구 수는 기본 13·6개, Interface 전용 4·2개다. 읽기 전용의 쓰기 세션 생성·정산·사건 확인은 0건이었다. | 통과 |
| P2-C | [HUD 입력과 접근성](../../../tests/interface-hud.test.ts)에서 799와 800의 표시가 모두 80%였고 판정은 미달→달성이었다. 별도 표본은 첫 누름으로 799→829, 같은 입력의 CLI·MCP 재전달 시 추가 소비 0건이었다. 같은 시각의 두 경고를 3회 전달했다. 첫 키는 ‘위험’·소리·섬광, 둘째 키는 24px ‘Danger’·보조 텍스트를 각 1회 전달했다. 응답 유실·언어·설정 변경으로 인한 재생은 0건이었다. | 통과 |
| P2-D | 별도 에이전트가 [시험 콘솔](../../../scripts/interface-intent/player.mjs)의 과제와 공개 도움말만으로 대상을 찾아 CLI 15회·MCP 13회를 호출했다. [실제 호출 28건과 소유자 기록 5건](../../measurements/interface-intent/p2-03/player.json)을 대조하고 새 실행에서 재생했다. 시험자가 결과·명령·ID·게임 소스를 미리 주지 않았다. | 통과 |

### 공개 도구 시험에서 내린 판단

에이전트는 물약 1병으로 30포인트를 회복하고 구매 단위가 1~3개임을 확인했다. 기존 주문에서 보유 2개와 미확정 지출을 구별했다. 다음 과제로 넘어갈 때 시험 호스트가 별도의 도우미 연결로 원주문을 확인했고, 에이전트가 같은 참조에서 요청 1회와 8코인 정산을 읽었다. 관전자 구매는 `interface.denied`, 별도 상점의 자원 부족은 `supply.insufficient`로 구별했다. `network.actionRejected`만 공개된 경우 현재 재고가 0이어도 거절 당시의 원인은 알 수 없다고 답했다.

공개 콘솔과 시험자용 기록 채널을 나눴다. [검산 도구](../../../scripts/interface-intent/verify-player.mjs)는 실행 ID·기준·통신 번호만 일관된 별칭으로 바꾸고, 발견 전 ID 사용과 사유 추가·중복 지급을 검출한다. 원자료는 로컬 `artifacts/ii/p203/player.jsonl`에 있다. 보관본의 재생은 첫 탐색의 재현이다. 독립 에이전트가 새로 탐색한 횟수는 한 번이다.

### P2 03 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다. 저장소 루트에서 빌드를 마친 뒤 프로세스 시험을 실행한다. 시험 집합은 일부 겹친다.

```sh
npm run build
npm run check:public-api
npm --prefix packages/cli run check
npm --prefix packages/cli run build
npm run test:interface
node --import tsx --test tests/interface-channels.mjs
node scripts/interface-intent/verify-player.mjs
node scripts/interface-intent/verify-player.mjs --replay
node scripts/interface-intent/verify-examples.mjs
node --import tsx --test tests/multi-world-interfaces.mjs
node --import tsx --test --test-concurrency=3 packages/cli/tests/{interface,completion,input,pipeline}.test.ts
npm test
```

| 범위 | 결과 |
| --- | --- |
| 코어·CLI 타입과 빌드, [공개 API 분류](../declaration-api/public-api.json) | 빌드와 검사 통과. 공개 진입점 94개 일치 |
| Interface와 실제 프로세스 | `test:interface` 77건, 별도 통합 시험 5건 통과. 실제 호출 기록과 재생 결과가 모두 일치했다. |
| [지정 회귀 11개 파일](development.ko.md#검증과-인계), 첫 회차 예제와 별도 런타임 | 54건 통과. 두 실행·직접 호출과 저장본 일치. 기존 런타임 도구 통합 1건 통과 |
| [01의 CLI·표현 회귀 두 명령](#p2-01-실행-기록)과 추가 CLI 검사 | 75건·10건·19건 통과. 시나리오 Intent v1, Network v1, 제작용 도구와 읽기 전용 동작 유지 |
| `p2-hud.mjs`·`p2-mcp.mjs`·`p2-cli.mjs`를 02 출력과 대조 | HUD와 MCP는 바이트 단위로 일치했다. CLI는 작성용 함수 목록에 `createInterfaceHost`가 추가됐고 나머지 JSON은 같았다. |
| `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts tests/interface-{results-crosscheck,measurement,decision}.test.mjs` | 문서·입문 가이드와 기존 측정·판정 검산 16건 통과. 새 링크·앵커 48건과 프롬프트 30개 본문, 고정된 Persistent 기준의 보존을 확인했다. |
| `npm test` | 최종 2,064건 통과. 실패·취소·건너뜀 0건 |

**최초 차이와 수정.** 관측 실패 복구 시험이 호스트가 발급할 다음 기준의 철자를 가정했다. 실패한 읽기에서도 번호가 바뀔 수 있어 이전 기준 폐기와 실제 구성 횟수를 확인하도록 고쳤다. 계정 정책을 바꾸는 첫 콜백 안에서 다른 연결의 옛 응답을 읽을 수 있던 문제는 콜백 전에 관련 연결 전부의 세대를 올려 막았다. 동일 확정본에서 정산·선물로 판정이 바뀐 경우도 대기 응답을 다시 검사한다. 통합 시험에서는 계좌 조회 거절로 지운 HUD 목록을 다시 읽고 정산하도록 절차를 고쳤다. 빌드와 병행한 최초 실행에서 CLI 응답이 한 번 비었다. 원인은 특정하지 못했으며 빌드 완료 뒤 두 차례 통합 시험은 통과했다.

**확인한 경계.** 인증 주체는 예제 호스트가 로컬 연결에 부여한다. 외부 로그인 서비스는 연결하지 않았다. 실제 엔진 `Screen`과 접근성 수신자를 사용했다. 브라우저·스피커·물리 패드·화면 읽기 프로그램과 사용자 인지는 미실행이다. 이 예제는 별도 공개 요약·추적 저장소를 만들지 않으며 이전 주체의 기록을 새 연결에 싣지 않는다. 외부에서 이미 보관한 출력은 소급해 지우지 않는다.

### P2 04A 인계

`node --import tsx scripts/interface-intent/repeat.mjs --verify`로 [03의 표본](../../measurements/interface-intent/p2-03/repeat.json)을 재현한다. [실행 코드](../../../scripts/interface-intent/repeat.mjs)는 상점 확정본 1과 20,000µs를 유지한다. Ada와 Bo가 번갈아 HUD→CLI→MCP→HUD를 한 번씩 돌고 정책을 바꾼 뒤 같은 순서를 반복한다. Ada는 재고만 남기고 Bo는 같은 허용 목록의 판본만 올린다.

| 범위 | 요청 | 공개 값 구성 | 초과 구성 |
| --- | ---: | ---: | ---: |
| Ada 0판 | 4 | 1 | 0 |
| Bo 0판 | 4 | 1 | 0 |
| Ada 1판 | 4 | 1 | 0 |
| Bo 1판 | 4 | 1 | 0 |

최종 빌드에서 저장한 표본의 결과와 다시 일치했다. 16건 모두 요청 권한을 검사했다. 1·2·9·10번째에만 값을 구성했다. HUD 프레임 8개·CLI 응답 4개·MCP 응답 4개가 생성됐다. MCP의 텍스트와 구조화 결과는 한 요청의 두 표현이다. 계측은 실제 소유자가 공개 값을 구성한 곳에서 하며, 복사와 직렬화를 구성 횟수에 넣지 않는다.

**다음 블록은 [P2 04A Persistent](prompt.ko.md#p2-04a-persistent)다.** 이번 결과는 기능 표본이다. [기준 한 세트](development.ko.md#persistent-완료와-중단)의 K·p95·상한 U는 미측정이다. 04A에서 연결 준비와 표본 초기화를 구분하고 첫 조회부터 마지막 응답까지의 시간과 정책 변경 비용을 보존한다.

## P2 04A 기준 측정 결과

**2026-12-26 · 기준 한 세트 완료.** [03의 반복 조회](#p2-04a-인계)를 5개 독립 프로세스에서 차례로 실행했다. 본측정 500표본에서 8,000건을 조회하고 공개 값을 2,000회 구성했다. **초과 합계 K=0, 16회 조회 p95의 중앙값 3,149.782500ms, 고정 상한 U=3,904,327,500ns**다. 03의 동작과 일치했고 다섯 p95 중 최댓값을 상한으로 정했다. 04B는 이 결과를 재확인하면 추가 실험 없이 끝낼 수 있다.

[준비 환경과 입력](../../measurements/interface-intent/p2-04a/context.json) · [집계와 파일별 해시](../../measurements/interface-intent/p2-04a/summary.json) · [소유자와 세 매체 계측](../../../scripts/interface-intent/p2-sample.mjs) · [저장값 재계산](../../../scripts/interface-intent/p2-protocol.mjs) · [독립 검산 시험](../../../tests/interface-p2-baseline.test.mjs)

### 구성 횟수와 공개 범위

매번 빈 저장소에서 시작했다. 상점 확정본 1과 20,000µs를 유지한 채 Ada, Bo 순으로 HUD→CLI→MCP→HUD를 한 번씩 돌았다. 8번째 응답 뒤 양쪽 정책을 0판에서 1판으로 바꾸고 같은 순서를 반복했다. Ada의 계좌 공개를 거두고 Bo는 재고 전용 정책의 판본만 올렸다.

| 주체와 정책 | 조회 | 공개 값 구성 | 초과 | 허용한 결과 |
| --- | ---: | ---: | ---: | --- |
| Ada 0판 | 2,000 | 500 | 0 | 재고 6·잔액 12·보유 2, 2개 이상 달성, 구매 1~3개 |
| Bo 0판 | 2,000 | 500 | 0 | 재고 6만 공개, 조건 비공개, 행동 없음 |
| Ada 1판 | 2,000 | 500 | 0 | 재고 6만 공개, 조건 비공개, 행동 없음 |
| Bo 1판 | 2,000 | 500 | 0 | 재고 6만 공개, 조건 비공개, 행동 없음 |

[소유자](../../../packages/engine/src/interface/connection.ts)의 요청 검사 계수는 모든 조회에서 1씩 늘었다. 전송 대기 중의 재확인도 유지했다. 매 표본의 1·2·9·10번째 요청에서만 공개 값을 구성했다. 저장한 묶음 수는 최초 연결 직후 0, 전환 전 2, 교체 후 0, 끝에 2였다. 각 묶음의 네 응답이 같은 `basis`를 쓰고 다른 묶음과 겹치지 않음을 검사했다. 실제 응답을 [03의 공개 값](../../measurements/interface-intent/p2-03/repeat.json)과 대조한 뒤 일치한 결과 번호를 기록했다. 주문 `R1`은 모든 표본에서 요청 1회·지출 8코인·예약 0·지급 `[2]`를 유지했다. 20ms 복제본의 보유 0과 소유자의 2를 구별했다.

본측정에서 HUD 프레임 4,000개, CLI JSON 2,000개, 로컬 MCP 응답 2,000개를 확인했다. MCP의 텍스트와 구조화 결과 2,000쌍은 각각 같은 응답의 두 표현이다. 복사·표현·직렬화 비용은 시간에 포함했다. 매 표본에서 주체·정책·확정본별 구성 횟수 `n`을 따로 세어 `max(0, n − 1)`만 K에 더했다. 누락과 다른 권한의 값은 기능 실패로 처리한다.

### 시간과 검산

각 파일 첫 줄은 실행 번호·프로세스 번호·모듈 초기화 시간이다. 뒤 110줄 중 인덱스 0~9는 예열, 10~109는 본측정이다. 예열도 기능을 대조하고 K와 p95를 계산할 때 제외했다. 각 줄의 `readNs`·`views`·`checks`·`builds`는 요청 순서로 나열했다. `views`는 03의 네 공개 결과를 0부터 가리킨다. `counts`와 `excess`는 Ada 0판, Bo 0판, Ada 1판, Bo 1판 순이다.

| 실행 원자료 | 본측정 | 초과 구성 | 16건 전체 p95 (ms) |
| --- | ---: | ---: | ---: |
| [1회](../../measurements/interface-intent/p2-04a/run-1.jsonl) | 100 | 0 | 2,917.040625 |
| [2회](../../measurements/interface-intent/p2-04a/run-2.jsonl) | 100 | 0 | 3,149.782500 |
| [3회](../../measurements/interface-intent/p2-04a/run-3.jsonl) | 100 | 0 | 3,904.327500 |
| [4회](../../measurements/interface-intent/p2-04a/run-4.jsonl) | 100 | 0 | 3,477.522167 |
| [5회](../../measurements/interface-intent/p2-04a/run-5.jsonl) | 100 | 0 | 3,043.309417 |

**실행별 p95 다섯 값**은 최소 2,917.040625ms, 중앙값 3,149.782500ms, 최대 3,904.327500ms, 범위 987.286875ms였다. 100개 중 오름차순 95번째를 각 실행에서 고르고 다섯 값의 최대를 U로 고정했다. [별도 시험](../../../tests/interface-p2-baseline.test.mjs)은 같은 원자료를 내림차순으로 정렬해 여섯 번째를 고르고, 주체별 네 요청 위치에서 다시 센 K를 대조한다. Python 3.14.5로 독립 검산했다. `heapq.nlargest`로 구한 5개 순위, 구간별 통계, 초과 합계와 원자료 해시가 모두 일치했다. 비교에는 반올림 전 정수 ns를 쓴다.

| 구간 | 실행별 p95의 중앙값 (ms) | 범위와 포함 여부 |
| --- | ---: | --- |
| 표본 초기화 | 1.195416 | 실행 생성·구매·20ms 복제본 확인. 전체 시간에서 제외 |
| 최초 연결 | 687.225375 | 두 주체 연결과 최초 MCP 준비. 전체 시간에서 제외 |
| HUD 8회 | 2.416958 | 프레임을 읽을 때까지 |
| CLI 4회 | 2,525.573959 | 매 호출의 프로세스 시작·종료와 JSON 수신 |
| MCP 4회 | 10.615791 | 준비된 표준 입출력 연결에서 응답 수신 |
| 정책 교체 | 782.053500 | 기존 권한 회수·화면 비움·연결 종료와 새 MCP 준비 포함 |
| 조회 사이 | 0.584416 | 응답 대조·소유자 계수 확인 등 구간 사이에 든 시간 |

`elapsedNs`는 첫 HUD 조회 직전부터 마지막 HUD 프레임 수신까지 `process.hrtime.bigint()`로 잰 실시간이다. 마지막 대조와 연결 정리는 그 뒤에 했다. 구간 통계는 표본 안에서 해당 구간을 합한 뒤 각각 순위를 매겼으므로 합산해 전체 p95를 구할 수 없다. 본측정 500표본의 전체 경과 시간을 합해 구간별 합과 비교하니 CLI가 77.24%, 정책 교체·재연결이 22.39%였다. 단일 표본 최댓값 7,866.842917ms도 제외하지 않았다. U는 이 혼합 입력 하나에 적용한다. 별도 장치의 프레임 지연이나 엔진의 단일 조회 비용으로 일반화하지 않는다.

### P2 04A 실행과 재개

기존 `feat/interface-intent` 워크트리의 제품 기준은 `fd3de6cd`, [측정기](../../../scripts/interface-intent/p2-measure.mjs)를 포함한 실행 커밋은 `3ee57147`이다. 원자료와 검산 시험은 `999f655d`, 판정 시험은 `93b5e72a`에 남겼다. macOS 26.2 arm64, Apple M1 Max 10코어·32GiB, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다. 게임 입력은 고정했다. 무작위로 발급한 식별자는 같은 실행 안에서 일관성을 검사했다. 제품 소스와 준비한 코어·CLI·MCP의 일치 여부를 측정 전후에 확인했다.

**다시 확인할 때**는 저장소 루트에서 다음 두 명령을 실행한다. 빌드와 재측정 없이 원자료와 판정값을 확인한다.

```sh
node scripts/interface-intent/p2-measure.mjs verify
node --test tests/interface-p2-{measurement,baseline,decision}.test.mjs
```

**한 번 실행한 순서.** `node scripts/interface-intent/p2-measure.mjs prepare`가 [03의 빌드와 공개 API 검사](#p2-03-실행-기록) 네 명령을 순서대로 실행한 뒤 `node --import tsx scripts/interface-intent/repeat.mjs --verify`로 03 표본을 확인했다. 준비 전체 41.945초와 각 명령의 시간은 별도 기록했다. 03의 기능과 회귀 시험을 대조한 뒤 `caffeinate -i node scripts/interface-intent/p2-measure.mjs 04a`를 한 번 실행했다. 측정 중 다른 빌드와 시험을 함께 실행하지 않았다. 결과 폴더를 만든 시점에 한도를 소진한다. 누락·오류·불일치가 있으면 기록을 남기고 04B 진입을 막는다.

[03의 시험 명령](#p2-03-실행-기록)과 [기존 CLI·표현 회귀](#p2-01-실행-기록)를 같은 빌드에서 실행했다. 시험 집합은 서로 겹친다.

| 대조 범위 | 결과 |
| --- | --- |
| P2-A~C · 관측·주문·권한·입력 | Interface 77건, 실제 HUD·CLI·MCP 통합 5건 통과. 03의 승인·대기·정산, 무효화·비공개 차단, 입력·알림 재전달 결과 유지 |
| P2-D · 도구 사용 | `verify-player.mjs`의 보관본 검사와 `--replay`에서 CLI 15건·MCP 13건과 소유자 기록 5건 일치. 03의 독립 탐색을 재생했고 새 탐색은 실행하지 않음 |
| 기존 회귀 | [지정 11개 파일](development.ko.md#검증과-인계) 54건, 런타임 통합 1건, CLI·표현·네트워크 75건·10건·19건, 문서·기존 계측 16건 통과. 회복·구매와 직접 호출 대조 일치 |
| 계측 시험 | `node --import tsx --test tests/interface-p2-sample.mjs tests/interface-p2-measurement.test.mjs` 7건 통과. 가상 시계와 실제 경로로 측정 경계를 확인하고, 예열 혼입·권한 누락·이전 기준·이중 지급·불완전한 실행을 검출 |
| 저장값과 중단 조건 | [검산과 판정 시험](../../../tests/interface-p2-decision.test.mjs)에서 기능 통과를 전제로 한 변경안 0개 조건과 합성 자료의 1ns 초과·검증 누락·두 번 연속 미달·세 번째 성공·즉시 중단을 확인했다. `node --test tests/interface-{decision,measurement,p2-measurement,p2-baseline,p2-decision}.test.mjs`로 첫 구현까지 19건 통과 |
| 전체 회귀 | `npm test` 측정 전 2,069건, 원자료 검산과 판정 시험 추가 후 2,074건 통과. 실패·취소·건너뜀 0건 |

**최초 불일치와 한계.** 기준 한 세트에서 오류·누락·동작 불일치는 없었다. 제품 변경, 추가 기준 측정과 04B 변경안 실험은 하지 않았다. 엔진 `Screen`과 로컬 프로세스를 사용했다. 실기기 접근성, 브라우저, 외부 로그인·결제·전송은 측정하지 않았다.

**다음 블록은 [P2 04B Persistent](prompt.ko.md#p2-04b-persistent)다.** 마지막 결과와 조건을 지킨 최선의 결과는 이 한 세트로 같다. K=0, 시도 0/3, 연속 미달 0/2, 미달 조건 없음. [판정 기준](development.ko.md#p2-04b-판정-기준)에 따라 위 원자료와 기능을 확인한 뒤 변경안 0개로 종료한다. 측정 구간 단축이나 별도의 CLI 최적화는 이 실험에서 시도하지 않는다.

## P2 04B 재검증 결과

**P2-A~D와 기존 회귀 통과.** [04A 원자료](#p2-04a-기준-측정-결과)가 [완료 조건](development.ko.md#p2-04b-판정-기준)을 충족해 변경안 0개, 추가 측정 0세트로 종료했다.

### 기준 원자료와 제품 일치 확인

**2026-12-26 · Persistent.** 기존 `feat/interface-intent`의 `3d0389fd`에서 시작했다. [04A의 다섯 원자료](#시간과-검산)를 먼저 검산했다. [기준 한 세트](../../measurements/interface-intent/p2-04a/)의 예열 50표본과 본측정 500표본은 그대로 보존했다. 새 시간 표본은 수집하지 않았다.

| 판정 항목 | 기준과 대조한 결과 |
| --- | --- |
| 공개 값 구성 | 8,000건 모두 권한을 검사했다. Ada·Bo의 0판과 1판에서 각 500회, 합계 2,000회 구성했다. 각 표본의 1·2·9·10번째에만 구성해 **K=0**이다. |
| 16건 전체 p95 | 실행 순서로 2,917,040,625 · 3,149,782,500 · 3,904,327,500 · 3,477,522,167 · 3,043,309,417ns다. 중앙값 **3,149,782,500ns**는 고정 상한 **3,904,327,500ns**보다 754,545,000ns 낮다. |
| 원자료 무결성 | [환경·입력](../../measurements/interface-intent/p2-04a/context.json)과 5개 JSONL의 해시, [집계](../../measurements/interface-intent/p2-04a/summary.json)와 [고정값 시험](../../../tests/interface-p2-baseline.test.mjs)이 일치했다. Python에서도 각 실행의 100개 중 여섯 번째로 큰 시간과 네 묶음별 초과분을 독립적으로 확인했다. |

```sh
node scripts/interface-intent/p2-measure.mjs verify | cmp - docs/measurements/interface-intent/p2-04a/summary.json
node --test tests/interface-p2-{measurement,baseline,decision}.test.mjs
```

집계는 바이트 단위로 일치했고 10건이 통과했다. [04A와 같은 환경](#p2-04a-실행과-재개)에서 [코어와 CLI 빌드 및 공개 API 검사](#p2-03-실행-기록) 네 명령을 다시 실행했다. 진입점 94개가 일치했다. `fd3de6cd` 이후 제품·예제·전송 코드 차이는 없고 새 코어, CLI 빌드 목록 17개 파일, 로컬 MCP, 계측기와 의존성 잠금 파일의 해시도 04A와 같았다. `node --import tsx scripts/interface-intent/repeat.mjs --verify`로 [03의 기능 표본](../../measurements/interface-intent/p2-03/repeat.json)을 재현해 16건의 응답과 권한 검사, 구성 4회와 초과 0건을 확인했다.

### P2 04B 기능과 회귀

[03의 실행 명령](#p2-03-실행-기록)과 [지정 회귀](development.ko.md#검증과-인계)를 재실행했다. 아래 판정은 새 실행에서 얻은 응답과 소유자의 상태를 함께 대조한 결과다.

| 시험 | 이번에 확인한 동작 | 판정 |
| --- | --- | --- |
| P2-A | [세 경로의 통합 시험](../../../tests/interface-channels.mjs)에서 구매 직후·20ms·50ms의 공개 값과 `buy`의 수량 범위 1~3개가 일치했다. 대기 중 보유 2개와 비용 미확정을 구별했고, 도우미가 `R1`을 재확인한 뒤에도 요청 1건·지출 8코인·지급 `[2]`였다. | 통과 |
| P2-B | [권한 전환](../../../tests/interface-connection.test.ts) 후 Bo는 재고만 읽었다. 늦은 성공·오류에서 이전 잔액과 비공개 사유 노출 0건이었다. [읽기 전용 MCP](../../../tests/interface-mcp.test.mjs)에서 쓰기 전달 0건, CLI·MCP에서 조회와 금지된 쓰기 시도 후 원장과 미확인 알림에 변화가 없었다. | 통과 |
| P2-C | [버튼·Enter·패드](../../../tests/interface-hud.test.ts)의 첫 입력은 각각 799→829, 물약 1병 소비였다. CLI·MCP 재전달로 인한 추가 소비 0건, 경고 전달 3회에 고유 키 2개였다. 언어·동작 설정 변경으로 알림을 다시 내보내지 않았다. | 통과 |
| P2-D | [03에서 공개 설명만 사용한 에이전트의 호출](../../measurements/interface-intent/p2-03/player.json)과 당시 로컬 원본, 새 실행에서의 재생이 모두 일치했다. CLI 15건·MCP 13건과 소유자 기록 5건에서 권한 거절·공개 가능한 자원 부족·대기를 구별했다. 새 에이전트 탐색은 수행하지 않았다. | 통과 |

`node scripts/interface-intent/verify-player.mjs --check artifacts/ii/p203/player.jsonl`로 03 당시의 원본을 검증했다. 이 파일은 기존 워크트리의 로컬 기록이다. 다른 사본에서는 [검증 도구](../../../scripts/interface-intent/verify-player.mjs)를 인자 없이 실행해 보관본을 검사하고 `--replay`로 새 소유자와 대조할 수 있다. [01의 HUD·CLI·MCP 대조군](p2-analysis.ko.md#재현-방법) 출력도 03에서 저장한 세 파일과 바이트 단위로 같았다.

| 실행 범위 | 통과 건수 |
| --- | --- |
| `npm run test:interface` · `node --import tsx --test tests/interface-channels.mjs` · `node --import tsx --test tests/interface-mcp.test.mjs` | Interface 77건, 세 매체 통합 5건, MCP 4건. 실행 로그에서 P0·P1의 13개 ID와 P2-A~D를 확인했다. |
| [지정 11개 파일](development.ko.md#검증과-인계) · [기존 CLI·표현 회귀](#p2-01-실행-기록) · [추가 CLI](#p2-03-실행-기록) | 지정 54건, 기존 두 집합 75건·10건, 추가 CLI 19건. 시나리오 Intent v1과 Network v1을 포함한다. |
| [첫 회차 확장 회귀](#05-실행-기록) · `tests/multi-world-interfaces.mjs` | 31개 파일 161건 · 통합 1건. 회복·구매·직접 호출 대조와 `headless.ts probe`의 저장값도 일치했다. |
| [표본·계측 시험](#p2-04a-실행과-재개) · 문서·입문 가이드와 기존 및 P2 측정·판정 검산 | 표본·계측 7건, 문서와 측정·판정 26건. `node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts tests/interface-{results-crosscheck,measurement,decision,p2-measurement,p2-baseline,p2-decision}.test.mjs` |
| `npm test` | 2,074건 통과. 실패·취소·건너뜀 0건. 시험 집합 간에 중복이 있다. |

**최초 차이와 확인 범위.** 제품·원자료 불일치는 없었다. 추가 문서 검사에서 [검증 예제](verification.ko.md#실행-방법)를 입력 없이 실행해 `definition is not defined`가 발생했다. 안내대로 보강본의 목표·승인·판정 JSON을 주입하자 세 사례가 모두 통과했다. README 2건, 01 실험 9건, [P2 기대 응답 대조](p2-outputs.ko.md#기대값의-원자료-확인)도 통과했다. [기존 미포함 범위](#05-실행-기록)인 W2와 실행 시계·멀티 월드 실행 시험 두 파일은 필요한 모듈과 파일이 이 워크트리에 없어 확장 회귀에서 제외했다. 브라우저와 실기기 접근성은 미실행이다.

### P2 04B 종료 판정

[기능 검증](#p2-04b-기능과-회귀)을 통과한 뒤에만 `quality: 'pass'`를 입력했다. [판정 함수](../../../scripts/interface-intent/decision.mjs)에 검산된 04A 집계와 빈 변경안 이력을 전달했다.

```sh
node --input-type=module - <<'JS'
import { verify } from './scripts/interface-intent/p2-protocol.mjs'
import { decideP2 } from './scripts/interface-intent/decision.mjs'
const metrics = verify()
console.log(JSON.stringify(decideP2({ quality: 'pass', metrics }, [])))
JS
```

```json
{"reason":"complete","used":0,"stalled":0,"best":0,"bestK":0,"upperNs":3904327500}
```

**완료.** 마지막 결과와 최선의 적합 결과는 모두 [04A 기준](../../measurements/interface-intent/p2-04a/summary.json)이다. K=0이고 16건 전체 p95 중앙값은 3,149,782,500ns로 상한 3,904,327,500ns 이하다. 시도 0/3, 연속 미달 0/2, 남은 미달 조건은 없다. 제품·계측기·시험·원자료를 변경하지 않았다. 04B의 별도 성능 표본은 없다.

### P2 05 Ultra 인계

**다음 블록은 [P2 05 Ultra](prompt.ko.md#p2-05-ultra)다.** 04B의 [기준 검산](#기준-원자료와-제품-일치-확인)은 `73179b59`, [기능과 종료 판정](#p2-04b-종료-판정)은 `a6df4bc1`에 기록했다. 05는 아래 근거를 독립적으로 대조한다.

1. [P2-A~D 시험 방법](development.ko.md#p2-03의-시험-방법)과 [기대 출력](p2-expected.json)을 기준으로 새 실행에서 같은 주문·회복의 공개 값, 행동 인자, 거부 정보와 경고 키·접근성 대체 경로를 확인한다. 읽기 전용의 무변경과 [실제 도구 사용 기록](../../measurements/interface-intent/p2-03/player.json)을 따로 대조한다.
2. [첫 회차 13개 조건](#13개-조건의-독립-대조)과 [회귀 결과](#p2-04b-기능과-회귀)를 확인한다. [B01~B14](#원문-시나리오별-검증-범위)에서 P2로 늘어난 검증 범위와 남은 항목을 구분한다.
3. [04A 원자료 다섯 개](#시간과-검산)에서 예열을 제외하고 K와 실행별 p95, 중앙값과 U를 다시 구한다. 새 측정 없이 [04B의 변경안 0개 판정](#p2-04b-종료-판정)과 일치하는지 확인한다.

P2 완료와 P3 진입은 05의 교차 검증에 남겨 둔다.

## P2 05 교차 검증 결과

**2026-12-26 · Ultra · P2 완료.** [P2-A~D](development.ko.md#p2-03의-시험-방법), [첫 회차 13개 조건](#13개-조건의-독립-대조), 기존 회귀와 04A·04B 판정이 모두 일치했다. 세 매체에서 응답을 잃은 주문을 열어도 추가 지출은 0코인이었다. 별도 에이전트가 공개 콘솔에서 회복·구매를 새로 탐색했다.

기존 `feat/interface-intent`의 `30a21816`에서 미커밋 변경 없이 시작했다. macOS 26.2 arm64, Apple M1 Max, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15, Python 3.14.5에서 검증했다. 게임 시계와 입력은 고정했고 난수 시드는 없다. 연결에서 발급한 식별자는 같은 실행 안에서 대응을 유지했다. 제품·예제·측정기·기존 원자료는 변경하지 않았다.

### P2-A부터 D까지의 독립 대조

[세 매체 통합 시험](../../../tests/interface-channels.mjs)에 접수와 회복 경계(`57bd8245`), 읽기 전용과 권한 전환(`722866a7`)을 보강했다. 실제 HUD, 빌드한 CLI 프로세스와 표준 입출력 MCP를 같은 소유자에 연결했다. [기대값](p2-expected.json)과 대조할 때 CLI의 종료 코드·두 출력, MCP의 구조화 결과·텍스트와 오류 표시도 확인했다.

| 시험 | 입력과 기대값 | 관측과 소유자 기록 | 판정 |
| --- | --- | --- | --- |
| P2-A | 단가 4, `buy(2)`, 인자 1~3개, 목표 보유 ≥ 2. 0·20·50ms와 응답 유실을 비교한다. | 세 경로 모두 재고 8−2=6, 잔액 20−8=12, 보유 2, 확정본 1이었다. 20→50ms에 복제본만 0→2였다. 유실 시 수량은 달성, 지출은 `null`, 예약 8이었다. helper가 확인하자 기록 2→3, 예약 0, 지출 8이었다. 재확인해도 원요청 1건, 지급 `[2]`였다. | 통과 |
| P2-B | Ada의 결과를 준비한 뒤 전송 전에 Bo로 바꾼다. 별도 실행에서 정책 0판 그대로 권한을 축소·복원한다. | CLI·MCP 모두 준비한 주문을 폐기하고 `interface.stale`을 돌려줬다. Bo의 값은 재고뿐이고 참조는 비었다. 중첩 오류·옛 잔액 노출 0건. 복원 전후와 축소 시점의 기준 3개는 모두 달랐다. 옛 기준의 지급 0건, 새 기준의 1개 구매는 한 번만 적용됐다. | 통과 |
| P2-C | 체력 조건은 `5 × hp ≥ 4 × maxHp`다. 물약 1병은 30을 회복한다. 동일 입력 ID의 재전달과 행동 교체를 구별한다. | 799→800에서 표시 80%가 유지되고 막대 0.799→0.8, 세 경로의 판정은 거짓→참이었다. 별도 표본의 버튼·Enter·패드는 각각 799→829였다. Enter 뒤 CLI·MCP의 물약 재전달은 기존 결과, 마법으로 바꾼 두 요청은 모두 `interface.conflict`였다. 물약 1병·마나 1·영수증 1건이 남았다. | 통과 |
| P2-D | 소스·내부 API·표본·기대 명령·식별자를 주지 않고 공개 설명과 다섯 과제만 전달한다. | 새 탐색에서 허용된 물약과 구매 단위를 찾았다. 최초 주문 대기, 관전자 권한 거절, 구매 자원 부족, 구체적 원인을 알 수 없는 거절을 구별했다. [두 탐색의 기록](#p2-d-실제-탐색과-재생)을 각각 재생해 소유자와 대조했다. | 통과 |

- **주문 수명.** [주문 상태표](p2-contract.ko.md#주문을-여는-절차)대로 접수 1판은 `accepted / none`이고 수량·비용·종합이 대기다. 취소와 900,000µs 만료는 각각 `cancelled`와 `rejected`로 2판이 됐다. 모두 지출·예약·지급 0이었다. [기존 실행 시험](../../../tests/interface-live.test.ts)에서 승인 충돌, 3판 귀속, 알림 실패, 재고 소진과 영수증 소실 뒤 예약 유지도 확인했다.
- **읽기 전용.** 권한을 제한한 CLI와 MCP에서 금지된 호출 전후로 목록·관측·대기 주문·경고를 조회했다. 매체마다 소유자에게 전달된 8건은 모두 읽기였다. 원장, 시계, 재고·잔액·보유, 지급, 정찰병, 미확인 경고·전달 이력에 차이가 없었다. [MCP 등록과 잘못된 호출](../../../tests/interface-mcp.test.mjs)도 별도로 검사했다. 일반 도구 13→6개, Interface 전용 4→2개였다.
- **접근성.** [경고 수신 기록](../../../tests/interface-live.test.ts)에서 `Alerts.1.0 → Alerts.1.0 → Alerts.2.0`의 발행 키는 두 개다. 첫 키의 ‘위험’ 자막·소리·섬광과 둘째 키의 24px ‘Danger’ 자막·보조 텍스트가 각각 한 번이었다. [HUD 시험](../../../tests/interface-hud.test.ts)에서 실패 경로만 재시도했고 이력 공백을 재생하지 않았다. 설정 변경으로 인한 새 명령·발행은 0건이었다.

### P2-D 실제 탐색과 재생

[03의 탐색](../../measurements/interface-intent/p2-03/player.json)은 CLI 15회·MCP 13회였다. [05의 새 탐색](../../measurements/interface-intent/p2-05/player.json)은 별도 에이전트가 [콘솔](../../../scripts/interface-intent/player.mjs)에서 MCP 도움말을 먼저 열고 CLI 4회·MCP 23회를 호출했다. 시험자는 소유자 상태를 별도 파일 디스크립터로 받았다. 아래 번호는 05의 호출 순서다.

| 호출 | 플레이어가 공개 정보로 내린 판단 | 소유자의 독립 확인 |
| --- | --- | --- |
| 1~8 | 물약 1병 사용 후 829/1,000. 구매는 1~3개, 실행 가능성은 미확인이다. 기존 `R1`에서 이미 2개를 가졌지만 8코인은 예약 중이다. | 물약 2→1, 마나 1 유지. 원장 미확인, 예약 8, 지급 `[2]` |
| 9~12 | helper가 별도로 확인한 원주문이 적용됐다. 요청 1회, 비용·종합 달성이다. | 같은 잔액 12·보유 2·지급 `[2]`, 예약 0·지출 8 |
| 13~18 | Bo에게 행동과 쓰기 권한이 없다. 1개 요청은 `interface.denied`다. | 주문·지급 0건, 재고 8 유지 |
| 19~24 | 새 기준으로 1개를 요청했다. 접수는 성공했으나 결과는 `rejected`, 공개 사유는 `supply.insufficient`다. | 시험자가 설정한 단가 21이 잔액 20을 넘었다. 잔액·재고 유지, 지급 0건 |
| 25~27 | `network.actionRejected`와 현재 재고 0만으로 당시 원인을 확정할 수 없다. | 거절, 지출·지급 0. 비공개 사유는 응답에서 제외됐다. |

[검산 도구](../../../scripts/interface-intent/verify-player.mjs)의 `--crosscheck`는 05 보관본의 해시를 검사한다. 도움말 순서·전송 봉투·입력 ID를 대응시키고 03에서만 실행한 마지막 사건 조회를 분리하면 27개 응답과 소유자 기록 5개가 일치한다. 새 실행에서 각 탐색의 원래 호출 순서도 그대로 재현했다. 재생은 신규 탐색 횟수에 넣지 않았다. 로컬 기록 사본에 비공개 사유, 중복 지급, 발견 전 ID 사용을 각각 넣자 세 경우 모두 검산에 실패했다.

### P2 성능 원자료와 종료 판정

[04A의 다섯 JSONL](#시간과-검산)과 [환경](../../measurements/interface-intent/p2-04a/context.json)을 읽었다. 서로 다른 PID 5개, 실행마다 예열 10개를 제외하고 100개씩 총 500표본을 사용했다. Python으로 시간 오름차순 95위, 별도 SQLite 집계로 내림차순 6위를 구했다. 저장된 [집계](../../measurements/interface-intent/p2-04a/summary.json)의 17개 항목과 원자료 해시가 일치했다.

| 실행 | 1 | 2 | 3 | 4 | 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| p95 표본의 원본 `index` | 59 | 64 | 73 | 45 | 65 |
| 16건 전체 p95(ns) | 2,917,040,625 | 3,149,782,500 | 3,904,327,500 | 3,477,522,167 | 3,043,309,417 |

- **K=0.** HUD 4,000건, CLI 2,000건, MCP 2,000건 모두 권한을 검사했다. 표본마다 1·2·9·10번째에서만 구성했다. Ada·Bo와 정책 0·1판 조합별 500회, 합계 2,000회다. 각 표본의 네 묶음에서 따로 구한 `max(0, n − 1)`이 모두 0이었다. [실제 경로 재현](../../../scripts/interface-intent/repeat.mjs)에서도 16건의 응답과 구성 4회가 일치했다.
- **시간 상한 충족.** 실행별 p95 중앙값 3,149,782,500ns는 최댓값 U 3,904,327,500ns보다 754,545,000ns 낮았다. U보다 오래 걸린 개별 표본 8개도 집계에 포함했다. 최장 7,866,842,917ns였다. 이 기준은 정책 교체와 재연결을 포함한 16건 묶음의 p95 중앙값에 적용한다.
- **04B 판정 일치.** `git diff --name-only 3d0389fd..30a21816`에는 문서 6개만 있었다. [04B 종료 명령](#p2-04b-종료-판정)을 재실행해 `complete`, 변경안 0개, 연속 미달 0개, 최선 K=0을 확인했다. 04B의 별도 시간 표본은 없다. 05도 추가 측정 없이 04A 한 세트를 검산했다.

### P2 05 실행 기록

모두 워크트리 루트에서 실행했다. 아래 최종 명령은 각각 종료 코드 0이었다. 시험 집합이 겹치므로 통과 건수는 합산하지 않는다. 로컬 로그와 원본은 `artifacts/ii/p205/`에 두었다.

| 명령과 재현 근거 | 결과 |
| --- | --- |
| [03의 빌드 네 명령](#p2-03-실행-기록)과 `npm run check` | 코어·CLI 빌드 및 타입 검사, 공개 진입점 94개 일치. 코어, CLI 17개 파일, MCP, 측정 드라이버와 의존성 잠금 파일의 해시가 04A와 같았다. |
| `npm run test:interface` · `node --import tsx --test tests/interface-channels.mjs` · `node --import tsx --test tests/interface-mcp.test.mjs` | Interface 77건, 통합 5건에서 보강 후 9건, MCP 4건. 실행 로그에서 P0-A~D·P1-A~I·P2-A~D 확인 |
| [첫 회차 05](#05-실행-기록)의 두 예제·직접 호출·검산과 [변경 전후 대조](#변경-전후-직접-호출) | `708aa0f936d4`를 다시 빌드했다. 이전 코어·현재 코어·현재 소스의 직접 호출 출력이 바이트 단위로 같았다. 두 예제의 8회 반복 읽기에서 초과 평가 각 0건 |
| [지정 회귀](development.ko.md#검증과-인계) · [기존 CLI·표현](#p2-01-실행-기록) · [추가 CLI와 멀티 월드](#p2-03-실행-기록) · [확장 회귀](#05-실행-기록) | 11개 파일 54건, 75건·10건, 19건·1건, 31개 파일 161건. 시나리오 Intent v1·Network v1 포함 |
| [01의 별도 실행](p2-analysis.ko.md#재현-방법)과 [문서 대조군](#p2-04b-기능과-회귀) | HUD·CLI·MCP 출력이 03과 바이트 단위로 같았다. README 2건·01 실험 9건·검증 예제 3건·기대 출력 1건 통과 |
| [04A의 계측과 고정값 시험](#p2-04a-실행과-재개) · [04B의 문서·측정 시험](#p2-04b-기능과-회귀) | 계측 7건, 원자료·판정 10건, 문서·입문 가이드 및 두 회차 측정·판정 26건 |
| `npm test` | 시험 보강 전후 각각 2,074건 통과, 실패·취소·건너뜀 0건. 실제 세 매체 통합 시험은 위 별도 명령으로 실행했다. |

```sh
node scripts/interface-intent/verify-player.mjs --replay
node scripts/interface-intent/verify-player.mjs --crosscheck
node --import tsx scripts/interface-intent/repeat.mjs --verify
node scripts/interface-intent/p2-measure.mjs verify | cmp - docs/measurements/interface-intent/p2-04a/summary.json
```

두 탐색의 로컬 원본도 `verify-player.mjs --check artifacts/ii/p203/player.jsonl`과 `verify-player.mjs --crosscheck artifacts/ii/p205/player.jsonl`로 대조했다. 다른 사본에서는 위 네 명령으로 보관본을 검증할 수 있다.

**쓰기 세션 계수.** 별도 임시 폴더를 각각 `NODE_V8_COVERAGE`로 지정해 `node --import tsx --test --test-name-pattern='read-only never forwards' tests/interface-mcp.test.mjs`와 `node --import tsx scripts/interface-intent/p2-mcp.mjs`를 실행했다. `scripts/runtime-mcp.mjs`를 실행한 자식별로 `dist/core/declaration/state.js`의 이름이 `run`·`close`인 함수의 첫 범위 호출 수를 합했다. Interface 읽기 전용과 일반 읽기 전용 모두 0·0회였다. 일반 쓰기 허용 대조군은 각각 4·2회였다. 실패한 시도와 내부 종료 메서드도 포함하는 호출 수다.

**최초 차이와 범위.** 제품 동작과 저장된 수치의 불일치는 없었다. 기존 시험에서 세 경로의 접수·취소·만료 응답, 전송 직전 권한 전환과 동일 입력 ID의 행동 교체를 직접 대조하도록 보강했다. 처음에는 샌드박스에서 tsx의 IPC 파이프 생성이 막혀 허용된 환경에서 재실행했다. 직접 호출 대조용 임시 경로를 절대 경로로 바꾸자 기준 코어 경로가 중복돼 기존 절차의 상대 경로로 다시 실행했다. [W2와 확장 시험 두 파일](#05-실행-기록)은 이 워크트리에 없어 제외했다. 접근성은 엔진의 Screen과 시험 수신자까지 확인했다. 브라우저·실제 보조기기·사용자 평가와 외부 인증·결제는 미실행이다.

### P2 완료 시점의 시나리오별 검증 범위

[원문 53절](proposal.ko.md#53-기능-벤치마크-시나리오)과 [첫 회차 결과](#원문-시나리오별-검증-범위)를 대조했다. 이번에 B02와 B14를 추가로 재현해 **재현 6개, 부분 확인 7개, 미검증 1개**다. 재현 범위는 이 워크트리의 고정 입력과 공개 경로다.

| ID | 판정 | 이번 실행에서 확인한 근거 | 남은 범위 |
| --- | --- | --- | --- |
| B01 | 부분 | P2-C에서 같은 체력과 조건을 HUD·CLI·MCP로 읽었다. 80% 표시가 같은 두 표본도 구별했다. | P5-A의 카메라·월드 표시 |
| B02 | 재현 | [버튼·패드·Enter](../../../tests/interface-hud.test.ts)와 [에이전트](#p2-d-실제-탐색과-재생)가 같은 권한으로 각각 물약 1병을 사용해 30씩 회복했다. | 실기기와 추가 입력 장치 |
| B03 | 부분 | P1-B에서 물약과 마법을 제안하고 허용된 물약만 실행했다. | P3-B·P4-A의 범위 내 교체와 기한·사용액 보존 |
| B04 | 재현 | [회복 독립 시험](../../../tests/interface-recovery-crosscheck.test.ts)에서 명령이 성공해도 70/100은 미달이었다. | P4-B의 다중 목표 판정 |
| B05 | 부분 | P1-H에서 영역과 한도를 고쳐 옛 승인으로 변경할 수 없었다. | P3-A의 실제 편집기와 도우미 간 수정 공유 |
| B06 | 재현 | P2-B에서 관전자·읽기 전용·이전 권한의 쓰기를 막았다. 승인 회수 뒤에는 이미 확정한 지출만 남았다. | P3-B·C의 범위 위임과 경합 |
| B07 | 부분 | [건설 주문](README.md#건설-주문-실험)의 두 번째 변경과 P1-G의 같은 승인 재사용을 막았다. | P3-C의 독립 계획 간 예산 경합과 영역 충돌 원인 |
| B08 | 부분 | [W1](execution.ko.md)의 같은 저장본에서 회복 수단을 비교하고 P1-D의 선행 입력을 재검사했다. | P4의 계획 선택·지원 범위와 실제 적용 전 재검증 |
| B09 | 재현 | 화면 없는 회복과 [화면 객체 없이 승인한 구매](../../../tests/interface-purchase-crosscheck.test.ts)가 기존 결과를 유지했다. | 후속 회차의 화면 없는 실행 회귀 |
| B10 | 재현 | 위임 없이 HUD에서 물약을 썼다. [직접 호출](#변경-전후-직접-호출)의 상태·출력은 도입 전과 같았다. | 후속 회차의 직접 호출 회귀 |
| B11 | 미검증 | 기본 HUD와 시험 수신자까지 검사했다. | P5-B의 외부 제작자 위젯 교체와 공개 의존성 |
| B12 | 부분 | [격리 시험](../../../tests/interface-scout.test.ts#L227)에서 미리보기의 파일·전송·지급 감시 횟수는 0이었다. | P4-C의 실제 외부 어댑터별 차단 |
| B13 | 부분 | P2-A에서 의도를 4판으로 수정한 뒤 늦게 확인한 지출은 원래 의도 3판에 한 번만 귀속됐다. | P3-D·P4-D의 복원과 재계획 |
| B14 | 재현 | [05 실제 도구 호출](../../measurements/interface-intent/p2-05/player.json)에서 소스 없이 두 행동을 찾고 권한 거절·자원 부족·대기를 구별했다. 사유가 숨겨진 거절은 원인 미상으로 남겼다. | 새 도메인·도구에 대한 일반화 |

### P3 01 Ultra 인계

**다음 블록은 [P3 01 Ultra](prompt.ko.md#p3-01-ultra)다.** [P2 교차 검증](#p2-05-교차-검증-결과)은 `1f67280c`까지 기록했다. P3에서는 [공동 편집과 위임](development.ko.md#p3-공동-편집과-위임)의 네 시험별로 현행 동작과 첫 차이를 남긴다.

| 시험 | 출발 자료 | 01에서 재현할 차이 |
| --- | --- | --- |
| P3-A | [에디터 검토](../../../packages/editor/tests/commands.test.ts)와 [인자 편집](../../../tests/interface-approval.test.ts) | 패널 이동과 실제 수량·영역·한도 수정에서 판본과 이전 승인이 어떻게 달라지는지 비교한다. |
| P3-B | [한 단계 승인](../../../packages/engine/src/interface/approval.ts)과 [위임 기준](proposal-v2.ko.md#사람과-ai-사이의-위임) | 제안만 허용한 경우와 승인한 수단을 교체할 때의 권한·효과 범위를 추적한다. |
| P3-C | [상점의 접수와 취소](../../../examples/interface-intent/shop.ts) | 한도 8에 각각 6을 쓰는 두 계획을 양쪽 순서로 접수한다. 취소·회수 전후의 예약액과 사용액이 어디에 남는지 기록한다. |
| P3-D | [저장형 방](../../../packages/cli/tests/rooms.test.ts)과 [원주문 확인](../../../tests/interface-live.test.ts) | 접수 직후와 확정 직후에 각각 저장·복원하고 재접속해 원래 판본·기한·횟수·비용·이전 세대의 쓰기와 복구 공백을 확인한다. |

## P3 01 분석 결과

**2026-12-26 · Ultra · 분석 통과.** 기존 `feat/interface-intent`의 `b53974c2`에서 시작했다. 시작 시 미커밋 변경은 없었다. [공동 편집과 위임의 현행 경로](p3-analysis.ko.md)에 [P2에서 인계한 네 시험](#p3-01-ultra-인계)의 재현 입력과 최초 차이를 남겼다. 아래 판정은 현행 경로와 누락 항목을 확인한 결과다. P3 제품 시험은 아직 완료하지 않았다.

| 시험 | 기대와 실제로 확인한 최초 차이 | 01 분석 |
| --- | --- | --- |
| P3-A | [편집 결과를 같은 의도에 반영](p3-analysis.ko.md#편집기에서-주문까지). 패널 이동은 게임 판본을 보존하지만 검토는 만료된다. 해안과 한도 10,000→8,000을 편집해 4판을 얻었다. 별도 구매 수량 2→1 편집을 호스트에 전달하지 않으면 3판 주문이 실행된다. 직접 반영하면 실행 시 거절된다. 도우미의 주문 조회에는 4판이 없다. | 통과 |
| P3-B | [제안·고정 승인·범위 안의 교체](p3-analysis.ko.md#회복-수단과-선행-단계). 물약 1병만 소모, 마나 소비 0, 체력 50→80이다. 수단마다 별도 승인이 생기고 제안 전용 역할과 재계획 범위를 지정할 수 없다. 편집기의 선행 검사와 게임 위임은 분리돼 있다. | 통과 |
| P3-C | [한도 8, 비용 6 두 건](p3-analysis.ko.md#한도-8을-두-계획이-쓸-때). 공동 예산으로는 1건만 접수해야 하지만 두 승인 호스트는 양쪽 순서 모두 두 번째 접수에서 합계 12를 예약했다. 실행 전 회수·취소로 6을 해제해도 앞선 초과가 남는다. 접수 전후 취소는 요청 횟수 0과 1로 구별됐다. | 통과 |
| P3-D | [접수 직후와 확정 직후의 복원](p3-analysis.ko.md#재접속과-저장본-복원의-차이). 같은 호스트는 재접속 후 900,000µs 경계와 원래 3판 지출을 지켰다. 방은 옛 쓰기를 거절하지만 접수 때부터 위임 이력을 구별할 수 없다. 구매 뒤 게임만 복원하면 원문 확인이 `network.unprocessed`이고 방 전체를 복원하면 성공이다. | 통과 |

### P3 01 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다. [P2 04A 기준 정보](../../measurements/interface-intent/p2-04a/context.json)의 환경·잠금 파일·코어·CLI 17개 파일·MCP·측정 드라이버와 현재 해시가 일치해 기존 빌드를 사용했다. 측정은 새로 하지 않았다. 저장 방 대조에 시드 7을 지정했다. 나머지는 고정 입력과 기본 시드를 쓰고 매 실행 달라지는 공개 대상 ID는 해당 실행에서 대조한 뒤 출력에서 뺐다.

| 명령과 근거 | 최종 결과 |
| --- | --- |
| `node artifacts/cli/dist/everlight.mjs`의 `get guide`, `find guide 승인`, `describe guide language/intent`·`gameplay/network`, `get api`·`describe api` | 편집·승인·복제·저장 API의 선언, 소스와 실제 예 확인 |
| [재현 명령 6개](p3-analysis.ko.md#재현-방법), `node_modules/.bin/prettier --check scripts/interface-intent/p3-*.mjs` | [편집](../../../scripts/interface-intent/p3-edit.mjs), [위임](../../../scripts/interface-intent/p3-delegation.mjs), [예산](../../../scripts/interface-intent/p3-budget.mjs), [주문](../../../scripts/interface-intent/p3-order.mjs), [저장 비교](../../../scripts/interface-intent/p3-recovery.mjs), [CLI 방](../../../scripts/interface-intent/p3-room.mjs) 각각 새 프로세스 2회 실행. `cmp`로 JSON 바이트 일치, 형식 검사 통과 |
| `npm run check`, `npm --prefix packages/cli run check`, `npm run check:public-api` | 두 타입 검사 통과, 공개 진입점 94개 일치 |
| `npm run test:interface`, [지정 회귀 11개 파일](development.ko.md#검증과-인계) | 각각 77건, 54건 통과. 기존 영수증 보관 범위 이탈과 [48개 실행 순서](../../../tests/interface-shop.test.ts#L253) 포함 |
| `node --import tsx --test`로 `tests/interface-channels.mjs`, `tests/interface-mcp.test.mjs`, `tests/multi-world-interfaces.mjs` 각각 실행 | HUD·CLI·로컬 MCP 9건, MCP 4건, 멀티 월드 1건 통과 |
| 아래의 두 추가 회귀 명령 | 저장·주문·방·편집기·CLI 45건, 편집기 공유·변경·소유권·위치 17건 통과 |
| `node scripts/interface-intent/verify-examples.mjs`, [문서 예제 실행 절차](#05-실행-기록), [P2 출력 검증](p2-outputs.ko.md) | 회복·구매 단독·통합·기존 대조군 일치. README 2개, 기존 분석 9개, 판정·위임 3개, P2 출력 1개 실행 성공 |
| `npm test` | 2,074건 통과. 실패·취소·건너뜀 0건 |
| 아래 문서와 측정 판정 검사 | 26건 통과. 새 문서의 링크와 앵커, 이전 판정, 프롬프트 본문 30개와 완료 조건도 대조했다. |

```sh
node --import tsx --test --test-concurrency=3 \
  tests/{composition-persistence,composition-network-orders,composition-room-review}.test.ts \
  packages/editor/tests/{composer,live-world}.test.ts packages/cli/tests/{rooms,room-delivery,intent}.test.ts
node --import tsx --test --test-concurrency=3 packages/editor/tests/{share,changes,edit,ownership,position}.test.ts
node --import tsx --test tests/docs.test.ts tests/start-guide.test.ts \
  tests/interface-{results-crosscheck,measurement,decision,p2-measurement,p2-baseline,p2-decision}.test.mjs
```

최종 명령은 모두 종료 코드 0이다. 시험 집합은 겹치므로 합산하지 않는다. `npm test` 최초 실행은 샌드박스의 tsx IPC 생성 제한으로 시작 전 종료됐다. 같은 명령을 허용된 환경에서 다시 실행했다. 문서 검사 중 새 분석서로 가는 색인 링크 누락을 확인해 피처 README에서 연결하고 재검증했다.

**남은 범위.** 편집기 모델과 공유 시험을 실행했다. 실제 브라우저 탭 전송과 인증·외부 지급은 미실행이다. 기존 W2 실험은 해당 모듈이 이 사본에 없어 제외했다. B03·B05·B06·B07·B13의 P3 관련 공백은 [기존 시나리오 판정](#p2-완료-시점의-시나리오별-검증-범위)에 남는다. 제품·예제·공개 API와 기존 측정 원자료는 변경하지 않았다.

### P3 02 Max 인계

**다음 블록은 [P3 02 Max](prompt.ko.md#p3-02-max)다.** [세 가지 반례](p3-analysis.ko.md#다음-결정)를 고정 승인과 범위 위임에 각각 적용한다. 수단·효과·대상·비용·판본과 재계획 허용 범위를 비교하고 6+6 접수, 취소·변경·복원 순서마다 예약 해제와 늦은 결과의 귀속을 표로 정한다.

## P3 02 설계 결과

**2026-12-26 · Max · 설계 통과.** 기존 `feat/interface-intent`의 `0965a4fa`에서 시작했다. 시작 시 미커밋 변경은 없었다. [01에서 넘긴 반례](#p3-02-max-인계)를 [고정 계획 승인과 범위 위임](p3-contract.ko.md#같은-사례로-비교한-두-승인-방식)에 각각 대입했다. [공동 예산과 저장 순서](p3-settlement.ko.md)는 두 방식에 똑같이 적용한다. 아래의 통과 판정은 **02에서 대안과 기대값을 확정한 범위**다. 현행 제품에는 01의 차이가 남아 있다.

| 시험 | 현재 실행에서 확인한 차이 | 03에서 적용할 결정 | 02 설계 |
| --- | --- | --- | --- |
| P3-A | 해안 영역과 한도는 4판으로 바뀌었다. 별도 상점에서 수량을 고친 직후에도 3판 예약 8이 남고, 호스트에 수정본을 주지 않으면 잔액 12가 된다. | [공동 편집](p3-contract.ko.md#p3-a--사람과-도우미가-같은-판본을-편집하는-절차)은 소유자가 수정과 이전 승인 폐기를 함께 확정한다. 미전송 예약은 이때 0, 잔액은 20이다. 배치만 바뀌면 실행 승인을 유지한다. | 통과 |
| P3-B | 미리보기 체력은 물약 80·마법 90이다. 고정 승인은 물약 1병만 소비한다. 허용된 교체와 선행 단계 검사는 연결돼 있지 않다. | [회복 수단과 교체 규칙](p3-contract.ko.md#회복과-구매의-허용표)을 묶는다. 기본 교체 0회, 명시한 경우만 첫 접수 전 무료 회복소→물약 1회다. 새 계획에서 선행 조건을 다시 확인한다. | 통과 |
| P3-C | [현행 경합](p3-analysis.ko.md#한도-8을-두-계획이-쓸-때)은 양쪽 순서 모두 두 번째 접수에서 처음 초과했다. 예약 12, 최종 지출 12다. | [한도 8·접수 2회](p3-settlement.ko.md#66과-44의-양쪽-순서)에서 6+6은 첫 접수만 성공해 지출 6, 4+4는 둘 다 성공해 지출 8이다. [취소](p3-settlement.ko.md#취소회수변경-순서표)로 예약을 풀어도 접수 횟수와 거절 이력은 유지한다. | 통과 |
| P3-D | 방만 저장하면 접수 직후부터 위임 없는 경우와 바이트가 같다. 살아 있는 호스트에서 동일한 미확인 원장이 실행 단가에 따라 6 또는 8로 정산됐다. | [복원할 기록과 인수 순서](p3-settlement.ko.md#재접속과-복원-순서표)를 정했다. 미전송이 입증된 `R1`만 재동의로 이어받는다. 근거가 없으면 예약을 보존한다. 늦은 결과는 [최초 의도 3판](p3-settlement.ko.md#늦은-결과의-귀속과-공개)에 한 번 귀속한다. | 통과 |

### P3 02 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 검증했다. [P2 04A 환경](../../measurements/interface-intent/p2-04a/context.json)과 잠금 파일·코어·CLI 17개 파일·MCP·측정 드라이버의 해시를 다시 대조해 기존 빌드를 사용했다. 저장 방은 시드 7, 시각 100,000µs에서 열고 나머지는 01의 고정 입력과 기본 시드를 썼다. 검산에 쓴 명령과 입력을 문서에 보존했다. 실행별 출력은 로컬 `artifacts/ii/p302/`에 뒀다.

| 명령과 근거 | 실제 결과 |
| --- | --- |
| `node artifacts/cli/dist/everlight.mjs`의 `get guide`, `find guide 승인`, `describe guide`, `get api`와 `describe api` | 의도·네트워크·저장 가이드, 승인·편집·권한·방의 공개 선언을 소스 및 시험과 대조 |
| [01 재현 명령 6개](p3-analysis.ko.md#재현-방법), `cmp`로 01의 같은 이름 JSON과 비교 | `edit`·`delegation`·`budget`·`order`·`recovery`·`room` 모두 바이트 일치. 01과 재실행 사이의 최초 불일치 없음 |
| [문서 검산 명령](p3-cases.ko.md#01의-실행값과-02의-계산을-대조하는-방법) | 여섯 입력 재실행, 두 단가 × 두 제출 순서의 경합표 수치 일치, 1,000,001µs에 확인한 원래 비용 6·8 일치. `compare.log` |
| `node --input-type=module`로 경합표 복사본의 셀을 한 번에 하나만 변경해 같은 계산과 대조 | 예약 6→12, 거절 주체 반전, 4+4 중 한 건 거절, 사용 6→12, 지급 `[2]→[2,2]`를 각각 탐지. `fault.log` |
| `node --import tsx --input-type=module`에서 [기존 편집기](../../../scripts/interface-intent/p3-edit.mjs#L23)의 `view`에 [이동 입력 8개](development.ko.md#p3-03의-시험-방법) 적용 | 배치 판본 1→9, 게임 판본은 매회 0. `panel.json`. 기존 편집기에서 이동이 실제로 일어나는지 확인했다. 위임 계획 재생성은 미계측이다. |
| `npm run check`, `npm --prefix packages/cli run check`, `npm run check:public-api`, `node scripts/interface-intent/verify-examples.mjs` | 타입 검사 두 건, 공개 진입점 94개, 회복·구매 단독·통합·기존 대조군 일치 |
| `npm run test:interface`, [지정 회귀 11개 파일](development.ko.md#검증과-인계), `node --import tsx --test`로 `tests/interface-channels.mjs`·`tests/interface-mcp.test.mjs`·`tests/multi-world-interfaces.mjs` 각각 실행 | 각각 77건, 54건, 9건, 4건, 1건 통과 |
| [01 실행 기록의 추가 회귀와 문서 검사 세 명령](#p3-01-실행-기록), `npm test` | 저장·편집·CLI 45건, 편집기 공유 등 17건, 문서·측정 판정 26건, 전체 2,074건 통과. 전체 실패·취소·건너뜀 0건 |

최종 검증 명령은 모두 종료 코드 0이다. 시험 집합은 겹치므로 합산하지 않는다. `npm test`는 샌드박스의 tsx 로컬 IPC 제한으로 첫 시도에서 시험 시작 전 종료 코드 1을 반환했다. 허용된 환경에서 같은 명령으로 다시 실행했다. `git diff --check`, 추가 링크와 앵커, 프롬프트 본문 30개, 기존 완료 조건과 Persistent 기준의 보존 여부를 확인했다.

**미실행.** 이번 변경은 설계와 검증 문서에 한정했다. 무료 회복소는 03의 새 시험 입력이다. 실제 공동 편집 화면, 범위 실행, 공유 원장, 저장 후 인수, 브라우저·외부 인증·외부 지급은 이번에 검증하지 않았다. P3의 04A 성능 측정도 시작하지 않았다. [B01~B14의 이전 검증 범위](#p2-완료-시점의-시나리오별-검증-범위)는 유지한다.

### P3 03 Ultra 인계

**다음 블록은 [P3 03 Ultra](prompt.ko.md#p3-03-ultra)다.** [편집기 검토와 수정, 호스트의 승인·위임·예산, 저장과 복원](development.ko.md#p3-03의-시험-방법)을 나눠 구현한다. [P3-A~D 대조군](p3-cases.ko.md)과 [두 계획에 수정·인수가 겹치는 경우](p3-settlement.ko.md#두-계획에-변경과-복원이-겹칠-때)를 실제 경로로 시험한다. 기존 회귀를 다시 확인하고, 패널 8회 이동과 수량 수정 1회의 계획 생성 계수를 구분해 04A에 남긴다.

## P3 03 구현 결과

**2026-12-26 · Ultra · 구현 통과.** 기존 `feat/interface-intent`의 `708f376e`에서 시작했다. 시작 시 미커밋 변경은 없었다. [공개 선언](../../../packages/engine/src/interface/delegation-types.ts), [위임 호스트](../../../packages/engine/src/interface/delegation.ts), [저장과 복원](../../../packages/engine/src/interface/delegation-room.ts), [편집기 패널](../../../packages/editor/src/ui/PlanReview.tsx)을 연결했다. 마지막 제품 변경은 `56e69901`이다.

| 시험 | 확인할 동작 | 실행 결과와 증거 | 판정 |
| --- | --- | --- | --- |
| P3-A | 편집자가 같은 판본을 보고 각자 초안을 만든다. 먼저 확정한 수정만 적용되고 배치 변경은 승인을 유지한다. | [두 편집자](../../../tests/interface-plan-editor.test.ts)의 순서를 바꿨다. `west-coast`→`east-coast`와 10,000→8,000을 함께 확정하면 3판→4판이다. 도우미의 다음 읽기에 반영되고 옛 수정·승인의 효과는 0건이다. [두 패널](../../../packages/editor/tests/plan-review.test.ts)의 초안은 분리된다. 구매 수량을 바꾸면 미전송 예약은 8→0, 잔액은 20이다. | 통과 |
| P3-B | 제안 전용과 고정 승인은 임의 실행·교체를 막는다. 범위 위임은 첫 접수 전에 명시한 교체만 허용한다. | [회복 실행](../../../tests/interface-delegated-scout.test.ts)에서 열린 회복소는 무료다. 닫힌 경우 허용된 회복소→물약 교체 1회와 새 `check`를 거쳐 체력 50→80, 물약 1→0, 마나 1 유지다. [선행 검사](../../../tests/interface-delegation.test.ts)를 건너뛰거나 다른 주체·대상에 빌려 쓰기, 접수 후 교체, 금지된 소비는 모두 0건이다. | 통과 |
| P3-C | 목표 4개, 접수 2회, 공동 한도 8에서 예약과 사용의 합을 지킨다. 취소·권한 회수로 미전송분만 해제한다. | [고정·범위와 A→B·B→A](../../../tests/interface-shared-budget.test.ts) 모두 6+6은 첫 건만 접수해 사용 6, 잔액·보유·재고 14·2·6, 출력 `[2]`다. 4+4는 둘 다 접수해 사용 8, 12·4·4, `[2,2]`다. 최종 예약은 모두 0이다. 취소해도 접수 횟수가 돌아오거나 거절된 주문이 자동 실행되지 않았다. | 통과 |
| P3-D | 접수·확정 뒤 인수하면 옛 쓰기를 차단한다. 기한·횟수·비용은 보존하고 늦은 결과를 최초 승인에 한 번 귀속한다. | [저장 시험](../../../tests/interface-delegation-room.test.ts)에서 같은 판본의 경쟁 인수는 하나만 성공했다. 조건부 저장 전후 응답 유실과 취소 경합을 확인했다. 근거가 없으면 미확인으로 예약을 유지했다. [SQLite 4세대](../../measurements/interface-intent/p3-03/restart.json)에서 4판으로 수정한 뒤 3판에만 6을 정산했다. 재확인 시 추가 차감·지급 0건이다. | 통과 |

**01과 처음 갈라지는 지점.** [이전 경로](p3-analysis.ko.md)는 별도 편집 결과를 호스트에 전달하지 않으면 옛 주문이 8을 썼고, 독립 승인 두 개가 12를 예약했다. 방의 저장본만으로는 어느 위임이 주문을 냈는지 알 수 없었다. 이제 `createDelegationHost`는 한 위임 안에서 수정 확정과 승인 폐기를 함께 처리하고 두 번째 접수 전에 공용 잔여액을 검사한다. `openDelegationRoom`은 [저장형 상점](../../../examples/interface-intent/delegated-shop.ts)에서 Network v1 방과 원장, 원주문별 실제 차감 기록을 같은 저장 번호로 확정한다. 기존 Intent v1·Network v1과 직접 실행 경로를 유지했다. 새 코어 기본 연산은 추가하지 않았다.

**복원 절차.** [프로세스 네 개](../../../scripts/interface-intent/p3-restart.mjs)가 순서대로 임시 SQLite 파일 하나만 이어받았다. 시드 7, 100,000µs에 `R1`을 접수해 8을 예약했다. 두 번째 소유자는 미전송이 입증된 같은 주문에 다시 동의하고 단가 3으로 2개를 구매했다. 응답이 사라져 잔액 14와 예약 8이 함께 남았다. 세 번째 소유자는 단가를 4로 바꾸고 수량을 수정했다. 승인 만료 900,000µs와 목표 기한 1,000,000µs를 지난 1,000,001µs에도 원주문의 실제 비용 6만 확정했다. 네 번째 소유자의 재조회까지 접수 1회, 출력 `[2]`, 최종 예약 0, 사용 6이다.

### P3 03 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다. 저장소 루트에서 아래 순서로 빌드하고 재현한다. 실행 로그는 로컬 `artifacts/ii/p303/`에 뒀다.

```sh
npm run build
npm --prefix packages/cli run build
npm --prefix packages/editor run build
node --import tsx --test tests/interface-{delegation,shared-budget,delegation-room,delegated-scout,plan-editor}.test.ts \
  packages/editor/tests/plan-review.test.ts tests/interface-p3-panels.test.mjs
node --import tsx scripts/interface-intent/p3-restart.mjs
GL=1 SOFTWARE_GPU=1 node packages/editor/tests/plan-review.mjs
PRODUCTION=1 GL=1 SOFTWARE_GPU=1 node packages/editor/tests/plan-review.mjs
```

| 명령과 근거 | 실제 결과 |
| --- | --- |
| `node artifacts/cli/dist/everlight.mjs`의 `get guide`·`find guide 승인`·`describe guide`·`get api`·`describe api` | 의도·저장 가이드, 편집·승인·Network·저장 선언과 예제를 대조했다. 빌드 후 `createDelegationHost`·`openDelegationRoom` 공개 경로도 확인했다. |
| 위 빌드 세 개, `npm --prefix packages/cli run check`, `npm --prefix packages/editor run check`, `npm run check:public-api` | 코어 타입 검사 포함 빌드·타입 검사 통과. 공개 진입점 94개 일치 |
| 위 P3 집중 시험 7개 파일 | 54건 통과. A 8건, B 12건, C 20건, D 12건, C와 D가 겹치는 경합 2건. `p3-verified.log` |
| [브라우저 시험](../../../packages/editor/tests/plan-review.mjs) 개발·프로덕션 | 헤드리스 Chrome 159.0.8154.113, 1500×960, WebGL 2·SwiftShader. 두 필드 차이와 4판, 수량 수정 후 실행 비활성화, 재동의 후 1개 구매와 4코인 사용, 실제 효과 4개를 확인했다. 프로덕션 콘솔 오류 0건, `ReadPixels` 성능 경고가 있었다. |
| [기존 재현 6개](p3-analysis.ko.md#재현-방법), `node scripts/interface-intent/verify-examples.mjs` | 01의 `edit`·`delegation`·`budget`·`order`·`recovery`·`room`과 각각 바이트 일치. 회복·구매 단독·통합·보존한 대조군 일치 |
| `npm run test:interface`, `npm --prefix packages/editor test`, [지정 회귀 11개 파일](development.ko.md#검증과-인계) | 각각 128건, 125건, 54건 통과 |
| `node --import tsx --test`로 `tests/interface-channels.mjs`·`tests/interface-mcp.test.mjs`·`tests/multi-world-interfaces.mjs` 각각 실행 | HUD·CLI·로컬 MCP 9건, MCP 4건, 멀티 월드 1건 통과 |
| [01의 추가 회귀 두 명령과 문서 검사](#p3-01-실행-기록), `npm test` | 저장·편집·CLI 45건, 편집기 공유 등 17건, 문서·측정 판정 26건, 전체 2,126건 통과. 전체 실패·취소·건너뜀 0건 |

시험 집합은 겹치므로 합산하지 않는다. 변경한 소스·시험·스타일 24개 파일의 Prettier 검사, `git diff --check`, 링크와 앵커 93개를 확인했다. 프롬프트 본문 30개와 단계별 완료 조건, Persistent 중단 기준은 이전과 같다.

**수정 후 재검증.** 첫 타입 검사에서 거절 결과의 타입을 좁히지 못한 분기를 고쳤다. 개발 브라우저의 해안 선택 상자는 선택지까지 이름으로 읽혀 대기 시간이 초과됐다. 명시적인 레이블을 붙이고 두 빌드에서 재실행했다. 선행 단계 누락, 권한 회복 후 옛 승인 부활, 영수증 중복과 총액이 같은 주문 간 비용 교환, 독립 실행 간 승인 재사용, 허용 수량 초과를 거절하는지 점검했다. 최종 실행에서 기대값과 다른 항목은 없었다.

**검증 범위.** [계획 검토](README.md#계획-검토와-실행)는 편집기 한 세션에서 예제 두 개를 연다. 해안 도시는 검토와 수정까지, 구매는 로컬 Network 실행까지 확인했다. [회복 교체](../../../examples/interface-intent/delegated-scout.ts)와 저장 복구는 별도 자동 시험이다. 영속 방은 신뢰하는 소유자가 단일 실행 주체와 위임 하나를 관리한다. 편집기 배치 파일에는 승인·원장이 들어가지 않는다. 원격 다중 사용자 인증, 외부 지급, 하드웨어 GPU는 시험하지 않았다.

### P3 04A 인계

**[전체 04 Persistent](prompt.ko.md#04-persistent-최적화와-개선)에서 사용할 입력이다.** `node --import tsx scripts/interface-intent/p3-panels.mjs`로 [패널 입력](development.ko.md#p3-03의-시험-방법)을 한 번 재현한다. [계측 코드](../../../scripts/interface-intent/p3-panels.mjs)는 실제 편집기 배치와 호스트의 계획 생성 호출을 센다. [이동별 원자료](../../measurements/interface-intent/p3-03/panels.json)를 [자동 시험](../../../tests/interface-p3-panels.test.mjs)에서 누계와 직전 차이로 재검산한다. 패널과 SQLite 모두 독립 재실행 사이의 출력이 바이트 단위로 같았고, 저장소의 JSON과 모든 필드가 일치했다.

| 입력 | 배치 판본 | 의도 `I7` / 계획 `P2` 판본 | 계획 생성 누계 | 해당 입력의 재생성 | 실행 동의 |
| --- | --- | --- | --- | --- | --- |
| `buy(2)` 동의 후, 접수 전 | 1 | 3 / 1 | 1 | 초기 구성 제외 | 유효 |
| `[8 × i, 8]`로 이동, `i=1..8` | 2부터 9까지 | 3 / 1 유지 | 매회 1 | **8회 합계 0회** | 매회 유효 |
| 수량 2→1 수정 후 옛 승인 제출 | 9 | 4 / 2 | 2 | **1회** | `conflict`, 접수·예약·사용 0, 잔액 20, 출력 없음 |

다음 측정에서는 표본마다 `panelSample({ beforeMove, afterSubmit })`을 새로 호출한다. 첫 이동 직전부터 옛 승인 제출이 반환된 직후까지 잰다. 초기 구성과 종료 정리는 제외한다. 이동 중 동의·판본 보존과 마지막 거절을 매번 대조한다. [측정 규칙](development.ko.md#04a-기준-측정)에 따라 제품 변경 없이 독립 실행 5회, 매회 예열 10회와 본측정 100회로 한 세트만 진행한다. 이번 03의 계수는 기능 확인용이다. K, p95와 상한 U는 04A에서 정한다.

## 통합 구현 재개

**통합 후 기준.** [두 구현의 검증 기록](integration.ko.md)에서 기존 동작과 시험을 확인한다. P0~P5에 미결 설계가 있으면 [02에서 함께 확정](prompt.ko.md#02-max-전체-설계-확정)한 뒤 아래 03을 실행한다. 이전의 단계별 인계는 이력이다.

**2026-12-26 · 진행 방식 변경.** `fde14e41`까지 [P0·P1](#05-교차-검증-결과)과 [P2](#p2-05-교차-검증-결과)는 당시 교차 검증을 통과했고 [P3](#p3-03-구현-결과)는 구현 시험까지 통과했다. 아래 순서가 앞선 기록의 개별 인계 지시를 대체한다. 이번 변경은 개발 계획과 실행 지침에 한정한다.

1. **[03 Ultra](prompt.ko.md#03-ultra-통합-구현)**에서 이전 결과를 현행 코드와 대조한다. [P4 계획 비교·격리](development.ko.md#p4-계획-선택과-격리-실험)와 [P5 공간 표시·사용자 확장](development.ko.md#p5-공간-표현과-사용자-확장)을 같은 요청에서 구현하고 [통합 경로](development.ko.md#통합-구현을-마치는-시험)와 회귀를 검증한다.
2. **[04 Persistent](prompt.ko.md#04-persistent-최적화와-개선)**에서만 최적화와 개선을 진행한다. 이전 측정 근거와 한도는 보존한다. P3의 계획 재생성 0회·1회는 기능 검증 결과이며 [패널 입력](#p3-04a-인계)의 p95와 U는 아직 측정하지 않았다.
3. **[05 Ultra](prompt.ko.md#05-ultra-최종-검증)**에서 최종 통합본의 29개 조건과 B01~B14, 회귀와 성능 판정을 함께 교차 검증한다. 전체 구현·최적화·최종 검증은 아직 완료되지 않았다.

## 03 Ultra 통합 결과

**2026-12-27 · [P0~P5 총 29개 조건](integrated-03.ko.md#조건별-대조) 통과.** 위의 재개 계획을 실행했다. `27ea33c4`에서 시작해 기존 두 연결의 미커밋 통합 변경을 유지했다. `45bd1692`까지의 P4·P5 코드와 [새벽 능선 실행](integrated-03.ko.md#새벽-능선-실행), [주문 인계와 동의 회수](integrated-03.ko.md#통합-경로와-발견한-차이)를 검증했다.

- 회복은 마나 한도 0을 유지하고 HP 50→80, 물약 1병, 원본 적용 1회다. [실제 Chrome과 CLI](../../measurements/interface-intent/integrated-03/lookout.json)에서 확인했다. 구매는 8코인을 예약하고 6코인을 정산한 뒤에도 최초 3판에만 비용을 기록했다. [독립 플레이어의 공개 호출 44건](../../measurements/interface-intent/integrated-03/player.json)을 새 소유자로 재생했다.
- [실행 환경·명령·최초 차이·미검증 범위](integrated-03.ko.md#검증-명령)에 기록했다. Interface 277건, 에디터 125건, 지정 회귀 54건, 루트 2,242건이 통과했다. 별도 Execution 코어를 사용하는 과거 W2와 두 파일 32건은 `e9396513`에서만 확인했다.
- [04 Persistent](prompt.ko.md#04-persistent-최적화와-개선)에서는 [기존 측정 검산과 새 입력](integrated-03.ko.md#04에서-재현할-입력)을 한 요청에서 이어 간다. 패널 이동 8회 재생성 0회, 수량 변경 1회 재생성 1회, 정렬 8회 재시뮬레이션 0회, 대기 피해 변경 재평가 2회, 가려진 마커 명령 0건이다. P3~P5의 p95·U와 05 최종 검증은 남아 있다.

## 04 Persistent 통합 결과

**2026-12-27 · [7개 입력 모두 K=0, p95 중앙값 ≤ U](integrated-04.ko.md#통합본에서-잰-값).** [03](#03-ultra-통합-결과)에서 넘긴 116개 파일과 이전 두 연결의 [원자료 6세트](../../measurements/interface-intent/integrated-04/historical.json)를 확인했다. `8e4a074d`와 기존 통합 작업 128개 경로에서 시작했다.

- [변경 전](../../measurements/interface-intent/integrated-04/summary.json) 회복·구매와 P3~P5, P2 공개 설명은 통과했다. P2 원본·정책 경로만 8,410,795,500ns로 기존 3,904,327,500ns를 넘었다. [실행 기록과 중단 판정](integrated-04.ko.md#변경과-종료-판정)에 원인과 확인 범위를 적었다.
- `5aa46a2a`에서 플레이어가 시작할 때 작성 도구를 불러오던 경로를 분리했다. [최종 결과](../../measurements/interface-intent/integrated-04/final.json)에서 원본·정책 958,426,291ns, 공개 설명 2,445,608,250ns였다. 마지막 안과 채택한 최저 K의 안은 모두 1번이다. P2의 시도 1/3, 연속 미달 0/2에서 종료했다. 회복·구매와 P3~P5에 추가 변경은 없다.
- [검증 명령과 회귀 결과](integrated-04.ko.md#재현과-검증)를 확인한다. [05 Ultra](prompt.ko.md#05-ultra-최종-검증)에서 P0~P5의 29개 조건과 B01~B14, 두 예제와 회귀를 독립적으로 대조한다. [04 원자료](../../measurements/interface-intent/integrated-04)를 검산하고 변경 전 미달과 최종 통과를 구분한다.

## 05 Ultra 통합 결과

**2026-12-27 · P0~P5 완료.** [29개 인수 조건](integrated-05.ko.md#29개-조건-대조) · [B01~B14의 입력과 남은 범위](integrated-05.ko.md#원문-시나리오별-검증-범위) · [명령과 종료 코드](../../measurements/interface-intent/integrated-05/regressions.json)

- 시작 커밋 `d4d0b6bd`에 기존 작업 트리 변경 128경로를 포함했다. Node.js 24.18.0과 Chrome 159에서 검증했다. [입력 목록](../../measurements/interface-intent/integrated-05/inputs.sha256)과 [화면·원장 관측](../../measurements/interface-intent/integrated-05/observations.json)을 남겼다.
- 화면에서 V로 위젯을 교체하면 월드 마커가 키보드 초점을 잃었다. 주문 비교 화면은 위임 회수·편집·정산·인수 뒤 이전 관측을 유지했다. 두 문제를 각각 `660864d1`, `4f0116c7`에서 수정했다. 같은 저장소 객체는 인수 즉시 회수하고 별도 프로세스의 인수는 다음 소유자 접근에서 감지한다.
- [실행과 회귀](integrated-05.ko.md#실행과-회귀)에서 두 예제, 피처 301건, 루트 2,266건, 에디터 125건, CLI 964건과 추가 시험을 확인했다. 별도 문맥에서 공개 도구만 사용한 [44회 입력과 소유자 상태 5건](../../measurements/interface-intent/integrated-05/player.json)이 재생 결과와 일치했다. Execution의 W2는 별도 커밋에 한해 확인했다.
- [독립 검산](integrated-05.ko.md#성능과-중단-판정)에서 과거 50개와 통합 45개 실행을 대조했다. 통합 P2의 첫 시간 미달과 개선 1회, 연속 미달 0회, 최종 일곱 입력 K=0과 p95 상한이 일치했다. 측정은 종료 상태로 유지한다. 이후 수정 시 [재현 명령](integrated-05.ko.md#재현-명령)에서 영향받는 조건을 다시 확인한다.
