# D22 제작 경험을 다음 장면에 옮기는 방법

2026-12-29 KST · 후속 제안 · [단일 Everlight 스킬](../../../skills/everlight/SKILL.md) · [D22 가이드](../../guides/rendering/basalt.ko.md) · [CLI 사용법](../../../packages/cli/guides/commands.ko.md#basalt-reach에서-셰이더-연결과-회전-비용-찾기) · [제작·실기 기록](../../../examples/rendering/basalt/verification.ko.md)

**첫 번째로 제안하는 작업은 재질 하나를 바꿀 때 영향을 받는 패스를 CLI에서 보여 주는 것이다.** D22에서 돌의 법선을 바꾸면 발밑 돌, 경사면과 해안 절벽까지 세 프로그램이 같은 지도를 읽는다. 한 곳이라도 빠지면 가까운 돌만 보고는 결함을 알아채기 어렵다. 이번에 넣은 가이드는 이 관계를 사람이 읽을 수 있게 설명한다. 다음 단계에서는 실제 렌더 선언으로부터 이 관계를 뽑고 변경 후에도 맞는지 검사한다.

## 제작자가 찾은 것과 추가로 확인해야 했던 것

[기존 평가](wilderness-evaluation.ko.md)에서 새 에이전트는 영어로 `large scale instancing`과 `vegetation placement`를 찾아 D21의 배치 조건, 거리별 표현과 시험 범위를 파악했다. [D22 제작 기록](../../../examples/rendering/basalt/verification.ko.md#스킬과-cli를-이용한-제작-평가)에 따르면 결정적 배치, 시점별 선별과 바람 변형을 분리하는 데 성공했다. 셰이더 묶음이 실제로 읽고 쓰는 값은 소스에서 찾아야 했고, 이삭과 절벽의 결함은 화면을 보고 판단해야 했다. 이후의 전송 개선, 해안 반사, 에디터와 갤러리 연결 및 최종 계측은 협업 결과다.

아래 표에서 **제작**은 당시 작업 기록, **재현**은 이번에 다시 조사한 문제다. 제작자에게 후속 분석까지 귀속하지 않는다.

| 출처 | 막힌 지점 | 이번에 반영한 내용 | 현재 확인할 수 없는 것 |
| --- | --- | --- | --- |
| 제작 | 공유 셰이더의 함수 이름만으로 텍스처, 샘플러와 출력 순서를 알기 어렵다. | `shader pass bindings`에서 생산자·수명·소비자 표와 두 프레임 실행 예제를 연다. | 임의의 장면에서 누락된 소비자 자동 진단 |
| 제작 | 시야를 조금 돌려도 셀 순서가 바뀌면 전송량이 크게 늘어난다. | `stable instance slots`에서 슬롯 보존, 길이 변화, 세대와 제출 성공을 다룬다. | 다른 장면의 CPU 비용까지 고려한 최적 병합 간격 |
| 제작 | 가까운 이삭이 빗살처럼 반복되고 절벽에 세로 줄과 면 경계가 보였다. | `plume coverage`와 `shoreline reflection`에서 근접·전환·역광·해안 시점과 확인할 재료를 연결한다. | 자동으로 자연스러움을 판정하거나 움직이는 그림자를 생성하는 기능 |
| 제작 | 자동 카메라를 움직이며 느낀 끊김과 고정 시점의 평균 FPS를 대조하기 어렵다. | `moving camera profiling`에서 제출 간격과 GPU 타임스탬프, 이동과 원복을 분리한다. | 다른 장치의 장시간 성능이나 실제 화면 표시 간격 |
| 재현 | `find example basalt`에 결과가 없었고, 공개 타입의 일부 멤버가 소유 모듈 경로로 조회되지 않았다. | D22를 카탈로그에 등록했다. [색인 추출](../../../packages/capability/src/extract.ts)에서 다른 패키지의 시그니처를 통해 먼저 본 타입에도 공개 경로와 별칭을 수집한다. | 정적 호출만으로 어떤 조건 분기가 실행됐는지 판단하는 기능 |

## 지금 재사용할 수 있는 방법

### 월드와 그리기 순서를 분리한다

[배치](../../../examples/rendering/basalt/island.ts)에서 지형 높이, 흙과 암석의 노출, 길과 햇빛 차폐를 함께 표본화한다. 바위와 풀을 같은 좌표계에 놓고 변형은 월드 위치와 개체별 시드에서 얻는다. [선별](../../../examples/rendering/basalt/geometry.ts)은 뷰의 후보를 좁히고, [슬롯 배치](../../../examples/rendering/basalt/residency.ts)는 남은 개체의 위치를 유지한다. 바람은 셰이더에서 뿌리 위쪽만 움직인다.

예를 들어 네 슬롯 `[A,B,C,D]`에서 A만 나가고 E가 들어오면 `[E,B,C,D]`를 쓸 수 있다. 적용 전에 세 조건을 확인한다.

1. 같은 식별자가 여전히 같은 원본 레코드를 가리키는가. 원본 재정렬이나 속성 변경을 어떻게 감지하는가.
2. 순서를 바꿔도 결과가 같은가. 알파 블렌딩처럼 정렬이 필요한 표면은 순서 제약을 먼저 보존한다.
3. GPU에 있다고 가정한 자료가 아직 유효한가. 버퍼 세대 변경과 실패한 제출, 지연 전송 중의 재진입을 구분한다. `afterSubmit`은 프레임 채택을 알리고 `later`는 대기 중인 전송의 마지막 쓰기를 알린다.

[회귀 시험](../../../examples/rendering/basalt/residency.test.ts)은 동일한 개체 집합과 중복 개수, 변경 범위로 복원한 버퍼를 대조한다. 같은 원점 회전에서 셀 순서로 다시 담으면 2,122,368바이트, 슬롯을 유지하면 89,600바이트였다. 두 방식의 FPS 차이는 측정하지 않았다. 슬롯 표와 복사본이 차지하는 메모리, 선별 시간과 쓰기 횟수를 함께 비교해야 공용화 여부를 결정할 수 있다.

### 한 채널을 바꿀 때 마지막 소비자까지 따라간다

[장면](../../../examples/rendering/basalt/scene.ts)의 `mapIsland`가 텍스처를 쓰고 `visibleCells`는 인스턴스만 갱신한다. `grainMap`의 소비자는 `slope`, `offshore`와 `stones`다. `silk`에서 이삭 경계를 수정하면 [마지막 필터](../../../examples/rendering/basalt/light.ts)가 읽는 `radiance.a`도 확인한다. [해안 지도](../../../examples/rendering/basalt/shore.ts)의 G는 물가까지의 거리, B는 고정된 태양 방향의 차폐를 나타낸다. 태양이 움직이는 장면에 이 지도를 그대로 가져가면 반사광이 이전 방향에 남는다.

따라서 제작자는 자원마다 단위, 갱신을 유발하는 입력, 처음 쓰는 패스, 이어 쓰는 패스, 최종 소비자와 실패 시 동작을 적는다. 지금은 [가이드의 실행 예제](../../guides/rendering/basalt.ko.md)처럼 `module`에 `reads`와 `samplers`를 모아 `program.uses`로 조합할 수 있다. 기존 D22는 공유 WGSL을 조합하고 패스마다 읽기를 직접 선언한다.

### 관측의 범위를 먼저 고른다

| 질문 | 현재 근거 | 해석할 때 주의할 점 |
| --- | --- | --- |
| 이 함수를 호출하는 예제가 있는가 | `find example --api`, `calls`의 파일·행·열과 분기 조건 | `candidate`는 정적 분석의 후보이며 호출 횟수를 뜻하지 않는다. |
| 바람과 시선이 바뀌면 얼마나 쓰는가 | [기록 어댑터](../../../examples/rendering/basalt/checks.ts), 두 프로필의 `checks[].observed.facts` | `Roots` 버퍼만 합산한다. 선로딩을 생략한 기록 장치는 셰이더를 실행하지 않는다. |
| 고개를 지날 때 화면이 끊기는가 | [실기 간격](../../../examples/rendering/basalt/measurements/webgpu-2160.json)과 [다른 API의 같은 경로](../../../examples/rendering/basalt/measurements/webgl2-2160.json) | 평균, P95, 최대와 카메라 구간을 함께 쓴다. 고정 시점의 GPU 평균을 이동 시점에 붙이지 않는다. |
| 조작이 실제 화면에 반영되고 돌아오는가 | [에디터에서 바꾼 두 화면](../../../examples/rendering/basalt/measurements/editor.json)과 [조작 코드](../../../examples/rendering/basalt/verify.mjs) | 대상 검사기 안쪽의 펼침 요소를 선택한다. 시각과 카메라를 고정하고 변경 픽셀과 원복 오차를 모두 검사한다. |

## 후속 제안과 인수 기준

아래 기능은 아직 제공하지 않는다. 공개 API 이름이나 새 명령은 02 설계에서 결정한다. 기존의 선언, 타입, 색인과 검사 보고서를 먼저 확장하고 별도 셰이더 언어나 두 번째 스킬을 만들지 않는다.

### P0 · 자원에서 영향을 받는 패스까지 조회

- **입력**으로 렌더 문서, 선택한 구현과 컴파일 계획을 사용한다. `reads`, `writes`, `as`, 샘플러, 정점 위치와 보폭, `stages`, `cycle`, `program.uses`를 읽는다. 호스트 연산 키와 셰이더 모듈 ID를 구분한다.
- **합성**은 모듈 의존성을 펼치고 자원별 읽기·쓰기와 단계 순서를 결합한 뒤 패스 또는 자원별로 투영한다. 이 결과를 다시 필터링할 수 있게 한다. 단위와 채널 의미는 기계적으로 추정하지 않고 저자가 선언한 설명에 연결한다.
- **실행**은 발행 단계에서 허용된 검사 어댑터가 만든 자료를 색인에 넣는다. 조회기는 저장된 값만 읽는다. 원본이 동적으로 조립돼 추적할 수 없는 연결은 미확인으로 남긴다. 정적 선언, 컴파일된 계획, 실제 제출에 서로 다른 근거를 붙인다.
- **인수**는 `grainMap`의 세 소비자, `shoreMap`의 최초 쓰기와 `atmosphere` 읽기, `radiance`의 순서를 대조한다. 한 소비자의 선언을 뺀 변형에서 누락된 자원과 패스를 지목해야 한다. WGSL 문자열만으로 판정할 수 없으면 원인을 표시하고 컴파일 또는 실기 검사로 연결한다.

### P1 · 부분 전송과 화면 원복을 다른 장면에서도 비교

- **부분 전송**은 고정 식별자와 레코드 폭, 가시 집합, 이전 배치, 세대와 순서 제약을 받아 다음 배치와 쓰기 구간을 구한다. 뷰별 상태와 업로드는 호스트에 둔다. 중복·빈 집합·축소·꼬리 이동·세대 소실·실패 후 재시도·지연 쓰기를 시험한다. D22와 다른 자산군에서 같은 계약이 확인될 때만 공용 함수로 분리한다.
- **계측**은 시드, 경로와 시간, 바람과 재질 입력, 출력과 내부 해상도, 기기·브라우저·API, 소스 버전과 원자료 식별자를 함께 기록한다. 누락된 GPU 표본은 미측정으로 표시한다. 프로필이 다르거나 입력이 바뀐 결과를 같은 조건의 개선으로 제시하지 않는다.
- **인수**는 두 번째 장면에서 순서를 제외한 개체 집합과 실제 복원 버퍼가 일치하고, 높이 변경과 원복이 두 시점에서 모두 화면에 나타나는 것이다. 자동 검사 뒤 근경 리본, 중경 밝기 경계, 절벽 실루엣과 역광을 움직이는 화면으로도 검토한다.

### P2 · 다른 제작자가 같은 판단을 할 수 있는지 검증

새 대화에서 예제 ID와 정답 검색어를 주지 않는다. 고정 월드에서 바람만 바꾼 뒤 카메라를 돌리고 새 재료를 더하는 과제를 준다. 제작자가 찾은 영어 검색어와 최초 실패 지점, 추가로 연 파일, 소요한 조회 횟수를 남긴다. 예제의 숫자를 암기했는지보다 다른 자산에서 같은 입력과 실패 조건을 설계할 수 있는지 평가한다.

| 단계 | 피처 전체의 완료 조건 |
| --- | --- |
| 01 Ultra | D21과 D22에서 선언·캐시·검사 경로를 추적하고 누락된 읽기, 지연 쓰기와 실기 근거 혼동을 각각 재현한다. |
| 02 Max | 계획에서 추출할 정보와 저자 주석, 공개 경로, 예전 색인의 처리, 비용과 실패 시 동작을 정한다. |
| 03 Ultra | P0~P2를 함께 구현하고 각 단계의 정상 입력과 거부할 입력를 검사한다. 다른 자산군에서 슬롯 공용화 조건이 맞지 않으면 예제 정책으로 유지하고 근거를 남긴다. |
| 04 Persistent | 같은 입력으로 기존 근거와 대조한다. 다섯 검색어의 상위 3개 적중, 누락 진단, 집합과 복원 버퍼 일치, 두 화면 원복과 실기 구분을 모두 확인하면 완료한다. 개선안 3회 또는 2시간 중 먼저 도달한 한도에 미달 항목이 있으면 실패 입력과 함께 미완료로 남긴다. |
| 05 Ultra | 제작 이력이 없는 평가자가 보류한 장면과 이전 형식 색인으로 독립 재현한다. 결과를 코드·기록 장치·실기·미확인의 네 범위로 보고한다. |

## 이번 변경의 검증 기록

### 별도 에이전트 조회 시험

제작 대화를 물려받지 않은 에이전트 한 명에게 화산섬에서 세 가지 입력의 비용, 수면 연결, 업로드 실패·지연, 4K 이동 근거를 찾도록 했다. 예제 ID와 검색어는 알려 주지 않았다. 코드 수정과 빌드, 실기 실행 없이 기존 스킬과 검사 결과가 연결된 CLI에서 시작했다.

- 첫 검색어 `stable instance slots`와 `shader pass bindings` 모두 목표 절이 1위였다. 세 입력의 쓰기 수와 바이트, 수면 생산자와 소비자, 제출 채택과 지연 완료, 실기 표본의 한계를 찾아냈다.
- 이름만 지정하면 기본 변형이 열려 나머지 두 이름을 따로 확인했다. 이동의 시작·끝 시각과 최대 간격도 원자료를 추가로 읽었다. 이 피드백으로 `find example basalt --json`의 `variants`를 먼저 살피는 순서와 두 API의 이동 구간·최대 간격을 추가했다.
- 최종 색인에서 다섯 영어 검색어가 각각 목표 절을 첫 번째로 반환했다. D21의 `vegetation placement`와 `incremental upload`도 첫 결과를 유지했다. 이 시험은 한 명의 조회 시험이다. 새 장면의 독립 제작 시간이나 성공률은 평가하지 않았다.

### 자동 검사와 재현

저장소 루트, Node 24.18.0 기준이다. `npm run build:core`만 실행하면 관측이 들어 있지 않다. 다음 순서로 실행해 검사 결과까지 연결한다.

```sh
npm run build:core
node --import tsx scripts/check-api-examples.mjs --output artifacts/example-checks/checks.json
node --import tsx packages/capability/src/main.ts --checks artifacts/example-checks/checks.json --output dist/core/api.json
node --import tsx packages/cli/src/main.ts find example basalt --json
node --import tsx packages/cli/src/main.ts describe example basalt-reach@default,basalt-reach@turn,basalt-reach@crossing --json --read-only
```

| 검사 | 결과 |
| --- | --- |
| 공개 타입 경로 | 기존 색인 대비 경로 121개 추가, 기존 경로 소실 0개. [교차 패키지 재현](../../../packages/capability/tests/type-routes.test.ts)과 실제 `HostContext` 메서드 4개를 확인했다. |
| 예제 실행과 조회 | 전체 39건 `matched`. 컴파일 10건, 의도한 거부 6건, 재생 2건, 제출 21건을 포함한다. |
| D22 두 프레임 제출 | WGSL과 GLSL 각 세 변형의 두 번째 뿌리 쓰기는 고정 0회·0바이트, 회전 14회·89,600바이트, 횡단 18회·901,856바이트였다. [입력과 결과 대조](../../../tests/api-example-basalt.test.ts) |
| 스킬과 CLI | 아래 묶음 61건과 별도 카탈로그 5건 통과. [문서의 실행 코드](../../../tests/api-guide-basalt.test.ts)를 그대로 실행하고 출력을 누락한 반례도 거부되는지 확인했다. |
| 그래픽 회귀와 실기 자료 | 그래픽 회귀 163건 통과. 기존 FHD·4K의 두 API와 에디터 원복 결과는 [저장한 JSON에서 검산](../../../tests/everlight-skill-basalt.test.mjs)했다. 이번 문서 작업에서 새 GPU 측정은 하지 않았다. |

```sh
EVERLIGHT_API_INDEX="$PWD/dist/core/api.json" \
EVERLIGHT_CHECKED_INDEX="$PWD/dist/core/api.json" \
EVERLIGHT_CHECKS="$PWD/artifacts/example-checks/checks.json" \
node --import tsx --test --test-concurrency=2 tests/everlight-skill*.test.* tests/api-example-*.test.ts tests/api-guide-basalt.test.ts packages/cli/tests/example.test.ts packages/capability/tests/{evidence,api,type-routes,extract,query}.test.ts
node --import tsx --test packages/capability/tests/catalog.test.ts
node_modules/.bin/tsc -p packages/capability/tsconfig.json --noEmit
node_modules/.bin/tsc -p examples/rendering/tsconfig.json --noEmit
npm run test:graphics
```

별도의 실기 재측정은 [D22 재현 절차](../../../examples/rendering/basalt/verification.ko.md#재현)를 따른다. 가까운 이삭의 리본 윤곽, 약 30m 밖의 군락 표현, 태양 방향 고정과 개별 이삭의 움직이는 그림자 부재는 현재 장면에 남아 있다.
