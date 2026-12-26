# Interface & Intent 첫 구현 검증 기록

[완료 조건](development.ko.md#p0-관측과-직접-행동) · [03 Ultra 지시문](prompt.ko.md#첫-구현-03-ultra) · [회복 예제](../../../examples/interface-intent/scout.ts) · [구매 예제](../../../examples/interface-intent/shop.ts) · [공개 모듈](../../../packages/engine/src/interface/index.ts)

**[04B 개선 완료](#04b-개선-결과)** · [04A 기준 측정](#04a-기준-측정-결과) · [고정한 상한과 04B 중단 조건](development.ko.md#첫-구현의-04b-판정-기준) · [다음 작업 · 05 Ultra](prompt.ko.md#첫-구현-05-ultra)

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

**다음 블록은 [첫 구현 05 Ultra](prompt.ko.md#첫-구현-05-ultra)다.** 별도 교차 검증과 B01~B14의 최종 인수 판정은 이번 04B에서 진행하지 않았다.
