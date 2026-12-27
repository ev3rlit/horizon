# 멀티 월드 런타임 진행 기록

[실행 지시](prompt.ko.md) · [개발 명세](development.ko.md)

## 2026-12-27 · 멀티 월드 강화학습 05 Ultra

[최종 교차 검증](simulation-05.ko.md) · [변경 이력](simulation-progress.ko.md) · [검증 자료](../../measurements/simulation/05/)

P0~P5의 아레나·워커·Python gRPC 검증을 마쳤다. 현재 워크트리의 Execution과 커밋 사본의 고정 시계에서 각각 시뮬레이션 51개와 설치본 3개가 통과했다. 03·04·05 평가 24경기의 1,993결정이 일치했다. 04의 5쌍은 추가 측정 없이 검산했고 로컬 64개 월드·2워커의 고정 재생에서 64행 채택을 유지했다.

학습 후 규칙 AI 상대 승률은 0%로 그대로였다. 전체 시험의 기존 문서 상대 링크 오류와 워크트리의 기존 공개 API 분류 오류는 시작 때와 같았다.

## 2026-12-27 · 멀티 월드 강화학습 04 Persistent

[측정과 재현 절차](simulation-04.ko.md) · [5쌍 원자료](../../measurements/simulation/04/paired.json)

64개 월드·2워커의 고정 입력 gRPC에서 최대 64행을 채택했다. 5쌍 모두 우세했고 중앙값은 975.53 → 5,238.24전이/초였다. 후보의 최대 p95는 16.03 ms, 최대 합산 RSS는 944.00 MiB다. 총 1,855,808전이가 일치했다. 이번 측정 한도는 5쌍 모두 사용했다. 24경기 정책 평가에서 단일 실행과 배치 실행의 1,993결정이 같고 StepBatch 호출은 1,993회에서 100회로 줄었다.

- 시작은 `9b70cf05`다. 계측과 채널 복구는 `11a631a8`·`00da64f6`, 결정·분기·워커는 `df877764`, 평가와 실험은 `961a4bf6`·`e42c4e80`, 원자료와 판정 회귀는 `1e5ba103`이다.
- 시뮬레이션 38개와 Python 연동·학습이 통과했다. 전체 시험의 기존 문서 링크 오류와 워크트리의 기존 공개 API 분류 오류는 [검사 결과](simulation-04.ko.md#통합-검사와-남은-제약)에 구분했다. 기존 추적 변경 12개와 미추적 파일 24개는 그대로 두었다.

다음은 피처 전체의 05 Ultra 최종 교차 검증이다.

```text
world-hosting 워크트리에서 멀티 월드 강화학습 P0~P5의 05 Ultra 최종 교차 검증을 진행해 주세요. docs/features/multi-world-runtime/simulation-04.ko.md와 03 기록의 완료 조건을 대조해 주세요. 04의 다섯 쌍은 저장한 전이 수와 경과 시간으로 독립 재계산하고 새 쌍을 추가하지 마세요. 직렬 기준, 복원·워커 장애, Python 학습과 재생, CLI와 에디터, 배포본을 교차 확인하고 기존 작업 파일을 보존해 주세요. 주요 작업마다 커밋해 주세요.
```

## 2026-12-27 · 멀티 월드 강화학습 03 Ultra

P0~P5의 [실행 방법과 판정 근거](simulation-03.ko.md)를 모았다. 시작 커밋은 `fe22b692`이고 통합 코드의 마지막 커밋은 `71eaf792`다. 기존 추적 변경 12개와 미추적 24개를 유지했다. 개발 모드는 피처 전체에 적용한다.

- Node.js 24.18.0과 Python 3.13.7에서 `npm run check`, `npm run build:core`, `SIMULATION_BROWSER=chrome npm run test:simulation` 36개와 `npm run test:simulation:grpc`가 통과했다. 24·60·144 fps 시험은 합성한 프레임 시간으로 구동했다. 조회 에디터는 실제 Chrome에서 실행했다.
- 기존 검토 명령의 인라인 3개·4개와 회귀 73개가 통과했다. 별도 실행에서 월드 111개, 호스팅 209개, 네트워크 47개와 Execution·GAS·메트릭 32개가 통과했다. 서로 겹치는 시험은 합산하지 않는다.
- 이 워크트리의 `npm run check:public-api`는 기존에 분류되지 않은 execution 진입점과 worlds 심볼 22개로 실패했다. 작업 전후 진단 목록은 동일하다. 커밋 사본에서는 compose의 로컬 엔진 의존성을 `cd packages/compose && node ../../scripts/prepare-engine.mjs`로 준비한 뒤 공개 진입점 98개와 시뮬레이션 36개가 통과했다. 사본의 고정 시계에서도 빌드한 JS 워커 두 개와 Python 결정 1,993건 재생, gRPC 유실 복구를 확인했다.
- 03에서 실제 훈련과 재투입, 64·256개 월드의 짧은 부하 비교를 수행했다. 다음은 04 Persistent에서 배치 1행과 64행을 5쌍 비교하는 작업이다. 05 최종 교차 검증은 아직 진행하지 않았다.

## 2026-12-23 15:08 KST · 멀티월드 실험실

- [실행과 관찰 방법](laboratory.ko.md). `npm run demo:world-lab`으로 실행한다. `9e89b81c`에서 주민 8명의 작업과 100개 라이브 월드 복원을 구현했다. `7f3f9291`에서 3D 마을, `599c7934`에서 10×10 전체 보기와 동일 주민 추적, `469ee954`에서 인수 검사, `9c28c496`에서 사용법과 측정값을 추가했다.
- 기본 시각 30초에 분기한 01·02 마을은 128틱에 메이가 열매 채집과 도로 건설을 선택했다. 10초에 분기한 대조 사례에서는 45틱에 로완이 서로 다른 나무를 골랐다. 분기 번호를 동일하게 유지한 시험은 단독 실행과 대조했다. 100개 마을은 동일 탭에서 순차 진행하며 3D 장면은 최대 두 개를 표시한다.
- 별도 사본에서 `npm run test:world-lab`과 `npm run test:world-runtime:all`을 실행했다. 실험실 모델과 브라우저 절차를 포함한 16개 인수 절차가 모두 종료 0이었다. 설치한 코어·CLI로 실험실의 타입 검사와 번들 생성을 확인했다. 브라우저에서의 실험실 조작 시험은 저장소 빌드를 사용했다.
- 최초 빌드 전 `npm run check`에서 공개 타입을 찾지 못해 `db1c0c57`에서 루트 타입 검사의 월드 진입점을 소스에 연결했다. 수정 후 `dist`가 없는 사본에서 타입 검사와 `node --import tsx --test tests/multi-world-lab.mts` 4건을 통과했다. `npm run build:world-runtime`으로 생성한 실험실 JS는 수정 전과 같았다. 원래 작업 폴더의 `npm run check`도 통과했다.
- 실행 증거는 `artifacts/multi-world-runtime/lab.mQzxBvx9/`에 있다. `acceptance/acceptance.json`에 전체 절차가 있고 `second.log`와 `second/result.json`은 문서의 측정 원본이다. `Everlight-Lab.html`은 로컬 단일 파일로 묶어 네트워크를 차단한 Chrome에서도 분기·비교를 확인했다. 모바일 배치는 데스크톱 Chrome의 390×844 뷰포트로 확인했다.

## 2026-12-23 09:42 KST · 두 세계의 문

- [포탈 데모 실행 방법](README.md#두-세계의-문-실행하기). `60b61d73`에서 과수원과 석호의 시계, 도착 사건과 보행을 연결했고 `6d3291b8`에서 3D 시점과 조작을 추가했다. 두 월드는 탭 안에 유지된다. 문을 통과할 때 호스트가 관찰자의 위치와 방향을 변환하고, 도착 월드가 연결된 사건으로 방문을 기록한다. 렌더링은 WebGL 2에서 한 단계까지 지원한다.
- `83da5b14`의 별도 사본에서 Node.js 24.18.0으로 `npm run check`와 `npm run test:world-runtime:all`을 실행했다. 런타임 66건과 CLI·에디터 10건을 포함한 14개 절차가 모두 종료 0이었다. 이전 13개 절차에 포탈 화면 검사를 추가했고 별도 설치 환경에서도 예제의 포탈 번들과 정적 파일 생성을 검사했다.
- `707f09e7`에서 뒤쪽 밤하늘에 고리가 중복으로 그려지는 현상을 고치고 후면 시점 검사를 추가했다. `npm run test:world-portals`를 다시 실행해 문 안 수정 주변의 3,859픽셀 변화, 옆걸음 시 문틀의 110픽셀 이동과 행성 고리의 0픽셀 이동, 새로고침 없는 왕복과 방문 횟수를 확인했다. 터치 입력은 데스크톱 Chrome에서 390×844 화면과 터치 이벤트로 시험했다.
- 이번 실행의 증거는 `artifacts/multi-world-runtime/portal-run.vXCG6hTl/` 아래에 있다. `acceptance/acceptance.json`은 14개 절차, `final/result.json`과 같은 폴더의 화면은 최종 포탈 검사 결과다. 별도로 WebGL 문맥을 잃었다가 복구한 후 기둥 바깥으로 걸어가 문 뒤에서 석호로 건넜다. 해당 화면은 `fixed/`에 남겼다.

## 2026-12-23 05:34 KST · 5단계 30개 작업과 12개 인수 조건 검증 완료

- 실행 방법은 [여명의 성채](README.md), 지원하는 선언과 수명은 [공개 API](api.ko.md), 측정 절차와 원본 해석은 [실행 비용과 자원 수명](measurements.ko.md)에 있다. [30개 작업](#단계별-작업과-인수-상태)과 [12개 인수 조건](#12개-인수-조건)을 각각 확인했다. 아래 과거 항목의 진행 중 표시는 당시 상황이다.
- 시작점은 `f08adb27`, 최종 코드와 예제는 `cd247d1b`, 회귀 명령별 결과는 `fc783ecc`다. 별도 작업 중인 파일은 그대로 두고 월드 작업만 로컬 커밋했다. 원격 푸시·배포는 하지 않았다.
- Node.js 24.18.0, npm 11.16.0, Apple M1 Max, Darwin arm64에서 `git archive cd247d1b`를 사용했다. `npm run test:world-runtime:all`은 13/13 종료 0이다. 실패·건너뜀·미실행 항목은 없다. `artifacts/multi-world-runtime/run.QDJhnPmF/acceptance6/acceptance.json`에서 명령을, 같은 폴더의 단계별 로그와 하위 폴더에서 시드·입력·사건·이미지를 확인할 수 있다.
- 코어와 CLI를 담은 `release/`의 두 압축 파일을 `acceptance3`부터 `acceptance6`까지 네 번의 독립 설치 기록과 대조했다. `shasum -a 256 -c SHA256SUMS`가 모두 일치했다. `acceptance6/installed/`에는 별도 프로젝트에서 공개 API로 타입 검사·헤드리스·CLI 실행과 브라우저 번들 검증을 마친 기록이 있다. 브라우저 예제 소스는 별도로 복사했다.
- 다른 검사가 종료된 뒤 `npm run bench:world-runtime`을 실행하고 두 번 더 별도 프로세스에서 측정했다. `final-bench`, `final-bench-2`, `final-bench-3` 모두 종료 0이다. 16개 월드의 에셋 원본은 개별 15,341,824 B, 공유 958,864 B였다. 8개 분기 1,800틱의 첫 별도 측정에서 중앙값은 직렬 7.44 ms, 재사용한 풀 4.72 ms였다. 다른 회귀와 함께 실행할 때는 역전도 관측했다.
- 일반 진행은 직렬이며 독립적인 예측만 병렬 평가한다. 저장 프로파일은 내장 합성 상태를 다룬다. 네이티브 처리기와 사용자 정의 대수는 거절하며 연결·장치·구독은 호스트가 다시 구성한다. 프레임 간격과 소유 배열 측정으로 GPU 처리량과 프로세스 전체의 누수 여부를 추정하지 않는다.
- 재현할 첫 명령은 `npm run demo:world-runtime`이다. 첫 주소에서 전투를 멈추면 장비 미리보기만 계속 걸어야 한다. 자동 재검증은 `npm run test:world-runtime:all`로 새 증거 폴더에 13개 종료 코드가 모두 0인지 확인한다.

## 2026-12-23 05:31 KST · 기존 회귀와 신규 인수 검사의 구분

- 저장소 원본의 `dist`와 이미 실행 중인 서버를 보존하기 위해 소스와 로컬 의존성을 사용하는 별도 복사본에서 빌드했다. 아래 경로는 `artifacts/multi-world-runtime/run.QDJhnPmF/` 기준이다. Node.js 24.18.0과 npm 11.16.0으로 실행했다.
- `matrix2`는 `7b1f3564` 시점의 작업본으로 전체 검사를 진행한 결과다. `matrix4`는 시계·공유 에셋 시험을 추가한 `299063c4` 시점의 작업본에서 루트 검사를 다시 실행한 결과다. 두 시점 사이 도구 구현의 변경은 없다. 이후 게임 HTML 정렬은 `cd247d1b`에서 별도로 검증했다.
- 전체 명령과 종료 코드·시간은 각 폴더의 `exit.tsv`, 출력은 행 이름과 같은 `.log` 파일에 있다. 건수를 표시한 최종 시험에서 실패·취소·건너뜀은 모두 0건이다. 루트에 포함된 개별 시험과 전용 재실행 건수는 합산하지 않는다.

| 실행 명령 | 종료 | 결과 | 증거 |
| --- | ---: | --- | --- |
| `npm run check` | 0 | 루트 타입 검사 통과 | `matrix4/01-check` |
| `npm run build` | 0 | 타입 검사, 프로덕션 빌드와 코어 출력 통과 | `matrix4/02-build` |
| `npm run test:schemas` | 0 | 별도 Go 검사기에서 스키마 80종 컴파일, 정상 96건 수락, 오류 175건 거절 | `matrix4/03-schemas` |
| `npm test` | 0 | 2,033/2,033. 혼합 시계와 대기 중 세대 교체 포함 | `matrix4/04-root` |
| `npm run test:trials` | 0 | 17/17. 별도 10회 작업 분배와 상주 스레드, 취소·시간 초과, 실행 종료 후 활성 0 | `matrix4/05-trials` |
| `npm --prefix packages/cli run check` | 0 | CLI 타입 검사 통과 | `matrix2/06-cli-check` |
| `npm --prefix packages/cli run build` | 0 | CLI 빌드 및 설치 파일 생성 | `matrix2/07-cli-build` |
| `npm --prefix packages/cli test` | 0 | 949/949 | `matrix2/08-cli-test` |
| `npm --prefix packages/cli run test:worlds` | 0 | 기존 지형 문서 11개 처리 | `matrix2/09-cli-worlds` |
| `npm --prefix packages/cli run test:studio` | 0 | WebGL 2 소프트웨어 백엔드에서 224개 위치, 7,950바이트 일치 | `matrix2/10-cli-studio`, `matrix2/studio-evidence/` |
| `npm --prefix packages/editor run check` | 0 | 에디터 타입 검사 통과 | `matrix2/11-editor-check` |
| `npm --prefix packages/editor test` | 0 | 120/120 | `matrix2/12-editor-test` |
| `npm --prefix packages/editor run build` | 0 | 에디터 프로덕션 빌드 통과 | `matrix2/13-editor-build` |
| `PRODUCTION=1 npm --prefix packages/editor run test:browser` | 0 | Metal에서 편집·배치·선택·저장 후 CLI 검사 및 새 프로필에서 열기 | `matrix2/14-editor-browser`, `matrix2/editor-evidence/` |
| `node --import tsx --test examples/studio/tests/composition-world.test.ts tests/runtime.test.ts tests/scene.test.ts tests/composition-snapshot.test.ts` | 0 | 기존 합성·교체·씬·저장본 50/50 | `matrix4/15-baseline` |
| `npm run test:world-runtime` | 0 | 신규 런타임 63/63 | `matrix4/16-worlds` |
| `git diff --check` | 0 | 작업본과 개별 월드 커밋의 공백 검사 통과 | `commits-worlds.txt`, `paths-worlds.txt` |

처음 `npm run check`에서 보인 별도 컨텍스트 개발 중의 타입 오류 6건은 위 작업본에서 재현되지 않았다. `matrix1`의 소스 복사에서는 로컬 Megascans 원자료가 제외되어 1건을 건너뛰었다. 이후 `examples/studio/assets/coast/generated`를 함께 복사해 같은 검사를 실행했다. `matrix2`부터 건너뜀이 없다.

신규 인수 검사 `npm run test:world-runtime:all`은 기존 지형·에디터 회귀에서 다루지 않는 복수 실행을 검증한다. `299063c4`의 커밋 파일만 푼 `acceptance5`에서 13/13 절차가 종료 0이다. `acceptance5/acceptance.json`에 명령별 결과가 있다. 다음으로 HTML 정렬까지 반영한 커밋을 검사하고 CPU 측정을 별도로 실행한다.

## 2026-12-23 05:29 KST · 통합 예제의 HTML 정렬과 화면 대조

- `299063c4` 기준 작업본과 로컬 에셋으로 루트 2,033/2,033, 전용 63/63, 기존 월드 50/50, 실험 17/17을 확인했다(`matrix4/exit.tsv`). CLI 정규 시험은 949/949 통과(`matrix2/08-cli-test.log`), 양쪽 모두 건너뜀 0건이다.
- 월드 소스 68개 대상 Prettier 검사에서 `examples/multi-world-runtime/index.html`만 정렬이 달랐다. 정렬 전후 초기 마크업을 Chrome의 1440×900, 320×568, 390×844, 844×390에서 비교했다. 각 185개 요소의 속성·위치 차이 0개, 달라진 픽셀 0개다(`markup/result.json`). 적용 후 정렬 검사 종료 0(`format-approved.log`).
- 새 HTML을 번들에 넣어 `node tests/multi-world-browser.mjs default`로 조작했다. Metal에서 정지한 3.433333초의 전투는 변화 픽셀 0개, 미리보기는 28,001개였다. 장착 1건, 거절 1건, 206·222·268틱 헤드리스 대조, 두 분기와 해제 검사가 통과했다(`format-site/result.json`). 다음은 정렬한 커밋에서 `npm run test:world-runtime:all`의 13개 절차를 다시 확인한다.

## 2026-12-23 05:24 KST · 에셋 대기 중 소유자 교체

- 대응표는 `8d28cff6`이다. `matrix3`에서 `3fd86e6e`와 작업본을 함께 검증했다. 타입, 빌드, Go 스키마, 루트 2,032건, 실험 17건과 작업자 시나리오, 기존 월드 50건, 전용 62건이 모두 종료 0이다. 건너뛴 시험은 없다.
- 공유 에셋을 로드하는 도중 A의 세대를 바꾸고 즉시 새 뷰를 열었다. 첫 부하 시험은 새 로드를 1회 예상했으나 추가 호출은 0회였다(`generation-stress.mjs` 62행, `generation-stress.log`). 마지막 대여자의 비동기 취소가 끝나기 전에 새 대여자가 같은 불변 에셋의 진행 중 요청에 합류할 수 있다. 이전 세대의 마운트 차단, 사용 중인 자원 보존, 최종 반환을 따로 판정했다.
- 첫째·둘째 에셋의 대기, 다른 사용자의 유무, 취소 완료 전후 조합 8종을 각 125회 실행했다. `node --input-type=module < …/generation-stress-2.mjs`에서 취소 1,000건, 대여와 반환 각 2,625건, 마운트와 종료 각 1,500건, 그리기 2,000건, 잔여 참조 0건이다(`generation-stress-2.json`).
- [상시 시험](../../../tests/multi-world-scenes.test.ts)에는 8종을 한 번씩 넣었다. 전용 타입 검사, `npm run test:world-runtime` 63/63, 씬 시험 8/8씩 5회 통과(`shared-pending-*.log`). 다음은 전체 `npm test`에서 이 시험의 실행을 확인한다.

## 2026-12-23 05:20 KST · 인수 조건별 증거와 위험 시험 대응

- `7b1f3564`를 별도 경로에 풀어 `WORLD_EVIDENCE=…/acceptance3 npm run test:world-runtime:all`을 실행했다. 13개 절차 모두 종료 0이다. 런타임 61건, 도구 10건이 통과했고 건너뜀은 없다. 표준 GPU·소프트웨어·Canvas 2D 화면, 에디터와 독립 설치본을 확인했다.
- [아래 대응표](#단계별-작업과-인수-상태)에 30개 작업, 12개 프로젝트, 14개 위험의 판정 근거를 기록했다. 제안서와 개발 명세는 그대로 유지했다.
- 최신 누적 시각 시험까지 포함한 `3fd86e6e`의 별도 인수 검사(`acceptance4`)와 작업본 회귀(`matrix2`, `matrix3`)를 진행 중이다. 이어서 다른 검사가 끝난 경로에서 `npm run bench:world-runtime`으로 부하별 비용과 반환 수를 다시 잰다.

## 2026-12-23 05:14 KST · 누적 시각과 독립 대조 · 9만 회

- 장비 응답 복구는 `7b1f3564`다. 이 커밋에 대응하는 두 격리 경로에서 작업본 회귀(`matrix2`)와 배포 검증(`acceptance3`)을 실행 중이다. 작업본에 로컬 원자료 41 MiB를 복사해 `npm test` 2,031/2,031, 건너뜀 0을 확인했다.
- 시드 3571에서 9종의 정수 주파수·배율과 수동·가상·실시간 원천을 섞고, 불규칙한 10,000프레임에서 90,000회 비교했다. 누적 정수 마이크로초로 진행 가능한 마지막 기한을 역산하고 단계 수, 남은 배율, 시각, 지연, 125 ms 주기 상태 및 출력 수를 대조했다. 57회 JSON 교체와 수동 3,886틱을 포함하며 잔여 카운터는 0이다(`clock-oracle.json`).
- 이를 [상시 회귀 시험](../../../tests/multi-world-clock.test.ts)으로 고정했다. 전용 타입 검사와 `npm run test:world-runtime` 62/62가 종료 0이다(`clock-differential-*.log`). 최종 루트 회귀에도 새 시험을 포함한다.

## 2026-12-23 05:10 KST · 장비 응답 누락과 재연결

- 장비 표시 커밋은 `310e7792`다. 전투에 요청이 들어간 뒤 응답을 끊으면 재연결 후에도 미리보기가 판정을 기다렸다. 거절 응답을 선택 UI에서 놓치면 실제 투구 1과 선택값 2가 달라졌다(`reconnect-red.log`, `reconnect-rack-red.log`). 연결을 해제해도 에디터가 요청 버튼을 켜 두는 문제도 재현했다(`editor-permission-red.log`).
- 예제의 명시적인 재연결에서만 누락된 수신 결과를 보정한다. 전투가 소유한 요청, 처리 중인 미리보기 입력, 아직 확정하지 않은 투구 선택은 그대로 둔다. 장비 UI는 게임과 에디터에서 같은 허가·상태 규칙을 따른다. 일반 월드 라우터는 재전송하지 않는다.
- 성공·거절과 수신자 두 종류를 조합한 네 사례를 포함해 모델·예제 16/16, 에디터 타입과 빌드, 실제 게임·에디터·CLI 경로 통과(`reconnect-rack.log`, `reconciled-*`). `reconciled-browser/reconnected.json`은 재연결 전후 이미 판정한 전투의 저장본이 같고 미리보기 대기만 해소된 시험이다. 다음은 최신 커밋과 로컬 자료를 갖춘 전체 작업본의 검증이다.

## 2026-12-23 05:04 KST · 에디터 장비 표시와 독립 실행 조작

- 가이드 커밋은 `2be018cc`다. 실제 검사기에서 세 투구 보유 여부와 걸음 수가 게임 내부 식별자로만 표시되는 문제를 확인했다(`editor-gear-red.log`). 장비 창의 이름을 공유해 원본 경로와 숫자는 유지하고 표시명을 구분했다.
- 에디터 타입 검사, 모델·예제 11/11, 프로덕션 도구 빌드와 `node tests/multi-world-editor.mjs` 종료 0. 새 독립 실행 시험은 에디터에서 황금 날개를 고른 뒤 미리보기의 장착 요청을 확인한다. 멈춘 전투 1틱 후 투구 2, 장착 성공 1과 거절 0을 확인했다(`editor-gear1/11-standalone-equipped.png`). 다음은 명시적으로 끊은 응답 경로가 재연결됐을 때의 복구 검증이다.

## 2026-12-23 05:01 KST · 가이드와 공개 API · 문서 그대로 실행

- 호스트 종료 정리는 `a6a3004f`다. 피처 목록의 해당 행과 개요·실행 규약·기존 격리 예제, CLI 가이드를 연결했다. 헌법 5.1과 15.1에 따라 기존 게임·컨텍스트·자원 풀에서 재사용한 부분과 수명·시계·전달·분기의 추가 의미를 [공개 API](api.ko.md)에 기록했다.
- 커밋 기준 복사본에서 `npm run build:core` 후 API 문서의 셸 블록, `npm run sample:world-runtime` 종료 0. `api.sh`, `api.log`, `sample.log`에서 같은 정의 두 개와 30 Hz 파생 정의, 공격 88/74와 방어 100/92를 재현한다. 로컬 문서 링크 53개와 npm 명령 13개를 확인했다(`guide-check.log`).
- `npm run demo:world-runtime`에 인쇄된 주소로 두 탭을 열고 CLI의 list·pause·step·profile·resume을 실행했다. `game@1`은 76→93틱, 에디터에는 1.55초와 17틱 진행 이력이 표시됐다. 두 화면을 직접 확인했다(`demo-cli-results.json`, `demo-guide-{game,editor}.png`). 종료 후 지표는 전부 0이었다. 다음은 에디터의 보유 장비 표시와 최종 회귀 확인이다.

## 2026-12-23 05:01 KST · npm 인터럽트 처리 · 전체 회귀 1차

- 전용 통합 검증은 `f1dd83cc`다. 최초 작업본 복사본의 `matrix1/exit.tsv` 16개 명령이 각각 종료 0이다. CLI 949/949, 지형 11개, Studio 224개 위치, 에디터 115/115와 Apple Metal에서 저장·CLI 검사·새 프로필 복원, 기존 기준선 50/50이 통과했다. 최초 루트 검사에서 자료가 빠진 1건은 카탈로그를 포함한 복사본으로 재확인한다.
- 문서 경로로 실행한 뒤 터미널에서 종료했을 때 포트는 닫혔지만 세션 파일이 남았다. 단일 인터럽트와 달리 npm에서 중복 전달한 신호가 비동기 종료 처리를 중단했다(`signal-red.log`, `sigint-live-red.log`). 종료 신호를 한 번의 완료 대기로 합치고 정리가 끝날 때까지 SIGINT·SIGTERM·SIGHUP 처리기를 유지한다.
- 중복 신호·터미널 연결 해제 등 9회 모두 파일과 폴더를 회수했다(`signal-green.log`). 한 프로세스에 최대 30번 신호를 보낸 실험에서 정리 후 추가 신호로 종료된 경우도 있어 회귀 시험은 세션이 남아 있는 동안만 신호를 반복한다. 라이브 회귀 8회, `npm run test:world-runtime:live`와 실제 `npm run play:world-runtime`, `npm run demo:world-runtime`에서 Ctrl+C 종료 0과 경로 삭제를 확인했다(`live-final.log`, `play-signal.log`, `demo-signal.log`). 다음은 공개 API와 실행 문서 검증 결과를 반영한다.

## 2026-12-23 04:51 KST · 인수 검증 단일 명령 · 배포본 설치까지 통과

- 저장본 검사는 `03324bdd`로 커밋했다. `WORLD_EVIDENCE="$out/acceptance2" npm run test:world-runtime:all`의 13개 절차가 모두 종료 0이다. `acceptance2/acceptance.json`에 명령·환경·종료·경과를 저장한다. 실행 경로를 지정하지 않으면 매번 새 경로를 만들고, 같은 기록에 덮어쓰지 않는다.
- 실행 시작 당시 커밋 기준의 월드 58건, CLI·편집기 5건, 도구 빌드, 헤드리스와 소켓, 화면 3종, 편집기, 부하와 복구, 패키징, 외부 설치 및 측정까지 검증했다. Metal에서 전투 3.783333초 유지, 미리보기 6.533333→7.733333초, 픽셀 변화 0 대 24,094다. SwiftShader에서도 12.716667초 유지, 미리보기 19.033333→22.033333초, 0 대 28,293이었다.
- `acceptance2/editor/result.json`에서 전투 35→52틱, 미리보기 1.333333→5.366667초, 두 클라이언트의 실패 코드 `world.transition`과 최종 복원 주소 `game@7`을 확인했다. 이 실행 이후 추가된 저장본 검사는 최종 복사본에서 다시 검증한다. 전 범위 CLI 회귀도 계속 실행 중이다.

## 2026-12-23 04:50 KST · 복원 시 초기 사건과 수동 시간 일관성 검사

- 스케줄러 수정은 `5005e50f`다. 별도 회귀 명령에서 SwiftShader의 첫 화면이 20초 제한을 넘겼다(`acceptance1/game-swiftshader/failure.txt`). 소프트웨어 렌더링에서 대기 한도를 90초로 조정하고 같은 조작을 반복했다. `acceptance2`의 Metal·SwiftShader·Canvas 2D·에디터·장치 복구가 통과했다. 설치본과 반복 측정은 진행 중이다.
- 시간 0을 아직 처리하지 않은 배치와 처리한 본체를 섞은 저장본, 자동 진행 지연을 가진 수동 시계를 받아들이는 실패를 재현했다(`red-lifecycle-restore.log`). 이제 준비 상태의 예약과 시작 후 확정 시점, 수동 간격 및 이월량을 확인한다. 복원 실패 시 기존 참조·상태를 보존하고 잘못된 필드를 반환한다.
- `npm run test:world-runtime` 61/61, 전용 타입 검사, `npm run test:schemas` 종료 0. 반 마이크로초 반올림의 음수 경계만 포함해 저장본과 내장 명령 두 스키마를 함께 수정했다. Go가 80개 스키마를 컴파일하고 유효 96건과 무효 175건을 판정했다(`lifecycle-restore2-*.log`, `lifecycle-schemas.log`). 다음은 통합 진입점과 사용 설명의 실행 확인이다.

## 2026-12-23 04:43 KST · 스케줄링 실패 경계 · 누락된 차례와 스케일 초과

- 세션 정리는 `620eea4e`다. 진행 중인 통합 회귀에서 루트 2,025건 통과, 실패 0건, 로컬 Megascans 자료가 없는 1건만 건너뛰었다. 자료가 있는 원래 경로에서 `node --import tsx --test examples/studio/tests/coast.test.ts` 5/5를 별도로 확인했다. `test:trials` 17/17과 풀 회귀도 통과했다.
- 별도 부하 시험에서 밀린 시간을 폐기하는 월드 세 개가 한 틱을 나누면 첫 월드만 계속 진행했다. 실행 순서의 양보와 시간 폐기를 분리했다. 10Hz에서 30번 중 각 10회 진행, 각자 폐기 시간 2초, 지연 0이다. 1,000배 시계의 범위 초과 오류에도 대상·세대와 `definitions[0].clock`을 남긴다. 원본 상태와 동료의 진행을 검증했다.
- `red-fairness.log`의 두 실패가 수정 후 월드 58/58과 전용 타입 검사를 통과했다(`fairness-*.log`). 통합 명령은 이 추가 회귀보다 먼저 복사한 별도 커밋 기준으로 실행 중이다. 최종 작업본에서도 재검사한다.

## 2026-12-23 04:39 KST · 라이브 호스트의 종료와 명령 수명

- 렌더링 시험은 `256e18d0`에 커밋했다. 이 시점의 작업본을 별도 디렉터리에 복사해 최종 회귀 검증을 시작했다(`matrix1/exit.tsv`). 타입 검사·빌드·독립 스키마 종료 0.
- `live-control-red.log`에서 세션 파일 삭제 후 빈 디렉터리가 남는 것을 확인했다. 호스트는 직접 만든 빈 경로만 정리하고 종료를 중복 호출할 수 있다. `node tests/multi-world-live.mjs` 종료 0(`live-control2.log`). 빌드한 CLI의 구조화된 장착 입력을 저장하고 복제본만 한 틱 진행했을 때 장착 1회, 원본 불변이었다. 처리 중 소유 탭 연결을 잃은 요청은 `world.offline`, 편집기 연결은 코드 1001로 닫혔다. 다음은 멀티 월드 전용 통합 회귀 명령을 연결한다.

## 2026-12-23 04:36 KST · 브라우저 부하와 WebGL 복구

- 공유 슬롯과 경로는 `18f50b97`이다. `node tests/multi-world-render.mjs` 종료 0. M1 Max Metal, 1440×900, 배율 1에서 전투·장비 추가·망루 추가를 순환했다. 같은 저장본을 매번 복원하고 30프레임 예열 후 120개 간격을 세 번 관측했다. 9구간(153~159틱) 모두 같은 틱의 헤드리스 전투와 일치했다.
- 뷰 구성별 표본 프레임 드로 호출은 35·54·90회, 삼각형은 23,658·30,926·54,586개였다. 각 360개 `requestAnimationFrame` 간격의 중앙값은 16.7ms, p99는 16.8ms다. GPU 내부 시간은 측정하지 않았다. `render1/{display,observations}.json`에 원시 프레임과 월드 지표가 있다.
- 일반 조작 후 별도 시험으로 `WEBGL_lose_context`를 호출했다. 전술 지도·투구 대체 화면과 3D 복구 화면을 직접 확인했다. 두 경우 전투 3.17초, 미리보기 53.90→55.30초다. 해제 시 기기 1개, 형상 60개, 장면 16개, 타깃 11개가 생성 수만큼 반환되고 잔여 형상·텍스처 0이다. 다음은 현재 작업본에서 전체 회귀 검증을 격리 실행한다.

## 2026-12-23 04:33 KST · 같은 세션의 제어 · 경로 해제와 저장 슬롯

- 투구 소유권 예제는 `c23e501f`에 커밋했다. CLI에서 equip을 끊어도 장착 버튼이 활성화된 실패가 있었다(`red-host-controls/failure.txt`). 이제 양방향 경로가 준비돼야 요청이 가능하다. 교체 시에도 허가된 수신자에게만 동기화를 요청하고 가득 찬 큐는 별도 명령 오류로 처리한다.
- `manager.saved('turn')`으로 같은 불변 저장본을 읽는다. CLI에서 슬롯을 지우거나 미리보기를 저장하면 전투 복원과 예측을 막는다. 세대 또는 저장본이 달라진 예측도 폐기한다. 월드 56/56, 전용 타입과 예제 빌드, Metal 게임의 실제 연결 해제·재연결 및 슬롯 교체가 통과했다(`host-control-*.log`, `host-control1/`). 다음은 장치 렌더링 측정과 그래픽 문맥 손실·복구 시험이다.

## 2026-12-23 04:31 KST · 통합 예제 · 투구별 소유권

- 씬·뷰 진단은 `c77e1735`에 커밋했다. 2번·3번을 순서대로 포기한 뒤 2번을 장착하면 1번이 유지돼야 하지만 2번으로 바뀌었다. 호스트가 4번을 보내도 미리보기에 반영됐다(`red-helm2.log`). 각 투구의 소유 여부를 게임 데이터에 저장하고, 중복 포기, 착용 중 포기, 허용하지 않은 ID를 처리한다. 규칙은 같은 YAML을 사용한다.
- 월드 56/56과 타입 검사, 예제 빌드 및 헤드리스 실행이 통과했다(`helm4-*`). 동일한 요청이 포기 후에는 거절되고 그 전으로 복원하면 승인되는지 확인했다. 다음은 관리자 슬롯과 장비 연결을 여러 클라이언트에서 조작할 때의 동작이다.

## 2026-12-23 04:29 KST · 씬과 뷰의 실패 위치 · 소유자 세대 식별

- 시계 보강은 `bdec3673`다. `scene-issues-first.log`에서 배치 시각 250,000µs에 발생한 고장이 상위 게임으로 표시되고 그리기 오류 횟수가 0인 것을 확인했다. 이제 `scenes[2].game`, 배치 ID·세대, 월드 ID·세대와 750,000µs를 함께 기록한다. 실패한 교체는 기존 배치를 유지한다.
- 관찰자·카메라·경로·정리의 오류를 구분하고 해제 중인 뷰의 오류를 새 세대의 프로파일에 넣지 않는다. 전용 타입 검사와 월드 53/53 통과(`scene-issues-*.log`). 다음은 통합 예제에서 취소·교체·연결 해제 중인 명령과 뷰 수명을 검토한다.

## 2026-12-23 04:27 KST · 시계 경계 · 가변 수동 진행과 오버플로

- 작업자 전송 개선은 `6f04840f`에 커밋했다. 가변 시계에서 0.123456초 후 수동 60회를 진행하면 1,123,456µs 대신 1,123,476µs였다. 남는 위상을 보존해 17회 뒤 복원하고 43회를 따로 진행해도 같다. 시뮬레이션 한계까지 0.1초만 남았을 때의 1초 요청은 입력과 출력 처리 전에 거부한다. 숫자 외의 경과 시간과 누적 폐기 시각의 정수 한계도 검사했다(`clock-edge-first.log`, `clock-edge-discard.log`).
- 월드 51/51, 타입 검사 종료 0(`clock-fixed-*.log`). 다음은 씬 내부의 실행 실패와 교체 도중 정리 실패를 정확한 선언 및 세대까지 추적한다.

## 2026-12-23 04:26 KST · 5단계 보강 · 작업자 왕복 데이터

- `red-wire.log`에서 같은 내용의 두 번째 저장본이 다시 전달되는 것을 확인했다. 풀은 각 작업자마다 최근 검증된 불변 저장본 하나를 비교한다. 내용이 달라지거나 오류가 발생하면 새 입력을 보낸다. 예측 중 재배치와 게임 편집이 금지된다는 제약을 이용해 결과의 불변 선언을 수신 측에서 다시 붙인다.
- `wire-order.log`에서 값은 같아도 직렬 결과와 JSON 키 순서가 달랐다. 원래 필드 순서를 되살린 뒤 두 씬 배치를 포함한 왕복과 진짜 Node 스레드 시험 4/4, 전체 월드 47/47, 전용 타입과 게임 빌드, Chrome Metal의 Web Worker 2개와 실제 게임 조작을 통과했다(`wire-order2.log`, `wire-all.log`, `wire-live/`).
- `bench2/` 측정에서 60단계 직렬/풀 중앙값은 4.271/21.125ms, 1,800단계는 10.667/33.908ms다. 기동·스케줄링·실행 편차를 포함하므로 이 차이를 일관된 성능 개선으로 해석하지 않는다. 다음은 가변 시계에서 수동 60회가 20µs 더 진행되는 실패 등 시간 경계 세 건이다.

## 2026-12-23 04:22 KST · 계측 · 동일 부하의 뷰·에셋·분기 비교

- 외부 소비자 시험은 `b2ca1c4d`다. Apple M1 Max, Node 24.18.0, 시드 71의 `npm run bench:world-runtime` 종료 0. `bench1/`에 입력, 호스트 환경, 45회 원시 표본, 상태와 출력 대조군, 각 스레드의 실행 기록과 요약을 저장했다.
- 전투 정의 하나를 1·4·16개로 실행했다. 각 120프레임 예열 뒤 300프레임씩 5회, 헤드리스·공유·개별 키 3종에서 전원이 대조군과 일치했다. 16개의 상태 배열은 3,200바이트, 실물 형상·직물의 CPU 버퍼는 공용 958,864바이트와 개별 15,341,824바이트다. 매회 자원 생성·반환 수가 같고 소유 수는 모두 0으로 복귀했다. Node의 뷰는 CPU 조회만 포함한다.
- 8개 분기, 스레드 4개를 각각 2회 예열하고 9회 비교했다. 60단계 배치 중앙값은 직렬 4.935ms, 풀 21.239ms이며 1,800단계는 11.232ms와 46.614ms였다. 최초 기동, 각 분기의 처리·왕복, 결과 전체의 일치를 따로 기록했다. 이 부하에서 작업 분배 비용이 크다. 다음은 전달 데이터와 실패 경계를 검토하고 브라우저 측정을 보강한다.

## 2026-12-23 04:20 KST · 공개 패키지 · 외부 소비자의 설치와 브라우저 실행

- 헤드리스 예제 커밋은 `e4bd4e54`다. 설치 테스트의 첫 실행은 npm의 오프라인 캐시에 `three` 메타데이터가 없어 실패했다(`consumer1.log`). 로컬 의존성의 버전을 읽어 고정하고 `--prefer-offline`으로 설치했다. 저장소와 분리된 임시 디렉터리에서 두 배포 묶음과 24개 의존성을 설치했다. 저장소 소스·모듈 링크는 사용하지 않았다.
- `node tests/multi-world-consumer.mjs --browser` 종료 0. NodeNext strict 타입, 4개 모듈의 실경로, 4개 스키마, 설치된 예제와 CLI, 복사한 게임의 타입·번들, 실제 Chrome Metal 게임과 Web Worker 2개가 통과했다. 229·261·327단계 헤드리스 대조, 장착 1회·거절 1회, 해제 후 모든 소유 수 0. `consumer2/{commands,installed}.json`과 `consumer2/browser/`에 증거를 보관했다.
- 재현은 `npm run test:world-runtime:consumer`다. 다음은 같은 게임 데이터와 입력으로 월드 수, 뷰, 자원 공유, 직렬 및 실제 스레드 비용을 측정한다.

## 2026-12-23 04:15 KST · 공개 예제 · 창 없이 실행하는 배포본

- 타입·스키마는 `274f47be`로 커밋했다. 누락 사례(`red-sample.log`)에서 출발해 같은 YAML을 쓰는 `npm run sample:world-runtime` 경로를 추가했다. 공개 엔진으로 실행한 `headless.json`은 전투 2초, 미리보기 3초와 대기 요청 복원, 공격 88/74와 방어 100/92를 기록한다. Node 스레드 1·2와 직렬 결과, 녹화와 재생이 같았다. 해제 후 모든 소유 수는 0이다.
- 격리 경로의 CLI 빌드 성공. 코어 묶음 생성은 첫 npm 캐시 EPERM 뒤 재시도에 성공했다(`dist-pack1.log`, `dist-pack2.log`). 예제 추가 후 `npm run package:core` 종료 0, `everlight-engine-0.2.0.tgz`에 두 예제 파일과 네 스키마가 들어 있다(`dist-with-sample.log`). 다음은 두 배포 파일을 임시 소비자에 설치한다.

## 2026-12-23 04:13 KST · 공개 계약 · 타입과 독립 JSON Schema 검증

- 에디터와 브라우저 검사는 `39037404`로 커밋했다. 첫 검증에서 프로젝트 접미사를 찾지 못하고, 함수나 잘못된 버전도 타입 검사에 통과했다(`red-contracts*.log`). 게임 입력 선언을 좁히고 기존 월드의 파일명·판별자를 유지한 채 `worldProject`, `worldSnapshot`, `worldCommand`, `worldReplay`를 등록했다. 중첩 정의 참조로 명령 스키마는 2,136,294바이트에서 96,522바이트로 줄었다.
- 파생 컨텍스트의 재귀식 타입과 공개 선언의 내부 타입 노출 오류를 수정했다. 월드 시험 46/46, 계약과 기존 스키마 세트 7/7, 타입 및 코어 빌드 종료 0. `npm run test:schemas` 종료 0, Go 검증기는 현재 작업본의 80개 스키마에서 95건을 허용하고 174건을 거부했다(`contracts-{ts,go,all}.log`, `contracts2-*.log`). 다른 작업의 씬 계약은 스테이징하지 않았다.
- 다음은 `npm run package:core`와 CLI 배포 빌드를 격리 경로에서 수행해 외부 소비자에서 사용할 수 있는지 확인한다.

## 2026-12-23 04:09 KST · 4단계 통합 · 게임 탭, 두 에디터 뷰포트, CLI

- 주소 고정과 권한 유지는 `f9183c4c`에 커밋했다. 실제 게임 탭의 에디터 열기로 `?sample=worlds`를 연다. 웹소켓이 끊기면 연결 종료를 표시한다. 브리지 없이 에디터를 연 경우에만 독립 실행한다. 월드·시점 선택, 수명, 언어·지표, 이력·그래프, 저장·복원·분기·재생·차이와 경로 제어가 같은 관리자에 연결된다.
- 첫 통합 실행은 분기 주소를 받고 그 월드의 프레임이 도착하기 전 입력란이 초기화되어 **차이 보기**가 꺼졌다(`editor-real1/failure.txt`). 현재 월드 표시와 슬롯 선택 수명을 분리했다. 에디터 타입·프로덕션 빌드 후 `node tests/multi-world-editor.mjs` 종료 0(`editor-real2/`). 전투 25→42틱, 미리보기 0.966667→3.2초, 양쪽의 `world.transition` 오류와 대상 일치, 공격·방어 94/100, 두 복원 후 `game@7`, 별도 실행의 수동 진행을 확인했다. 모바일·데스크톱 캡처와 CLI 요청·응답을 보관했다.
- 다음은 공개 스키마·설치본 소비자와 부하 측정, 최종 회귀 검증이다.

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

[제안서 19~21장](proposal.ko.md)의 순서다. 구현은 [월드 모듈](../../../packages/engine/src/worlds/index.ts), 사용법은 [공개 API](api.ko.md)에 있다. 아래 시험 열의 `기본`은 [multi-world.test.ts](../../../tests/multi-world.test.ts), 짧은 이름은 `tests/multi-world-이름.test.ts`, `.mjs`는 `tests/multi-world-이름.mjs`다. 각 행은 한 작업을 판정한다.

| 단계·번호 | 작업 | 결과와 구현 근거 | 시험 |
| --- | --- | --- | --- |
| 1.1 | 정의와 실행체 분리 | 통과. 동결한 선언과 게임 계획을 재사용하고 시드와 실행 상태를 분리한다. | 기본, contracts |
| 1.2 | 월드 등록부 | 통과. 같은 이름의 중복 등록, 다른 런타임과 이전 세대의 핸들을 거절한다. | 기본, manager |
| 1.3 | 수명 | 통과. 준비부터 해제까지의 전이와 시각 0 초기화, 실패 위치, 구독 반환을 검사했다. | 기본, snapshot |
| 1.4 | 엔티티와 컴포넌트 저장소 | 통과. 같은 이름의 기사라도 다른 월드의 값과 대기 입력에 접근할 수 없다. | 기본, snapshot |
| 1.5 | 월드 시계 | 통과. 정지 중 수동 틱이 다른 시계나 재개 직후 누적 시간에 영향을 주지 않는다. | 기본, scheduler |
| 1.6 | 복수 월드 동시 실행 | 통과. 한 번의 `advance`로 진행한 B와 단독 실행 대조군이 같다. | 기본 |
| 2.1 | 씬 정의와 배치 | 통과. 같은 선언을 쓰는 문마다 독립된 이름, 세대, 로컬 시간과 예약이 있다. | scenes |
| 2.2 | 씬 합성 | 통과. 두 월드에 동·서문을 각각 놓고 한 배치에만 입력을 전달했다. | scenes |
| 2.3 | 동적 로드와 해제 | 통과. 초기화 실패 시 기존 문을 유지하고 해제한 문의 예약과 입력을 끊는다. | scenes, snapshot |
| 2.4 | 카메라와 뷰 | 통과. 보조 시점 추가와 미리보기 종료가 게임의 논리 틱을 추가하지 않는다. | scenes, browser.mjs, render.mjs |
| 2.5 | GPU와 에셋 공유 | 통과. 장치와 모델은 빌려 쓰고, 자세·재질 값·렌더 타깃은 각 뷰에서 소유한다. | scenes, browser.mjs, render.mjs |
| 2.6 | 헤드리스 실행 | 통과. 그래픽 장치 없이 화면에서 기록한 입력을 같은 틱까지 재생했다. | browser.mjs, consumer.mjs |
| 3.1 | 스케줄러 | 통과. 시각 원천과 우선순위, 가시성, 밀린 작업의 실행 순서를 검증했다. | scheduler, clock |
| 3.2 | 틱 주기 | 통과. 배율, 가변·고정 간격, 분수 마이크로초와 반올림 경계에서 누적 기한을 비교했다. | scheduler, clock, snapshot |
| 3.3 | 의존성 그래프 | 통과. 게임의 읽기·쓰기·출력 그래프를 보존하고 추가 호스트 자원 접근을 작업별로 선언한다. | scheduler, workers, editor.mjs |
| 3.4 | 월드 간 메시지 | 통과. 명시적 연결, 변환, 입력 검증, 순서, 순환 경로의 한 단계 전달을 확인했다. | messages, example |
| 3.5 | 자원 예산 | 통과. 틱 수와 시간 상한에서 양보하고 잔여 지연과 폐기를 따로 기록한다. | scheduler, inspection |
| 3.6 | 안전한 병렬 실행 | 통과. 충돌·외부 효과는 직렬로 처리하고 독립 분기만 작업자에 보낸다. | workers, browser.mjs |
| 4.1 | 월드 관리자 | 통과. CLI와 에디터가 같은 명령, 검사 프레임, 진단과 저장 슬롯을 사용한다. | manager, live.mjs |
| 4.2 | 다중 뷰포트 | 통과. 다른 월드 두 개와 같은 월드의 두 시점을 각각 확인했다. | editor.mjs |
| 4.3 | 컨텍스트 검사기 | 통과. 언어 상속과 고정, 제공자 전환 전후에 게임 상태와 시간이 보존된다. | inspection, editor.mjs |
| 4.4 | 프로파일러 | 통과. 월드별 지연, 입력 큐, 소유 버퍼, 틱과 뷰의 소요 시간을 기록한다. | inspection, bench.mjs |
| 4.5 | CLI 명령 | 통과. 세대가 있는 주소로 실행을 제어하고 게임 연결 종료도 처리한다. | live.mjs, editor.mjs, consumer.mjs |
| 4.6 | 로그와 메트릭 | 통과. 월드별 집계와 최근 사건·진단의 위치, 실패 시점과 요청자를 확인했다. | inspection, manager |
| 5.1 | 캡처와 복원 | 통과. 준비한 후보를 검증한 뒤에만 교체하며 포맷과 시각이 잘못되면 기존 실행을 유지한다. | snapshot, manager |
| 5.2 | 결정론 프로파일 | 통과. `composition-v1`의 시계, 물리, 난수, 예약과 메시지를 복원하고 알 수 없는 시스템을 진단한다. | snapshot, clock |
| 5.3 | 상태 분기 | 통과. 원본과 형제 분기 상태를 보존하고 분기의 외부 요청은 기록한다. | fork, example |
| 5.4 | 재생 | 통과. 도착한 입력 순서와 끝까지 대기 중인 입력을 보존하고 잘못된 기록은 거절한다. | fork, manager |
| 5.5 | 상태 차이 | 통과. 변동 경로와 전후 값, 최대 차이 개수를 넘는 경우와 동일 상태를 확인했다. | fork, editor.mjs |
| 5.6 | 병렬 시뮬레이션·평가 | 통과. Node와 브라우저의 실제 작업자, 직렬 대조군, 취소와 입력 재사용을 검사했다. | workers, bench.mjs, browser.mjs |

### 12개 인수 조건

`cd247d1b`의 커밋 파일만 사용했다. 증거 기준 경로는 `artifacts/multi-world-runtime/run.QDJhnPmF/acceptance6/`다. `acceptance.json`에 13개 명령, 시간과 종료 코드가 있다. 아래 영문은 테스트 이름의 검색 가능한 앞부분이다. 화면 시각과 체력은 해당 실행의 관측값이다. 다른 실행에서는 그 실행의 입력과 틱을 재생한 결과로 판정한다.

| 프로젝트 | 독립 판정 시험 | 결과와 관측 증거 |
| --- | --- | --- |
| Multi-Instance Battle | 기본 · `Multi-Instance Battle: B is identical` | 통과. 체력 100·90 → 수동 60틱 뒤 90·90. A 재생성 후 100, 이전 엔티티 입력 거절. B의 전체 저장본과 출력 순서가 단독 실행과 같다. `runtime.log` |
| World Lifecycle Test | 기본 · `World Lifecycle Test: failed preparation` | 통과. 잘못된 정의와 시드의 등록 0건. 100회 반복마다 시작 출력 1회, 정지 중 입력 1건, 해제 후 등록·예약·구독 등 카운터가 기준값과 같다. `runtime.log` |
| 2D 게임 + UI World | scenes · `2D game and UI World`, `browser.mjs canvas` | 통과. 선택 1 → 취소 0, 재개 뒤 0.5초와 체력 100. Canvas 2D에서 장치 생성 0, 종료 후 남은 카운터 0. `game-canvas/result.json` |
| 3D 게임 + Preview World | `browser.mjs default`, `browser.mjs swiftshader` | 통과. Metal에서 전투 3.55초 고정, 미리보기 5.4 → 6.3초. 변화 픽셀 0·27,815개. SwiftShader에서 0·24,946개. `game-default/04-frozen-a.png`, `05-frozen-b.png`, 두 환경의 `result.json` |
| Multi-Scene Game | scenes · `Multi-Scene Game: two placements` | 통과. 서문만 열린 1초 시점에 잘못된 교체는 `door.jammed`로 실패한다. 동문 해제·재배치 뒤에도 서문은 원래 2초 예약에 닫힌다. `runtime.log` |
| Shared Asset Test | scenes · `Shared Asset Test and Headless Simulation`, `render.mjs` | 통과. 뷰 셋이 모델과 텍스처 두 자원에 참조 6개를 갖는다. 마지막 해제 뒤 0개. 반복 렌더링에서 장치 1, 버퍼 60, 스테이지 16, 타깃 11개가 각각 생성 수와 반환 수가 같다. `render/released.json` |
| Headless Simulation | `browser.mjs`의 `compareHeadless`, `headless.mjs` | 통과. Metal 실행의 213·231·277틱에서 시뮬레이션과 사건 순서를 헤드리스 대조군과 비교했다. `game-default/comparison.json`, `headless.log` |
| Scheduler Test | scheduler · `Scheduler Test: independent virtual`, clock · `mixed clocks match` | 통과. 가상 10초를 1번과 2,000번으로 나눈 두 실행 모두 600·300·0회. 추가한 9개 시계 누적 기한 비교 90,000회가 통과했다. `runtime.log`, `../clock-oracle.json` |
| Message Isolation Test | messages · `Message Isolation Test: only declared outputs`, `browser.mjs` | 통과. 무연결 전파 0건. 정지 중 대기, 재개 시 성공과 소유권 상실에 따른 거절 각 1회. 응답 재연결로 전투를 재판정하지 않는다. `runtime.log`, `game-default/reconnected.json` |
| Multi-Viewport Editor | `editor.mjs`, manager · `World Manager: CLI and editor` | 통과. 전투 25 → 42틱, 미리보기 0.8 → 2.866667초. 두 클라이언트의 `world.transition` 일치, 복원 `game@7`, 새 월드 `trial@8`. `editor/result.json`, `editor/cli.json` |
| Snapshot Test | snapshot · `Snapshot Test: JSON in a fresh runtime` | 통과. 다음 사건 `equipped`와 `opened`의 순서, 물리 값과 다음 난수, 예약, 대기 입력이 같다. 시작과 배치 사건의 중복 0건. `runtime.log` |
| Fork Test | fork · `Fork Test: isolated attack and defense`, `headless.mjs`, `browser.mjs` | 통과. 고정 입력의 공격 결과는 내 체력 88·상대 74, 방어는 100·92다. 예측 중 파일·네트워크 전달 각 0건, 원본 실행에서만 각 1건. 브라우저 작업자 둘의 결과도 같은 시각의 직렬 결과와 같다. `headless.log`, `game-default/forecast.json` |

### 제안서 21장의 위험을 검사한 방법

| 위험 | 실패 조건과 확인 위치 |
| --- | --- |
| 월드 간 상태 오염 | A를 멈추고 해제·재생성하는 도중 B가 단독 대조군과 달라지면 실패한다. 기본 |
| 전역 싱글턴 | 다른 런타임 핸들을 허용하거나 월드가 고정한 언어가 상위 언어로 바뀌면 실패한다. 기본, inspection |
| 조기 해제 | 한 뷰가 끝나도 다른 사용자의 자원은 유지된다. 늦은 로드 결과와 마운트 실패의 참조도 반환한다. scenes |
| 메모리 증가 | 1·4·16개 월드의 공유본과 개별본에서 자원 바이트, 소유 배열, 프로세스 메모리, 반환 수를 따로 본다. bench.mjs |
| CPU 독점 | 시간 예산 소진이나 밀린 시간 폐기 뒤에도 순서를 양보한 월드가 차례를 얻어야 한다. scheduler |
| GPU 과부하 | 보이는 뷰에 따른 제출 수를 비교하고 문맥 손실 시 2D로 전환한다. 복구가 전투 저장본을 바꾸면 실패한다. render.mjs |
| 병렬 경쟁 | 쓰기 충돌·외부 효과가 있는 작업의 직렬 실행, 취소 후 다음 배치의 정상 완료를 확인한다. workers |
| 참조 무효화 | 과거 월드·엔티티·배치·뷰 및 도구 명령이 새 세대에 도착하면 실패한다. 기본, scenes, manager |
| 메시지 순서 | 동시 송신 순서, 큐 초과 진단과 순환 경로의 호출당 한 번 전달을 검사한다. messages |
| 비결정성 | 시간 분할, 일시정지, JSON 교체 이후에도 정수 기한·시드·출력 순서를 비교한다. scheduler, clock, snapshot |
| 불완전한 저장 | 미지원 처리기, 버전, 조작된 시각 0과 수동 시계의 부채를 거절하고 기존 상태를 검사한다. snapshot |
| 외부 효과 중복 | 분기와 재생에서 요청만 수집하며 원본의 파일·네트워크 구독자 호출 수를 센다. fork |
| 작업자 통신 비용 | 동일 입력 재전송 여부와 계산·왕복 시간을 따로 기록하고 직렬 결과와 대조한다. workers, bench.mjs |
| API 복잡성 | 파생 전후 선언, TS·JSON·YAML의 진단 위치와 실제 설치본의 공개 타입을 검사한다. scheduler, contracts, consumer.mjs |
