# Semantic Input System · 05 Ultra 최종 교차 검증

2026-12-31 · [인수 기준](acceptance.ko.md) · [기대 기록](contract.ko.md#cases) · [03 구현과 실기 범위](progress.ko.md) · [04 측정](measurements.ko.md) · [재현 절차](#commands) · [재개 지점](#resume)

**[완료 조건 20개](#done) 중 19개를 확인했다.** [05 보완 검증](performance-verification.ko.md)에서 예열한 두 워커의 처리량 2,813.966건/s와 작업 p99 243.163ms가 04 고정 기준을 충족했다. 두 수치는 5회 중앙값이다. V8 누적 할당량은 16조건 80회에서 모두 검산했다. 16번의 실물 장치와 OS 한글 입력기 시험은 사용자 요청으로 제외했다.

최초 검증 기준은 커밋 `37c2b99594710600519e01dc6c5b058e80a9e89f`에 미커밋 작업을 포함한 통합본이다. Apple M1 Max, arm64, 32 GiB, Darwin 25.2.0, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2, Chrome 159.0.8154.113에서 실행했다. 보완 전 엔진 소스·설정의 SHA-256은 `6ff2530ad7c3784bc1d82e30671cf58925a4acaa0adac71a32038b065bfd077f`다. 로컬 증거 묶음은 `artifacts/semantic-input/05-ultra-20261231082223-evidence.zip`이다. 전체 실행 로그는 `artifacts/semantic-input/05-ultra-20261231082223/full-final.log`다.

## 1. 무엇을 독립적으로 확인했나

- **외부 소비자**를 위한 [설치 시험](../../../tests/semantic-consumer.mjs)은 코어와 game-ui, 의존 패키지 7개를 저장소 밖에 오프라인 설치한다. strict NodeNext에서 정상 호출이 컴파일되고 `KeyWW`만 넣은 소스는 TS2345로 거절됐다. 소비자 폴더만 읽을 수 있게 한 Node에서 TS → JSON → YAML의 정규 문서와 Move 사건 전체가 일치했다. 재빌드한 코어 0.2.0 tarball의 SHA-256은 `3e9120813d2d153797546a61a77797d103e3865cd3a183c135dc8b17d08548cf`다.
- **사건별 대조**에 쓰인 [독립 계산](../../../tests/semantic-cross-check.test.ts)은 새 시드 `0x5eed05`로 같은 시각을 포함한 128개 전이를 만든다. 누름 하나당 시작·발동, 해제마다 완료를 기대하고 각 수명 번호, 순번, 시각, 값과 원시 순번을 검사했다. 전체 평가 한 번과 시각별 증분 평가에서 64개 수명, 사건 192개가 일치했다. [훈련장](../../../tests/semantic-ui-browser.test.ts)은 실제 키 수집·조작·게임 함수를 Chrome에서 실행했다. 렌더러와 소리는 대역을 썼고 렌더링 회귀 (`tests/proving-render-browser.test.ts`)는 따로 실행했다.
- **오류를 주입한 대조군**에서는 최종값이 거짓인 채 사건 전체 또는 마지막 수명만 지운 기록, [첫 분리에서 GAS를 끝낸 기록](../../../tests/semantic-gas.test.ts), 200 ms 발동을 복제하고 순번까지 다시 매긴 기록을 모두 검출했다. 손상본은 검증기에만 넣었다. 정상 기록에서 세 문제가 발생한 것으로 세지 않는다.

### 교차 검증 중 수정한 두 경로

**I16에서 원본 판본 누락을 재현했다.** 이전에는 초기 자료의 `revision`을 지우면 `input.scope`, 이후 확정의 판본을 지우면 `input.schema`가 나왔다. [Raw 재생](../../../packages/engine/src/input/replay.ts)에서 [세션 검사](../../../packages/engine/src/input/session.ts)를 재사용해 둘 다 `input.incomplete`로 진단한다. Semantic 재생은 원시 입력이나 질의 원본 없이 확정된 사건을 검사한다. 범위·세대, 선언과 사건의 순번·수명 검사는 유지한다. 게임으로 전달하려면 현재 소유자의 재생 승인이 필요하며 거절 시 `input.forbidden`이다.

**I25에서는 입력 발동과 게임 응답을 연결했다.** [로컬 CLI](../../../packages/cli/src/semantic-input.ts)와 [캔버스](../../../packages/editor/src/semantic-input.tsx)는 소유자가 `responses`를 제공하면 [이미 확정된 응답을 연결](../../../packages/cli/src/input-responses.ts)한다. [실제 GAS를 연결한 시험](../../../packages/editor/tests/semantic-input-fixture.tsx)에서 CLI의 Space → Character.jumpKey → Jump 2번 사건(2,000 µs)을 선택했다. 게임 처리 전 양쪽 응답은 비었고 소비 커서는 0이었다. 접지 상태에서는 `Activated`, 공중에서는 `AbilityTriggerRejected`와 `OwnerRequirements`가 일치했다. 같은 순번이라도 다른 범위·세대·플레이어, 다른 Action·시각·전이와 격리 재생 자료는 섞이지 않았다. 태그와 자유 서술 사유는 내보내지 않는다. [브라우저 교차 시험](../../../packages/editor/tests/semantic-input-cross.mjs)은 동일 프로세스의 `parseArgv`와 `execute`를 쓴다. 별도 CLI 프로세스가 실행 중인 에디터에 자동 접속하지 않는다.

<a id="cases"></a>

## 2. 고정 인수 사례 25개

아래 판정은 [고정 기준](acceptance.ko.md#cases)의 자동화 범위다. **실기 제외**가 붙은 행은 모형·합성 입력의 결과까지만 유효하다. 시간 단위는 별도 표시가 없으면 ms다.

| ID | 판정 | 기대값과 관측값을 대조한 근거 |
| --- | --- | --- |
| I01 | 자동 통과 · 실기 제외 | [키보드·패드 표본과 가상 타임라인](../../../tests/semantic-gas.test.ts) 각각 1/3에 Jump 시작·발동·완료 1회, GAS 활성·종료 1회. 출처와 매핑을 구별했다. |
| I02 | 통과 | [훈련장](../../../tests/semantic-ui-browser.test.ts)에서 1/3/5/7과 모두 1은 첫 틱에 원인 2·5, 1/3/17/19는 두 틱에 각각 2·5다. 0/1도 수명 1개다. 네 경우 도약 1회, 준비 후 69틱에 첫 과제 기록, 무입력은 모두 0이다. [60 Hz 독자](../../../tests/semantic-input.test.ts)는 16,667 µs에 네 원인을 한 번 읽었다. |
| I03 | 통과 | [순서 검사](../../../tests/semantic-input.test.ts)에서 동일 본문은 중복, 충돌·역행·닫힌 시각은 각각 거절한다. 반복 표본이 새 발동을 만들지 않고 정상 해제가 종료한다. |
| I04 | 통과 | [수치 검사](../../../tests/semantic-input.test.ts)에서 W+S는 0, W+D는 양 축 1/√2, W+스틱은 약 (0.624695, 0.780869)이다. 약한 축 0.24와 변환값 약 0.597924가 일치했다. |
| I05 | 통과 | [GAS 시한](../../../tests/semantic-gas.test.ts)에서 199 해제는 취소, 200 해제는 발동 후 완료, 무표본은 200에 한 번 발동, 같은 시각 철회는 게임 입력 0건이다. |
| I06 | 통과 | [패턴](../../../tests/semantic-input.test.ts)에서 500 포함·501 제외, 역순·동시 순서·중첩·탭·반복과 정지 시 취소를 대조했다. [다른 장치의 보조 키](../../../tests/semantic-runtime.test.ts) 소실도 취소된다. |
| I07 | 통과 | [실제 게임 질의](../../../tests/semantic-query.test.ts)에서 같은 틱 Driver 0→1→2→1에 Vehicle 꺼짐→켜짐→꺼짐→켜짐이다. Energy만 바뀌면 추가 조회·조건 평가가 없다. |
| I08 | 통과 | [경합](../../../tests/semantic-input.test.ts)과 [브라우저](../../../tests/semantic-ui-browser.test.ts)에서 인벤토리가 Space를 소비해 Confirm 1, Jump 0이다. W는 통과한다. 동률·배타·통과·대체도 분리했다. |
| I09 | 통과 | [포커스와 캡처](../../../tests/semantic-ui-browser.test.ts)에서 W 해제는 기존 소유자에게 가고 A→B→A 드래그는 한 번 취소, 제출 0이다. [유지 전환](../../../tests/semantic-transitions.test.ts)은 원래 소유자를 보존했다. |
| I10 | 자동 통과 · 실기 제외 | [두 출처의 GAS](../../../tests/semantic-gas.test.ts) 기여는 1→2→1→0, 활성 수는 1→1→1→0이다. 반대 순서와 동시 분리 시 취소 1회, 재연결 후 옛 세대 거절을 확인했다. |
| I11 | 통과 | [W·위쪽 화살표 분할](../../../tests/semantic-cross-check.test.ts)에서 A는 3에 취소하고 4의 해제를 거절했다. B는 각각 완료하고 독립 재생이 일치했다. 메뉴는 3.1에 Confirm 1회, 새 A는 중립이다. 분할 재생에는 소유자가 원래 채널 할당을 지정해야 한다. 생략하면 `input.gap`이다. |
| I12 | 통과 | [AI 권한](../../../tests/semantic-grants.test.ts)과 [게임 거절](../../../tests/semantic-gas.test.ts)을 분리했다. 허용된 의도도 접지 조건에서 거절된다. 범위 불일치와 전달 전 철회는 능력을 실행하지 않는다. |
| I13 | 통과 | [외부 소비자](../../../tests/semantic-consumer.mjs)와 [편집·CLI](../../../tests/semantic-tools.test.ts)에서 같은 선언을 읽었다. 채널·차원·단위·미등록 필드 오류를 각각 `input.channel`·`input.type`·`input.unit`·`input.field`와 해당 경로로 구분했다. |
| I14 | 통과 | [편집](../../../tests/semantic-runtime.test.ts)에서 판본 1→5, 미리보기 효과 0, 기존 Jump 취소 후 J로 재발동, Sprint는 200에 한 번 발동한다. 유지 축 감도 변경·원복도 확인했다. |
| I15 | 통과 | [실패한 이전·순환·잘못된 IR](../../../tests/semantic-runtime.test.ts)이 기존 큐와 예약을 그대로 유지했다. [동시 변경과 256개 매핑 교체](../../../tests/semantic-transitions.test.ts)에서 부분 발행이 없었다. |
| I16 | 통과 | [독립 시한 계산](../../../tests/semantic-cross-check.test.ts)과 [탐색·복원](../../../tests/semantic-runtime.test.ts)에서 150 저장 시 50 남음, 200 저장 후 재발동 0. ½·2배, 150·199·200·250 탐색, 두 범위, 손상된 Raw와 허용된 Semantic을 구분했다. |
| I17 | 통과 | [용량 2](../../../tests/semantic-runtime.test.ts)에서 넘친 해제는 수락 전 거절되고 보유는 취소됐다. 델타 합 +4, 느린 독자 누락을 구별했다. [장기 복원](../../../tests/semantic-endurance.test.ts)에서 독자별 커서와 미확인 사건을 보존했다. |
| I18 | 통과 | [메모리 공급자](../../../tests/semantic-device.test.ts)가 외부 RacingWheel을 등록했다. 500→0.5, 분리 후 0, Raw 재생 결과가 일치했다. |
| I19 | 통과 | [프로필](../../../tests/semantic-runtime.test.ts)에서 삭제한 매핑과 초기화, Hold·Toggle, 개인 축 −0.5와 기본 0.4를 분리했다. [편집기](../../../tests/semantic-tools.test.ts)는 미연결 설정을 보존했다. |
| I20 | 자동 통과 · 실기 제외 | [합성 조합과 물리·논리 키](../../../tests/semantic-device-browser.test.ts), [Chrome 확정](../../../tests/semantic-ui-browser.test.ts)에서 조합 중 게임 발동 0, 지정 대상에만 1회 확정, 원문 유출 0이다. |
| I21 | 자동 통과 · 실기 제외 | [접촉 경로](../../../tests/semantic-device-motion.test.ts)의 확대 2배와 회전 +π/2, 기준 거리 0, 포인터 취소, 드래그·스와이프와 [호환 클릭 중복 차단](../../../tests/semantic-device-browser.test.ts)을 검사했다. |
| I22 | 자동 통과 · 실기 제외 | [센서·XR·출력 모형](../../../tests/semantic-device-motion.test.ts)에서 추적 상실과 원점 변경, 0.4→0.7→0.4 뒤 중지 호출 1회, 미지원·실패를 구분했다. 실제 모터 정지는 확인하지 않았다. |
| I23 | 통과 | [권한과 의존성](../../../tests/semantic-transitions.test.ts)에서 조회 불가는 반대 조건도 열지 않는다. [경계 기억](../../../tests/semantic-input.test.ts)은 0.59→0.60→0.50→0.40에서 꺼짐→켜짐→유지→꺼짐이다. |
| I24 | 통과 | [시드 17·0x5eed05](../../../tests/semantic-parallel.test.ts), 두 범위, 60·120 Hz·사건 구동, 전체·증분, 직렬·워커에서 사건·원인·매핑·상태·난수열이 일치했다. 보간 0.5, 유지 0이다. [05 보완판의 성능과 편차](performance-verification.ko.md)를 별도로 확인했다. |
| I25 | 통과 | [미리보기 취소·적용·되돌리기](../../../tests/semantic-tools.test.ts)는 판본 1→2→3이다. 읽기 전용 주입을 거절했다. [캔버스·CLI 응답](../../../packages/editor/tests/semantic-input-cross.mjs), [15개 지표와 Prometheus·OTLP](../../../tests/semantic-telemetry.test.ts)를 로컬에서 대조했다. 외부 서버 전송은 검증하지 않았다. |

<a id="measure"></a>

## 3. 04 원자료 검산과 수정 후 재측정

아래 표는 **04 당시의 결과**다. 이후 보완한 두 항목의 판정은 [05 병렬 처리와 누적 할당 검증](performance-verification.ko.md)에 정리했다.

[독립 검산기](../../../scripts/verify-semantic-input-measurements.mjs)는 측정기와 엔진을 가져오지 않는다. [발표 자료](../../measurements/semantic-input/04-20261231.json)와 보관된 구간별 시간, 처리 건수, 작업 슬롯, 유실, 재생, GC를 비교했다. 기준·최종 각 16조건 × 5회로 정식 160회, 별도 교차 90회와 차이 지표 25개가 일치했다. 기준판과 최종판 모두 실시간 경로에서 각각 1,400,000건을 수락했고 수락 후 유실은 0건이다. 임시 복사본에 워커 신규 기동, p99 교체, 결측값 0 대입, 실행 순서 변경, 임의 통과, 결과 해시 변경을 각각 넣은 여섯 경우 모두 검출했다.

| 판정 항목 | 사전 기준 | 04 최종 원자료 검산 | 판정 |
| --- | ---: | ---: | --- |
| 8개 월드 일괄 처리량 | ≥ 2,756.431건/s | 2,748.407건/s | 8.024건/s 부족 |
| 같은 작업의 p99 | ≤ 248.093 ms | 252.956 ms | 4.863 ms 초과 |
| 측정 중 생성한 워커 | 0 | 0 | 통과 |
| 정확한 누적 할당량 | 조건별 실측 | 판본마다 16조건 모두 결측 | 종합 예산 판정 보류 |

**워커 예열과 측정 구간**을 분리했다. 정식·교차 400작업과 기각한 변경안의 200작업에서 각 작업은 기존 워커 두 개를 재사용했다. 슬롯마다 4개씩 처리했고 누적 재사용은 1,200회다. 요청·전달·계산·병합은 포함했다. 최종판 직렬은 2,830.579건/s였지만 통과선은 미리 고정한 04A 직렬 값이다. 두 미달 폭 모두 [기준판의 변동 폭](measurements.ko.md)보다 작다. 이 한 부하로 병렬이 일반적으로 느리다고 결론 내릴 수 없다.

**수정한 재생 경로**는 [04 측정기](../../../scripts/semantic-input-bench.mjs)에서 기록을 켠 두 조건만 골라 재실행했다. 같은 시드 17과 동일 입력 10,000건, 조건별 예열 1회 후 본 측정 5회다. 전체·증분 모두 04 최종판과 입력 및 결과 해시가 일치했고 유실과 누락이 없었다. 아래는 10초 논리 기록 전체를 재생한 실제 시간의 중앙값이다. 새로운 개선안이나 예산 판정으로 세지 않았다.

| 조건 | Raw 재평가 | Semantic 검사·복사 |
| --- | ---: | ---: |
| 전체 평가 | 218.055 ms | 62.798 ms |
| 증분 평가 | 216.399 ms | 62.350 ms |

<a id="done"></a>

## 4. 완료 조건 20개

[원래 체크리스트](acceptance.ko.md#done)와 같은 번호다. 확인 범위를 자동 시험과 공개 경로로 제한한다. 실물이 필요한 효과는 해당 사례의 한계로 남겼다.

| 번호 | 판정 | 근거와 한계 |
| --- | --- | --- |
| 01 | 통과 | [초안 분류](review.ko.md#inventory)와 [실제 소유자](progress.ko.md#owners)를 대조했다. `device`, `input`, `pattern`, `feedback`과 gameplay·game-ui·CLI의 공개 경로를 검사했다. 초안 함수명은 설치 API가 아니다. |
| 02 | 통과 | [변환기](../../../packages/engine/src/input/values.ts)는 범용 수학식과 시간 변환에 기존 `operation.compile`·`execute`를 쓴다. [계획](../../../packages/engine/src/input/plan.ts)과 기여 순서·중립값을 정하는 입력 집계를 구분해 확인했다. |
| 03 | 통과 | I13에서 정적 오타를 실제 컴파일하고 동적 문서의 네 오류 코드를 비교했다. |
| 04 | 통과 | I18·I22에서 [같은 채널 명세](../../../packages/engine/src/device/catalog.ts)의 방향 구분과 외부 장치 등록을 검사했다. 출력 장치는 모형이다. |
| 05 | 통과 | I13~I15에서 직렬화·복원·계획 판본·무효 편집과 이전 실패를 확인했다. |
| 06 | 통과 | I04·I07·I24의 합성, 읽기 생략, 전체·증분 전환에서 값과 사건 순서가 일치했다. 독립적인 모든 컴파일 최적화 조합을 뜻하지 않는다. |
| 07 | 통과 | I07·I15·I23의 질의, 순환 거절과 권한 무효화를 확인했다. |
| 08 | 통과 | I05·I06·I21에서 시한과 수명을 확인했다. 접촉은 합성 입력이다. |
| 09 | 통과 | I08·I09에서 우선순위·부분 소비·보유·캡처 전환을 대조했다. |
| 10 | 통과 | I02·I03·I17의 수락 순번, 유실 검출, 독자별 확인과 종료 시 중립을 검사했다. |
| 11 | 통과 | I14·I15에서 실행 중 변경·경쟁·실패 후 기존 계획 보존을 확인했다. |
| 12 | 통과 | I01·I12의 가상 입력과 승인된 AI 의도 모두 실제 게임 규칙을 거쳤다. |
| 13 | 통과 | I10·I11에서 모형 장치, 두 플레이어, A·B와 교체 세대 격리를 확인했다. |
| 14 | 통과 | I16의 탐색·복원·판본 누락·재생 거절을 경로별로 검사했다. |
| 15 | 통과 | I03·I16·I24의 시드·순번·집계·원인이 같다. 전체 물리 월드의 결정성까지 확대하지 않는다. |
| 16 | 부분 확인 | I19·I20·I22의 프로필·접근성·한글 합성 조합과 장치별 설정은 통과했다. OS 한글 입력기와 실물 장치는 제외했다. |
| 17 | 통과 | I20·I25에서 사건과 응답, 지표 변환과 정보 보호를 대조했다. 로컬 내보내기까지 확인했다. |
| 18 | 통과 | [가이드](../../guides/gameplay/semantic-input.ko.md), [스킬 참조](../../../skills/everlight/references/guides/semantic-input.md), API 색인과 I25의 두 도구를 대조했다. 전용 등록 예제 검색 결과는 0개다. |
| 19 | 통과 | I12·I18에서 권한 경계와 프로세스 내 외부 공급자를 시험했다. 원격 전송은 후속 범위다. |
| 20 | 통과 | [04 검산](#measure), 독립 입력 회귀와 [05 보완 검증](performance-verification.ko.md)을 완료했다. 고정한 두 성능 기준과 참여 워커를 포함한 V8 누적 바이트를 확인했다. |

<a id="commands"></a>

## 5. 재현 절차와 회귀 결과

저장소 루트, Node 24.18.0과 잠금 파일의 의존성, 로컬 Chrome을 사용한다. 아래 시험에는 실물 입력 장치가 필요하지 않다. 명령은 zsh 또는 Bash 기준이다. 예제 검사 보고서와 그 보고서로 생성한 색인은 같은 작업본에서 한 쌍으로 사용한다.

```sh
npm run check
npm run build:core
node packages/cli/build.mjs
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run test:schemas
npm run check:public-api
node --import tsx tests/multicore/contracts.mjs
node --import tsx --test --test-concurrency=2 packages/capability/tests/{surface,extract,publish}.test.ts
node --import tsx --test --test-concurrency=2 packages/cli/tests/interface.test.ts packages/editor/tests/plan-review.test.ts
node packages/editor/tests/semantic-input-cross.mjs
node packages/editor/tests/semantic-input.mjs
```

패키징은 기존 tarball을 보존하려고 임시 작업 폴더에 빌드 결과와 소스를 연결해 아래처럼 실행했다. 일반적인 새 작업본에서는 `npm run package:core`와 `node tests/semantic-consumer.mjs`로 같은 시험을 실행할 수 있다.

```sh
packdir=$(mktemp -d)
ln -s "$PWD"/{desktop,dist,docs,examples,node_modules,package.json,packages,scripts,tools,tsconfig.json,works} "$packdir"/
(cd "$packdir" && npm_execpath="$(command -v npm)" npm_config_cache="$packdir/cache" node scripts/core-package.mjs)
node tests/semantic-consumer.mjs "$packdir"/artifacts/*.tgz
```

```sh
checks=$(mktemp -d)
export EVERLIGHT_CHECKS="$checks/checks.json"
export EVERLIGHT_CHECKED_INDEX="$checks/index.json"
node --import tsx scripts/check-api-examples.mjs --output "$EVERLIGHT_CHECKS"
node --import tsx packages/capability/src/main.ts --checks "$EVERLIGHT_CHECKS" --output "$EVERLIGHT_CHECKED_INDEX"
SEMANTIC_INPUT_BROWSER=1 PROVING_GPU=1 node --import tsx --test --test-reporter=tap --test-concurrency=3 tests/semantic-{cross-check,device,device-browser,device-motion,endurance,gas,grants,input,parallel,query,runtime,telemetry,tools,transitions,ui-browser}.test.ts tests/proving-render-browser.test.ts
SEMANTIC_INPUT_BROWSER=1 PROVING_GPU=1 npm test
```

[04의 원자료](measurements.ko.md#중단과-재개)는 검산기의 첫 번째 인자로 다른 경로를 지정할 수 있다. 재측정은 기존 측정기의 조건 선택만 임시 사본에서 제한했다. 저장소 안의 새 경로에서 실행하면 같은 의존성을 읽는다.

```sh
node scripts/verify-semantic-input-measurements.mjs artifacts/semantic-input/04-20261231-1652
run=$(mktemp -d artifacts/semantic-input/check.XXXXXX)
cp scripts/semantic-input-allocation.mjs "$run/"
sed -e 's/cases: cases(),/cases: cases().filter(c => c.record),/' \
    -e 's/for (const c of cases()) {/for (const c of cases().filter(c => c.record)) {/' \
    scripts/semantic-input-bench.mjs > "$run/replay-bench.mjs"
node --expose-gc "$run/replay-bench.mjs" --measure --out "$run/replay"
```

| 검사 | 결과 |
| --- | --- |
| 공개 경로와 도구 | 루트·CLI·에디터 타입 검사, 코어·CLI 빌드 성공. 에디터는 개발 모드로 확인했다. 공개 API 진입점 185개, 미분류 0개. 스키마 109개, 수락 134건·예상 거절 216건. 기존 렌더링 경로 중복 경고가 남았다. |
| 사용법과 명령 | `find guide "semantic input"` 첫 결과는 `gameplay/semantic-input#2`다. `describe api everlight-engine/input#open`으로 형식 3 색인을 확인했다. 이 함수의 `find example` 결과는 0개다. 가이드의 Jump 선언을 추출해 [CLI 명령 12개](acceptance.ko.md#tools)를 실행했다. 모두 성공했고 Space와 South의 서로 다른 원인과 같은 발동을 대조했다. |
| 예제·색인 | 예제 증거 43건, 색인 164개 모듈·3,751개 함수, 설명 2,652개. 멀티코어 계약은 진입점 13개·스키마 10개·CLI 조회 9개와 가이드가 일치했다. |
| 별도 패키지 | Capability 17건, CLI·에디터 7건 통과. 기존 편집기 Chrome 시험과 새 게임 응답 교차 시험 통과. 원래 응답 자료는 `artifacts/editor/browser-DQ42av/{approved,denied}.json`이다. |
| 집중 시험 | 103건 통과, 실패·건너뜀·취소 0건. 아래 전체 시험과 겹치므로 합산하지 않는다. |
| 전체 회귀 | 첫 실행에서 5,705건 중 5,703건 통과. 당시 작성 중이던 human-modeling·virtualized-gi의 문서 링크와 색인 검사 2건이 실패했다. 해당 문서와 색인이 갖춰진 후 문서 검사 3건이 통과했다. 동일 조건으로 전체를 재실행해 **5,705건 통과, 실패·건너뜀·취소 각 0건**을 확인했다. |
| [05 보완 후 회귀](performance-verification.ko.md) | 실행 정책·전송·할당 측정 회귀 5건을 추가했다. 첫 실행에서 Chrome 기동에 실패한 1건을 포함해 브라우저 시험 5건을 단독으로 확인했다. 전체 재실행은 **5,710건 통과, 실패·건너뜀·취소 각 0건**이다. |

<a id="resume"></a>

## 6. 재개 지점

1. **성능 회귀를 확인할 때**는 [05 재현 절차](performance-verification.ko.md)를 따른다. 04에서 사용한 약 26분과 변경안 3개는 유지한다. 고정한 기준을 통과해도 부하에 따라 편차가 있으므로 같은 시점의 직렬 결과와 회차별 값도 함께 확인한다.
2. 사용자 요청으로 제외한 **I01·I10·I20~I22의 실기 검증**은 [장치별 절차](progress.ko.md#resume)로 재개한다. 실제 키보드와 게임패드 연결·분리, OS 한글 입력기, 터치·펜, 센서·XR 추적 상실과 실제 모터 정지를 각각 기록한다.
3. 입력이나 세션의 **공개 형식이 바뀌면** 외부 설치, 독립 기대값, 브라우저와 워커, 영향받은 재생 측정과 전체 회귀를 같은 판본으로 반복한다. 원격 전송과 스트리밍은 후속 범위다.

## 7. 원격 main에 포함한 범위

01~05 수치는 다른 피처와 훈련장 전체가 있는 통합 작업본에서 측정했다. 원격 `main`의 기준 커밋 `49598570`에는 훈련장 본편과 일부 측정·게임 규칙 모듈이 없다. 해당 소스로 연결되던 링크는 당시 파일 경로로 남겼다.

배포 범위에는 입력 시스템과 도구, 질의에 필요한 열 변경 통지와 투영, [훈련장 입력 어댑터](../../../examples/the-proving-ground/controls.ts)가 들어간다. [브라우저 검사](../../../tests/semantic-ui-browser.test.ts)는 본편이 없어도 10 ms 안의 두 번 누름과 다음 구간의 요청 초기화를 확인한다. 전체 게임이 있으면 화면을 통한 입력 반환과 착지까지 추가로 검사한다.

분리한 작업본에서 코어와 CLI를 빌드하고 루트·CLI·에디터 타입 검사를 통과했다. 공개 API 182개 진입점에서 미분류는 0건이다. 스키마 105개에서 수락 129건과 예상 거절 205건을 확인했다. 집중 시험 121건 중 119건이 통과했고 게임 본편이 필요한 2건은 제외했다.

훈련장 본편이 있는 통합 작업본에서 어댑터와 두 게임 연동 사례를 포함한 Chrome 시험 6건이 모두 통과했다. 분리한 작업본의 문서 검사에서 기존 기준본에 없던 파일을 가리키는 외부 피처 링크 두 곳(합성 탐색 제안서, 공개 API 이름 규칙)이 남았다. Semantic Input 문서와 색인은 모두 연결됐다.
