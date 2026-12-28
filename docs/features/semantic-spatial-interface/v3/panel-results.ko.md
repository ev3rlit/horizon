# 03 Ultra · 공개 API로 만든 독립 패널

2026-12-28 · `feat/interface-v3-03` · 제품 기준 `607014ac` · 작성물 `336a027e`

[인수표](panel-acceptance.ko.md) · [실행 기록](evidence/panels/h3-results.json) · [계측 원자료](evidence/panels/h3-meter.json) · [04 입력과 중단 조건](panel-development.ko.md#04-persistent의-고정-입력)

**18개 조건을 통과했다.** 새 패널 세 종류를 두 Foundation으로 각각 제작했다. 기존 26종의 제작 방식을 모두 바꿨다는 의미는 아니다. 기존 캔버스와 도구 목록을 사용한다.

## 메인 통합 검증

2026-12-28 · 통합 제품 기준 `3bb6497d` · [배포물 해시](evidence/panels/merged-releases.json) · [6종별 소비자 검사](evidence/panels/merged-consumers.json) · [단회 계측](evidence/panels/merged-meter.json)

- [저장과 복원](../../../../packages/editor/src/model/package.ts)은 빈 캔버스 또는 공개 패널 정의가 있을 때 배치 v3를 사용한다. [개인 배치](../../../../packages/editor/src/model/personal.ts)는 기존 v2를 먼저 검증한 뒤 공개 패널을 복원한다. 형식을 낮춰 정보를 잃는 저장 요청은 거부한다. 같은 배치를 다시 열어도 이전 초안과 실행 결과를 재사용할 수 없다.
- [내장 도구 목록](../../../../packages/editor/tests/foundation-inventory.ts)에서 Foundation 26종과 실행 호스트가 관리하는 학습 도구 20종을 구분했다. 학습 도구가 Foundation 슬롯으로 실행 권한을 얻을 수 없도록 검증했다. 신규 6종은 별도로 설치하는 공유 파일이다.
- 동일 제품에서 6종을 각각 새 디렉터리에 설치해 타입·의존성·실행 결과와 공유 파일을 대조했다. 사용자 3종에는 Everlight Foundation을 설치하지 않았다. Chrome에서 두 판본의 배치와 구독 정리를, Electron의 새 프로세스 6개에서 프로젝트 2개의 재개와 분리를 확인했다.
- 에디터 224건, 프로젝트 69건, 학습 64건, v3 146건, 런타임 29건, 패널 통합 5건이 통과했다. 아래의 화면 회귀 7종 외에 캔버스, 학습 모니터와 학습 기록 가져오기도 확인했다. 학습 시험에는 원본 03 실행과 계측이 포함된 관리 실행을 별도로 사용하고 연결 중단과 훈련 종료를 활성화했다.
- Vite 설정이 달라져 이전 계측은 당시 버전의 자료로 보관했다. 병합본에서도 위치 변경 48회에 발행 0회, 실제 변화 6회에 발행 6회로 K와 누락은 모두 0이었다. 04의 반복 측정과 성능 개선은 보류했다.

이하 03 기록의 수치와 제품 기준은 최초 검증 당시 값이다. 재실행 명령은 병합본 기준이다.

## 사용하기

기존 에디터의 캔버스 라이브러리에서 **패널 공유 → 패널 공유 파일**로 아래 JSON 하나를 연다. **공유 선언 등록**을 누르고 라이브러리를 닫은 다음 **도구 추가**에서 표의 이름을 찾는다. 각 파일에 독립된 도구 하나가 들어 있다.

| 작업과 작성 함수 | Everlight Foundation | 사용자 Foundation |
| --- | --- | --- |
| [선택한 대상의 입력과 실제 변화](../../../../examples/interface-v3/panels/trace.ts) | [선택 엔티티 기록](../../../../examples/interface-v3/panels/kits/a-everlight.json) | [엔티티 변화 일지](../../../../examples/interface-v3/panels/kits/a-user.json) |
| [구조물·환경 수정과 뷰 초점](../../../../examples/interface-v3/panels/site.ts) | [구조물과 대기](../../../../examples/interface-v3/panels/kits/b-everlight.json) | [현장 설정](../../../../examples/interface-v3/panels/kits/b-user.json) |
| [편집본과 다른 플레이 사본](../../../../examples/interface-v3/panels/copies.ts) | [플레이 사본 비교](../../../../examples/interface-v3/panels/kits/c-everlight.json) | [실행 판본 차이](../../../../examples/interface-v3/panels/kits/c-user.json) |

Boreal에서 `west-guard`를 고르고 높이 512 m와 연무 0.7을 함께 적용하면 한 번의 실행 취소로 돌아간다. 초점은 직접 지정한 편집 뷰가 보일 때만 가능하다. A는 이미 실행 중인 기록을 읽는다. C는 독립 플레이를 연 뒤 편집본을 변경하면 차이가 있는 사본만 표시한다.

| Everlight · 320px | 사용자 · 320px |
| --- | --- |
| ![기본 표현](evidence/panels/canvas/site-everlight-320.png) | ![사용자 표현](evidence/panels/canvas/site-user-320.png) |

[6종의 320px·1440px 원본 화면](evidence/panels/canvas/)

## 제작과 권한의 경계

- [공개 API](../../../../packages/editor/src/panels.ts)는 `panelPorts`로 관측·명령 계획에서 포트를 만들고 `defineBoundPanel`과 `readBoundPanel`로 선언을 검사한다. `writePanelKit`은 배치와 분리한 공유 파일을 만든다. [제작 함수](../../../../examples/interface-v3/panels/kit.ts)가 엔진의 `ui.tool`과 `pack`을 합성한다.
- [기본 표현](../../../../examples/interface-v3/panels/everlight.ts)은 Foundation의 값·초안·목록 부품을 가져온다. [사용자 표현](../../../../examples/interface-v3/panels/user.ts)은 같은 공개 엔진 선언으로 세 부품을 구현한다. 두 표현은 과제별 계획과 명령을 공유한다. 사용자판을 빌드하는 폴더에는 Everlight Foundation 패키지도 설치하지 않았다.
- [에디터](../../../../packages/editor/src/host/bound.ts)가 실제 선택·문서·뷰·실행을 소유한다. [세션](../../../../packages/editor/src/host/panel-session.ts)이 초안, 권한, 요청 중복, 결과 귀속을 검증한다. 등록 파일에는 실행 함수나 그 시점의 권한을 넣지 않는다. 호스트 권한 시험은 에디터 소유자가 정책을 교체해 수행했고 파일 쓰기 보호는 Electron에서 별도로 시험했다.
- 작성 AI는 별도 폴더에서 과제, 공개 배포물과 타입, 시험 월드로 작성했다. 판정자는 [소비자 검사](../../../../scripts/interface-v3/panel-consumer.mjs)로 **여섯 개의 새 설치 위치**에서 작성 소스와 배포 JSON을 대조했다. 이 검사로 해당 여섯 작성물의 의존성을 확인했다. 임의 코드에 안전한 범용 격리 환경을 제공하는 기능은 아니다.

## 18개 결과

아래 결과는 [고정 입력](panel-contract-cases.json)과 대조했다. 공통 검사는 여섯 작성물과 잘못된 입력을 사용한다. 과제별 검사는 [통합 시험](../../../../packages/editor/tests/bound-integration.mjs)에서 각 표현의 관측·효과를 따로 읽고 서로 비교한다.

| 조건 | 판정 | 관측한 결과 |
| --- | --- | --- |
| PX01 | 통과 | 빈 소비자 6개에서 엄격한 타입 검사, ESM 실행, JSON 해시 일치. 새 CLI 색인에서 4+3+1개 함수의 시그니처·요약·호출 위치 확인. |
| PX02 | 통과 | 작성자 import, 실행 모듈과 번들 기여 목록, 계획·잠금·하위 효과 검사. 내장 구현·레지스트리·전용 JSX 의존 0건. 이름 교체, 읽기 별칭과 한도 변경도 검사. |
| PX03 | 통과 | 세 쌍의 계획·내용·결과 일치. 독립 사용자판의 Everlight Foundation 의존 0건. |
| PX04 | 통과 | 6종 복제·도킹·이동·판본 교체·닫기와 새 프로필 복원. 종료 후 구독 0개. 두 폭의 12개 화면에서 포인터·키보드, 이름, 단위, 버튼 정렬, 가로 넘침과 겹침 검사. 새 창·주소 변경·콘솔 오류 0건. |
| PX05 | 통과 | 공유 파일, 프로젝트 등록, 개인 배치 및 독립 배치 복원. Electron 6회 실행, 프로젝트 2개, 공통 시험 도구 2개 판본과 실제 6종. 형식·읽기 전용·외부 변경 거절 시 원본 유지. |
| PX06 | 통과 | 읽기 전용, 권한 회수, A→B→A, 중복·경합·다른 인스턴스 키, 5개 비실행 모드를 대조했다. 무단·중복 확정 0건. |
| PA01 | 통과 | 시각 0의 입력 1건에 단계 1, 평가 11, 변경 0. 두 필드 모두 0과 초기값. |
| PA02 | 통과 | 1초에 누적 단계 2, 평가 16, 변경 2. 개방도 0→0.2 한 건을 표시하고 강도는 0 유지. |
| PA03 | 통과 | 40건 중 보관 32, 생략 8, 일치 6. 최근 값 34·26·20·15·12, 한도 3에서 34·26·20. |
| PA04 | 통과 | 선택·수집 범위·지표 권한·재시작을 변경해 잔존 기록과 실행 소유를 검사했다. 패널의 실행 쓰기 0건. |
| PB01 | 통과 | 미완성 원문 유지, 연무 4 적용 차단, 취소 시 높이 470과 연무 1. 구름량은 읽기 전용. |
| PB02 | 통과 | 일괄 적용 v1에서 서쪽 512, 동쪽 470, 연무 0.7, 구름량 0.47. 실행 취소 v2에서 원상 복원. 대상·판본 충돌 시 부분 적용 0건. |
| PB03 | 통과 | 양쪽 표현에서 서쪽·동쪽 카메라의 위치·목표 오차 10⁻⁹ 이내, 시야각 47°. Chrome에서도 두 번째 뷰만 변경되고 문서 v0 유지. |
| PB04 | 통과 | 미지정·숨김·분리·교체·삭제·권한 회수와 오래된 누름을 거절했다. 초점 전용 권한에서 편집 0건. |
| PC01 | 통과 | 구름량 0.47→0.82로 차이 0→2행. A는 1초·입력 1건, B는 2초·2건. 미생성 사본의 실행 0건. |
| PC02 | 통과 | A만 v1·시각 0·입력 0건. B의 기존 세대·시계·입력 보존. 차이 1행. |
| PC03 | 통과 | 중복과 준비 도중 설치 실패·권한 회수·판본 변경·교체를 주입했다. 이전 실행과 새 소유자의 판본을 보호했다. |
| PC04 | 통과 | 이동·복제·정렬·닫기 후에도 사본 귀속 유지. 독립 프로세스 2개에 같은 선언을 복원해 첫 행 키가 서로 다르고 내부 키를 노출하지 않음을 확인했다. |

### 반례와 재검증

기반 `2c154691`에서 첫 프로젝트 오류 메시지에 코드가 중복됐다. `c19788c1`에서 진단을 고쳐 독립 제작의 출발점을 정했다. 그 뒤 공통 기반을 세 번 보완했다.

1. `7deb075c` 권한 회수 도중 한 표현이 오류를 내면 다른 패널에 이전 값이 남았다. 모든 세션을 먼저 중단하고 다시 연결하는 순서로 바꿨다.
2. `923cae6a` 서로 다른 프로세스의 첫 행 키가 모두 `panel-1-1`이었다. 세션을 다시 연결할 때마다 새 식별자를 부여한다. 두 실패 모두 [회귀 시험](../../../../packages/editor/tests/bound-session.test.ts)에 남겼다.
3. `607014ac` 1440px에서 단위가 폭의 한 열을 차지해 수치의 오른쪽 끝이 달랐다. 단위를 수치 옆에 붙이고 전체 화면의 읽기 폭을 제한했다. [캔버스 시험](../../../../packages/editor/tests/bound-canvas.mjs)에서 단위의 실제 글자 위치까지 검사한다.

마지막 기준 이후 제품 경로 변경 **0건**이다. 새 배포물에서 6종을 전부 다시 빌드하고 검증했다. 검사 도중 색인을 만드는 사이 예제 줄이 이동해 위치 대조가 실패했고, Chrome의 네이티브 목록에서 Home 키로 선택이 바뀌지 않았다. 소스가 고정된 뒤 색인을 재생성하고 목록에서 문자로 엔티티를 선택해 관측값 갱신까지 확인했다.

### 재현

저장소 루트에서 Node 24, 설치된 개발 의존성과 Chrome·Electron을 사용한다. 아래는 Bash 또는 zsh 기준이다. 네트워크에 패키지를 게시하지 않는다.

```sh
npm run test:ui:consumer
npm --prefix packages/editor run build:panels
node packages/editor/tests/panel-api-index.mjs
node scripts/interface-v3/panel-consumer.mjs
node --import tsx packages/editor/tests/bound-integration.mjs
node --import tsx packages/editor/tests/bound-canvas.mjs
kits=(examples/interface-v3/panels/kits/{a-everlight,a-user,b-everlight,b-user,c-everlight,c-user}.json)
node --import tsx packages/editor/tests/bound-layout.mjs "${kits[@]}"
node --import tsx packages/editor/tests/project/bound-electron.mjs "${kits[@]}"
npm run test:ui:v3
node --import tsx --test tests/runtime.test.ts
for step in check test test:project test:foundation-panels test:foundation-catalog test:inspector test:project-tools test:library-browser test:panel-acceptance test:panel-conflicts
do
  npm --prefix packages/editor run "$step" || exit 1
done
```

- 에디터 타입 검사와 206건, 프로젝트 68건, v3 146건, 추가 런타임 29건, 세 쌍의 통합 시험, 기존 소비자와 위 Chrome·Electron 회귀 7종이 통과했다. 새 색인은 대상 8개를 모두 찾았다. 대상 밖의 `@everlight/compose#aggregation` 미색인 경고 1건은 남아 있다.
- [작성물 검사](../../../../scripts/interface-v3/panel-ports.mjs)는 내장 없는 호스트에서 수행한다. [소유자 시험](../../../../packages/editor/tests/bound-owner.test.ts)과 통합 시험은 지연·실패를 제어한다. [배치 시험](../../../../packages/editor/tests/bound-layout.mjs)과 [프로젝트 복원](../../../../packages/editor/tests/project/bound-electron.mjs)은 실제 앱을 사용한다. Electron은 뷰가 보이는 도킹 배치에서 확인했다. 모든 패널을 25%로 축소한 첫 시도에서는 첫 그리기 대기가 만료됐다.
- CLI·작성자 그래프는 `artifacts/semantic-spatial-interface/v3/panels/`, 브라우저별 임시 결과는 `artifacts/editor/`에 생긴다. [보존한 결과](evidence/panels/h3-results.json)에 입력·배포물 해시, 실제 관측, 실행 수와 진단을 기록했다. 이 결과의 범위는 후속 18개 조건과 지정 회귀다. 기존 W01~W13의 미실행 항목, 전체 저장소 테스트, 패키징된 Electron과 별도 장치 시험은 판정에 포함하지 않았다.

## 04 Persistent 인계

[03 계측](evidence/panels/h3-meter.json)은 6개 조합당 1회다. 위치 변경 48회에서 읽기·발행·구독자 알림은 각 0회였다. 실제 변화 6회는 각 1회 발행하고 1회 알렸다. 초과 K, 누락, 잘못된 관측 및 명령 요청·확정·폐기는 모두 0건이다. [계측기](../../../../packages/editor/tests/bound-meter.mjs)는 매회 새 에디터와 세션, 멈춘 시계와 구독자 1개를 사용한다. 준비와 장착 비용을 분리한다. 지형 컴파일은 빈 결과로 대체하고 화면 그리기와 GPU 시간은 제외한다.

```sh
M=packages/editor/tests/bound-meter.mjs
node "$M" --check docs/features/semantic-spatial-interface/v3/evidence/panels/merged-meter.json
# 04에서 새 파일로 실행
R=$(mktemp -d)
node "$M" --baseline "$R/base.json"
node "$M" --check "$R/base.json"
node "$M" --compare "$R/base.json" "$R/replay.json"
node "$M" --check "$R/replay.json" "$R/base.json"
```

03에서는 정식 p95와 상한을 확정하지 않았다. 04에서 조합마다 예열 10회 후 100회씩 5세트를 측정한다. 이동과 실제 변화 각각 5개 p95의 중앙값 × 1.05를 상한으로 고정한다. [중단 조건](panel-development.ko.md#04-persistent의-고정-입력)에 따라 모든 조건이 맞으면 변경안 0개로 종료한다. 미달만 개선하고 재개분·폐기분 포함 최대 3개에서 중단한다.
