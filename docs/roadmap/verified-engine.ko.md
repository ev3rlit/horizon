# 엔진 로드맵 검증 기록

2026-12-20 KST · `32d3d43`까지의 엔진과 당시 작업 트리에서 확인한 내용이다. 12월 19일 `phases.ko.md`의 42개 목표 중 새 근거가 생긴 항목을 아래에 적었다. 원래 조사표와 집계는 유지한다. 각 단계는 서로 다른 규모의 작업을 포함한다. 596개 후보의 구현률은 계산하지 않는다.

## 어떤 동작을 확인했나

| 단계와 목표 | 재현한 동작 | 남은 범위 |
| --- | --- | --- |
| 0 · 기본 연산과 IR | [등록한 연산](../../tests/composition-algebra.test.ts)의 이름과 버전으로 식을 재구성한다. [시나리오](../../tests/composition-scenario.test.ts)는 표의 행을 검증하고 조합해 같은 게임 IR을 만든다. | 등록된 수치 연산의 구현은 호스트에 있어야 한다. 렌더 패스와 오디오 전체를 게임 IR로 실행하지 않는다. |
| 0–1 · 오류와 확정 | [순차·원자적 실행](../../tests/composition-error.test.ts)에서 0 나눗셈 뒤 마나는 각각 7과 10이다. 확정된 경우에만 구독과 소리가 한 번씩 진행된다. [병행 실패](../../tests/composition-parallel-time.test.ts)와 [복구 경로](../../tests/composition-failure-paths.test.ts)를 추적한다. | 복구 가능성을 보수적으로 표시한다. 특정 입력이 해당 분기를 실행할지는 재생으로 확인한다. |
| 1 · ECS와 스케줄러 | [생성·제거·구성 변경](../../tests/composition-ecs.test.ts) 후 오래된 핸들과 예약을 구별한다. [효과](../../tests/composition-effects.test.ts)의 소유자와 수명, [중단점 복원](../../tests/composition-generative.test.ts)과 [재생 차이](../../tests/composition-verifier.test.ts)를 대조한다. | 구조 변경은 재연결 비용을 수반한다. 게임 시스템의 멀티코어 분배와 범용 메모리 추적은 미검증이다. |
| 2 · 선언형 UI | [게임 HUD](../game-ui.ko.md)의 구름 값과 실제 Boreal 프레임을 입력·되감기·월드 교체 전후에 비교했다. 기본 Player에 HUD 런타임이 로드되지 않는지도 확인했다. | 패드 논리 입력까지 확인했다. 실물 컨트롤러와 다양한 기기에서의 접근성 검증이 남았다. |
| 3 · 충돌·전투·음향 | [피격 흐름](../../tests/impact-player.mjs)에서 실제 클릭, 충돌, 체력·HUD, 음향과 재시작을 확인했다. 보호막이 막은 공격은 피해와 소리를 만들지 않았다. | 선택형 훈련 규칙과 [도메인 합성](../domains.ko.md)의 범위다. 완성 게임이나 범용 물리·애니메이션 시스템을 판정하지 않았다. |
| 3 · AI와 내비게이션 | [행동 선택](../../tests/composition-behavior.test.ts)이 HUD와 같은 거부 코드를 처리한다. [경로 탐색](../../tests/composition-navigation.test.ts)을 독립적인 최단 거리 계산과 대조했다. | 선언한 그래프에서의 탐색이다. 메시 자동 구축과 군중 회피는 미검증이다. |
| 4 · 네트워크 | [서버 권한과 보정](../network.ko.md), [HTTP 응답 유실](../../tests/network-http.test.ts), [플러그인 복제 조건](../../tests/composition-network-contract.test.ts)을 검사했다. Chrome의 WebSocket과 WebRTC에서 예측 8이 서버값 5로 보정됐다. | 로컬 통신까지 검증했다. 공개망 인증과 서버 재시작을 가로지르는 명령 처리는 별도 문제다. |
| 4 · 저장과 복원 | [저장소](../persistence.ko.md)에서 SQLite의 동시 쓰기와 중단, IndexedDB의 여러 탭 경합과 다시 열기를 확인했다. | 게임 전체의 체크포인트를 복원한다. 한 월드에서 독립된 구역만 내리고 다시 불러오는 검사는 남아 있다. |
| 4 · 컴파일러 최적화 | [상수 계산](../../tests/composition-fold.test.ts)이 단락 평가와 오류 위치를 지키는지 검사했다. | 산술·조건식에 한정된다. 루프 융합과 여러 실행 대상용 코드 생성은 미확인이다. |
| 5 · 에디터와 언어 서버 | [Studio](../../tests/studio-source.mjs)에서 원인과 원문 위치를 선택했다. [설치한 언어 서버](../language-server.ko.md)에 문서 변경을 보내 진단과 자동 완성을 확인했다. | JSON·YAML 및 로컬 표준 입출력 범위다. 여러 문서에 걸친 리팩터링은 미검증이다. |
| 5 · 플러그인·AI·패키지 | [로컬 레지스트리](../plugins.ko.md)로 의존성·권한을 검사하고 과수원에 같은 기능을 조합했다. [목표 탐색](../intent.ko.md)은 후보를 재생하고 원상 복구할 수 있는 변경을 반환한다. [외부 소비자](../../tests/consumer.mjs)가 패키지를 설치한다. | 원격 패키지 배포·검색, 범용 장르 모음과 자동 생성 모델은 미검증이다. |

## 재실행

검사 수는 현재 트리의 데이터와 테스트 파일에 따라 달라진다. 개별 검사와 전체 검사는 겹친다. 아래 결과를 합산하지 않는다. 원본 로그는 이 체크아웃의 `artifacts/engine/`에 둔다.

- Node 24에서 `npm run check`, `npm run test:composition` 249건, `npm run test:ui` 32건, `npm run test:language` 13건, `npm run test:time` 19건과 6건, `npm run test:game-data`의 Go·SDK·TypeScript 및 월드 검사가 통과했다. `roadmap-engine.log`와 [시간 및 게임 데이터 가이드](../time-and-data.ko.md)를 참조한다.
- 루프백 수신을 허용한 환경에서 `npm run test:network` 17건과 `npm test` 652건이 통과했다. `roadmap-net.log`에 별도 집계가 있다.
- Chrome에서 `npm run test:network:browser`, `npm run test:persistence:browser`와 `npm run test:time:browser`가 통과했다. `roadmap-channels.log`와 `roadmap-channels/results.json`, `roadmap-idb/results.json`에 채널별 보정, 저장 취소 후 상태, 세 시간대 결과를 보존했다.
- 앞선 각 구현의 `npm run test:ui:player`, `npm run test:ui:impact`, `npm run test:studio:source`, `npm run package`, `npm run test:player` 및 `npm run test:consumer`의 실행 시점과 실패 후 수정 내역은 [개발 기록](../implementation/engine-progress.ko.md)에 있다. 화면 재현에는 Chrome 또는 패키징한 Player가 필요하다.
