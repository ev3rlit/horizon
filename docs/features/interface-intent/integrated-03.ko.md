# 03 Ultra 통합 구현과 검증

**2026-12-27 · P0~P5 인수 조건 29개 통과.** [개발 계획](development.ko.md#모드별-완료-조건) · [검증 명령](#검증-명령) · [04에서 재현할 입력](#04에서-재현할-입력)

`feat/interface-intent`의 `27ea33c4`에서 시작했다. 처음부터 있던 미커밋 변경 99개 경로와 작업 중 추가된 별도 통합 자료를 보존했다. 아래 **통합 결과는 이 워크트리 기준**이다. `45bd1692`의 소스와 시험만 별도 디렉터리에 풀어 새 Node 시험 26건도 통과했다. 이 별도 실행에는 브라우저와 다른 작업의 두 번째 연결 구현이 들어 있지 않다.

## 새벽 능선 실행

루트에서 Node.js 24와 저장소 의존성을 사용한다.

```sh
npm run package:core
node scripts/interface-intent/lookout.mjs
```

출력된 `artifacts/interface-lookout/index.html`을 브라우저에서 연다. 정찰병·파인·게일의 마커나 명단을 눌러 체력을 확인한다. 정찰병을 선택하고 ‘동의하고 물약 사용’에 키보드 초점을 둔 채 `V`로 표시를 바꾼 뒤 Enter를 누른다. 정렬·표시·카메라·알림 설정을 저장할 수 있다. 관전자로 전환하고 저장한 배치를 불러와도 파인과 게일만 보인다. 새로고침은 독립된 로컬 예제를 열며 이전 게임의 주문을 복구하지 않는다. 지속 주문 복구는 별도의 [P3 시험](../../../scripts/interface-intent/p3-restart.mjs)에서 검증한다.

[외부 위젯](../../../examples/interface-intent/lookout/consumer.ts)과 [공간 장면](../../../examples/interface-intent/lookout/scene.ts)을 별도 폴더에 복사하고 새로 포장한 코어에서 `everlight-engine/ui`와 `everlight-engine/interface`를 읽었다. 그 외 의존성은 `three`, `zod`와 같은 폴더의 장면이다. [빌드](../../../scripts/interface-intent/lookout.mjs)는 경로 별칭을 쓰지 않고 타입, 직접 가져오기와 실제 번들 입력 249개를 확인한다. 내부 경로 직접 가져오기 0건이다. [로컬 소유자](../../../examples/interface-intent/lookout-owner.ts)는 별도 번들에서 실행된다. 위젯에는 조회, 현재 기준으로 동의·실행, 관전 전환과 무효화 구독만 전달한다.

## 통합 결정

- **공개 범위와 주문.** 실행별 정책 연결의 `read/resolve`와 설명별 연결의 `request/confirm`은 같은 영수증을 확인할 수 있다. 연결 주체와 공개 응답은 각각 검사한다. 참조 문자열만 같다고 권한을 넘겨주지 않는다. 원본 기준이 달라지면 예약·결과·경고를 포함해 전송 직전에 다시 확인한다. [원래 주문과 권한](p2-contract.ko.md) 및 [저장·인수 순서](p3-settlement.ko.md)를 따른다.
- **목표와 수단.** `judgeGoalSet`은 한 프레임에서 함께 만족해야 하는 조건을 `when` 안에, 각각 한 번 도달해도 되는 목표를 바깥에 둔다. `comparePlans`는 고정 선택과 점수 비교 모두에 같은 비용 상한을 적용한다. 동점이면 식별자 오름차순이다. 탐색 한도는 검사 순서를 보존하며 미검사 목록을 돌려준다. 영수증이 미확인이면 첫 예측 전에 중단한다. 점수는 승인을 대신할 수 없다.
- **격리와 원본 적용.** [분기와 비교](../../../packages/engine/src/interface/planning.ts)는 이식 가능한 저장본과 명시적으로 수집할 출력만 받는다. 신뢰하는 소유자가 선언한 효과 경계에서 검사한다. 임의의 사용자 코드를 안전하게 격리하는 기능은 제공하지 않는다. [회복 소유자](../../../examples/interface-intent/planned-scout.ts)는 확정 번호와 게시 전 입력의 순서·값을 대조한다. 입력이 달라지면 다시 비교하고 재동의를 받는다. 예측 상태를 복사하면 실제 명령·지출·구독 이력을 건너뛸 수 있으므로, 승인한 명령 하나를 P3 접수와 원본 실행에 다시 통과시킨다.
- **표시와 입력.** [공간 표시](../../../packages/engine/src/interface/spatial.ts)는 허가된 관측의 비율을 반올림 전에 집계한다. 카메라의 동차 좌표와 선택적인 깊이 검사 결과에서 표시 명령을 만들고, 같은 명령으로만 입력을 받는다. 카메라 밖의 대상은 조회할 수 있다. 주체 변경은 조회·표시·입력·집계 전체에 적용한다. 패널은 배치와 설정만 저장한다. 대체 알림은 수신 범위와 사건 키별로 성공한 채널을 기억한다.
- **합성 범위.** [헌법 5.1·15.1절](../../../rules/constitution/README.md)에 따라 기존 `judgeGoal`·`combineVerdicts`, World 재생, 위임 원장, `projectMarker`와 `Screen`을 조합했다. 끝값 두 개로 동시 달성을 복원할 수 없고, 서로 다른 매체의 성공 여부를 단일 수신 여부로 표현할 수 없다. 따라서 관측 시점과 채널별 응답을 명시한다. 평가·비교·투영은 분리되고 결과는 다시 정렬·집계·판정에 쓸 수 있다. 회복과 구매에서 같은 선택 한도와 중단 규칙을 재사용했다. 코어 시계·저장 형식·명령 연산은 유지했다. 후속 Semantic & Spatial Interface의 범용 의미 편집과 배포는 이 인수 범위 밖이다.

## 조건별 대조

아래 29행은 각각 [명시된 입력과 기대값](development.ko.md#어디서-시작할까)을 통과했다. 표의 파일 이름은 별도 표기가 없으면 `tests/interface-`로 시작한다.

| 조건 | 확인한 동작 | 시험 또는 근거 |
| --- | --- | --- |
| P0-A | 독립 회복·상점에 교차 변경 0건. 선언 왕복과 잘못된 단위·세대·시계 진단을 대조했다. | [포트](../../../tests/interface-ports.test.ts) |
| P0-B | 799→800/1,000은 화면 80%를 유지하고 판정은 거짓→참이다. 서로 다른 확정본의 조합을 거절했다. | [회복 대조](../../../tests/interface-recovery-crosscheck.test.ts) |
| P0-C | 버튼·패드·구조화 호출·직접 호출에서 1병이면 +30, 빈 병이면 소비·대체 0건이다. | [정찰병](../../../tests/interface-scout.test.ts) |
| P0-D | Ada는 재고 8·잔액 20·보유 0과 수량 1~3, Bo는 재고만 받았다. 회수 후 지연 통지와 쓰기를 막았다. | [상점](../../../tests/interface-shop.test.ts) |
| P1-A | 40/100·50/100·50/120에 +30 후 −10을 적용했다. 기한 내 달성은 둘째뿐이고 1초 시점은 모두 미달이다. | [회복](../../../tests/interface-scout.test.ts) |
| P1-B | 제안·금지된 마법·이미 달성한 회복의 소비 0건. 승인한 물약만 1병 소비했다. | [회복 대조](../../../tests/interface-recovery-crosscheck.test.ts) |
| P1-C | 80→60→80은 유지 실패, 80→100→80은 유지 성공이다. 누락·대기를 포함한 108개 조합이 일치했다. | [목표 판정](../../../tests/interface-goals.test.ts) |
| P1-D | 지연 회복의 출처가 없으면 특정 요청에 귀속하지 않는다. 선행 피해 15로 예측 80→65, 옛 승인 적용 0건이다. | [선행 입력과 출처](../../../tests/interface-scout.test.ts) |
| P1-E | 소유자 보유 2·잔액 12, 20ms와 50ms 복제본은 각각 0/12와 2/12다. 재주문 0건이다. | [구매 대조](../../../tests/interface-purchase-crosscheck.test.ts) |
| P1-F | 정상·출력 오류·응답 유실은 공급 한 번과 지출 8, 품절은 0이다. 원문 충돌과 이력 손실을 구분했다. | [구매](../../../tests/interface-shop.test.ts) |
| P1-G | 48가지 처리 순서와 예약 경합에서 중복 접수 0건. 적용 전 취소는 0, 적용 후 8, 미확인은 8을 예약했다. | [승인](../../../tests/interface-approval.test.ts) |
| P1-H | 판본·인자·세대·가격·만료 경계를 바꿔 옛 승인으로 적용한 건수는 0이다. | [승인](../../../tests/interface-approval.test.ts) |
| P1-I | 보유 4·지출 16의 수량은 달성했지만 종합은 미달이다. 선보유 시 위임 구매 0회다. | [구매 대조](../../../tests/interface-purchase-crosscheck.test.ts) |
| P2-A | HUD·CLI·MCP로 같은 대기 영수증을 읽고 도우미가 8코인을 한 번 정산했다. | [실제 매체](../../../tests/interface-channels.mjs) |
| P2-B | 권한·정책·세대 전환 후 옛 응답, 비공개 오류와 쓰기를 막았다. 읽기 전용 접속의 변경 세션은 0개다. | [연결](../../../tests/interface-connection.test.ts) · [MCP](../../../tests/interface-mcp.test.mjs) |
| P2-C | 버튼·키·패드와 파생 클릭을 묶었다. 재전달 3회에 경고 키 2개, 성공 채널의 재생은 0회다. | [HUD](../../../tests/interface-hud.test.ts) |
| P2-D | 별도 플레이어가 공개 도움말로 과제 5개를 수행했다. CLI 22회·MCP 22회와 소유자 기록 5건을 대조했다. | [44회 기록](../../measurements/interface-intent/integrated-03/player.json) |
| P3-A | 동시 편집 중 처음 확정한 변경만 유효하다. 수량 2→1에 3판→4판, 미전송 예약 8→0, 옛 승인 거절을 확인했다. | [편집](../../../tests/interface-plan-editor.test.ts) · [브라우저](../../../packages/editor/tests/plan-review.mjs) |
| P3-B | 제안과 고정 승인은 무단 교체 0건이다. 범위 안에서만 접수 전 교체 1회와 새 선행 검사를 허용했다. | [회복 위임](../../../tests/interface-delegated-scout.test.ts) |
| P3-C | 공동 한도 8에서 6+6은 한 건, 4+4는 두 건을 접수했다. 양쪽 순서의 지출·지급을 대조했다. | [공동 예산](../../../tests/interface-shared-budget.test.ts) |
| P3-D | 네 프로세스가 주문 R1을 이어받았다. 접수 1회, 예약 8→0, 실제 지출 6, 지급 2개 한 번이다. | [복원](../../measurements/interface-intent/p3-03/restart.json) |
| P4-A | 물약 80·마법 90 중 마나 한도 0으로 물약을 골랐다. 역순·동점·고정·점수 선택에도 목표·기한·사용액을 보존했다. | [선택](../../../tests/interface-planning.test.ts) · [원본](../../../tests/interface-planning-scout.test.ts) |
| P4-B | 동시·독립 도달과 `all/any`를 구분했다. 탐색 한도 1에서 한 후보를 미검사로 남겼다. 미확인 주문은 검사·추가 구매·교체 0건이다. | [목표 합성](../../../tests/interface-planning.test.ts) · [주문 인계](../../../tests/interface-compared-shop.test.ts) |
| P4-C | 분기별 지급·파일·전송 처리기 0/0/0, 원본 대조 1/1/1이다. 미분류 출력·격리 불가·비이식 저장본은 분기 개방 0회다. | [분기](../../../tests/interface-planning.test.ts) |
| P4-D | 같은 틱과 길이에서 피해 0→15에 65/75로 재평가했다. 여전히 달성 가능한 변경도 재승인이 필요하다. 유효한 원본 적용은 1회다. | [재검사](../../../tests/interface-planning-scout.test.ts) |
| P5-A | HUD·마커·CLI의 실행 ID·대상·관측 기준을 비교했다. 정면 3개, 뒤쪽 표시와 입력 0개, 기존 체력 조회 유지다. | [공간](../../../tests/interface-spatial.test.ts) · [실행 기록](../../measurements/interface-intent/integrated-03/lookout.json) |
| P5-B | 실제 패키지로 만든 막대→숫자 교체 후 키보드 초점과 접근성 이름·값을 확인했다. Enter 반복에 물약 1병, HP 50→80이다. | [브라우저](../../../tests/interface-lookout.mjs) |
| P5-C | 음소거·동작 줄이기에서 자막과 보조 텍스트 각 1회, 음향·섬광 0회다. 정렬·복원으로 중복 전달되지 않았다. | [브라우저](../../../tests/interface-lookout.mjs) · [부분 실패](../../../tests/interface-spatial.test.ts) |
| P5-D | 저장 후 배치 복원·주체 전환·손상 저장을 검사했다. 남은 10%·100% 중 20% 미만은 1명, 이전 권한의 표시·쓰기 0건이다. | [전환 경합](../../../tests/interface-lookout.test.ts) · [브라우저](../../../tests/interface-lookout.mjs) |

## 통합 경로와 발견한 차이

1. [브라우저 시험](../../../tests/interface-lookout.mjs)은 배포용 화면을 파일로 열었다. 이어 시험 전용 페이지의 같은 소유자에게 실제 CLI 자식 프로세스의 요청을 전달했다. 정면→뒤→정면에서 HUD와 마커의 공개 기준이 CLI와 일치했다. 같은 위치를 눌러도 뒤편 대상은 선택되지 않았다. 화면 표시를 교체하고 Enter를 반복해도 확정 번호 0→1, 마나 1 유지, 물약 1→0, `consumed/healed` 각 1건이다. 1,440×900과 390×844에서 저장·재개 및 입력 위치를 확인했다. `artifacts/interface-lookout/`에 `desktop.png`, `applied.png`, `observer.png`, `mobile.png`가 생성된다.
2. [구매 인계](../../../examples/interface-intent/compared-shop.ts)에서 R1은 3판에 8코인을 예약했다. 단가 3으로 두 개를 공급한 뒤 응답을 잃었다. HUD에서 CLI로 넘겨 수량 목표를 2→1로 고치고 4판에서 다시 열었다. 대기 중 두 후보의 추가 검사·접수 0회, 관전자의 옛 응답·집계 0건이다. 도우미의 동시 확인과 재시도에도 최초 3판에만 6코인을 기록했다. 이 시험은 메모리 저장소의 실제 Network와 CLI 명령 처리를 썼다. 별도로 SQLite 네 프로세스와 CLI·MCP 자식 프로세스를 검사했다.
3. [블라인드 탐색](../../../scripts/interface-intent/player.mjs)은 소스와 정답을 주지 않고 콘솔 과제만 전달했다. 플레이어가 물약 1병으로 799→829를 확인하고 구매 범위 1~3개를 찾았다. R1은 보유 2개여도 8코인 예약 상태였고 도우미가 확인한 뒤 지출 8, 예약 0이 됐다. 관전자 권한 거절과 `supply.insufficient`를 구분했고 재고 0만으로 `network.actionRejected`의 원인을 추정하지 않았다. [재생 검사](../../../scripts/interface-intent/verify-player.mjs)는 사유 추가·중복 공급·발견 전 식별자·Bo의 잔액 노출을 모두 검출했다.
4. 회복 적용 직후 응답 전에 관전자로 바꾸면 P3가 정산 중 회수를 거절했다. 공개 연결은 즉시 바꾸고 정산 종료 시 회수를 마치도록 수정했다. [승인 전후 대조](../../../tests/interface-lookout.test.ts)에서 미사용 승인 지출 0, 적용한 승인 지출 1, 옛 결과 노출 0을 확인했다. 첫 빌드의 제네릭 시험 대역, 공개 목록 누락, 소비자 타입 검사 설정과 브라우저용 시험 번들 전달 방식도 수정한 뒤 다시 실행했다.

## 검증 명령

macOS 26.2 arm64, Apple M1 Max, Node.js 24.18.0, TypeScript 7.0.2, Chrome 159.0.8154.113, 소프트웨어 WebGL 2를 사용했다. P4의 입력은 고정 순서이며 P5의 마커 입력은 인덱스로 생성한다. 매번 달라지는 공개 ID는 같은 실행에서 대조하고 플레이어 기록에서는 발견 순서로 치환한다.

```sh
npm run build
npm run package:core
npm --prefix packages/cli run check
npm --prefix packages/cli run build
npm run check:public-api
npm run test:interface
npm run sample:interface:live
npm run sample:interface:reads
node scripts/interface-intent/verify-examples.mjs
node scripts/interface-bound/verify-examples.mjs
node scripts/interface-intent/verify-player.mjs --integrated
node --import tsx scripts/interface-intent/p3-restart.mjs
node --import tsx --test tests/interface-channels.mjs tests/interface-mcp.test.mjs tests/multi-world-interfaces.mjs
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run build
PRODUCTION=1 GL=1 SOFTWARE_GPU=1 node packages/editor/tests/plan-review.mjs
node scripts/interface-intent/lookout.mjs
node tests/interface-lookout.mjs
node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts
```

처음에 npm 실행 경로를 지정하지 않고 포장 스크립트를 직접 호출해 실패했다. `npm run package:core`로 코어를 다시 빌드하고 포장한 뒤 화면 번들 두 개와 HTML·CSS가 브라우저에서 검증한 파일과 바이트 단위로 일치했다. 최신 CLI를 다시 빌드한 후 배포 모듈 해시는 모두 같았다.

| 묶음 | 결과 |
| --- | --- |
| 코어·CLI·에디터 | 타입·빌드 성공. 공개 진입점 94개, 위젯 타입·번들 검사 통과 |
| Interface | 변경 전 251건, 최종 277건. 새 26건에는 P4 비교·적용과 구매 15건, 공간·알림 6건, 관전자 전환 2건, 계측 재현 3건이 들어 있다. |
| [지정 회귀](development.ko.md#검증과-인계)와 [확장 회귀](progress.ko.md#05-실행-기록) | 11파일 54건, 현재 브랜치에 있는 31파일 161건 |
| [P2 추가 회귀](progress.ko.md#p2-01-실행-기록) | CLI·표현·네트워크 75건, 도메인·세션 10건, 도구·입력 19건. 실제 채널 9건, MCP 5건, 멀티 월드 1건 |
| [P3 추가 회귀](progress.ko.md#p3-01-실행-기록) | 집중 54건, 저장·편집·CLI 45건, 공유 17건, 문서·측정 판정 26건. [6개 실험](p3-analysis.ko.md#재현-방법) 출력도 기존과 일치 |
| 에디터 | 125건. 프로덕션 화면에서 수량 2→1 수정·재승인·4코인 결제와 콘솔 오류 0건 확인 |
| 루트 | 최종 2,242건 통과. 실패·취소·건너뜀 0건. 최초 샌드박스에서 `127.0.0.1` 수신 권한 때문에 6건이 실패해 로컬 서버 권한으로 전부 재실행 |
| 문서 실험 | README 2건, [구매·판정·위임](verification.ko.md#실행-방법) 3건, [분석](analysis.ko.md#재현-방법) 10건 중 W1까지 9건은 현행 브랜치에서 통과 |

묶음별 시험은 겹치므로 합산하지 않는다. 성공한 명령의 종료 코드는 0이다. 로컬 원본과 명령별 기록은 `artifacts/ii/integrated/`와 그 아래 `aux-regression/`에 있다.

**검증 경계.** 기존 [W2](execution.ko.md)는 이 브랜치에 `packages/engine/src/execution/index.ts`가 없어 원래 명령이 종료 코드 1로 끝났다. `e9396513`에서 `git archive`로 엔진 소스와 `tests/execution-clock.test.ts`, `tests/multi-world-execution.test.ts`를 분리하고 동일한 W2 블록과 두 파일 32건을 실행해 통과했다. 출력 번호가 0인 동안에도 HP 70→80→90이 됐다. 이 대조는 다른 커밋의 결과이며 현행 통합본이나 29개 조건에 합산하지 않는다. 실제 GPU, 음향 장치·스크린 리더의 수신, 사용자의 인지, 외부 계정 인증·실결제는 검사하지 않았다. 대체 채널은 브라우저의 DOM 변경과 음향·애니메이션 호출까지 확인했다.

## 04에서 재현할 입력

[04 Persistent 요청](prompt.ko.md#04-persistent-최적화와-개선) · [성능 기준과 중단 조건](development.ko.md#persistent-완료와-중단) · [입력 파일과 CLI의 SHA-256](../../measurements/interface-intent/integrated-03/inputs.sha256)

```sh
shasum -a 256 -c docs/measurements/interface-intent/integrated-03/inputs.sha256
node scripts/interface-intent/measure.mjs verify
node scripts/interface-intent/measure.mjs verify 04b-1
node scripts/interface-intent/decision.mjs pass
node scripts/interface-intent/p2-measure.mjs verify
node scripts/interface-bound/verify.mjs 04a
node scripts/interface-bound/verify.mjs 04b-1
node scripts/interface-bound/verify.mjs p2-04a
node --import tsx scripts/interface-intent/repeat.mjs --verify
node --import tsx scripts/interface-intent/p3-panels.mjs
node --import tsx scripts/interface-intent/p4-compare.mjs
node --import tsx scripts/interface-intent/p5-markers.mjs
node --import tsx --test tests/interface-integrated-samples.test.mjs
```

기존 두 계열의 원자료 6세트를 각각 검산했다. 회복·구매는 각 계열에서 K 8,000→0, P2는 각각 검사 8,000회·구성 2,000회·K 0이다. 통합본에서 반복 조회 입력 하나를 재현하면 Ada와 Bo의 정책 변경 전후를 합쳐 16회 검사·4회 구성·초과 0회다. 이전 시간 상한과 사용한 변경안 수는 [첫 구현](development.ko.md#첫-구현의-04b-판정-기준)과 [P2](development.ko.md#p2-04b-판정-기준)를 따른다. 기존 실험의 해시가 달라지면 무엇이 달라졌는지 먼저 대조한다.

| 표본과 원자료 | 시간 구간과 기능 대조 | 단일 표본 실측 |
| --- | --- | --- |
| [P3 패널](../../measurements/interface-intent/p3-03/panels.json) · [코드](../../../scripts/interface-intent/p3-panels.mjs) | `panelSample({beforeMove, afterSubmit})`에서 초기 승인 후 첫 이동 직전부터 수량 수정 뒤 옛 승인 제출 반환까지 | 이동 8회 재생성 0회, 수량 2→1에서 1회, `conflict`와 접수 0건 |
| [P4 비교](../../measurements/interface-intent/integrated-03/comparison.json) · [코드](../../../scripts/interface-intent/p4-compare.mjs) | `await comparisonSample({beforeSort, afterSort})`에서 첫 정렬 직전부터 여덟 번째 정렬 직후까지. 피해 교체 검사는 시간 구간 뒤에 수행 | 처음 두 분기, 순서 변경 8회 재실행 0회. 피해를 바꾸면 재평가 2회, `stale`, HP 50 유지 |
| [P5 마커](../../measurements/interface-intent/integrated-03/markers.json) · [코드](../../../scripts/interface-intent/p5-markers.mjs) | `markerSample({beforeUpdate, afterFrame})`에서 첫 값 변경 직전부터 8프레임째 명령 구성 직후까지. 좌표와 깊이 가림은 고정 | 1,000개 × 8회 갱신. 매번 20% 미만 200명, 표시 100개씩 총 800개 명령, 가려진 900개는 총 0개 |

시간은 각 시작·종료 콜백에서 `process.hrtime.bigint()`를 읽어 차이를 구한다. [기능 대조](../../../tests/interface-integrated-samples.test.mjs)는 콜백 순서와 저장한 모든 필드를 검사한다. P5 계수는 CPU에서 생성한 개별 명령 수다. 장치 제출이나 GPU 시간을 뜻하지 않는다.

**03에서는 P3~P5의 작업 횟수만 확보했다.** 04에서는 입력별로 5개 독립 실행에 각각 예열 10회와 본측정 100회를 사용한다. 매 실행 95번째 시간의 최대값으로 U를 한 번 정한다. 필수 입력 전부에서 K=0, p95 중앙값 ≤ U, 기능과 품질 유지가 확인되면 즉시 종료한다. 미달 상태에서 변경안 3개 또는 2회 연속 최저 K 감소 1건 미만이면 미완료로 중단한다. 권한 누출·중복 소비·외부 효과 유출은 즉시 중단한다. 이번 기록에서 새 p95·U나 최적화 완료를 선언하지 않는다.
