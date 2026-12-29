# @everlight/cli

Everlight 게임 선언을 검증하고, 입력을 재생해 상태를 조사하고, 변경안을 검토한 뒤 저장하는 Node.js 24용 CLI와 명령 서비스다. 기본 명령은 Studio, 브라우저, GPU, 데몬 없이 실행된다.

[명령 예제](guides/commands.ko.md) · [Live Runtime과 Canvas](../../docs/guides/tools/live-runtime.ko.md) · [실행 중인 멀티 월드](guides/live-world.ko.md) · [SDK와 확장](guides/sdk.ko.md) · [전체 예제 스크립트](examples/walkthrough.sh) · [작업별 안내](#작업별-예제)

## 시네마틱 편집과 파일 출력

로컬 터미널에서 `@everlight/cinematic-production`을 함께 설치한 CLI를 사용한다. 편집기에서 저장한 `cuts.json`과 `edit.roll('B', 2)`를 담은 `{ id, base, change }` 형식의 `roll.json`을 준비한다. `base`는 기존 편집 문서의 `stamp`다. 미리보기는 파일을 쓰지 않는다. 적용할 때는 비어 있는 새 경로를 지정한다.

```sh
everlight cinematic inspect --input cuts.json --frame 25
everlight cinematic edit --input cuts.json --patch roll.json --dry-run
everlight cinematic edit --input cuts.json --patch roll.json --apply --out revised.json
everlight cinematic render --input revised.json --job job.json --source plate.json --grant public1 --out frames-out
everlight cinematic verify --manifest frames-out/result.json
```

`inspect`는 지정한 프레임에서 활성화된 모든 트랙의 배치를 선언 순서로 보여 준다. `render`는 작업에 고정한 트랙이 있으면 그 트랙을, 없으면 첫 배치의 트랙을 출력한다. 두 명령에 같은 `--track foreground`를 주면 조회한 트랙에서 영상·보조 채널·음향의 원본 프레임을 선택한다.

미리 합성한 영상에서는 한 테이크의 분할·롤·슬립 등 시간 편집을 지원한다. 셔터가 읽는 구간에서 배우나 이동체 등 한 역할이라도 원래 배치와 다르면 출력 파일을 만들거나 재사용하기 전에 거절한다. 교체를 취소해 원래 연결을 복구하면 다시 출력할 수 있다. 편집이 없는 원본 출력은 `--input`을 생략한다. 작업에 편집 판이 이미 고정돼 있다면 그 판과 일치하는 편집 파일을 반드시 함께 지정한다.

`render`는 24 fps `baked-linear` 출력 작업과 `plate` 역할이 있는 테이크 또는 세트 파일을 읽는다. `linearRGB` 1판의 각 표본에는 선형 RGB 배열 `rgb`와 48 kHz 스테레오의 16비트 정수 4,000개 `pcm`을 둔다. 보조 출력을 켜면 `depth`와 `ids`도 필요하다. 같은 명령으로 중단된 출력의 확인된 프레임을 재사용한다. `mux`를 켤 때는 FFmpeg가 필요하다. `--grant`는 로컬 파일에 명시한 권한 이름과 일치해야 한다. 서비스에서 사용자 권한을 검증하려면 `openSource`와 `capture`의 호스트 권한 함수를 사용한다.

## 첫 조회

저장소 루트에서 설치된 Node.js 24와 개발 의존성을 사용한다.

짧은 영어 기술어로 먼저 검색한다. 엔진 사용법은 [가이드 → 공개 API → 예제 순서](guides/commands.ko.md#가이드에서-예제의-실행-근거까지-따라가기)로 찾는다. 저장소에서 `npm run build:core`로 형식 3 색인을 만들면 아래 명령을 쓸 수 있다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'vegetation placement' --limit 3
node --import tsx packages/cli/src/main.ts describe guide 'rendering/wilderness#habitat'
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/features#farSurface.white'
node --import tsx packages/cli/src/main.ts describe example vast-wilderness@default,vast-wilderness@extreme --json
node --import tsx packages/cli/src/main.ts find guide 'shader pass bindings' --limit 3
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/host#HostContext.generation'
node --import tsx packages/cli/src/main.ts describe example basalt-reach@turn --json --read-only
```

`calls`는 소스의 호출 경로다. `checks`는 발행할 때 넣은 검사 결과다. 기본 빌드에서 관측을 넣지 않은 검사는 `unverified`로 표시한다. [D22의 세 가지 입력 비교](guides/commands.ko.md#basalt-reach에서-셰이더-연결과-회전-비용-찾기)에서 카메라 회전으로 발생한 전송을 따로 확인할 수 있다.

게임 상태를 살펴보려면 다음처럼 재생할 입력과 시각을 지정한다.

```sh
node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json
```

`value.spec`은 엔티티 선언이다. `value.status`에는 관측 시각·값·원인·지속 효과가 들어간다. `value.outputs`는 해당 엔티티가 내보낸 출력이다. 같은 명령의 `--at`을 바꿔 보거나 `works/expedition.yaml`을 입력해 비교할 수 있다.

| 시각 | heat | insulation | warmth | speed | cold |
| --- | ---: | ---: | ---: | ---: | --- |
| 5s | 40 | 20 | 60 | 4 | 없음 |
| 5.5s | 40 | 0 | 40 | 3.2 | 값 3.2 한 번 |

2.5초의 대피로 얻은 보온 효과가 3초 뒤 만료된다. `explain component Scout.speed -f works/expedition.compose.yaml`은 값에 영향을 주는 규칙과 의존성을 보여 준다. `inspect entity`에 `--trace`를 더하면 변화 과정도 볼 수 있다.

## 선언형 테스트 실행하기

코어와 CLI를 함께 설치한 프로젝트에서 다음 예제를 실행한다. 저장소에서 개발 중이라면 `dir=docs/features/testing-framework/examples`로 설정하고 `everlight`를 `node --import tsx packages/cli/src/main.ts`로 바꾼다.

```sh
dir=node_modules/@everlight/cli/examples
everlight list tests -f "$dir/health.tests.yaml"
everlight run test -f "$dir/health.tests.yaml" --json
everlight run test hit -f "$dir/wrong-hit.tests.yaml"
```

마지막 명령은 0.5초의 입력만 바꿔 일부러 실패한다. 종료 코드 1과 함께 `Player.hp`의 기대값 70과 실제 값 80, 조건과 입력의 파일 위치가 표시된다. `--json`을 붙이면 성공 보고서는 `value`, 실패 보고서는 `observed`에 들어간다. 계산 표에서 한 행만 실행하려면 `테스트ID.행ID`를 지정한다.

## 사본으로 전체 흐름 실행하기

```sh
DEMO=$(bash packages/cli/examples/walkthrough.sh |
  node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).directory")
printf '%s\n' "$DEMO"
```

Bash 예제는 새 임시 폴더에만 쓴다. 끝에 출력하는 JSON의 `directory`에 명령 파일, 검증·재생 결과, 수정한 Boreal, 세션, 이벤트, 합성 프로젝트와 빌드한 월드가 남는다. 정상 결과는 `speed=3.2`, `east=510`, `west=470`, `event=output.cold`다. 같은 폴더에서 이어가려면 `--project`에 출력된 절대 경로를 그대로 지정한다.

```sh
node --import tsx packages/cli/src/main.ts inspect entity Scout --session summit --project "$DEMO" --json
```

위 명령의 `DEMO`는 예제 결과의 `directory`다. 아래처럼 별도 소비 프로젝트에서 설치했다면 예제 경로는 `node_modules/@everlight/cli/examples/walkthrough.sh`다.

## 작업별 예제

[명령 가이드](guides/commands.ko.md)는 임시 프로젝트에 예제를 복사하는 단계부터 시작한다. 아래 절은 앞에서 만든 파일을 다시 사용한다.

| 작업 | 바로가기 |
| --- | --- |
| 문서 형식 | [검증기 선택](guides/commands.ko.md#파일명과-문서-종류로-검증기-찾기) · [별칭 편집](guides/commands.ko.md#표준-모음에서-프로젝트용-별칭-만들기) · [정의와 구조 검사](guides/commands.ko.md#최종-정의를-찾아-파일-구조-확인하기) · [편집 중 완성과 진단](guides/commands.ko.md#편집-중인-파일에-프로젝트-스키마-적용하기) |
| 선언 만들기 | [검사 행](guides/commands.ko.md#검사-행-만들고-교체하기) · [시나리오 조립](guides/commands.ko.md#시계와-입력을-넣어-시나리오-만들기) · [기능 호출](guides/commands.ko.md#기능-호출을-조립해-게임과-시나리오에-쓰기) · [훈련장](guides/commands.ko.md#훈련장-시나리오에서-사수의-정의와-재사용-시각-확인하기) · [기술 만들기](guides/commands.ko.md#비용과-대기시간을-두-표적이-공유하는-기술-만들기) · [발사 조건](guides/commands.ko.md#발사-전에-잔액과-남은-시간-조회하기) · [주문별 수량 유지](guides/commands.ko.md#대기한-주문마다-처음-계산한-수량-유지하기) · [묶음 수량 검사](guides/commands.ko.md#묶음으로-나누어떨어지는-수량인지-검사하기) · [조건과 확률](guides/commands.ko.md#조건이-맞을-때만-확률-분기-실행하기) · [기간 효과](guides/commands.ko.md#양쪽-바퀴의-감속을-따로-취소하거나-함께-해제하기) · [효과 만료 시각](guides/commands.ko.md#활성-효과의-출처와-만료-시각-찾기) · [빈 엔티티](guides/commands.ko.md#빈-엔티티로-시작해-움직임-만들기) · [게임 조립](guides/commands.ko.md#여러-선언으로-게임-조립하기) · [여러 엔티티에 규칙 적용](guides/commands.ko.md#같은-규칙을-여러-엔티티에-적용하기) · [규칙 재사용](guides/commands.ko.md#연결된-규칙을-다른-게임에-사용하기) |
| 상태 조사 | [검사 도구](guides/commands.ko.md#같은-검사-도구로-여러-응답-읽기) · [시계](guides/commands.ko.md#달력-시각과-실행-시간-변환하기) · [엔티티와 관찰식](guides/commands.ko.md#엔티티-질의와-관찰식) · [스냅샷 읽기](guides/commands.ko.md#스냅샷에서-엔티티와-수식-조회하기) · [타이머](guides/commands.ko.md#타이머가-다시-실행될-시각-확인하기) · [수식과 조건](guides/commands.ko.md#수식과-조건을-만들어-다시-조회하기) · [선언 위치](guides/commands.ko.md#입력을-선언한-위치-찾기) |
| 시간과 공간 | [키프레임 트랙](guides/commands.ko.md#키프레임-트랙에서-값-읽기) · [보행 자세](guides/commands.ko.md#클립에서-보행-자세-읽기) · [발바닥 정렬](guides/commands.ko.md#발바닥을-경사로에-맞추기) · [격자 만들기](guides/commands.ko.md#관측-위치와-격자-만들기) · [공간 필드](guides/commands.ko.md#위치에서-기온-읽기) · [높이와 법선](guides/commands.ko.md#경사로의-높이와-법선-읽기) · [표고](guides/commands.ko.md#표고-파일에서-지면-높이-읽기) · [단위 계산](guides/commands.ko.md#단위가-있는-식-계산하기) |
| 음악 | [음원과 전환 규칙](guides/commands.ko.md#게임-출력에-반응하는-음악-살펴보기) · [악보 만들기](guides/commands.ko.md#음악에-음원과-전환-규칙-추가하기) · [활성 선언 옮기기](guides/commands.ko.md#현재-쓰는-음원과-규칙만-옮기기) · [게임 출력 추출](guides/commands.ko.md#재생에서-확정된-출력만-추출하기) · [겹친 전환](guides/commands.ko.md#경보가-전환을-가로챈-시각-읽기) · [기록 분기와 음악 교체](guides/commands.ko.md#같은-신호로-다른-음악-재생하기) · [PCM 혼합과 계측](guides/commands.ko.md#음악을-pcm으로-섞어-음량-측정하기) |
| 입자 효과 | [물방울과 파문](guides/commands.ko.md#물방울과-파문의-시각-읽기) · [발생 지점](guides/commands.ko.md#지면에서-발생-지점-가져오기) · [레이어와 곡선](guides/commands.ko.md#레이어의-출처와-곡선-읽기) · [금속 충격](guides/commands.ko.md#금속에-부딪히는-효과-만들기) · [분사 효과 조립](guides/commands.ko.md#물방울-효과를-처음부터-조립하기) · [겹친 충격](guides/commands.ko.md#겹친-충격을-같은-시각에서-읽기) · [기록 분기](guides/commands.ko.md#충격-기록-만들고-분기하기) · [명중과 불꽃](guides/commands.ko.md#명중한-지점에-불꽃-남기기) |
| 소리와 물리 | [오디오 그래프](guides/commands.ko.md#오디오-그래프-배선과-제어값-확인하기) · [갑판 이동](guides/commands.ko.md#갑판에서-첫-접촉과-미끄러짐-확인하기) · [장애물 작성](guides/commands.ko.md#장애물과-이동-요청을-직접-만들기) · [장애물 추출](guides/commands.ko.md#교체한-장애물의-원문과-현재-배치-꺼내기) · [연속 이동](guides/commands.ko.md#실제-도착점에서-다음-목표로-이동하기) · [버스와 스피커](guides/commands.ko.md#음원을-버스와-스피커에-연결하기) · [제어와 처리 단계](guides/commands.ko.md#제어와-처리-단계로-계곡-소리-재구성하기) · [배선 원문](guides/commands.ko.md#출력에-연결된-버스와-제어의-원문-찾기) · [제어 입력 스키마](guides/commands.ko.md#그래프에-맞는-제어-입력-스키마-받기) · [오프라인 렌더링](guides/sdk.ko.md#브라우저에서-음향을-오프라인으로-렌더링하기) · [음량계와 수직 운동](guides/commands.ko.md#음량계와-수직-운동-실행하기) · [착지](guides/commands.ko.md#경사면-위에서-낙하하고-착지하기) · [움직이는 바닥](guides/commands.ko.md#승강대-신호로-바닥-움직이기) · [PCM 측정](guides/commands.ko.md#pcm을-측정해-입력-기록-만들기) · [포트 조회](guides/commands.ko.md#공개-포트와-사용-규칙-찾기) · [음량으로 중력 조절](guides/commands.ko.md#음량에서-중력까지-연결하기) · [위치 신호](guides/commands.ko.md#위치-신호로-기온계-연결하기) · [신호 연결](guides/commands.ko.md#같은-틱에-여러-신호-연결하기) |
| 관절과 동작 | [관절 위치](guides/commands.ko.md#보행-클립으로-발끝-위치-읽기) · [변환 작성](guides/commands.ko.md#이동과-회전을-순서대로-작성하기) · [리그 조립](guides/commands.ko.md#관절과-클립을-한-리그로-묶기) · [관절 경로](guides/commands.ko.md#발끝의-경로를-한-번에-읽기) · [손목의 도달 범위](guides/commands.ko.md#팔이-손잡이에-닿는지-확인하기) · [목표 지정](guides/commands.ko.md#두-마디-팔에-목표를-지정하기) |
| 신호와 화면 | [연결한 신호 읽기](guides/commands.ko.md#수신기-없이-승강대-높이-읽기) · [마커 예약](guides/commands.ko.md#마커를-조립하고-재예약-확인하기) · [상태에 따른 아이콘 회전](guides/commands.ko.md#승강대의-표시-바늘과-경과-시간-읽기) |
| 입력과 세션 | [필드 검사](guides/commands.ko.md#입력-이벤트와-값의-범위-확인하기) · [수신자 지정](guides/commands.ko.md#한-창고에만-화물-접수하기) · [메시지 규격](guides/commands.ko.md#전송-메시지-하나의-스키마-받기) · [입력 작성](guides/commands.ko.md#입력을-한-건씩-만들고-합치기) · [메시지 조립](guides/commands.ko.md#메시지를-꺼내-새-묶음-만들기) · [묶음 예약](guides/commands.ko.md#여러-입력을-한-시각에-예약하기) · [부분 전송과 재개](guides/commands.ko.md#묶음-일부를-보내고-이어서-실행하기) · [세션과 구독](guides/commands.ko.md#세션과-이벤트) |
| 반복 실험 | [재생 명세](guides/commands.ko.md#입력과-관찰-시각을-한-문서로-넘기기) · [관찰 주기](guides/commands.ko.md#촬영-시각에-맞춰-관찰하기) · [여러 시드](guides/commands.ko.md#여러-시드로-실행하고-필요한-값만-모으기) · [관찰 시각 제한](guides/commands.ko.md#실험을-원하는-시각까지만-관찰하기) · [Node 작업자](guides/commands.ko.md#작업자를-지정해-같은-결과-얻기) |
| 카메라 | [경로 조회](guides/commands.ko.md#카메라-경로와-북마크-읽기) · [북마크 작성](guides/commands.ko.md#북마크-작성과-월드-합성) · [키 편집](guides/commands.ko.md#카메라-경로-바꾸기) · [적용과 취소](guides/commands.ko.md#경로-편집을-검토하고-적용하기) |
| 월드와 작업 공간 | [변경안 확정](guides/commands.ko.md#boreal-변경안-확정하기) · [구역 전환](guides/commands.ko.md#구역을-떠났다가-돌아오기) · [다른 프로세스에서 이어 하기](guides/commands.ko.md#다른-프로세스에서-부두로-돌아오기) · [작업 공간 편집](guides/commands.ko.md#작업-공간을-별도로-편집하기) |
| 도메인과 네트워크 | [경로, 입력과 네트워크](guides/commands.ko.md#도메인-경로-입력과-네트워크) · [행동과 재생의 출력](guides/commands.ko.md#한-행동의-출력과-전체-재생-구분하기) · [주문 항목](guides/commands.ko.md#고객이-지정할-수-있는-주문-항목-확인하기) · [로컬 방](guides/commands.ko.md#방을-저장하고-조회하기) |
| 자동화와 확장 | [명령 파일](guides/commands.ko.md#명령-파일과-오류) · [원문 경로](guides/commands.ko.md#오류에-쓰인-값의-출처-두-곳-확인하기) · [참조 오류](guides/commands.ko.md#한-번의-컴파일로-여러-참조-오류-찾기) · [거부 조건](guides/commands.ko.md#거부할-때-읽을-값-선언하기) · [복구 처리기](guides/commands.ko.md#저장-후-복구-처리기에서-부족한-양-계산하기) · [거부 수치](guides/commands.ko.md#거부-직전의-수치-확인하기) · [파이프라인](guides/commands.ko.md#저장한-명령으로-파이프라인-만들기) · [매표소 확장](guides/sdk.ko.md#매표소-명령을-한-번에-등록하기) · [브라우저 작업자](guides/sdk.ko.md#브라우저에서-실험을-여러-작업자로-나누기) |

## 엔티티 모델 예제 검증

저장소 루트의 Node.js 24에서 실행한다. CLI 전용 검사는 현재 소스의 공개 모듈 진입점을 가리킨다. 루트 빌드나 Studio는 필요 없다.

```sh
npm --prefix packages/cli run test:models
```

A~F의 게임을 모두 CLI 명령으로 조립하고, 코어의 TypeScript 예제를 컴파일한 결과와 대조한 뒤 조립본으로 세션을 실행한다. 각 사례는 `ok`와 관측값을 JSON으로 출력한다. 하나가 어긋나면 나머지 사례도 검사한 뒤 실패로 종료한다. `test:encounter`는 A의 YAML·JSON·CLI 조립본만 검사한다.

[Encounter 조립 예제](examples/encounter.mjs)는 완성된 게임을 읽지 않는다. 체력 필드와 제약, 피격 규칙, 피해와 발행을 묶은 효과, `Living` 질의를 만든 뒤 템플릿 네 개에서 Rowan·Mira·Gate·Stone을 배치한다. 저장소에서 게임 JSON만 출력하려면 첫 줄을 실행한다. 초기 상태에서 살아 있는 대상은 Gate 100, Mira 150, Rowan 120이다.

```sh
npm --prefix packages/cli run -s example:encounter
npm --prefix packages/cli run -s example:encounter |
  node --import tsx packages/cli/src/main.ts get entities --stdin --named Living --select Health.current --json
```

설치된 프로젝트에서는 `node node_modules/@everlight/cli/examples/encounter.mjs`로 같은 게임을 출력한다. `test:models`는 CLI로 만든 게임의 컴파일 결과와 다섯 번의 입력 결과를 YAML·JSON·TypeScript와 대조한다. 피해가 확정된 뒤 생존자는 Mira 150과 Rowan 100이다.

[인벤토리](examples/inventory.mjs)와 [장비](examples/equipment.mjs)는 같은 `Character`, `Stock`, `Storage`와 카탈로그를 재사용한다. 첫 명령은 A가 소유하고 장착한 검을 조회한다. 두 번째 명령은 장비 개체별 정적 정의와 수량을 보여 준다.

```sh
npm --prefix packages/cli run -s example:inventory |
  node --import tsx packages/cli/src/main.ts get relations --stdin --from A --json
npm --prefix packages/cli run -s example:equipment |
  node --import tsx packages/cli/src/main.ts get entities --stdin --with Stock --select Stock.definition,Stock.quantity --json
```

설치한 패키지에서는 `node node_modules/@everlight/cli/examples/inventory.mjs`와 `node node_modules/@everlight/cli/examples/equipment.mjs`로 각 게임의 JSON을 출력한다. 먼저 `create game --fragment`로 카탈로그와 두 관계 타입을 묶는다. 마지막 `compose game`에서 실제 보관함과 아이템을 배치하고 타입과 제약을 모두 연결한다.

`npm --prefix packages/cli run -s example:stockroom`으로 [재고 이동 게임](examples/stockroom.mjs)을 출력할 수 있다. [두 창고의 적용 예제](guides/commands.ko.md#두-창고-사이에서-재고를-한-번에-옮기기)는 받는 쪽이 가득 차서 거부되는 경우와 수량을 줄여 다시 시도하는 방법을 보여 준다. [변경 목록 예제](examples/transactions.mjs)는 양도, 재고 이동, 장비 교체를 조립한다. 변경을 확정할 때는 대상 세션의 저장 버전을 지정한다.

[길드](examples/guild.mjs)는 생존자 질의에 위치, 소속, 주 장비 조건을 추가한다. [함선](examples/fleet.mjs)은 전투 게임의 피해 규칙을 재사용한다. [공급망](examples/factory.mjs)은 A에서 출발해 순환 관계를 한 번씩 따라간다.

```sh
npm --prefix packages/cli run -s example:guild |
  node --import tsx packages/cli/src/main.ts get entities --stdin --named Nearby --json
npm --prefix packages/cli run -s example:fleet |
  node --import tsx packages/cli/src/main.ts get relations --stdin --from Ana --json
npm --prefix packages/cli run -s example:factory |
  node --import tsx packages/cli/src/main.ts get entities --stdin --named Network --json
```

순서대로 Rowan 한 명, Ana가 One의 0번 좌석을 맡은 관계, A·B·C 세 곳을 확인한다. 설치한 패키지에서는 `node node_modules/@everlight/cli/examples/guild.mjs`처럼 실행한다. `fleet.mjs`와 `factory.mjs`도 같은 방식으로 사용할 수 있다.

설치본의 모델만 검사하려면 코어에서 만든 패키지 경로를 지정한다. 같은 버전으로 다시 빌드된 파일은 출력의 `engineSha256`으로 구별한다.

```sh
EVERLIGHT_ENGINE_TARBALL=/absolute/path/everlight-engine-0.2.0.tgz \
  npm --prefix packages/cli run test:consumer -- --models-only
```

이 명령은 CLI를 빌드하고 빈 임시 프로젝트에 두 패키지를 오프라인으로 설치한다. 공개 타입과 실행 파일로 A~F를 대조한다. 전체 안내서와 브라우저 검증은 `test:browser`로 실행한다.

| 사례 | 확인하는 동작 |
| --- | --- |
| A | TypeScript·JSON·YAML·CLI 조립본으로 같은 전투를 실행한다. 피해, 거절, 이벤트, 생존자와 이름을 바꾼 두 번째 게임을 대조한다. 필드 초기값과 현재값, 소유자와 관전자의 복제 범위도 확인한다. 실행 중 Rowan의 체력 구성은 배치 120/150, 분리 후 재부착 100/100, 같은 ID 재생성 120/150이 된다. 복원된 세션에서 이전 핸들의 무효화도 검사한다. |
| B | 가득 찬 인벤토리와 중복 소유를 거절한다. 이전 후 역방향 소유권 조건은 새 소유자만 통과한다. 이전이 한 번만 확정되고 재고 이동과 지연 이벤트가 함께 처리된다. |
| C | 소유권, 장비 슬롯, 양손 제약과 장비를 삭제한 뒤 남는 연결을 확인한다. |
| D | 길드원 목록과 반경에 포함된 대상, 길드 해산 뒤의 숙련도와 퀘스트 단계를 확인한다. |
| E | 함선별 좌석 제약을 검사하고 A와 같은 피해 연산과 승무원의 생명주기를 확인한다. |
| F | 순환 공급망을 순회하고 역방향 연결을 읽는다. 같은 시각에 서로의 값을 요구하는 계산은 거절한다. |

`test:consumer`와 `test:browser`도 같은 검사를 포함한다. 이때 공식 예제는 임시 소비자에 설치한 엔진을 사용하고 각 명령은 설치된 `everlight` 실행 파일로 새로 시작한다.

## 실행 파일과 독립 설치

개발 진입점은 저장소 코어 소스를 사용한다. 전용 빌드는 기존 엔진의 공개 export를 사용한다. SDK와 표현 계층이 Node 내장 모듈을 참조하거나 기본 명령이 작업 공간을 정적으로 포함하면 빌드가 실패한다. CLI 산출물을 `artifacts/cli/`에 둔다. 코어 패키지를 빌드하거나 저장소 루트 설정을 변경하지 않는다.

```sh
npm --prefix packages/cli run build
node artifacts/cli/dist/everlight.mjs get resources --json
npm --prefix packages/cli run test:consumer
```

`test:consumer`는 빈 임시 디렉터리에 두 tarball을 오프라인 설치한다. CLI 실행 파일과 SDK, 공개 TypeScript 타입, 실행 예제 및 선택 모듈을 검사하고 임시 디렉터리를 지운다. Node.js 24, Bash, 전이 의존성이 들어 있는 로컬 npm 캐시가 필요하다.

`test:consumer`와 `test:browser`는 기본적으로 `artifacts/everlight-engine-0.2.0.tgz`를 사용한다. 코어 팀이 다른 위치에 패키지를 만들었으면 `EVERLIGHT_ENGINE_TARBALL=/absolute/path/everlight-engine-0.2.0.tgz npm --prefix packages/cli run test:browser`로 그 파일을 지정할 수 있다. 상대 경로의 기준은 저장소 루트다. 실제로 설치한 복사본의 SHA-256은 검사 로그와 `artifacts/cli/consumer.json`의 `engineSha256`에 남는다. 저장소 안에서 직접 실행하는 `artifacts/cli/dist/everlight.mjs`는 루트의 공개 빌드인 `dist/core`를 사용한다.

코어 개발본은 공개 API가 바뀌어도 버전이 `0.2.0`으로 같을 수 있다. 두 패키지의 호환성은 실제 설치 검사로 확인한다. 예를 들어 `everlight-engine/domains`에서 `domainFeatures`, `compileMeterResult`, `motionOptions`를 내보내고 `everlight-engine/signals`에서 `compileSignalsResult`와 `observeSignal`을 제공해야 한다. 화면을 읽으려면 `everlight-engine/ui`의 `Screen.tryCommit`과 `Screen.tryPresent`도 필요하다. 리그에는 `everlight-engine/animation`의 `compileRigResult`, `constrainResult`, `RigPlan.trace`가 필요하다. 제약 목표의 원문 범위는 `reviewer().preview`가 `traceConstraints`를 지원할 때 제공된다. 음악에는 `everlight-engine/audio`의 `compileMusicResult`와 `compileSoundtrackResult`, `everlight-engine/review`의 `musicReviewSchema`가 필요하다. 문서 형식 선택에는 `everlight-engine/schemas`의 `standardSchemas`, `compileSchemasResult`가 필요하다. 입자 효과에는 `everlight-engine/vfx`의 `compileVfxResult`, `inspectVfx`, `compileVfxSequenceResult`, `onContact`가 필요하다. 훈련장과 기술 조립에는 `everlight-engine/gameplay`의 `abilities`, `ability`, `spend`, `cooldown`, `damage`, `affords`, `ready`, `remainingTicks` 및 `everlight-engine/composition`의 `targeted`가 필요하다. 플러그인 정의로 이동하려면 `languageTools`가 선택한 기능의 `x-everlight-symbols`를 읽어야 한다. 가져오기 오류가 나면 사용한 엔진 파일의 공개 API와 작업 중인 소스를 비교한다. CLI 빌드는 코어 tarball을 갱신하지 않는다.

`create formula local`과 `compose effect with-value`로 주문별 수량을 보관하려면 `composition`의 `local`과 `withValue`가 모두 필요하다. 빵집의 두 원문을 모두 찾으려면 복구 처리기의 코드와 관측값을 추적하는 언어 도구가 필요하다. `composition`이 `reported`나 `reasonSchema`를 제공하지 않으면 해당 선언을 만드는 모드가 도움말에서 빠진다. 여러 참조 오류를 읽는 데 필요한 `referenceReport`는 `get schema reference-report`로 설치 여부를 확인할 수 있다.

직접 설치하려면 두 tarball을 **별도 소비 프로젝트**에 복사하고 그 디렉터리에서 실행한다. 레지스트리에 배포한 패키지를 전제하지 않는다.

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./everlight-engine-0.2.0.tgz ./everlight-cli-0.1.0.tgz
export PATH="$PWD/node_modules/.bin:$PATH"
everlight version
everlight get verbs --resource entity --json
everlight help inspect entity
bash node_modules/@everlight/cli/examples/walkthrough.sh
```

Bash에서는 `source node_modules/@everlight/cli/completions/everlight.bash`를 사용한다. Zsh에서는 `compinit` 실행 후 `source node_modules/@everlight/cli/completions/everlight.zsh`를 사용한다. 셸 설정은 자동 변경하지 않는다.

자동완성은 명령을 실행하지 않고 등록된 옵션 조합과 명시한 파일의 식별자를 참고한다. 예를 들어 `everlight complete -- compose measure --to m ''`은 `convert`를, `everlight complete -- query meter --channels 1 --encoding ''`은 `f32le`를 제안한다. 마지막 빈 문자열은 다음 단어를 입력할 위치다.

## 실행 규약

`everlight <verb> <resource> [id] [options]`가 기본 문법이다. `help`, `get resources`, `describe resource entity`와 `get schema command`로 현재 등록된 기능을 확인한다. `--workspace`를 지정하면 작업 공간 스키마와 명령이 추가된다.

| 선택 | 출력과 실패 처리 |
| --- | --- |
| 기본 텍스트 | 성공 결과는 stdout, 오류는 stderr에 쓴다. 성공 코드는 0, 실패 코드는 1이다. |
| `--json` 또는 `--format json` | stdout에 JSON 응답 한 건을 쓴다. `protocolVersion`, `requestId`, `ok`와 `value` 또는 `error`가 있다. 실패 시 `observed`에 관측한 부분 결과가 들어갈 수 있다. |
| `--format yaml` | 같은 응답을 YAML 한 문서로 쓴다. |
| `--pass-through` | 지원 명령에서 성공한 선언만 전달한다. 기본 형식은 JSON이다. 실패는 일반 오류 계약을 따른다. 파이프에서는 `set -o pipefail`을 권장한다. |
| `--emit-command` | 대상 명령을 실행하지 않고 정규 명령 선언 한 건을 내보낸다. [여러 명령을 하나로 합성](guides/commands.ko.md#저장한-명령으로-파이프라인-만들기)할 수 있다. |
| `watch events --format ndjson` | 확정된 이벤트를 줄마다 한 건씩 전달한다. 중간에 실패하면 stderr에 오류 응답 한 건을 쓰고 1로 종료한다. |

전달할 선언과 편집한 문서는 코어의 `declarationWriter`로 내보낸다. JSON은 한 줄로 전달하고 저장하는 파일에는 들여쓰기를 적용한다. YAML은 공유된 수식을 위치마다 펼치고 문자열에 따옴표를 붙인다. 출력기 한도는 JSON 트리 깊이 64, 노드 250,000개와 4 MiB다. 게임의 `entities`는 엔티티별로 노드 예산을 적용한다. 압축한 JSON이 작아도 출력 과정의 들여쓰기나 공유된 값의 확장으로 한도를 초과할 수 있다.

파일은 `-f` 또는 `--file`로 지정한다. `--stdin`과 `-f -`는 표준 입력으로 완결된 문서 하나를 읽는다. `.json`, `.yaml`, `.yml`을 지원한다. 표준 입력이 `{` 또는 `[`로 시작하면 JSON으로 해석한다. 중괄호를 쓴 YAML은 `--input-format yaml`로 명시한다. 중복 키, YAML 별칭, 잘린 문서, 보조 입력과의 표준 입력 중복을 거부한다. 명령은 비대화형이다. `--timeout`은 표준 입력 및 이벤트 구독의 밀리초 대기 한도다. 기본은 10,000이고 범위는 1~600,000이다. 동기 컴파일의 CPU 시간은 제한하지 않는다.

## 쓰기와 권한

- `--project` 또는 `--context`로 기존 로컬 디렉터리를 선택한다. 기본값은 현재 디렉터리 `.`다. 파일과 세션은 그 범위를 사용한다. Node 호스트의 기본 읽기·쓰기 한도는 UTF-8 문서 4 MiB와 바이너리 파일 16 MiB다. 엔티티 수에는 고정 상한이 없다. 큰 로컬 게임은 `EVERLIGHT_MAX_INPUT_BYTES=67108864 everlight validate game --file stations.json --json`처럼 파일과 표준 입력의 UTF-8 읽기 예산을 지정한다. 양의 안전한 정수를 바이트 단위로 받으며 쓰기·바이너리·원격 요청 한도는 그대로다.
- [로컬 방에 주문](guides/commands.ko.md#원래-주문을-재실행하지-않고-확인하기)한 뒤 응답을 잃거나 서버가 주문을 거부하면 종료 코드 1이어도 처리 기록이 저장될 수 있다. `observed.applied`를 확인하고 같은 주문을 다시 보내기 전에 `confirm room`으로 원래 처리 결과를 조회한다.
- `--read-only`는 조회, 비공개 실행, 계획과 지원되는 `--dry-run`만 허용한다. 저장한 명령은 호스트의 프로젝트와 권한을 변경할 수 없다. `validate command --locations`와 `--request 파일 --locations`로 오류가 발생한 요청 필드를 찾는다. `--request`에 제공한 명령은 현재 권한으로 실행되므로 출처를 확인한다.
- 수정 시 `--expected-revision`에 원본을 읽을 때 받은 버전을 넣는다. 생성은 새 파일 전용이다. 변경안에 이미 버전이 있으면 명령에 반복하지 않아도 된다. 보통 `baseRevision`은 현재 파일, `nextRevision`은 저장 후보를 가리킨다. 세션에서는 `revision`이 결과의 버전이다. [저장 슬롯](guides/commands.ko.md#저장-슬롯-갱신하기)은 정수 저장 번호로 갱신하며 원본 세션을 고정할 때는 `--session-revision`을 함께 준다.
- 미리보기는 쓰기 대상을 예약하지 않는다. 로컬 저장소는 SHA-256으로 바이트를 비교하고 같은 디렉터리에서 잠금과 임시 파일로 한 문서씩 저장한다. 여러 파일을 한 번에 확정하는 트랜잭션은 제공하지 않는다. 잠금을 사용하지 않는 외부 프로그램이 마지막 확인과 파일 교체 사이에 쓴 값까지 보호하지는 못한다.
- 강제 종료 후 `.<파일명>.everlight.lock`이 남으면 다른 작성자가 사용 중인지 먼저 확인한다. CLI는 잠금을 임의로 해제하지 않는다. 선언을 다시 직렬화하므로 YAML 주석과 원본 서식은 유지되지 않을 수 있다.

## 개발 검사

저장소 루트에서 실행한다. 루트의 `npm run check`와 범위가 다르다.

```sh
./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json
node --import tsx --test packages/cli/tests/*.test.ts
npm --prefix packages/cli run test:schemas
npm --prefix packages/cli run test:consumer
npm --prefix packages/cli run test:browser
npm --prefix packages/cli run test:worlds
npm --prefix packages/cli run test:survey
npm --prefix packages/cli run test:audio
npm --prefix packages/cli run test:audio-live
npm --prefix packages/cli run test:capture-live
npm --prefix packages/cli run test:mix
npm --prefix packages/cli run bench
npm --prefix packages/cli run bench:authoring
```

`test:survey`는 `examples/studio/worlds/relief`의 중앙 표고 격자마다 모서리 두 구역과 최고점 부근의 이웃 구역 두 개를 내보낸다. 표본 위치는 압축을 푼 원시 값과, 표본 사이는 전체 격자의 `readElevation` 결과와 비교한다. 공통 경계와 범위 오류도 검사한다. 이어서 각 지형의 위치 신호를 60 Hz 물체의 지면 입력에 연결한다. 처음 착지한 뒤 지면이 낮아져 다시 떨어질 때의 접촉 시각과 속력, 도중에 저장한 상태로 재개한 결과, 지면이 다시 오를 때 중복 출력이 없는지 확인한다. 결과를 `artifacts/cli/elevation-survey.json`에 남긴다.

`test:passage`는 Polar Relay 오프라인 배치가 있을 때 실행하는 별도 검사다. `npm --prefix packages/cli run test:passage`는 `artifacts/engine/relay-page`의 `level.html`에 든 JSON과 `level.json`을 읽는다. 다른 사본은 `-- /절대/경로`로 지정한다. 코어의 `polarPassage`에서 얻은 컨트롤러로 목표 512개를 따라가며 직접 이동과 결과를 비교한다. 별도로 배치한 물체의 모서리에서 경계를 구해 접촉과 구간 전체의 최소 간격을 검사한다. 출력한 `artifacts/cli/passage-*` 폴더에는 `visitor.controller.json`, `deck.waypoints.json`, `report.json`이 남는다. 해당 폴더에서 `everlight simulate controller -f visitor.controller.json --input deck.waypoints.json --emit contacts --json`으로 접촉을 재확인할 수 있다.

`test:audio`는 FFmpeg와 FFprobe를 사용해 저장소의 `water.ogg`와 `wind.ogg`를 디코딩한다. 파일과 파이프에서 같은 입력 기록이 나오는지 확인하고, 100ms별 실효값·피크를 FFmpeg의 `astats`와 대조한다. 같은 실효값으로 중력을 선형 조절한 경우와 1초짜리 트랙의 재생 위치를 움직인 경우를 비교한다. 원본 PCM으로 실효값과 smoothStep 보간을 따로 계산하여 각 물체의 최종 높이·속도와 중간에 저장해 다시 시작한 결과를 검증한다. 측정 결과는 `artifacts/cli/field-audio.json`에 남긴다. 실행 명령 자체는 외부 디코더를 호출하지 않는다.

`test:audio-live`는 Chrome과 `OfflineAudioContext`로 게인 변경, 저역 통과 필터, 좌우 위치와 출력 감쇠를 비교한다. 선택형 `@everlight/cli/audio`가 필요하다. `-- --strict-fade`로 감쇠 시작 전 표본 보존까지 확인할 수 있다. Chrome 159에서 이미 상승이 끝난 뒤의 감쇠가 일찍 시작하는 코어 연동 문제를 재현한다.

`test:capture-live`는 [선택형 캡처 호스트](guides/sdk.ko.md#렌더러를-연결해-월드-프레임-캡처하기)를 사용한다. Chrome WebGL 2에서 Boreal의 경로 프레임과 북마크를 각각 캡처하고 엔진이 직접 내보낸 PNG와 모든 픽셀을 비교한다. 기준 해상도 출력과 이전 버전으로 덮어쓰기 거부도 검사한다.

`test:mix`는 위 녹음의 2.5초 구간을 44.1kHz와 48kHz에서 각각 여섯 블록으로 섞는다. CLI로 만든 전환 규칙과 게임 출력을 사용해 `mix soundtrack`, `query meter`, `replay meter`를 연결한다. FFmpeg가 원본에서 독립적으로 만든 혼합 신호와 모든 샘플 및 100ms별 실효값을 대조하고, 저장한 스테레오 WAV를 다시 읽어 바이트 일치를 확인한다. `artifacts/cli/audio-mix.json`에 두 WAV의 경로와 오차가 기록된다.

`test:schemas`는 모든 명령과 응답의 JSON Schema를 임시 디렉터리에 내보내고 저장소의 Go 검사기로 독립 검증한다. Go와 `tools/game-data`의 모듈 캐시가 필요하다. 네트워크에서 새로 받지 않는다. 전체 스키마의 공통 요청·실패 형식과 Scout, 시나리오, 필드, 신호, 단위, PCM의 개별 사례를 확인한다. 코어 스키마 파일은 갱신하지 않는다.

`bench:authoring`은 같은 드론의 복귀 행동을 [공개 API 코드](examples/flight.mjs)와 [명령 JSON](examples/flight.command.json)으로 만든다. 각 2회 준비 후 순서를 바꾸며 새 프로세스를 20회씩 실행한다. 두 결과의 IR, 직행·우회·도착 상태의 경로와 착륙 출력 1회를 확인한다. 잘못된 도착 행동도 검사가 잡는지 먼저 확인한다. `artifacts/cli/authoring.json`에 두 입력의 바이트 수와 줄 수, 프로세스 시작부터 결과 수신·공통 검사기의 첫 판단·모든 시나리오 검증까지의 시간을 따로 기록한다. 지도와 도메인은 양쪽이 공유한다.

이 비교의 입력은 미리 작성한 파일이다. 코드 예제에는 파일 읽기와 출력 코드가 들어 있고 명령 예제는 공통 CLI가 처리한다. 바이트 수는 토큰 수와 다르다. 모델을 호출하지 않으므로 모델 생성 시간, 사용 토큰, 비용과 편집 횟수는 `null`로 둔다.

`test:worlds`는 기존 배포 코어와 예제 로더를 사용해 월드별 지형·프레임·게임 상태를 비교한다. `bench`는 새 프로세스, 로드된 서비스, 엔진, 세션, 파이프라인을 구분하고 표본을 `artifacts/cli/bench.json`에 쓴다. 선택 검사 `test:studio`와 `test:studio-live`는 로컬 Vite, Playwright와 Chrome을 사용한다. 전자는 GUI 저장본과 선언 검사 창에서 실제로 선택되는 오류 위치를 CLI와 대조한다. 후자는 임시 사본에서 실제 파일 갱신과 화면 변화, 미저장 편집 충돌을 검사한다. `npm --prefix packages/cli run test:browser`는 설치본에서 [SDK Worker](examples/worker.mjs)를 번들로 만들고 오프라인 Chrome에서 실행해 CLI와 응답을 대조한다. 브라우저를 사용하는 검사에서는 `CHROMIUM_PATH`로 Chrome 실행 파일을 지정할 수 있다.

## 게임 실행 계획 설명

`explain`은 선언을 연결하고 입력을 보내거나 시뮬레이션을 시작하지 않는다. `plan`은 전체 개요, `dependencies`는 읽기·쓰기와 충돌 가능성, `effects`는 후보 변경·발행·실패·복구 위치, `optimization`은 적용·보류한 최적화와 판단 근거를 보여 준다. 네 명령 모두 SDK의 `GamePlan.explain`과 같은 ID와 보고서 스키마를 쓴다.

```sh
everlight explain plan works/expedition.compose.yaml --locations --json
everlight explain dependencies works/expedition.compose.yaml --unit Scout.speed --json
everlight explain effects --file works/expedition.compose.yaml --unit 'Scout#1' --json
everlight explain optimization works/expedition.compose.yaml --offset 0 --limit 10
```

입력은 파일 위치, `--file`, `--stdin` 또는 `--session` 중 하나로 선택한다. `--unit`에는 규칙 또는 값의 ID를 쓰며 페이지 이동에는 `--offset`과 `--limit`을 쓴다. 한 번에 1~200개를 조회한다. `--locations`는 파일과 표준 입력의 원문 위치를 보고서에 덧붙인다. 각 리소스에는 읽기·쓰기 개수와 처음 8개 ID를 표시한다. 외부 연산을 포함하면 접근 범위를 미상으로 표시한다.

### 실행된 계산과 변경 이유

```sh
everlight explain cause Scout.speed works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --locations --json
everlight inspect telemetry works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --level summary --json
```

`explain cause`는 실제 읽은 값, 계산, 이전 변경과 대기 후 재개를 하나의 기록에서 찾는다. `inspect telemetry`는 집계와 남아 있는 전체 기록을 반환한다. 두 명령의 기본 수집 수준은 `detail`이다. `--level off|summary|detail`, `--capacity 2048`, `--sample-every 1`로 조정한다. 보관 한도는 1~65,536개다. `coverage: partial`이거나 `omitted`가 양수이면 표시되지 않은 기록이 있을 수 있다. `--locations`를 지정하면 원문 경로별 파일과 위치도 반환한다.

### 신호 연결과 월드 재생

`edit signals`는 대상 기준으로 입력이나 변환 단계만 수정할 수 있다. 다음 예시는 중력의 입력을 `Player.tension`으로 교체하고 1초 시점의 값 15.5를 조회한다. 원본 파일은 그대로 남는다.

```sh
printf '%s\n' '{"kind":"source","target":{"kind":"ref","entity":"Body","component":"gravity"},"source":{"ref":{"kind":"ref","entity":"Player","component":"tension"},"range":{"unit":"normalized","min":0,"max":1},"clock":"behavior","space":"scalar"}}' |
  everlight edit signals -f packages/cli/examples/gravity.signals.yaml --with - --pass-through |
  everlight explain cause Body.gravity --stdin --at 1s --json
```

에디터에서 내보낸 월드와 녹음도 읽을 수 있다. 아래 명령은 저장소 루트에서 실행한다. 설치한 패키지에서는 `dir=node_modules/@everlight/cli/examples/authoring`을 사용한다. 월드에서 `--replay`는 편집 시 작성한 입력을 포함한 전체 기록이다. 원본 입력을 다시 더하지 않는다. `--tick`은 정수 틱을 지정한다.

```sh
dir=docs/measurements/semantic-kernel/authoring
everlight explain cause Pilot.Health -f "$dir/flight.world.json" --replay "$dir/recording.json" --tick 625000 --locations --json
```
