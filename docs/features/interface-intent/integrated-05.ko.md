# Interface & Intent 최종 검증

**2026-12-27 · 05 Ultra · P0~P5 완료** · [진행 기록](progress.ko.md#05-ultra-통합-결과) · [인수 기준](development.ko.md#검증과-인계) · [회귀 명령과 종료 코드](../../measurements/interface-intent/integrated-05/regressions.json)

회복·구매 두 예제와 29개 인수 조건, 기존 회귀를 통과했다. 키보드 초점과 주문 비교 화면의 권한 회수 문제를 고친 뒤 영향받은 시험을 다시 실행했다. [원문 시나리오](#원문-시나리오별-검증-범위) 14개는 실제 확인한 범위와 확장할 때 필요한 검증을 구분했다. [성능](#성능과-중단-판정)은 04의 원자료에서 검산했다.

## 검증한 사본

- `feat/interface-intent`의 `d4d0b6bd`와 처음부터 있던 작업 트리 변경 128경로(추적 33, 미추적 95)에서 시작했다. 이 중 엔진·CLI·에디터, 연결별 공개 설명과 과거 계측 자료가 실행에 필요하다. 05 당시의 커밋만 별도 체크아웃하면 이 자료가 빠진다. 이후 `7ade7715`부터 `87c1e14c`까지 네 커밋에 128개 경로를 모두 포함했다.
- Node.js 24.18.0, npm 11.16.0, tsx 4.23.15, TypeScript 7.0.2, Darwin 25.2.0 arm64, Apple M1 Max에서 실행했다. 독립 예제마다 상태를 초기화했다. 비교 입력과 피해 순서는 고정했고 계획 실험은 예제의 월드 시드 73을 썼다. 임의 토큰은 값 자체 대신 연결 안의 동일성과 주체·세대 사이의 분리를 검사했다.
- 시작 시점 및 코어·CLI 재빌드 뒤 [04 입력 139개](../../measurements/interface-intent/integrated-04/inputs.sha256)가 일치했다. 이후 변경된 네 파일은 상점 예제 두 개, 공간 소비자, 플레이어 기록 검증기다. 네 파일의 이전 해시를 시작 커밋과 대조했다. 05의 [203개 입력과 산출물](../../measurements/interface-intent/integrated-05/inputs.sha256)은 수정 후 번들, 새 시험과 검산기를 포함한다.
- [화면·소유자 실측](../../measurements/interface-intent/integrated-05/observations.json), [공개 세션](../../measurements/interface-intent/integrated-05/player.json), [문서 실행](../../measurements/interface-intent/integrated-05/probes.json), [성능 검산](../../measurements/interface-intent/integrated-05/performance.json)을 보존했다. 로컬 로그는 `artifacts/ii/integrated-05/`에 있다.

## 발견한 차이와 수정

1. **마커의 키보드 초점.** 파인 마커로 Tab 이동 후 V를 누르면 모든 마커를 교체하면서 초점이 `BODY`로 빠졌다. Enter를 눌러도 정찰병이 선택돼 있었다. [공간 소비자](../../../examples/interface-intent/lookout/consumer.ts)에서 같은 대상과 관측 기준의 보이는 버튼을 재사용하고, 가리거나 무효화한 대상은 분리했다(`660864d1`). [Chrome 접근성 트리 시험](../../../tests/interface-final-space.mjs)에서 초점 이름은 ‘파인 위치, 체력 10’, Enter 뒤 선택은 파인이었다. 크기 변경 후 Space도 작동했고 화면 밖으로 나간 이전 버튼은 클릭할 수 없었다.
2. **주문 비교 화면의 권한과 값.** CLI 재조회 없이 HUD만 쓰면 위임 회수·종료·인수 후에도 이전 주문이나 예산이 남았고, 수정·정산 뒤에도 과거 값을 읽었다. 최초 12건 중 5건 실패, 화면 연결과 변경을 엇갈리게 한 20가지 순서 중 16건에서 차이가 났다. [상점](../../../examples/interface-intent/delegated-shop.ts)은 같은 소유자 작업 안에서 관측을 만들고 저장 성공 후에만 알린다. [비교 화면](../../../examples/interface-intent/compared-shop.ts)은 권한 소멸과 종료 시 비우고 변경 시 옛 기준을 폐기한다(`4f0116c7`). [재검증](../../../tests/interface-final-effects.test.mjs)에서 20건 모두 일치했다. 한 화면의 갱신과 정리가 함께 실패해도 다른 화면의 회수는 계속됐다. 저장 실패 시 미확정 정산은 노출되지 않았고 복구 뒤 결제와 지급은 각 1회였다.
3. **검산기 자체 대조.** P2가 첫 시간 상한을 넘었을 때 05 검산기의 과거 유효안 표시가 비어 있었다. 두 연결의 유효 K와 사용 횟수를 이어받도록 고쳤다(`cb92ddfc`). 변경 전 `previous`·K=0, 미달 사유와 마지막 판정까지 대조했다. 회복 추가 시험에서는 직접 입력의 반환 형식을 잘못 가정한 단언을 고쳤다. 피해 입력의 출력 배열이 비어 있고 실제 체력이 줄어든 것을 읽은 뒤 70건을 다시 실행했다.

같은 프로세스에서 같은 `SaveStore` 객체로 인수하면 이전 비교 화면을 즉시 회수한다. 별도 래퍼·프로세스의 인수는 기존 소유자가 다음 읽기나 쓰기에서 저장 판본을 확인할 때 감지한다. 이미 화면에 표시한 내용을 다른 프로세스에서 즉시 지우는 통지망은 없다.

## 29개 조건 대조

[03에서 정한 기대값과 시험 파일](integrated-03.ko.md#조건별-대조)을 고정했다. 아래는 05에서 실제로 다시 실행한 결과다. 명령 이름은 [실행 기록](../../measurements/interface-intent/integrated-05/regressions.json)의 `name`이며, 기본 시험은 `interface-final`이다. 경로를 줄여 쓴 시험명은 `tests/interface-<이름>.test.ts`를 뜻한다.

| 조건 | 기대한 동작 | 관측한 결과와 근거 |
| --- | --- | --- |
| P0-A | 선언 왕복과 실행 격리 | 독립 회복·구매 교차 쓰기 0건. 잘못된 단위·세대·시계를 거절했다. `ports`, `shop` |
| P0-B | 원래 값으로 판정 | 799→800/1,000에 표시는 둘 다 80%, 판정은 거짓→참. 서로 다른 확정본 조합을 거절했다. `recovery-crosscheck` |
| P0-C | 입력당 한 번만 실행 | 1병이면 +30, 0병이면 소비·대체 0. 다른 연결로 재전송해도 영수증 1건이다. `scout`, `recovery-grid` |
| P0-D | 권한별 관측과 행동 제한 | Ada는 재고 8·잔액 20·보유 0과 수량 1~3, Bo는 재고 8만 받았다. Bo의 두 매체 쓰기를 거절했다. `shop`, `player-replay` |
| P1-A | 기한 내 도달과 종료 시점 구분 | 40/100·50/100·50/120에 +30 후 −10. 둘째만 도달했고 1초에는 모두 미달이었다. `direct`, `headless` |
| P1-B | 승인된 수단만 소비 | 제안·금지 마법·선달성은 소비 0, 승인한 계획은 물약 1병이다. `recovery-crosscheck` |
| P1-C | 유지와 불완전 관측 구분 | 80→60→80은 실패, 80→100→80은 성공. 부분 이력 108개가 가능한 완성 이력과 일치했다. `goals` |
| P1-D | 출처·선행 입력 재확인 | 출처가 없는 회복은 요청에 귀속하지 않았다. 피해 15에 예측 80→65, 옛 승인 적용 0건이다. `scout` |
| P1-E | 소유자와 복제본 분리 | 보유량/잔액은 소유자 2/12, 20ms 0/12, 50ms 2/12다. 재주문 0건이다. `controls`, `purchase-crosscheck` |
| P1-F | 접수와 지급, 전달 실패 구분 | 정상·출력 오류·응답 유실에서 각각 1회 공급·8코인, 품절 0. 이력 소실 때 예약을 유지했다. `shop`, `live` |
| P1-G | 순서에 무관한 중복 방지 | 48개 순서에서 주문당 쓰기 최대 1회. 적용 전 취소 0, 적용 후 사용 8, 미확인 예약 8이다. `shop`, `approval` |
| P1-H | 승인 범위에 판본과 가격 포함 | 인자·판본·세대·가격·기한 변경 후 이전 승인 적용 0건이다. `approval` |
| P1-I | 수량과 비용을 독립 판정 | 보유 4·사용 16은 수량 달성, 종합 미달이다. 선보유 시 위임 구매 0회다. `purchase-crosscheck` |
| P2-A | 세 매체가 원래 주문을 인계 | HUD·CLI·MCP의 대기 영수증이 같고 도우미 정산은 1회다. 두 연결 각각 16회 권한 검사·4회 공개 값 구성이다. `channels-final`, `p2-functional`, `reads` |
| P2-B | 주체·권한·세대 변경 후 회수 | 옛 응답·상세 오류·쓰기 차단. 권한 회수 뒤 도우미 HUD와 예산이 비었다. `connection`, `final-effects` |
| P2-C | 반복 입력과 알림 중복 방지 | 입력 5종 각각 소비 1회. 재전달 3회에서 경고 키 2개, 성공 채널 재생 0회다. `hud`, `recovery-grid` |
| P2-D | 공개 도구만으로 과제 수행 | 새 플레이어가 CLI 22회·로컬 MCP 22회로 5과제를 마쳤다. 재생한 응답과 소유자 기록 5건이 일치했다. `player-replay` |
| P3-A | 내용 변경 시 재승인 | 패널 이동 8회에 재생성 0, 수량 2→1에 1회. 의도 3→4판, 미전송 예약 8→0, 동시 수정은 충돌이다. `panels-final`, `plan-editor` |
| P3-B | 명시한 위임만 재계획 | 제안·고정에서 교체 0, 범위 안에서만 접수 전 1회 교체와 선행 재검사. 만료 뒤 예약 0이다. `delegated-scout`, `final-effects` |
| P3-C | 한도 8을 원장과 실물에서 대조 | 6+6은 1건, 4+4는 2건 접수. 둘째 단가 2→1이면 실제 지출 4+2, 지급 4개다. 양쪽 순서에서 예약+사용 ≤ 8이다. `shared-budget`, `final-effects` |
| P3-D | 인수·늦은 결과·재접속에도 단일 처리 | 4개 프로세스에서 R1 접수 1회, 예약 8→0, 사용 6, 2개 지급 1회. 옛 쓰기를 막았다. `effects-restart`, `delegation-room` |
| P4-A | 한도 우선 선택 | 물약 80·마법 90 중 마나 한도 0으로 물약을 골랐다. 순서·동점·명시 선택·점수에도 제약을 보존했다. `planning`, `planning-scout` |
| P4-B | 목표 합성과 중단 구분 | 동시·독립 도달, all/any를 구분했다. 한도 1에서 미검사 1, 미확인 주문에서 후보 평가·추가 구매 0이다. `planning`, `compared-shop` |
| P4-C | 분기 외부 효과 차단 | 지급·파일·전송 처리기 호출은 분기마다 0/0/0, 원본 1/1/1. 미분류·격리 불가·비이식 입력은 분기 개방 0회다. `planning`, `final-effects` |
| P4-D | 원본이 달라지면 재검사 | 정렬 8회에 재실행 0, 피해 0→15에 2건 재평가해 65·75. [4,7]→[7,4]도 옛 승인을 무효화했다. `comparison-final`, `final-effects` |
| P5-A | 월드·화면·CLI가 같은 대상과 관측 사용 | 정면 마커 3개, 뒤쪽 표시·입력 0. CLI와 HUD에서 HP 50→50→80, 확정 번호 0→0→1이다. `lookout-final`, `spatial` |
| P5-B | 위젯 교체 후 초점과 조작 유지 | 막대 0.5/1→숫자 50/100, Space 후 80/100. V·Enter와 크기 변경 뒤 키보드 대상이 유지됐다. `space`, `lookout-final` |
| P5-C | 음소거·동작 줄이기에도 대체 알림 | 자막·보조 텍스트 각 1회, 음향·섬광 각 0회. 상태의 live 속성은 polite다. `space`, `lookout-final` |
| P5-D | 배치 복원과 권한 분리 | 관전자로 복원하면 10%·100% 2명 중 20% 미만은 1명이다. 옛 행동·숨은 대상·경고는 노출되지 않았다. `lookout`, `space` |

## 원문 시나리오별 검증 범위

각 행의 명령은 [실행 기록](../../measurements/interface-intent/integrated-05/regressions.json) 및 [문서 사례 명령](../../measurements/interface-intent/integrated-05/probes.json)에서 같은 이름으로 찾을 수 있다. [원문](proposal.ko.md)의 포괄적인 사례에서 [현재 개발 범위](development.ko.md#검증과-인계)에 해당하는 부분을 검증했다.

| ID | 입력과 기대 | 실행 명령과 근거 | 실측 | 남은 범위 |
| --- | --- | --- | --- | --- |
| B01 | 정찰병을 향해 카메라 회전 후 복귀. 화면·월드·CLI가 같은 HP를 사용한다. | `lookout-final` · [세 경로](../../../tests/interface-lookout.mjs) | HP 50, 뒤쪽 마커 0, 다시 보인 뒤 물약으로 80. 관측 기준·대상이 일치했다. | 실제 기기별 GPU 지연 |
| B02 | 다섯 입력으로 물약을 요청하고 다른 연결에서 재전송한다. 영수증은 하나여야 한다. | `recovery-grid` · [입력 대조](../../../tests/interface-final-recovery.mjs) | 버튼·Enter·Space·패드·구조화 호출 모두 799→829, 잔여 물약 1·마나 1. 같은 ID에 마법을 넣으면 충돌했다. | 물리 게임패드 드라이버 |
| B03 | 같은 회복 목표에서 치료소 운영·폐쇄를 바꾼다. 허용한 두 계획 모두 80이어야 한다. | `interface-final` · [두 실행 수단](../../../tests/interface-delegated-scout.test.ts) | 운영 시 물약 1병 보존, 폐쇄 시 권한과 선행 조건 재검사 후 1병 소모. 고정 승인에서는 대체 0회다. | 예제 밖 수단의 비용·효과 선언 |
| B04 | 물약 명령 성공과 80% 도달·유지를 따로 판정한다. | `direct`, `headless` · [대조](../../../scripts/interface-intent/verify-controls-05.mjs) | 40→70은 성공해도 미달. 50→80→70은 도달 성공·1초 시점 실패다. | 임의 도메인의 추가 판단식 |
| B05 | 위임된 구매 수량을 에디터에서 2→1로 편집한다. 다시 동의하기 전 실행을 금지한다. | `editor-browser`, `panels-final` · [화면](../../../packages/editor/tests/plan-review.mjs) | 새 의도 4판·계획 2판, 다시 동의한 뒤 R1 적용. 사용 4·예약 0, 콘솔 오류 0건이다. | 동시 편집의 원격 서버 전파 |
| B06 | 권한 없는 Bo의 양쪽 구매와 회수 직후 도우미의 재조회·쓰기를 막는다. | `player-replay`, `final-effects` · [회수](../../../tests/interface-final-effects.test.mjs) | 두 구매 모두 거절, 재고 8 유지. 회수 뒤 이전 화면의 예산·주문이 사라지고 재접수가 거절됐다. | 별도 프로세스 간 즉시 알림 |
| B07 | 동일 판본을 동시에 편집하고 한도 8에 두 계획이 경합한다. 후발 충돌을 검출해야 한다. | `proof-budget`, `final-effects` · [공동 원장](../../../tests/interface-shared-budget.test.ts) | 독립 승인자 두 개만 둔 대조군은 예약 12. 공동 원장은 양쪽 순서 모두 6+6 중 1건만 접수, 4+4는 두 건을 허용했다. 동시 편집은 1건만 확정됐다. | 임의 공간 도형·영역의 겹침 판정 |
| B08 | 한 원본에서 여러 후보를 비교한다. 예측은 원본을 바꾸지 않아야 한다. | `recovery-grid`, `comparison-final` · [분기 대조](../../../tests/interface-final-recovery.mjs) | 체력 7종 × 피해 5종 × 후보 순서 2종. 30건은 직접 실행과 상태·출력이 같았다. 거절 40건은 변화가 없었다. | 장기 다중 에이전트 탐색 |
| B09 | 화면 없이 회복·구매를 수행한다. 직접 실행과 효과가 같아야 한다. | `controls`, `examples`, `examples-bound` · [화면 없는 실행](../../../examples/interface-intent/headless.ts) | 두 계열 단독·결합 실행이 일치했다. 회복 영수증, 재고 6·잔액 12·보유 2, 복제 시점과 출력 [2]가 일치했다. | 원격 서비스 배포 |
| B10 | Intent 없이 일반 UI와 직접 명령을 쓴다. 기존 호출 결과를 유지해야 한다. | `readme-recovery`, `readme-construction`, `controls` · [실험](README.md#회복-실험) | UI·AI·직접 호출 3종 × 초기 상태 3개 일치. 건설 42, 잔액 98→56→56. 도입 전·현재 미사용·현재 소스의 직접 출력이 바이트 단위로 같았다. | 모든 외부 프로젝트의 호환성 |
| B11 | 공개 패키지에서 위젯을 만들어 교체한다. 내부 의존 없이 키보드와 의미가 유지돼야 한다. | `widget-rebuild`, `space` · [접근성](../../../tests/interface-final-space.mjs) | 번들 입력 249개, 비공개 직접 가져오기 0. 1440×900→960×800에서도 초점 유지. 별도 390×844 화면을 검사했다. | 실제 보조 기기의 낭독과 사용자 인지 |
| B12 | 대기 입력 2가 있는 원본에서 각각 3·5를 더한다. 외부 호출은 원본만 허용한다. | `final-effects` · [요청과 수신 계수](../../../tests/interface-final-effects.test.mjs) | 분기 기록은 각각 2→5, 2→7. 지급·파일·전송 수신은 각 0회, 원본 진행 뒤 값 2로 각 1회다. | 실결제·파일 쓰기·외부 송신 |
| B13 | R1 결과 유실 중 수량을 변경하고 늦게 정산한다. 옛 요청에만 귀속한다. | `final-effects`, `effects-restart` · [복원](../../../scripts/interface-intent/p3-restart.mjs) | 현재 4판에서도 R1은 3판이다. 원가격 예제는 예약 8→사용 8, 가격 인하 후 4세대를 이은 예제는 8→6이다. 각 지급 1회, 대체 구매 0회다. | 서로 다른 저장소 사이의 분산 트랜잭션 |
| B14 | 소스를 보지 않은 플레이어가 공개 도움말로 관측·행동·제약을 발견한다. | `player-final`, `player-replay` · [44회 호출과 소유자 기록](../../measurements/interface-intent/integrated-05/player.json) | 5과제에서 매체 간 답과 원본 상태가 일치했다. 권한이 가린 거절 사유를 추측하지 않았다. | 원격 MCP와 다른 모델의 발견 성공률 |

### 공개 플레이어가 알아낸 내용

별도 문맥에서 저장소·구현·정답표를 보여주지 않고 로컬 콘솔만 제공했다. 첫 입력은 CLI `--help`와 MCP `list`였다. 아래는 이번 과제에서 플레이어가 내린 판단이다. 기록을 다시 실행한 횟수는 발견 횟수에 더하지 않았다.

1. 물약은 +30, 마법은 마나 1로 +40이다. 물약으로 799→829가 됐다. 구매는 1~3개를 입력할 수 있고 가용성은 `unchecked`다. 물품 두 개를 보유해도 R1은 아직 미확인이고 8코인은 예약 상태여서 새로 주문하지 않았다.
2. 권한자가 확인하자 동일한 R1의 기록이 2→3판으로 바뀌고 `applied/delivered`가 됐다. 예약 0, 사용 8, 요청 1건, 최종 판정은 `met`이다.
3. Bo는 재고 8만 볼 수 있었다. 두 매체에서 각각 1개를 구매하려 했지만 모두 `interface.denied`였다. 잔액과 목표 판정은 알 수 없었다.
4. 새 시장에서 1개 구매 요청의 응답은 `ok: true`였고 영수증은 `rejected`와 `supply.insufficient`였다. 지급이 없었고 재고 8·잔액 20·보유 0이 유지됐다. 표시 재고와 거절 이유의 차이는 공개 정보만으로 설명할 수 없었다.
5. 다른 고객의 R1은 `network.actionRejected`였다. 배송 없음, 예약·사용 0, 목표와 종합 판정은 `pending`이었다. 현재 재고 0만으로 품절이나 통신 장애를 확정할 수 없었다. 두 매체에서 이벤트 조회가 거절됐다.

[재생기](../../../scripts/interface-intent/verify-player.mjs)는 입력 순서 해시를 고정하고 임의 참조를 같은 관계로 정규화한다. 이번 44개 공개 답과 5개 소유자 상태를 독립된 새 소유자 및 이전 기대 응답에 대조했다. 기존 통합 03의 44회와 P2의 27회 재생도 통과했다.

## 성능과 중단 판정

[05 검산기](../../../scripts/interface-intent/audit-05.mjs)는 엔진과 기존 측정기를 불러오지 않는다. 양쪽 과거 원자료 50개, 통합 변경 전 35개, 변경 후 10개에서 매회 예열 10건을 검사 후 제외했다. 본측정 9,500건 중 통합본은 4,500건이다. 각 100건의 내림차순 6번째, 다섯 p95의 중앙값, 기준의 최대 p95인 U를 다시 구했다. 별도 오름차순 95번째 계산과도 일치했다. K는 개별 표본·권한 범위의 허용 횟수를 넘은 양만 합산했다.

| 최종 입력 | K | p95 중앙값(ns) | U(ns) | 판정 |
| --- | ---: | ---: | ---: | --- |
| 회복 | 0 | 126,583 | 147,042 | 통과 |
| 구매 | 0 | 267,792 | 325,959 | 통과 |
| P2 원본·정책 | 0 | 958,426,291 | 3,904,327,500 | 통과 |
| P2 공개 설명 | 0 | 2,445,608,250 | 8,652,707,125 | 통과 |
| P3 패널 | 0 | 2,812,959 | 3,881,292 | 통과 |
| P4 정렬 | 0 | 23,666 | 30,750 | 통과 |
| P5 마커 | 0 | 1,965,834 | 3,207,459 | 통과 |

- 각 계열의 과거 회복·구매는 K=4,000씩에서 0으로 줄었고 각각 시도 1/3, 연속 미달 0/2로 끝났다. 표에는 두 상한 중 작은 값을 썼다. P2의 기존 시도는 양쪽 모두 0회였다.
- 통합 직후 P2 원본·정책만 K=0이어도 8,410,795,500ns로 초과했다. 과거 유효 K=0을 유지하고 계속한 판정이 맞다. 한 차례 시작 모듈 변경 뒤 두 연결이 통과했다. 완료를 먼저 판정해 시도 1/3, 연속 미달 0/2에서 종료했다. P3~P5는 변경안 0개다. [개선 전](../../measurements/interface-intent/integrated-04/summary.json)과 [최종](../../measurements/interface-intent/integrated-04/final.json)을 구분해 검증했다. `node scripts/interface-intent/integrated-measure.mjs verify`는 변경 전 미달을 나타내는 예상 종료 코드 2와 같은 요약을 반환했다. 최종 `integrated-p2.mjs verify`는 종료 코드 0이었다.
- 공개 설명 계열의 시간 기록에 없는 소유자 결과는 [실제 채널](../../../tests/interface-channels.mjs)과 `live`에서 대조했다. 같은 참조가 `unknown/unconfirmed`에서 `applied/failed`로 바뀌었다. 응답 유실과 출력 전달 실패가 구매 자체를 취소하지 않았다.
- 패널 이동·수량 변경, 정렬·대기 피해, 마커 1,000개 × 8프레임의 출력은 저장된 입력과 JSON 전체가 일치했다. 마커의 보이는 그리기 명령은 800개, 가려진 명령은 0개다. P5 시간은 CPU의 명령 생성에 한정한다. 05의 화면과 비교 예제 변경은 04 시간 구간 밖에 있다. 05에서 시간 표본을 다시 수집하거나 개선 횟수를 초기화하지 않았다.

## 실행과 회귀

[전체 명령과 종료 코드](../../measurements/interface-intent/integrated-05/regressions.json)에는 빌드, 수정 전 대조, 최종 실행, 별도 시험을 구분해 적었다. `historicalCases`는 과거 경로의 한계가 재현되는지 보는 대조군이다. 예를 들어 `proof-budget`은 독립 승인자 두 개의 초과 예약을 재현한다. 실제 공동 예산은 `final-effects`에서 저장 성공마다 원본을 복원하고 재고 감소·잔액 차액·지급·처리된 명령과 원장을 대조했다.

| 범위 | 확인 결과 |
| --- | --- |
| 코어·CLI·에디터 | 타입 검사·빌드·포장 성공. 공개 진입점 94개. 별도 프로젝트에 엔진 0.2.0·CLI 0.1.0을 오프라인 설치해 `--models-only`의 A~F 6종을 검증했다. |
| 통합 기능 | 최초 286건, 수정 후 301건. 추가 회복 대조 6건과 Chrome 검사는 별도 실행했다. |
| 전체 회귀 | 루트 최초 2,251건, 수정 후 2,266건. 에디터 125건. CLI 269파일 964건. |
| 지정·확장 | 11파일 54건과 31파일 161건. 두 집합에 겹치는 시험이 있다. |
| P2·P3 | P2 75·10·19건, 실제 채널 15건과 논리 시계까지 포함한 17건. P3 54·45·17·26건, 저장·권한·분기 집중 48건. |
| 성능과 문서 | 중단 조건·원자료 시험 9건. 현행 문서 실험 15건은 README 2건, 보강본 입력 3건, 분석 9건, P2 응답 13개를 대조한 1건이다. |

통과 건수는 묶음별로 표기하며 합산하지 않는다. 최종 시험 묶음에서 실패·취소·건너뜀은 모두 0건이다. [W2](execution.ko.md)는 이 브랜치에 `packages/engine/src/execution/index.ts`가 없어 현행 통과 건수에서 제외했다. `git archive e9396513`으로 분리한 소스에서만 W2 및 관련 두 파일 32건을 별도로 확인했다. 이 결과는 현행 엔진의 Execution 지원 근거가 아니다.

### 검산기가 오류를 잡는지 확인

엔진·측정기 없이 `audit-05.mjs`와 측정 자료만 임시 폴더에 복사했다. 정상 자료와 복구한 사본은 모두 저장한 05 검산 결과와 바이트 단위로 일치했다. 한 번에 하나씩 바꾼 다음 8건은 모두 단언 실패로 종료했다. 원자료·품질 행을 바꾼 경우는 사본의 해당 파일 해시도 함께 갱신했다.

- P2 원본·정책 첫 실행에서 예열 검사 1회 누락, 본측정의 권한별 구성 [2,0,1,1], 소유자 요청 2회, 마지막 표본 누락, 모든 경과 시간에 1ns 추가
- 품질 검사 중 `npm run check`를 `npm run build`로 교체, 최종 사유를 `stalled`로 교체, 고정 U를 1ns 상향

### 재현 명령

루트에서 아래 명령을 실행한다. CLI·MCP와 에디터 시험에는 로컬 IPC·서버, 브라우저 시험에는 Chrome과 소프트웨어 WebGL이 필요하다. `--final`은 저장된 세션을 새 소유자와 대조한다. 발견 자체를 다시 시험하려면 [플레이어](../../../scripts/interface-intent/player.mjs)를 새 문맥에서 실행한다.

```sh
npm run check
npm run build
npm run package:core
npm --prefix packages/cli run check
npm --prefix packages/cli run build
npm --prefix packages/editor run check
npm --prefix packages/editor run build
npm run check:public-api
node scripts/interface-intent/lookout.mjs
shasum -a 256 -c docs/measurements/interface-intent/integrated-05/inputs.sha256
node scripts/interface-intent/verify-examples.mjs
node scripts/interface-bound/verify-examples.mjs
node scripts/interface-intent/verify-controls-05.mjs
npm run sample:interface:live
npm run sample:interface:reads
node --import tsx scripts/interface-intent/repeat.mjs --verify
node scripts/interface-intent/verify-player.mjs --final
node --import tsx --test tests/interface-final-effects.test.mjs tests/interface-final-recovery.mjs
PRODUCTION=1 GL=1 SOFTWARE_GPU=1 node packages/editor/tests/plan-review.mjs
node tests/interface-lookout.mjs
node tests/interface-final-space.mjs
node --import tsx scripts/interface-intent/p3-restart.mjs
node --import tsx scripts/interface-intent/p3-panels.mjs
node --import tsx scripts/interface-intent/p4-compare.mjs
node --import tsx scripts/interface-intent/p5-markers.mjs
node scripts/interface-intent/audit-05.mjs | cmp - docs/measurements/interface-intent/integrated-05/performance.json
node scripts/interface-intent/integrated-p2.mjs verify
npm run test:interface
npm test
npm --prefix packages/editor test
node --import tsx --test --test-concurrency=4 packages/cli/tests/*.test.ts
node packages/cli/tests/consumer.mjs --models-only
```

필수 조건에 남은 실패나 미실행 항목이 없어 05를 종료한다. 범위를 넓힐 때는 해당 시나리오의 남은 항목부터 검증한다. 시간 측정 경로나 입력을 바꿀 때는 기존 원자료와 한도를 보존하고 변경한 부분을 따로 측정한다.

## main 병합 전 대조

2026-12-27에 `main`의 `87589135`와 `feat/interface-intent`의 `87c1e14c`를 별도 작업 트리에서 합쳤다. 위 측정값과 [입력 해시](../../measurements/interface-intent/integrated-05/inputs.sha256)는 피처 브랜치의 05 시점에 해당한다. 병합본은 Execution과 렌더링·모션을 포함해 입력과 패키지 구성이 달라졌다.

- 병합본에서 [W2](execution.ko.md#w2--두-번-회복해도-출력-번호는-그대로다)를 실행하고 `node --import tsx --test --test-concurrency=2 tests/execution-clock.test.ts tests/multi-world-execution.test.ts`로 관련 32건을 확인했다. 05 때 분리 실행했던 사례를 이번에는 같은 엔진에서 확인했다.
- `npm run check:public-api`는 병합 전후 모두 종료 코드 1이었다. 두 검사 로그는 바이트 단위로 같았다. 기존 진입점·월드·렌더링·모션 등의 분류 누락 136건과 Compose의 미발행 항목 1건이 남았다. Interface 관련 진단은 추가되지 않았다.
- `node --import tsx --test tests/docs.test.ts`에서도 병합 전후 모두 링크와 색인 도달 검사가 실패했다. 누락된 경로로 연결한 문서 링크는 139건에서 68건으로 줄었고 색인에서 도달할 수 없는 문서 4건은 그대로였다. 두 목록에 새로 추가된 항목과 Interface 관련 잔여 항목은 0건이다.
- 모션 등록부에 `animationSource`가 추가되어 P2-D의 03·05 녹취 두 건에서 도구 목록 대조가 실패했다. 보관한 JSONL은 그대로 두고 재생 시험에서만 `rig`와 `ui` 사이에 새 식별자 하나를 기대하도록 바꿨다. 전체 도구 목록과 응답을 다시 대조해 두 건 모두 통과했다.
