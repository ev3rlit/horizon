# 멀티 월드 런타임 진행 기록

[실행 지시](../multi-world-runtime-development-prompt.ko.md) · [개발 명세](../features/multi-world-runtime/development.ko.md)

## 2026-12-23 03:59 KST · 4단계 · 에디터 선택 수명과 예제 연결 권한

- 명령 결과 보강은 `f19b6e91`로 커밋했다. 독립 에디터도 게임과 같은 선언·시드·역할 바인딩을 쓴다. 뷰포트에 고정된 주소는 같은 이름의 새 인스턴스로 자동 이전하지 않는다.
- 첫 모듈 누락(`red-editor.log`)을 해결한 뒤, 장착 연결을 끊고 무관한 월드를 만들 때 연결이 되살아나는 실패를 재현했다(`red-regrant.log`). 역할 당사자가 교체될 때만 새 핸들로 연결하고 명시적 해제를 기억한다. 에디터 모델 3/3, 에디터 타입 검사, 게임 빌드 및 실제 Metal 전체 조작 통과(`editor-model2.log`, `editor-model-types2.log`, `cast-build.log`, `cast-live/`).
- SwiftShader에서도 전체 조작 종료 0(`software1/`). 790·897·1,108단계의 헤드리스 상태와 출력 일치, 전투 영역 변화 0픽셀, 미리보기 26,789픽셀이 바뀌었다. 다음은 에디터의 실제 화면과 소켓 연결이다.

## 2026-12-23 03:55 KST · 4단계 · 여러 클라이언트용 명령 기록

- 게임 브라우저 검사는 `b66e842c`에 커밋했다. 첫 조회에서 생성 직후 기록의 주소가 없었다(`red-receipt.log`). 생성·복원·재설정의 대상과 결과 세대, 실행 직후 시각·단계·상태·대기 건수를 요약해 남긴다. 월드가 더 진행되어도 완료된 명령의 값은 변하지 않는다. 프레임에 상위 컨텍스트도 포함했다.
- 관리자 4/4, 월드 44/44, 전용 타입 검사와 코어 선언 빌드 종료 0(`receipt*.log`). 다음은 에디터 두 뷰포트와 수명 식별을 검증한다.

## 2026-12-23 03:53 KST · 2·5단계 통합 · 브라우저와 헤드리스 실행 대조

- 화면 구현은 `a2f27611`로 커밋했다. `node tests/multi-world-browser.mjs` 종료 0. 실제 버튼 조작과 빌드된 CLI를 사용했다. Apple M1 Max Metal의 `game2/`에서 전투 4.383333초가 유지되는 동안 미리보기는 7.666667초에서 9.2초로 진행했다. 두 PNG의 전투 표본 변화는 0픽셀, 다리 영역은 25,441픽셀이다. 비교 영역과 허용 오차는 시험 코드에 있다.
- 망루 시점과 장비 창을 열고 닫고, 2D에서 선택을 취소했다. 263·293·361단계에서 헤드리스 실행과 렌더링된 전투의 전체 시뮬레이션 저장 데이터 및 출력 순서가 일치했다. 장착·거절 각 1회, Web Worker 두 개의 공격·방어 결과 및 외부 요청이 직렬 실행과 같았다. 4세대로 복원 후 1세대 명령은 거부했다. 메시·직물·타깃·작업자 해제와 잔여 수 0을 확인했다(`game2/{comparison,result,forecast,released,evidence}.json`).
- WebGL을 끈 별도 실행은 전술 지도·투구 대체 표시·장착·해제를 통과했다(`canvas1/`). SwiftShader의 전체 조작은 별도 실행 중이다. 다음은 `node --import tsx --test packages/editor/tests/live-world.test.ts`로 두 에디터 뷰포트의 선택 수명과 조작을 검사한다.

## 2026-12-23 03:48 KST · 2단계 통합 · 전투와 장비 창의 실제 렌더링

- 로컬 호스트는 `d32990b0`에 커밋했다. `npm run build:world-runtime` 종료 0(`demo-build.log`). 공개 API로 빌드한 게임과 Web Worker, 3D 전투·시착, 보조 시점, 2D 전술 지도 및 WebGL 미지원 시 투구 대체 보기를 추가했다. 렌더러 1개, 기사 버퍼 묶음 1개(12개 형상), 직물 1개를 두 장면이 이용한다.
- 최초 SwiftShader 390×844 캡처에서 장비 제목과 시계가 겹쳤다(`first/mobile.png`). 시계를 헤더로 옮겨 수정한 뒤 Chrome의 Apple M1 Max Metal과 SwiftShader에서 각각 1440×900, 390×844, 844×390을 캡처했다(`default/`, `first2/`). 전투는 붉은 깃으로 정지하고 미리보기에서 황금 날개를 선택한 화면을 확인했다.
- 다음은 `node tests/multi-world-browser.mjs`로 장착과 거절, 복원과 예측, 종료를 자동화하고 연속 프레임과 헤드리스의 사건을 대조한다. 에디터 통합은 후속 작업이다.

## 2026-12-23 03:32 KST · 통합 예제 · 로컬 제어 연결

- 예제 선언은 `31b5b905`에 커밋했다. 서버는 시뮬레이션을 따로 만들지 않는다. 게임 탭 한 곳의 관리자에게 CLI·에디터의 명령을 전달하고 응답과 프레임을 구분한다. CLI는 루프백에서 세션 키를 검사하며 브라우저 연결은 같은 출처만 허용한다.
- 초기 모듈 누락과 샌드박스의 루프백 거부(`red-host.log`, `live-host.log`) 이후 격리된 빌드에서 코어·CLI 빌드와 실제 CLI 프로세스 검사 통과(`isolated-core.log`, `isolated-cli.log`, `live-host3.log`). 소켓으로 대체한 두 브라우저 역할과 CLI에서 게임 1세대의 13번째 단계, 0.216667초, 정지 상태가 일치했다. 미연결, 무권한과 세션 파일 제거도 확인했다.
- 다음은 `examples/multi-world-runtime`의 실제 뷰를 빌드하고, 게임 탭·브라우저 작업자·에디터·CLI를 함께 시험한다.

## 2026-12-23 03:29 KST · 통합 예제 · 전투와 장비 선언

- CLI 어댑터는 `675f7236`에 커밋했다. `examples/multi-world-runtime/project.yaml` 하나에 전투 60 Hz, 미리보기 30 Hz, UI 60 Hz, 언어, 공유 에셋과 연결 여섯 개를 선언했다. 첫 전투 단계에서 같은 시점의 판매 입력을 반영한 뒤 요청마다 1 ms 후 소유권을 검사한다.
- `red-example.log` 이후 첫 시도에서 2초를 한 번에 주어 프레임당 30단계 제한으로 미처리 시간이 남았다(`example-first.log`). 120회에 걸쳐 입력한 실제 진행 조건에서 재개 직후 121번째 실행을 확인했다. 성공, 판매 거절, 미리보기 선해제, 취소와 예측까지 5/5, 전체 월드 43/43, 전용 타입 검사 통과(`example-second.log`, `example-regression.log`).
- 다음은 예제 호스트와 CLI 연결을 검증한다. 실제 화면과 에디터, 브라우저 작업자, 설치 소비자, 반복 측정과 최종 회귀 검사는 아직 진행 전이다.

## 2026-12-23 03:26 KST · 4단계 · CLI 명령 어댑터

- 공통 관리자는 `62590fef`에 커밋했다. 기존 동사 우선 명령 레지스트리에 `live-world`를 선택적으로 등록한다. 프로젝트의 세션 파일로 루프백 호스트를 찾고 대상은 `ID@세대`로 지정한다. 기존 파일 기반 `world` 명령과 단일 게임 세션은 변경하지 않는다.
- 어댑터 부재 실패(`red-cli.log`)와 제네릭 인자 타입 오류를 수정했다. `npm --prefix packages/cli run check` 종료 0, 레지스트리·명령 서비스 7/7과 실제 도움말 통과(`cli2-types.log`, `cli-unit.log`, `cli-help.json`). 이 단계의 명령 실행은 인메모리 전송을 사용했다. 실제 루프백·브라우저·설치본 검증은 통합 예제에서 진행한다.
- 다음은 `node --import tsx --test tests/multi-world-example.test.ts`로 예제의 전투·장비·선택·예측 시나리오를 화면 없이 검증한다.

## 2026-12-23 03:22 KST · 4단계 · 공통 관리 API

- 병렬 평가기는 `8a256274`에 커밋했다. 첫 신규 시험은 관리자 내보내기 부재로 실패했다(`red-manager.log`). `manageWorlds`로 직렬화된 명령에서 ID와 세대를 확인하고 활성 수명에만 전달한다. 월드별 상태, 관측, 제공자 경로, 진단, 최근 명령을 같은 프레임으로 읽는다. 스냅샷 슬롯과 명령 이력은 각각 64개로 제한했다.
- `npm run test:world-runtime` 38/38, 타입 검사와 코어 선언 빌드 통과(`manager-all.log`, `manager-types.log`, `manager-decl.log`). 두 호출자를 흉내 낸 코어 시험으로 동일 오류·기록과 생성부터 복원까지 확인했다. 실제 프로세스와 화면은 다음 작업이다.
- 다음은 `node --import tsx --test packages/cli/tests/live-world.test.ts`로 기존 CLI 명령 레지스트리의 실시간 월드 어댑터를 검증한다.

## 2026-12-23 03:19 KST · 3·5단계 · 실제 작업자 평가

- 분기와 재생은 `eebe2b1d`에 커밋했다. Node 어댑터 누락 실패(`red-worker.log`)를 재현한 후 런타임이 빌릴 수 있는 작업자 풀을 구현했다. 독립 분기만 작업자에서 평가한다. 평가가 공유하는 읽기·쓰기의 충돌과 외부 효과는 선언 순서에서 직렬 처리한다. 실제 외부 쓰기는 예측 중 전달하지 않는다.
- `npm run test:world-runtime` 35/35, 전용 타입 검사와 코어 선언 빌드 통과(`workers-all.log`, `workers-types.log`, `workers-decl.log`). 취소와 재사용을 확인했다. 빌드한 Node 코어에서 17번 시드·분기 4개를 스레드 1·2에서 실행한 결과의 직렬 대조 차이는 0건이다(`workers-evidence.json`). 준비 비용을 포함한 첫 실행 125.41 ms와 재사용 3.25 ms는 단일 관측이며 반복 측정은 별도다.
- Web Worker 어댑터의 실제 브라우저 검증은 통합 예제에서 진행한다. 다음 명령은 `node --import tsx --test tests/multi-world-manager.test.ts`다. 두 조작자가 같은 대상을 제어하고 오래된 세대 요청을 거부하는지 확인한다.

## 2026-12-23 03:16 KST · 5단계 · 분기, 재생, 상태 차이

- 저장과 복원은 `21480d50`에 커밋했다. `diffWorlds`가 없는 첫 실패(`red-fork.log`) 이후 예측은 정지 상태의 수동 분기로 만들었다. 연결, 효과 구독, 뷰 장착, 자동 재개를 차단하고 발생한 출력은 제한된 요청 목록에 남긴다. 고정 틱의 상대 순서로 기록하며 이미 수신한 메시지는 송신자가 사라져도 재생된다.
- 공격·방어 결과 체력 93과 100, 예측 동안 파일·네트워크 쓰기 대조군 0회, 원본 실행에서 각 1회였다. 두 분기 해제 후 원본 캡처가 같고, 녹화한 입력의 미처리 꼬리까지 일치했다. 월드·기존 재생·스냅샷 44/44, 전용 타입 검사·코어 선언 빌드 통과(`step5-fork-all.log`, `step5f-types.log`, `step5f-decl.log`).
- 다음은 `node --import tsx --test tests/multi-world-workers.test.ts`로 실제 작업자 풀에서 직렬 대조와 충돌 처리, 종료를 확인한다.

## 2026-12-23 03:13 KST · 5단계 · 저장과 복원

- 컨텍스트와 프로파일러는 `93716313`에 커밋했다. 네이티브 소켓 시스템의 저장 훅 실행 등 첫 실패 4건(`red-snapshot.log`)과 명령 도중 캡처 시도(`red-settled.log`)를 재현했다. `composition-v1`은 기본 합성 연산과 데이터로 된 물리·시스템을 지원한다. 임의의 프로세서나 사용자 대수는 훅 호출 전에 누락된 계약을 진단한다.
- 새 런타임에서 JSON으로 복원한 뒤 입력, 난수, 예약 작업, 동적 씬, 로컬 설정, 높이와 속도, 순서를 연속 실행과 비교했다. 잘못된 저장본 12가지가 현재 뷰와 수명을 보존한다. 60 Hz 운동 법칙의 기준 시각은 `steps / 60`이다. 처음에는 마이크로초로 반올림한 시각을 분석식에 대입해 실패했다(`red-motion-time.log`). 물리량과 정수 기한을 따로 검증했다.
- 월드·모션·프로세서·스냅샷 42/42, 전용 타입 검사와 코어 선언 빌드 통과(`step5-snapshot.log`, `step5-types.log`, `step5-decl.log`). 다음은 `node --import tsx --test tests/multi-world-fork.test.ts`로 효과 격리와 입력 재생을 확인한다.

## 2026-12-23 03:09 KST · 4단계 · 컨텍스트와 프로파일러

- 메시지 전달은 `e05cdc52`에 커밋했다. 기존 반응형 컨텍스트를 런타임과 월드 수명에 연결했다. 상속과 고정 값, 제공자 경로, 로컬 설정의 캡처를 검증했다. 언어 변경 전후 시계와 게임 스냅샷이 같았다.
- 신규 시험 3개 실패(`red-inspect.log`) 후 월드·컨텍스트·게임 복원 68/68, 전용 타입 검사와 코어 선언 빌드 통과(`step4-regression.log`, `step4-types.log`, `step4-decl.log`). 지연, 큐, 회수 가능한 구독, 최근 256개 시간과 128개 트레이스를 인스턴스별로 검사한다. 소유 바이트는 게임·씬의 값, 세대와 전파 배열만 포함한다.
- CLI와 에디터에서 같은 명령으로 복원까지 지원하도록 다음은 캡처 계약을 먼저 검증한다. `node --import tsx --test tests/multi-world-snapshot.test.ts`로 저장 시점 이후 난수·메시지·물리·씬을 대조한다.

## 2026-12-23 03:04 KST · 3단계 · 메시지 전달

- 스케줄러 커밋은 `c3c381b2`다. 선언의 송수신 정의, 사건, 대상, 필드와 숫자 변환을 검증한 뒤 인스턴스 수명 간 연결을 허용한다. 한 진행 호출이 끝나면 확정된 출력만 수신 큐로 옮겨 순환 연결을 한 단계로 제한한다. 이미 접수한 요청은 수신자 소유다.
- 타입 변환 후 거절이 다음 정상 입력을 막는 실패를 재현해 수정했다(`red-reject.log`). 연결 전 격리, 성공·거절·미리보기 선해제, 범위·용량 초과, 동시 순서, 순환, 잘못된 경로까지 `npm run test:world-runtime` 20/20 통과(`step3-msg.log`). 전용 타입 검사도 통과했다.
- 다음은 `node --import tsx --test tests/multi-world-inspection.test.ts`로 관리 도구가 사용할 컨텍스트와 관측을 검증한다. 병렬 실행은 5단계의 분기 대조와 함께 확인한다.

## 2026-12-23 03:02 KST · 3단계 · 스케줄러와 정책 합성

- 2단계 코어 커밋은 `3709be13`이다. 가상 10초의 60 Hz·30 Hz·수동 월드가 각각 600·300·0회 진행했다. 숨김, 밀린 시간의 이월·폐기, 전체와 개별 예산, 우선순위, 지연된 월드의 다음 차례를 구분한다. 원본과 파생 정의의 TS·JSON·YAML 동작 및 오류 위치를 대조했다.
- 120 Hz 입력 1,000번에서 333 µs가 누락되는 실패를 재현하고(`red-fraction.log`) 호스트 시간의 소수부를 이월하여 500번째 실행을 확인했다. `npm run test:world-runtime` 14/14, 전용 타입 검사 통과(`step3-schedule.log`).
- 다음은 `node --import tsx --test tests/multi-world-messages.test.ts`로 연결 권한과 전달 경계를 검증한다.

## 2026-12-23 02:59 KST · 2단계 · 씬과 뷰의 수명

- 1단계 커밋 `18992069` 이후 `tests/multi-world-scenes.test.ts`의 첫 4개 시험은 미지원 선언에서 실패했다(`red-scenes.log`). 한 월드의 시계로 여러 로컬 씬 배치를 진행하고, 시각 0 초기화에 실패한 교체는 이전 배치를 유지한다. 뷰는 읽기 전용 결과를 받고, 컨텍스트 자원 풀로 같은 에셋과 진행 중 요청을 공유한다.
- 월드·씬·런타임·컨텍스트 자원 54/54, 전용 타입 검사와 코어 선언 빌드 통과(`step2.log`, `stage2-core.log`). 문 두 개, 대기 중 해제, 뷰 세 개의 참조 6→0, 헤드리스 대조와 별도 UI의 선택·취소를 검증했다. 실제 2D·3D 렌더링 검사는 통합 예제에서 계속한다.
- 다음 명령은 `node --import tsx --test tests/multi-world-scheduler.test.ts`다. 독립적인 시간 원천과 예산, 과부하를 검사한다.

## 2026-12-23 02:56 KST · 1단계 · 수명과 격리 검증

- 설계 문서는 `a0ff3415`에 분리했다. 이후 사용자 요청에 따라 검증을 마친 월드 작업 단위만 로컬 커밋한다.
- 첫 시험은 진입점 부재로 실패했고(`red-life.log`), 등록·정지·수동 진행·해제·재생성과 단독 대조를 구현했다. 정의는 동결하고 GamePlan을 재사용하며 실행마다 Simulation을 준비한다. 시각 0은 start에서만 진행한다. 핸들 원본의 동일성과 엔티티 세대를 함께 검사한다.
- `npm run test:world-runtime` 4/4, 기준선 포함 54/54, 전용 타입 검사와 코어 선언 빌드 통과(`stage1.log`, `step1-regression.log`, `check1-core.log`). 100회 수명 반복, 재진입과 실패 격리를 검증했다. 루트 타입 검사 시점에는 별도 개발 중인 testing 모듈 누락 4건이 남았다(`check1-root.log`).
- 다음은 `node --import tsx --test tests/multi-world-scenes.test.ts`로 씬 배치와 자원 수명을 재현한다.

## 2026-12-23 02:51 KST · 기준선

- 시작 커밋 `f08adb27`, Node.js 24.18.0, npm 11.16.0, Darwin arm64. 증거 경로는 `artifacts/multi-world-runtime/run.QDJhnPmF/`다. 기존 작업은 `baseline.status`, `baseline.stat`, `baseline.staged`에 구분했다. 특히 루트 패키지, 씬, 컨텍스트, 스키마, 예제와 기획 문서가 이미 변경되어 있다.
- 명세 격리 예제 종료 0, 월드·런타임·씬·스냅샷 기준선 50/50 통과(`baseline.sh`, `baseline.log`). CLI와 에디터 타입 검사 통과, 컨텍스트 범위·반복 실험 22/22 통과(`pre-2.log`~`pre-4.log`).
- 변경 전 `npm run check` 종료 1. `tests/context-transaction.test.ts`가 사용하는 transitions와 ResourceLease 미노출로 타입 오류 6건(`pre-1.log`). 기존 진행 중인 변경이므로 최종 검사에서 다시 확인한다.
- 다음 명령은 `node --import tsx --test tests/multi-world.test.ts`다. 한 런타임 안에서 A의 수명과 B의 단독 결과를 비교한다.

## 단계별 작업과 인수 상태

| 단계 | 작업 | 인수 시험 |
| --- | --- | --- |
| 1 | 통과 · 정의와 인스턴스, 등록, 수명, 저장소, 시계, 동시 실행 | Multi-Instance Battle, World Lifecycle Test |
| 2 | 통과 · 씬 정의와 상태, 합성, 로딩·해제, 카메라와 뷰, 자원 공유, 헤드리스 | 2D 게임 + UI World, 3D 게임 + Preview World, Multi-Scene Game, Shared Asset Test, Headless Simulation |
| 3 | 통과 · 스케줄러, 실행 주기, 의존성 그래프, 통신, 예산, 안전한 병렬화 | Scheduler Test, Message Isolation Test |
| 4 | 관리 API·컨텍스트·프로파일러·CLI·로그 통과, 에디터 대기 · 관리자, 뷰포트, 컨텍스트, 프로파일러, CLI, 로그·메트릭 | Multi-Viewport Editor |
| 5 | 코어, Node·Web 작업자 통과 · 캡처와 복원, 결정론, 분기, 재생, 차이, 병렬 평가 | Snapshot Test, Fork Test |

통합 예제, 브라우저, 배포 소비자, 측정과 최종 검증은 아직 실행 전이다.
