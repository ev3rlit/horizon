# 03 · 월드와 승인 시험, 04 측정 도구 인계

[진척표](progress.ko.md) · [월드와 승인 계약](contract-world.ko.md) · [인수와 측정 기준](contract-validation.ko.md) · [고정 예산](fixtures/02/budget.json)

**03에서 시험한 범위는 엔진과 판독 도구다.** 04 기준판과 변경안은 측정하지 않았다. 아래 계측 시험의 입력은 고의로 결함을 넣을 수 있게 만든 관측 기록이다. 여기서 나온 시간과 바이트로 성능을 판정하지 않는다.

## 이 작업에서 실행한 명령

워크트리 루트에서 Node.js 24.18.0을 사용했다. 아래 중괄호는 zsh 또는 bash가 확장한다. 통합판의 측정 도구까지 [시네마틱 시험 묶음](evidence/03-integrated/cinematic.txt)에 포함했다.

```sh
node --import tsx --test tests/cinematic/{observe,director,host,measure}*.test.ts
node_modules/.bin/tsc -p tsconfig.core.json --noEmit
node_modules/.bin/tsc -p tests/cinematic
```

| 검사 | 비교 자료와 결과 | 검증 경계 |
| --- | --- | --- |
| [호스트](../../../tests/cinematic/host.test.ts) | 60 Hz 월드에서 관측자 0·1·4명으로 7,800틱을 각각 실행했다. 매 틱 게임 상태, 보상, 명령 수와 수신·확정 순번이 같았다. 매 600틱 실제 월드 스냅숏을 저장하고 다시 읽은 13개 지문이 같았다. 비공개 x를 −200과 +200으로 바꿔도 관전자 선택·점수·확대·페이지·사유가 같았다. | 별도 [시험 게임](../../../tests/cinematic/host-fixture.ts)과 실제 엔진의 수동 호스트·관전 패킷이다. 편집 독자는 공개값을 읽는다. 전 구간 영상이나 외부 전송 지연을 재현하지 않는다. |
| [재접속](../../../tests/cinematic/host.test.ts) | 2표로 승인하고 1번 요청의 응답과 확정 조회 응답을 버렸다. 연결 세대 2에서 원 요청을 복구했다. 늦은 참가자는 공개된 작동만 읽었다. 두 명령으로 전송 이력을 밀어낸 뒤 방을 닫고 저장에서 다시 열어 작동·보상 각 1건을 확인했다. 게임 측 확인 근거가 없으면 `cine.uncertain`으로 멈췄다. | 같은 프로세스에서 실제 durable 호스트와 `memoryStore`를 열고 닫았다. OS 프로세스 재시작, 물리 디스크 손상, 원격 네트워크는 이 시험에 포함하지 않았다. |
| [관측](../../../tests/cinematic/observe.test.ts) · [할당과 완료](../../../tests/cinematic/observe-fence.test.ts) | 분기 재생과 폐기, 외부 처리기 거절, 음수 셀, 선행 수요와 컷, 읽기 전용 구역 선택과 두 쓰기 세션의 저장 충돌을 확인했다. 128 B 예산에서 144 B는 16 B 부족으로 보류했다. 1 B 전송 예산에서 쓰기 0건, 48 B 읽기 완료 뒤 96 B 예약을 확인했다. | 실제 렌더링 호스트의 저장소와 업로드 큐, 기록 장치의 제출 및 버퍼 재판독을 사용했다. 실기 완료·메모리·픽셀 피복은 별도 G 판정이 필요하다. |
| [에셋](../../../tests/cinematic/observe-assets.test.ts) · [감독](../../../tests/cinematic/director.test.ts) | 선택한 glTF 장면에 필요한 파일만 열었다. 재질의 직접 영향 [240,288)에서 이력이 초기화되는 360 직전까지의 120장만 바꾼 파일이 2,880장 전체 재계산과 같았다. 초기화 증명이 없으면 끝까지 넓혔다. 6틱 우위와 45틱 최소 유지, 25% 선형 혼합, 청취자 한 명의 큐 중복 차단, 81·82·83번 인계를 검증했다. | 임시 파일 속 세 값은 재질·반사·그림자의 독립 계산 기준이다. 장치 영상 대조는 별도다. glTF 확장 자료는 거절한다. 청취자 시험은 메모리 PCM이며 실제 스피커 출력은 측정하지 않았다. |
| [계측 판독](../../../tests/cinematic/measure.test.ts) | 시간 구간 합집합, 누락·중복·장치 세대 불일치·역행·벽시계 초과·지연, 반구간당 무효 72건 허용과 73건 거절, 40개 판의 순서·중앙값·최대치·채택식을 검사했다. 수집 CLI가 같은 경로 덮어쓰기를 거부했고 SHA-256이 일치했다. 두 판독 CLI에서 1개 실행만 있는 입력은 종료값 1이었다. | 도구의 양성·음성 시험이다. 합성기 추적·실기 타이머를 얻었다는 근거로 쓰지 않는다. |

## 04 수집 입력

[수집 함수](../../../scripts/cinematic/measure.ts)는 브라우저에서 `collector(meta)`를 만든 뒤 `tick(event)`로 한 행씩 받는다. `rows()`와 `jsonl()`은 실행별 원자료를 돌려준다. [수집 명령](../../../scripts/cinematic/collect.ts)은 이미 관측한 한 실행의 JSONL을 표준 입력에서 받아 헤더를 붙이고 새 파일에 기록한다. 두 방법 모두 관측원에서 얻은 시각을 보존한다.

먼저 [고정 조건](contract-validation.ko.md)에 따라 같은 배포본, 원본, 60 Hz 입력과 품질, 기준 장치, 전원과 표시 상태를 확인한다. 실행별로 새 브라우저 프로필·세션·장치와 빈 앱 캐시를 사용한다. **수집 명령은 브라우저를 구동하거나 합성기 추적을 생성하지 않는다.** 렌더링 계측, 브라우저 추적, 출력 파일 재개방, 할당 원장의 시계를 대응시킨 뒤 행을 공급해야 한다. 대응 자료를 얻지 못한 실행은 결측이다.

한 실행의 `meta.json` 형식이다. `build`에는 통합본·잠금 파일·셰이더·계측 도구 등 빌드 명세의 지문을, `source`에는 원본·에셋·입력·참조 출력·품질 설정 명세의 지문을 넣는다. 아래 두 자리표시자는 실제 지문으로 바꾼다. 실행 ID를 생략하면 수집기가 발급한다.

```json
{"run":"base-01-webgpu-play","api":"webgpu","path":"play","rep":1,"seed":71,"deviceGeneration":1,"build":"$buildDigest","source":"$sourceDigest"}
```

`events.jsonl`은 한 행에 한 JSON 객체다. 공통 필드는 `phase, seq, frame, view, stamp`다. `seq`는 경로 내 0부터 세는 요청 순번이고 `frame`은 원본 프레임이다. `stamp`는 실행 안에서 공통 원점으로 변환한 단조 시각이며 단위는 ms다. 실행 전체에 관한 행도 이 필드를 포함한다. `proof`는 보관한 추적이나 파일 판독 원본에서 해당 기록을 찾는 고유 키다. 동일 파일 내용이라도 프레임별 근거 키를 남긴다.

| phase | 추가 필드와 출처 |
| --- | --- |
| `start` | 찬 시작 요청 시각. `device, scene, take, fps, size`와 두 뷰의 `guestSize`는 실제 조건을 적어 예산 파일과 대조한다. `fresh, hardware, foreground`는 직접 확인한 불리언 값, `scale`은 내부 배율이다. |
| `cold, warm` | 출력 외 세 경로의 첫 정확한 화면에 `proof`, 예열 종료에 `frames: 120`을 넣는다. 자원을 유지하되 시계·사건·뷰 이력은 재설정한다. |
| `request, cpu, submit` | 재생과 탐색의 요청을 한 건씩 기록한다. 재생에서는 `cpu.intervals`에 주 스레드·작업 스레드 실행 구간 쌍을 전부 넣는다. `submit.submission`은 해당 요청의 기기 제출 번호다. 두 뷰는 한 그룹으로 제출한다. |
| `complete, gpu` | 각 행에 원래 `submission`과 장치 세대를 넣는다. 기기 완료와 질의 회수 시각을 따로 적는다. `gpu`에는 `disjoint`와 ms로 환산한 `intervals`를 넣는다. WebGPU는 같은 제출의 패스별 쌍, WebGL 2는 경과 질의 한 쌍이다. |
| `display` | 합성기 표시의 `proof, submission, exact`를 `view`별로 적는다. 재생은 `main`, 두 뷰는 `main`과 `guest`가 모두 필요하다. 탐색은 새 반응과 정확한 화면을 구분하고 정확한 표시 뒤에 다음 요청을 보낸다. 제출·큐 완료·애니메이션 콜백을 표시로 간주하지 않는다. |
| `input, inputDisplay` | 두 재생 경로의 조작권 복귀 직후 첫 시선 입력 수신과 화면 반영이다. 후자에는 표시 `proof`를 붙인다. |
| `verify` | 출력 [2568,2616)의 48장 각각을 재개방한 뒤 `samples: 4`와 파일 대조 `proof`를 적는다. 필수 부속 자료 검사까지 `end`에 포함한다. |
| `alloc, free` | 같은 물리 할당에는 같은 `id`를 쓰고 할당에 `bytes`를 기록한다. 별도 사본·임시본·예약·회수 대기도 센다. |
| `read, upload, readback, write` | 매번 실제 `bytes`를 기록한다. 재시도·취소분을 포함한다. 출력은 장치 판독과 결과 쓰기를 별도로 남긴다. |
| `end, note` | 마지막 행에 `completeBytes, quality`와 검증 보고서 `proof`를 넣는다. 시간 동기, 대기, 대체 사유 같은 추가 원자료는 `note`로 남긴다. |

## 04 실행과 판정

한 실행의 수집 예다. 작업 디렉터리는 루트다. 기존 결과 파일은 덮어쓰지 않는다. 각 실행의 입력·출력 경로를 바꾸어 01~40번 순으로 기록한다.

```sh
node --import tsx scripts/cinematic/collect.ts meta.json 01.jsonl < events.jsonl
node --import tsx scripts/cinematic/verify-measure.ts {01..40}.jsonl > report.json
node --import tsx scripts/cinematic/verify-measure.ts --series series.json > decision.json
```

[판독기](../../../scripts/cinematic/verify-measure.ts)는 정적 타입을 제외하면 수집기를 불러오지 않는다. 예산 파일로 1~5회, 매회 `webgpu → webgl2`, 각 API에서 `play → pair → seek → capture` 순서를 구성한다. 재생 2,880장, 100회 탐색의 순서와 범위, 출력 48장을 재구성한다. 보고서에서 `hashes`는 파일별 SHA-256, `runs[].invalid`는 GPU 무효 순번과 이유, `errors`는 결측과 대응 오류, `misses`는 절대 상한 초과다. 두 경우 모두 종료값 1이다. 실행마다 유효 시간의 최근접 순위 p95를 구하고 API·경로별 다섯 값의 범위와 중앙값을 남긴다. 바이트는 최댓값으로 판정한다.

`series.json`의 `baseline`은 `{files,seconds}`이고 `trials`는 시간순 후보 배열이다. `files`는 명세 파일 기준 상대 경로 배열이다. 실행 순서대로 이어 붙인 JSONL 하나도 가능하다. 각 후보에는 `files, seconds, targets, hypothesis`를 넣는다. 중단되어 파일이 없는 시도도 `files`만 생략해 포함한다. `seconds`는 각 구간에 실제로 쓴 초이며 준비·검사·기록·이전 소진분이 한 번씩 들어가야 한다. `targets`에 `webgpu.seek.exactMs`처럼 미달 지표를 모두 적고 변경 전 가설을 남긴다. 기준이 통과하면 `trials`는 빈 배열이다.

판정은 `baseline`, `candidate`, `incomplete` 중 하나다. 두 판의 GPU 유효 순번이 다르면 비교를 보류한다. 한도는 누적 7,200초 또는 변경안 3개다. 재생만 한 판에 최소 2,400초가 필요하다. 나머지 검사와 기록까지 마칠 시간이 없으면 다음 후보를 시작하지 않는다. 판독기는 보고된 시간과 실행별 경과의 하한을 확인한다. 가설을 적은 실제 시점, 합성기 원본의 진위, 장치 전원 상태, 픽셀·동기·파일 품질과 할당 누락 여부는 보관한 원자료로 따로 감사해야 한다. 05는 이 집계 결과를 가져오지 않고 원자료에서 다시 계산한다.

## 03 입력과 도구 지문

아래 명령으로 이 작업에서 확인한 SHA-256을 재계산할 수 있다. 이후 도구를 수정하면 해당 판의 지문을 다시 남긴다.

```sh
shasum -a 256 docs/features/cinematic-engine/fixtures/02/{budget,cases,scene}.json \
  scripts/cinematic/{measure,collect,verify-measure}.ts
```

| 파일 | SHA-256 |
| --- | --- |
| budget.json | `2b6b78af6c48943215840f10bb3e992bbc32a99b0bce365475ef772933075179` |
| cases.json | `1db3322ce5b0d913b086081aa6c3576dedc4b1294633149f6b61f3931e386d1d` |
| scene.json | `2eaca9c2e40f0e9aeaf946ba3dedba74989efe13776a5df4b5be9164b90b0c3d` |
| measure.ts | `abcc19b0badaf852ee4ae66588c720cc7c4b659cce0639e60dfe95233b67cf0c` |
| collect.ts | `515fe460f19edc43f6adad0deba71a20a1da2bd15c82782058a5cc176ad56f1b` |
| verify-measure.ts | `f4bc048b8e1d05c2ea72f6f89b1f72997bcfd45ffc527c2ddbe53ab71f8e0495` |
