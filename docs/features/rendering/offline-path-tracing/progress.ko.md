# Everlight Unified Path Tracing 진행 기록

[제안서](../offline-path-tracing.ko.md) · [단계별 계획](development.ko.md) · [모드별 프롬프트](prompt.ko.md) · [01 전체 분석](analysis.ko.md) · [02 통합 설계](contract.ko.md)

<a id="live"></a>
## 2026-12-30 · 04 Persistent · 두 장면의 실시간 30 fps

[측정표와 조건](measurements.ko.md#native-live) · [04 사용량](evidence/04/usage.json) · [사전 조건](fixtures/02/native.json) · [판정 코드](../../../../packages/rendering/tools/offline/native-live-score.mjs)

기준 A는 이 워크트리의 03 통합본이다. Git의 `6d19d42f`만으로 복원할 수 없다. [03 소스 지문](evidence/03-native/sources.sha256)과 이번 후보별 차이를 함께 쓴다. 04를 재개하면서 [이전 54분과 CPU·래스터 결과](evidence/04/live/previous.json)를 보존했다. 이번 측정은 전 픽셀에서 매 시각 새 경로를 발사한다. 샘플러·재질 그래프·카메라·공간 및 시간축 복원 정책은 동일하다.

**비교 빌드와 최신 빌드** · B2 측정 중 같은 워크트리의 경로 추적 외 코드가 바뀌어 재빌드 지문이 달라졌다. 기존 산출물을 보존하고 [측정 의존성 다섯 개](evidence/04/live/dependencies.json)만 빌드 시점에 고정했다. 이 입력으로 기준 A와 B1·B2의 실시간·독립 회수 번들 여섯 개가 기존 바이트와 일치하는지 먼저 확인했다. 이후 후보의 짝비교에는 명령 끝에 `--pin="$p/evidence/04/live/dependencies.json"`을 붙인다. 이 선택은 측정 도구에서만 가능하다. 기본 실행과 최신 호스트 검증은 현재 소스를 그대로 사용한다.

### 04 종료 판정 · 미완료

- **마지막 정상 판은 B6**이다. 장면·재질·렌즈·프레임 시각을 선언하는 코드는 바꾸지 않았다. [배치 트리 분할](../../../../packages/rendering/src/tracing/packing/placement-tree.ts)에 배치별 비용을 고려하는 `weighted-sah`를 기본값으로 추가했다. [공통 순회 함수](../../../../packages/rendering/src/tracing/kernel/geometry.ts)는 두 수준의 트리에서 가까운 상자와 실제로 검사할 리프를 먼저 찾는다. WebGL 2의 업로드와 셰이더는 같은 [텍스처 배치 규칙](../../../../packages/rendering/src/tracing/kernel/index.ts)을 쓴다. 기존 `tracing.session`과 `tracing.prepare`, `tracing.present` 호출을 유지한다.
- **후보 6개 중 4개를 채택했다.** B1·B2·B3·B6을 적용했다. B4는 반복 범위와 성능이 겹쳤고 B5는 채널 314개와 연속 화면 6개의 지문이 바뀌어 제외했다. [비교 원자료](evidence/04/live/)는 A 포함 280회·55,172구간이다. 준비 회차를 포함한 값이다. 총 70조건 중 본측정 3회 모두 288장을 표시한 조건은 29개다. 별도 정책 실험은 84회·1,344구간이다. [사용량 검산](evidence/04/live/account.mjs)에서 작업 중첩, 90초 한도, 채택판의 광선 수와 지문, 후보 이력과 실제 경과 시간을 검사한다.
- **[이동 장면 측정](measurements.ko.md#measured-b6)** · WebGPU는 구조물 1.55 fps(공통 111장), 사막 8.94 fps(288장), WebGL 2는 1.38 fps(100장)와 7.15 fps(288장)다. 고정·이동 모두 첫 화면과 자원 상한을 지켰다. A와 겹치는 시각의 제출~표시 및 표시 간격 p95도 20% 이상 줄었다. 33.33 ms를 충족한 조건은 0개다. 짧은 구간도 각 본측정에서 15회 이상 초과했다.
- **현재 소스 재검증** · [독립 회수 및 호스트 검산](evidence/04/live/hosts.mjs)에서 측정용 의존성을 고정하지 않았다. 79,901,600픽셀에 대한 채널 지문 390개와 이력을 쓴 캔버스 6개가 A와 일치했다. 독립 실행본·에디터에서 두 API의 두 장면과 WebGPU 독립 실행본의 근접 구도까지 9회 검사했다. 복원·원본·다시 표시·필터 전환·원복 PNG 지문 45개가 03과 일치했다. 이동 27회에서 새 촬영 키와 이력, 픽셀마다 1개인 새 경로를 확인했다. [14개 프로그램 복원](evidence/04/live/sources.mjs)도 통과했다. [현재 빌드](evidence/04/live/current.json.gz)의 추가 WebGPU 이동 실험 8회·1,596구간에서 구조물 1.56 fps, 사막 8.94 fps였다. 비교 빌드와 동일한 종료 시각의 캔버스 8개가 모두 일치했다. 두 API의 9개 호스트 검사에서는 검산용 `getImageData`를 여러 번 호출해 Chrome의 반복 읽기 경고가 발생했다. 최신 8회 처리량 시험에는 경고가 없었다.
- **회귀와 빌드** · 코어 빌드, 렌더링·렌더링 예제 전체·공간 스캔·에디터 타입 검사, 독립 실행본·에디터 Vite 빌드가 통과했다. Vite는 큰 청크 경고를 남겼다. 렌더링·공간 스캔·Metal 호스트 시험 1,062개, 기준기 21개, 04 검산 13개, 별도 실기 광선 시험 2개, 에디터가 불러오는 촬영 모듈 관련 시험 4개가 통과했다. 실기 시험은 WebGPU·WebGL 2 각각 1920×1080 전 픽셀에서 가림, 클립 범위, 미러와 회전, 동거리 원본 순번을 대조했다.
- **통합 중 확인한 문제** · 에디터가 같은 이름의 Node 촬영 명령을 로드해 브라우저 빌드가 막혀 [브라우저용 모듈 경로](../../../../packages/editor/src/live/canvas.ts)에 `film.ts`를 명시했다. 첫 회귀에서 물가 시험 2개는 소스와 빌드본의 오류 객체가 달라 실패했다. [예제 타입 설정](../../../../examples/rendering/tsconfig.json)에서 `geometry`·`result` 및 해당 연산을 함께 사용하는 `field`·`operation`·`worlds`와 `tracing`을 루트와 같은 소스로 연결했다. 실패한 두 시험과 전체 묶음을 다시 실행했다.
- **중단 및 인계** · [누적 사용량과 잔여 시간](evidence/04/usage.json)에 기존 54분과 재개 이후 대기·실행·검증·기록을 합산했다. 후보 잔여량은 0개다. [중단 조건](development.ko.md#measure)에 따라 남은 시간으로 새 후보를 시작하지 않는다. 첫 재현 대상은 구조물 184번의 광량 계산과 두 장면의 이동 구간이다. 장치 대기와 광량 계산을 분리하고, 광선 수·배치 검사·삼각형 검사와 채널 일치를 재확인한다. 256 SPP 제작 비용의 동일 조건 비교, 두 편 전체 제작, 모든 시각의 품질·편향·잔상 검증과 A~O·R0~R7의 나머지 항목, 첫 관객 H 및 05 독립 검증은 미완료다.

### 장면별 검토 범위

[에디터 진입점](../../../../packages/editor/src/main.tsx)에서 `?sample=spatial-scan&quality=path&renderer=live&still=1&api=webgpu&view=1`로 구조물을 연다. 사막은 `view=2&look=amber`, 다른 장치는 `api=webgl2`다. [두 호스트의 조작 순서](../../../../packages/rendering/tools/offline/native-screen.mjs)는 7.68초에서 원본 → 복원 → 1대1 윤곽 안정화 변경 → 원복 → 재생이다.

| 판정 항목 | 04에서 확인한 범위 |
| --- | --- |
| 관객 경험 · 미실행 | 스캔 방향과 발신점을 설명 없이 알아보는지에 관한 첫 관객 자료는 수집하지 않았다. |
| 표현 품질 · 동일성 통과, 전편 미실행 | 확인한 1 SPP 복원 화면에서 구조물 고리와 수직 광선, 사막의 파면과 등고선을 유지했다. 시작 화면의 구조물 벽면에는 얼룩이 보이고 얇은 광선과 사막의 가는 등고선에는 입자처럼 끊겨 보이는 구간이 있다. 이전과 동일한 출력이며 전 구간 잔상이나 256 SPP 제작 품질은 이 검사로 판정하지 않는다. 오디오는 측정 대상에서 제외했다. |
| 엔진 기여와 재사용 · 해당 조작 통과 | 같은 [장면과 출력 정책](../../../../examples/rendering/spatial-scan/trace.worker.ts)으로 두 장면을 실행했다. 같은 필름에서 복원 설정을 바꾼 네 번은 추가 경로가 각각 0이었다. 원복 후 처음과 같은 PNG가 나왔다. 이번 측정에서 기하 편집과 등록 순서 변경은 다시 시험하지 않았다. |
| 동작과 성능 · 이력 통과, 속도 미달 | 첫 재생과 후속 이력 갱신을 두 API에서 확인했다. [시간과 복원 기록](evidence/04/live/current.json.gz)과 [장치별 비용](measurements.ko.md#measured-b6)을 분리했다. 이동·고정 모두 30 fps에 미달했다. |

### 05 독립 재현

새 세션에서 같은 장비와 드라이버를 사용한다. 아래의 첫 묶음은 새 결과만 계산한다. GPU 명령은 순서대로 한 번에 하나씩 실행한다. 중단된 시험은 원인을 먼저 검사한다. `--resume`은 기록에 실패가 없고 프로그램 지문과 입력이 같은 경우에만 완료된 작업을 건너뛴다.

```sh
set -e
p=docs/features/rendering/offline-path-tracing
b=packages/rendering/tools/offline
d=$(mktemp -d)
node "$p/fixtures/02/check-native.mjs"
node --import tsx "$b/native-live.mjs" "$d" fixed,moving
node --import tsx "$b/native-live.mjs" "$d" probe webgpu,webgl2 1,2,3 0
node --import tsx "$b/native-live.mjs" "$d" probe webgpu 1,2,3 0 visits
node --import tsx "$b/native-live.mjs" "$d" audit webgpu,webgl2 1,2,3 0
node --input-type=module -e 'import {readTrials,summarize} from "./packages/rendering/tools/offline/native-live-score.mjs"
  console.log(JSON.stringify(summarize(readTrials(process.argv[1])), null, 2))' "$d" > "$d/results.json"
```

독립 계산을 저장한 뒤 기준판과 대조한다. 첫 명령에서 수치 세 개는 fps, 제출~표시 p95 ms, 표시 간격 p95 ms 순서다. 같은 카메라·시각에 해당하는 여섯 회의 공통 구간을 비교한다. `--table`은 독립 실행 세 회의 공통 구간에서 절대값을, 기준판과 겹치는 여섯 회의 공통 구간에서 감소율을 계산한다. 288개를 모두 표시한 구간의 판정은 위에서 저장한 `results.json`의 `full`과 `thirty`를 본다.

```sh
e="$p/evidence/04/live"
node "$e/verify.mjs" --compare A "$d"
node "$e/verify.mjs" --table "$d"
node "$e/layers.mjs" --compare "$d"
```

아래 명령은 GPU를 사용하지 않는다. [소스 검증](evidence/04/live/sources.mjs)은 임시 디렉터리에서 채택한 변경만 역순으로 풀고 03 지문과 대조한다. 다음으로 각 변경을 순서대로 적용해 실제 계측과 독립 필름의 두 브라우저 번들을 빌드하고 원자료의 지문과 비교한다. 기각한 변경은 다음 빌드에서 제외한다. 예를 들어 `node "$e/sources.mjs" A "$d"`로 빈 경로에 기준판을 복원한 뒤 실행기 명령 끝에 `--archive=A`를 붙이면 현재 소스를 건드리지 않고 같은 기준판을 측정할 수 있다. 05의 나머지 독립 인수 절차는 [검증 프롬프트](prompt.ko.md#verify)를 따른다.

```sh
p=docs/features/rendering/offline-path-tracing
e="$p/evidence/04/live"
b=packages/rendering/tools/offline
node --import tsx --test "$p/evidence/04/check.test.mjs" "$e/check.test.mjs"
node "$e/verify.mjs"
node "$e/verify.mjs" --table B6
node "$e/layers.mjs"
node "$e/policies.mjs"
node "$e/policies.mjs" --tails
node "$e/hosts.mjs"
node "$e/account.mjs"
shasum -a 256 -c "$p/evidence/04/manifest.sha256"
```

**당시 번들 복원 조건** · 측정 워크트리에서 `node "$e/sources.mjs"`의 14개 번들과 `node "$e/hosts.mjs" --build`의 지문이 일치했다. 경로 추적 변경만 분리하면 [비교 입력](evidence/04/live/dependencies.json)이 참조하는 당시의 `packages/engine/src/execution/bundle.ts`가 빠지고 호스트 번들 지문도 달라진다. 이 파일 한 개만 추가해도 기준 A의 지문은 일치하지 않았다. 분리한 소스에서는 위 명령으로 저장된 기록을 검산하고, 새 실측은 새 빌드로 구분한다. 예제와 에디터의 일반 빌드에는 이 비교 입력이 필요 없다.

당시 번들 복원이 가능한 환경에서 같은 기준 빌드의 옵션 비용만 새로 관측하려면 빈 폴더에 재구성한다. 이 구간은 시각 177~192번의 진단이다. 실시간 처리량과 첫 화면은 위의 288구간 시험으로만 판정한다.

```sh
q=$(mktemp -d)
node "$e/sources.mjs" A "$q"
node --import tsx "$b/native-live.mjs" "$q" window webgpu 1,2,3 0,1,2,3 base,hybrid,direct,indirect,resolve --archive=A
node --import tsx "$b/native-live.mjs" "$q" window webgl2 1,2,3 0,1,2,3 base,resolve --archive=A
node "$e/policies.mjs" --compare "$q" A
```

현재 호스트 검증은 의존성을 고정하지 않고 위에서 `moving`의 WebGPU 두 장면(준비 1회, 본측정 3회), `probe`·`audit`를 끝낸 `$d`를 사용한다. 실제 웹 페이지에서 원본·복원·윤곽 안정화·원복을 확인하고 재생 직후 세 관측의 시각과 이력을 검사한다. `hosts.mjs --build`는 별도로 보존한 최종 검증용 프로그램 지문과 현재 소스를 대조한다. 그 뒤 소스가 바뀐 상태라면 보존한 계측과 새 관측을 분리해 기록한다.

```sh
npm run build:core
for group in packages/rendering examples/rendering examples/rendering/spatial-scan packages/editor; do
  node_modules/.bin/tsc --noEmit -p "$group/tsconfig.json"
done
node --import tsx --test --test-concurrency=2 packages/rendering/tests/*.test.ts \
  examples/rendering/spatial-scan/*.test.ts examples/rendering/spatial-scan/gpu-export.test.mjs \
  packages/rendering/tools/offline/metal/host.test.mjs
npm run test:reference
node --import tsx --test tests/progressive-castella-face.test.ts
node_modules/.bin/vite build --config examples/rendering/spatial-scan/vite.config.ts --outDir "$d/scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$d/editor"
for api in webgpu webgl2; do
  for id in 1 2; do
    for host in scan editor; do
      node --import tsx "$b/native-screen.mjs" "$d" "$api" "$id" base "$host"
    done
  done
done
node --import tsx "$b/native-screen.mjs" "$d" webgpu 3 base
last=$(node -p "require('./$p/evidence/04/usage.json').live.measured.last")
node "$e/hosts.mjs" --compare "$d" "$last"
node "$e/hosts.mjs" --build
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/tracing.test.ts
```

## 2026-12-30 · 03 Ultra · 성능 P0~P7 구현 반영 · 성능과 화질 인수 일부 미완료

[구현과 실측](implementation.ko.md#native) · [공개 사용법](../../../guides/rendering/tracing.ko.md) · [기록 검산](evidence/03-native/verify.mjs) · [R0~R7 기준](contract.ko.md#performance-tests)

같은 `scanFrame`과 출력 문서를 `tracing.prepare`에 넣는다. `present`가 1 SPP 화면을, `run`이 독립 필름과 저장을 처리한다. 기본 실시간 경로는 두 웹 API의 광선 첫 적중과 시공간 복원이다. 혼합 첫 적중, DI, GI, 1:1 윤곽 안정화는 개별 선택 기능이다. 새 실행과 아래 구판 기록을 구분한다.

| 범위 | 이번 작업으로 확인한 부분 | 남은 검증 |
| --- | --- | --- |
| 센서 | [세 구도와 9개 영역](fixtures/02/native.json). 구조물 1280×1920, 사막 2582×1080, 근접 1400×1960. 창 크기와 별개로 활성 픽셀 수를 고정. [세 촬영과 D06의 f64 기준](evidence/03-native/stratified/sealed.json) 2×8,192 SPP 봉인, 두 웹 API의 D06 8시드 3조건 통과 | 혼합·재사용 후보별 광량 비교 |
| P0 | 16구간 SAH·잎 2/8, 변경 영역 업로드, 묶음 제출, 유한값 검사, 폐기하던 표시 변환 제거. 구조물의 분할별 깊이 차이를 수정한 뒤 두 장면 네 조합의 선형 층과 RGB 해시 일치 | 다회 반복, GPU 구간별 시간·노드 방문·단일 변경별 비용 |
| P1~P3 | WebGPU와 WebGL 2에서 필름 상주·재투영·공간 복원·표시. 필터와 원본/복원 전환 추가 경로 0, 원복 시 PNG 해시 일치. [장치별 공간 복원 144쌍과 정지 카메라](evidence/03-native/scores.json) 검산 | 장치 상실과 동시 뷰 장기 부하, 전체 시각의 CPU·GPU 색 오차, 목표 프레임 시간 |
| P4~P6 | WebGPU 핀홀 혼합 첫 적중, DI/GI 개별 후보, 두 API의 1:1 안정화. f32 표현 한계에서 원래 간접광을 보존. [계측 대조](evidence/03-native/display.json)에서 구조물 혼합판의 대기가 늘었고 사막 간접광은 첫 화면부터 차이가 남 | 피복·광량·분산의 8시드 비교, 2 px 선·이동 파면·가림 잔상. 검증 전 기본값으로 채택하지 않음 |
| P7 | [Metal 기하 검증](evidence/03-native/metal/structure.json). D06 세 조건과 두 촬영에 대해 실제 최근접·차폐 질의와 재맞춤 확인 | 전체 Metal 조명 경로 미연결. Vulkan RT와 DXR 미실행 |
| 통합 P8 | 두 웹 API × 예제·에디터 × 두 장면 원복. 1 SPP 화면, 16 SPP 검토, 256 SPP 원본·복원·PNG 일치. [구조물](evidence/03-native/production/structure.png)과 [사막](evidence/03-native/production/desert.png) 각각 184번 완성 | 각 1/288장. 나머지 프레임과 두 편의 게시·디코딩, 관객 H, 새 04A·04B와 05 미완료 |

[03 검산](evidence/03-native/verify.mjs)에서 화면 17건, 이전과 새 판의 중단·재개 기록, Metal 6건, 세 구도의 16·256 SPP 파일을 대조했다. [근접 구도 1400×1960](evidence/03-native/production/detail.png)도 184번에서 702,464,000개 경로를 확인했다. Node 22.16.0 회귀 1,055개와 기준기 시험 21개가 통과했다. 별도 [D06 일치 검사](evidence/03-native/d06-verify.txt)는 이전 세 장면 해시 차이로 실패했다. [재검산](evidence/03-native/d06-probe.json)에서 기준 PNG와 광량은 같았다. 30 FPS 목표는 미달이다. 원본 격자에서 교량과 왼쪽 판의 고정 카메라 휘도 흔들림은 시간축 복원 후 두 API 모두 공간 필터만 적용한 값의 약 23%다. 실측 대기와 후보별 광선 수는 [구현 기록](implementation.ko.md#native)을 참조한다.

**기존 측정 재집계** · 저장소 루트에서 아래 명령으로 보관한 9개 계측 입력과 [런타임 기록](evidence/03-unified/runtime.json)을 확인한다. GPU를 다시 실행하지 않는다. 해시와 시간 통계가 같아도 FHD 실기 판정은 남는다.

```sh
set -e
p=docs/features/rendering/offline-path-tracing
e="$p/evidence/03-unified"
node "$e/profile.mjs" "$e/probes" | cmp - "$e/profile.json"
node "$p/fixtures/02/check-native.mjs"
```

**2026-12-29 · 03 Ultra · P5~P8 구현 통합, 인수 시험 일부 미완료**

[실제 실행과 명령](implementation.ko.md#unified) · [장치별 증거](evidence/03-unified/receipts.json) · [고표본 수치 비교](evidence/03-unified/spatial.json) · [도구 사용법](../../../guides/rendering/tracing.ko.md)

작업 기준은 현재 워크트리 `a3d25435`와 기존 미커밋 P0~P4다. 아래 기준 기록은 당시 판정이다. 이번 검증은 이전 CPU 영상과 분리했다.

| 범위 | 확인한 결과 | 남은 검증 |
| --- | --- | --- |
| P0~P4 · A~J | 원본 연결, 필름, 장면, 셔터, 표본 정책 회귀 및 02 고정 입력 검산 통과 | H 첫 관객 시험 미실행. 이전 16 SPP 검토본의 결과를 GPU 제작본으로 집계하지 않는다. |
| [P5](development.ko.md#p5) · K | 제품 역할과 예제 정책의 직렬화·복원, 잘못된 판·중복 역할·보조층 누락 거부. [§5.5](../offline-path-tracing.ko.md#policies) 두 장면 실행 | 호스트 입출력은 기존 검사기 연결 완료. 드라이버 내부 자원은 별도 집계 |
| [P6](development.ko.md#p6) · K·L | 양 API에서 방의 CPU 대조, 두 장면의 실제 광선과 BVH 재사용, 64 SPP 재개·취소. WebGPU·WebGL 2 각각 D06 256 SPP 24개 조건 통과 | 양 장치의 나머지 A~E·I, 실제 장치 상실 강제 시험 |
| [P7](development.ko.md#p7) · M·N | WebGPU 144쌍과 두 정지 영역 64프레임 통과. 소등·가림·컷 합성 시험 및 양 API 182~185 구간과 역순·형제 뷰 통과 | 나머지 정지 영역 및 WebGL 2 화질 통계, 두 장면 288시각 이동·편집·가림·마모 검토 |
| [P8](development.ko.md#p8) · O | WebGPU 두 호스트에서 출력 전환·편집·원복. 축소 4시점 셔터, 184번 사막 원본과 구조물 320×480에서 256 SPP, 분할 저장 재개 및 PNG 해시 통과 | 원본 256 SPP 완성 프레임은 구조물 0/288, 사막 1/288. 두 편의 실제 무손실본과 전편 디코딩 미실행 |
| 통합판 04·05 | 03 통합 당시는 미실행 | [이전 측정](evidence/04/live/previous.json)의 54분을 [현재 04](#live)에 포함했다. |

**실행 경계** · GPU 작업은 한 번에 하나씩 실행했다. 90초를 넘기기 전에 타일을 확정하며 다른 작업이 GPU 잠금을 갖고 있을 때는 제출하지 않는다. 처음에 WebGL 2의 셰이더 연결과 프레임버퍼 검사가 실패했다. 드로당 1경로로 줄인 뒤 64×36에서 CPU 대비 ID 차이 0건을 확인했다. 첫 정지 구간은 교량의 발광선과 밝기 변화가 기준을 벗어났다. [수정 전·후](evidence/03-unified/receipts.json)의 `earlier`와 `shots`에 별도 기록했다.

```sh
p=docs/features/rendering/offline-path-tracing
node "$p/fixtures/02/check.mjs"
node --import tsx "$p/fixtures/02/composition.mts"
bash "$p/evidence/01/signal.sh"
node_modules/.bin/tsc --noEmit -p packages/rendering
node_modules/.bin/tsc --noEmit -p examples/rendering/spatial-scan
npm run build:core
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/tracing#prepare' --json
node --import tsx packages/cli/src/main.ts find guide 'path tracing' --limit 2
node --import tsx --test --test-concurrency=2 \
  packages/rendering/tests/{compose,offline-*,tracing*,temporal-policy}.test.ts \
  examples/rendering/spatial-scan/{offline*,scans,film,trace-policy,trace-shutter}.test.ts \
  examples/rendering/spatial-scan/gpu-export.test.mjs
node "$p/evidence/03-unified/verify.mjs"
```

위 회귀 137개 통과, 실패와 건너뜀 0개. 렌더링과 예제 타입 검사, 코어 빌드와 CLI 조회, 에디터 및 독립 실행본 Vite 빌드 통과. 원시 데이터와 파일 호스트는 `artifacts/unified-tracing`에 보존한다. 위 검산기는 로컬 GPU 없이 저장한 실행 기록 29건과 PNG를 다시 검사한다. 새 캡처를 수집할 때만 디렉터리를 인수로 준다.

## P0~P4의 기준 기록

**2026-12-29 · 03 Ultra P0~P4 기술 검증 완료 · 04A 비용 통과 · 04B 후보 0개 · H 외부 관객 미실행**

[실행 예제와 인수 기록](implementation.ko.md) · [04 측정](measurements.ko.md) · [재현 명령](evidence/03-resume/reproduce.sh) · [02의 입력](fixtures/02/shots.json) · [기준 광량](evidence/03-resume/stratified/sealed.json)

한 번 고정한 월드·문서·시각·렌즈를 실시간 장치와 두 CPU 실행기가 읽는다. [예제](../../../../examples/rendering/spatial-scan/offline.ts)는 거리와 마모 함수를, [출력 정책](../../../../examples/rendering/spatial-scan/sampling.ts)은 광원 선택과 표본 수를 맡는다. 표본을 더 쌓거나 다른 노출과 대비로 표시할 때 장면을 고칠 필요가 없다.

| 03 통합 범위 | 확인한 동작 | 판정 범위 |
| --- | --- | --- |
| [P0](development.ko.md#p0) · A | 삼각형과 중앙 광선 대조, 겹친 면의 우선순위, 이름과 등록 순서를 바꾼 뒤 재검사 | 전용 중앙 관측 패스의 픽셀과 거리 |
| [P1](development.ko.md#p1) · B·D | 두 재질의 채널과 마모 복원, D06과 별도 확산 기준기, 사막의 틈·차폐·해 반전 | 8시드 휘도·채널별 신뢰구간과 고표본 산란 |
| [P2](development.ko.md#p2) · C | 균일 4096²·8192² 패널, 화면 밖 반사, 이동과 셔터 창, 두 철망 | 연속 높이 대조군과 실제 철망의 피복 |
| [P3](development.ko.md#p3) · E·F·G | 보정 누적, 광원 선택 확률, 전체 해상도 64 SPP 동시 복원, 23가지 실수 및 손상 | 독립 기준 10개 영역과 실제 파일. 8시드 16·64·256 SPP의 영역별 수치와 04의 전체 화면 비용은 분리 |
| [P4](development.ko.md#p4) · H·I·J | 두 호스트·두 장치의 편집과 원복, 전 해상도 이동 카메라, 반경과 세로 가중치 교체, 재등록 | 관객에 대한 판단은 외부 반응이 필요하다. |

### 03 재개 후 확인한 근거

- 작업 중 메인에 반영된 변경을 포함해 `a3d25435`와 [기록된 소스](evidence/03-resume/sources.sha256)에서 다시 빌드했다. [API 목록](evidence/03-resume/catalog.json)의 두 진입점과 관측 기능, 타입 검사 4개, 에디터와 독립 실행본 빌드가 통과했다. [회귀 기록](evidence/03-resume/regression.json)은 렌더링 949건, 오프라인 73건, 재질 14건과 기존 기준기·스캔·합성·제작의 21·22·47·73건이다. 시험군은 겹친다. Vite의 청크 크기 경고는 남아 있다.
- [실기와 수치 검산](evidence/03-resume/core.json)에서 세 장치 경로마다 중앙 광선 3,943,986픽셀과 철망 577,760표본을 검사했다. 철망에서 구멍은 78,140개다. 열 개 영역에서 독립 기준 양쪽의 최대 NRMSE는 0.02027 미만, 256 SPP 8시드 제품 중앙값의 최댓값은 0.19118 미만이다. [평균과 편향](evidence/03-resume/radiance-review.json), [처음 미달한 기준](evidence/03-resume/oracle/sealed.json), [광원 균등 선택](evidence/03-resume/uniform/structure.json)과 [마지막 판](evidence/03-resume/grouped/structure.json)을 함께 보존했다.
- [공개 스틸 게시](evidence/03-resume/stills.json) 3개에서 16 SPP의 9개 영역 6,690픽셀이 시드 1306의 별도 영역 측정과 같았다. [거대 구조물](evidence/03-resume/film-structure.json)과 [검은 사막](evidence/03-resume/film-desert.json)은 24 fps·12초씩, [전체 576개 PNG](evidence/03-resume/sequences.json)가 무손실 영상에서 복호화한 RGB와 일치했다. 구조물은 [식별 방식 변경 전후](evidence/03-resume/clips/comparison.json)의 2,592개 레이어와 재생본도 같았다. [기본 노출·−4 EV·인화본](evidence/03-resume/copies-desert.json)을 각각 검증했다.
- [복원](evidence/03-resume/recovery.json), [컷과 셔터](evidence/03-resume/shutter.json), [한 항목씩 편집한 열 장](evidence/03-resume/edits.json), [스캔을 꺼도 유지된 빛](evidence/03-resume/stable-lights.json)을 서로 대조했다. 두 장면의 원본은 별도로 실행한 64 SPP 일괄 출력과 9개 층 및 PNG가 같았다. 관객의 첫인상을 검토할 때에는 편집 비교 화면을 나중에 연다.

## 이전 04 Persistent · P0~P4의 기준 측정과 개선 판정

[측정 보고서](measurements.ko.md) · [검산 결과](evidence/04/A/summary.json) · [재현 명령](evidence/04/reproduce.sh) · [스틸 9장](evidence/04/A/plates.json)

- **04A 통과**. 세 촬영을 CPU·WebGPU·WebGL 2에서 경로별 예열 1회와 본측정 3회씩 실행했다. CPU 12회가 4,514,706,432경로, 실기 24회가 6,912프레임이다. CPU의 목표 오차 도달 시간 중앙값은 구조물 364.29초, 전경 29.44초, 근접 30.11초다. 256 SPP 게시는 각각 367.79초, 72.79초, 72.50초다. 각 촬영에서 4회의 256 SPP 출력이 바이트 단위로 일치했다.
- 두 장치의 준비 시간 중앙값은 최대 8.40초, p95 중앙값은 최대 20.0 ms다. 모든 실행의 첫 프레임만 100 ms를 초과했고, 최댓값은 577.7 ms였다. [실기 잠금](evidence/04/A/guard.json)에서 막힌 두 번은 측정 시작 전이다. 보류한 작업만 잠금 해제 후 실행했다.
- **당시 04B 판정** · 실측한 비용·수치 품질에 미달 항목이 없어 03의 통합본을 유지했다. 성능 후보 0개, 기각 0개다. [당시 사용량](evidence/04/live/previous.json)은 올림해 54분, 당시 남은 한도는 후보 6개 또는 7시간 6분 중 먼저 닿는 쪽이다. 검증할 수 없는 관객 반응을 품질 통과나 변경 근거로 삼지 않는다. [여섯 시험](evidence/04/check.test.mjs)과 [세 화면 너비의 확대·비교·PNG 저장](evidence/04/A/viewer-ui.json)을 확인했다.

## 03 첫 통합 당시의 기록

아래 표와 01·02의 검토 범위는 각 시점에 한정한다. 재개하면서 첫 결과를 덮어쓰지 않았다.

| 범위 | 확인한 결과 | 판정 |
| --- | --- | --- |
| 기존 구현과 빌드 | [변경 전](evidence/03/before.txt) 원본 18개 해시 일치. 기존 158건, 오프라인 53건, 재질 카탈로그 8건 통과. 렌더링·시네마틱 제작·공간 스캔·렌더링 예제 타입 검사와 두 호스트 빌드 통과. [번들 검사](evidence/03/bundle.json)에서 기본 진입점에 CPU 모듈 0개 | 실행한 회귀 통과. D06 저장본의 기존 JSON 차이는 유지 |
| 에디터와 독립 실행본 | 두 장면의 편집 → WebGPU·WebGL 2 각각에서 CPU 전환 → 표시 노출 → 실시간 복귀 → 원복을 [실기](implementation.ko.md#장치별-확인)에서 확인. 사막의 호스트별 지형 생성 차이를 고친 뒤 원본을 재검사 | 축소 화면의 전환 통과. GPU의 동일 픽셀 ID·거리 대조 미실행 |
| CPU 광량·기하 | [D06 마스크](evidence/03/d06-measure.ko.md)와 [해석 대조](evidence/03/transport.json), [해 반전](evidence/03/shoulders.json) 확인. 세 스틸의 독립 합산 잔차 7.28×10⁻¹²~2.91×10⁻¹¹ | E 기준 10⁻¹² 미달. 9개 영역의 독립 고표본 비교 미실행 |
| CPU 제작 | [스틸과 2프레임씩의 영상](evidence/03/production.txt), 셔터 가중·무음·중단 복원 확인. 288시각의 필드 순차·역순과 시점 탐색을 비교 | 시험 범위 통과. 원본 해상도 12초 두 편과 관객 검토 미실행 |

## 02에서 확인한 근거

[설계 검산 명령](contract.ko.md#replay) · [독립 기대값](fixtures/02/expected.json) · [촬영·시드·예산](contract.ko.md#accept) · [수명과 무효화](contract.ko.md#keys)

01 기준은 `489a4c71`이다. 작업 중 `main`에 Live Runtime이 병합돼 `65189177`에서 다시 검사했다. macOS arm64, Apple M1 Max 10코어, 32 GiB, Node 22.16.0, tsx 4.23.15다. [원본 18개 해시](fixtures/02/sources.json)가 일치한다. 작업 폴더의 기존 변경과 01 증거·기준 이미지를 보존했다.

| 범위 | 판정 | 실제 확인한 결과와 남은 증거 |
| --- | --- | --- |
| 01 대조 · A~J | 분석 재현 | [01 명령](analysis.ko.md#replay)으로 공개 조회, 세 촬영·재질·반사·셔터·기존 픽셀과 288시각의 파동을 대조했다. 현재 공개 API와 색인의 차이는 남아 있다. |
| 선언과 복원 · B·I·J | 타입 검사·실행 통과 | [합성 예제](fixtures/02/composition.mts)에서 구조물 `steel`과 사막 `obsidian`에 같은 마모 함수를 적용했다. 높이 −2 mm, 두 파동의 거리 변경과 역순 원복, 저장한 표본 정책 16 → 256 → 제거 → 복원을 확인했다. 복원값의 `render.definition` 거부도 재현했다. 정책의 실제 패스는 0개다. |
| 독립 검산 · A~G·I | 수치와 입력 검사 통과 | [검산기](fixtures/02/check.mjs)는 3개 촬영·9개 영역, D06 78픽셀, 두 거리 함수와 눈금 도착, 중앙 결손·반사·피복, 선형 셔터·짝 차이를 검사했다. 금속 적분과 틈의 간접광 R=2.38245282를 다른 구적으로 확인했다. [거부 변형 23개](fixtures/02/failures.json)의 대상과 변경만 검사했다. 실제 제품 진단은 미실행이다. |
| 기존 회귀 | 158건 통과 | [baseline.sh](evidence/01/baseline.sh)를 새 임시 경로에 실행했다. 기준기 21, 공간 스캔 11, 합성 47, 소비자 73과 [정점·상태 시험](evidence/01/material.ko.md) 6건에서 실패·건너뜀 0건이다. 조립·마모 검산 출력도 01과 일치한다. |
| D06 별도 비교 | **기존 미달 재현** | [기존 비교와 입력 검산](evidence/01/d06.ko.md#재현-순서)을 다시 실행했다. PNG 일치 후 `reference.json`의 장면 식별값 3개가 달라졌다. Node 22·24 입력 대조는 HEAD 표기를 제외하고 01과 일치했다. 기존 기준을 갱신하지 않았다. |
| 02 종료 시점 | 설계 완료 | [고표본 기준 생성과 판정 조건](contract.ko.md#accept)을 고정했다. 후속 구현은 위 03 기록에 이어진다. |

**검산기의 오류 검출도 확인했다.** 임시 폴더에 `check.mjs`와 JSON만 복사했다. `expected.slit.indirect[0]`에 0.01을 더하거나, D06 첫 픽셀을 한 칸 당기거나, 사막의 두 번째 반경을 79 m로 바꾸거나, 첫 거부 경로를 `/inputs/bogus`로 바꾼 네 경우에 각각 실패했다. 원복하면 통과했다. 02의 기존 시험에서 새 회귀는 관찰하지 못했다. 제품 경로의 인수는 03에 남아 있다.

## 01에서 확인한 근거

[전체 재현 순서](analysis.ko.md#replay) · [환경과 판](evidence/01/baseline/environment.txt) · [검사별 결과](evidence/01/baseline/exit.txt) · [인수 시험별 남은 검증](analysis.ko.md#support)

| 범위 | 판정 | 관찰과 재개 조건 |
| --- | --- | --- |
| 공개 API·편집 원본 · B·H·J | 분석 완료, 색인 일부 누락 | [색인과 소스](evidence/01/discovery.json)에서 재질 API 3종의 상세 조회가 거부됐지만 현행 진입점에서 실행했다. [함수 추출·재개방](evidence/01/material.ko.md)으로 원본 채널을 추적했다. |
| 장면·카메라·명령 · A·G·I | CPU와 기록 장치 검사 통과 | [세 촬영](evidence/01/scene.ko.md)의 F 전환과 정지·재생 차이를 보존했다. [신호](evidence/01/signal.json) 네 변형 모두 288시각의 순차·역순 값이 같다. |
| 재질·형상·빛 · B·C·D | 반례 재현 | [4 mm 결손과 슬롯 거부](evidence/01/material.json), [화면 밖 6 m 적중](evidence/01/transport.json), [저장 PNG의 해 반전](evidence/01/pixels.json)을 대조했다. 실제 광량·형상 동등성은 후속 시험이다. |
| D06 · A·D·E·F | **기존 비교 미달**, 원인 검산 통과 | [원래 명령](evidence/01/d06-verify.txt)은 PNG 일치, JSON 불일치로 종료 코드 1. [과거 생성 함수와 Node 22·24의 입력 대조](evidence/01/d06.ko.md)로 식별값 차이를 재현했다. 기준과 수치 환경을 고정한 뒤 별도 판정한다. |
| 누적·셔터·취소 · E·F·G | 기존 동작 검사 통과 | [선형 평균·표시·중단](evidence/01/transport.json)과 [제작 파일 회귀](evidence/01/baseline/consumers.tap)를 확인했다. 기존 완료 프레임 재개와 미완성 타일 복원을 구분한다. |
| 기존 자동 시험 | 158건 통과 | 5개 묶음, 실패·건너뜀 0건. 별도 D06 비교 및 제품 인수 결과를 합산하지 않았다. |
| 실기·관객·제품 출력 | 미실행 | 03에서 동일 원본과 실행 경로를 연결한 뒤 장치별로 검증한다. 04 측정 결과와 05 독립 검증은 없다. |

## WebGPU 런타임 재생과 캡처

아래 수치와 명령은 변경 전 병목의 출처다. [새 실화면 하한](contract.ko.md#native)을 충족하지 않는다.

2026-12-29에 Apple M1 Max와 Chrome에서 같은 장면을 `tracing.interactive(scanTracePolicy())`로 실행했다. 두 장면 모두 프레임마다 픽셀당 새 경로 하나를 추적했다. 시간 필터는 호환되는 표면만 이전 관측에서 최대 8프레임까지 재투영하고, GPU 공간 필터는 3회 적용한다. `scanPlayback()`은 재생 중 고정된 월드를 보관하고 카메라와 시각만 `offline.reframeFrame`으로 갱신한다. 편집으로 월드가 달라지면 다시 동결한다. 두 장면에서 새로 동결한 관측과의 일치, 편집 및 원복 시험을 통과했다.

| 장면 | 출력 크기 · 표시 | 캡처 중 프레임 처리 시간 중앙값 | 브라우저 화면 갱신 |
| --- | --- | --- | --- |
| 거대 구조물 | 160×240 · AgX | 180.2 ms | 5.02 fps |
| 검은 사막 | 344×144 · 따뜻한 발광 −4 EV | 137.8 ms | 7.42 fps |

캡처 시간은 첫 프레임을 제외하고 장면 준비부터 복원한 화면 생성까지 잰 값이다. 파일 쓰기와 인코딩은 제외했다. 브라우저는 초기 로딩 후 캔버스에 새 관측이 표시된 24개 간격을 쟀다. 두 장면에서 185~208번 관측 키가 캡처와 일치했다. 첫 사막 시험에서 일시정지 뒤 도착한 결과가 표시된 화면을 바꾸는 문제를 확인했다. 마지막 표시 관측으로 고정한 뒤 두 장면 모두 원본과 복원본의 필름 키가 같았고 재생을 재개하자 209번이 표시됐다. [검산 결과](evidence/03-unified/runtime.json)에는 경로 수, 원본과 복원본 비교, 촬영 조건을 남겼다.

**영상 확인** · 0~287번의 시각과 원본·복원본의 해시를 확인했다. 두 장면은 각각 한 차례 분할했고 구조물 262번과 사막 259번 직전에 12프레임을 다시 계산해 이력을 채웠다. 중복 저장한 프레임은 없다. MP4 네 파일 모두 24 fps, 12초이며 전편 디코딩 후 파일마다 서로 다른 288프레임을 확인했다. 거대 구조물 중앙의 선과 사막의 가는 등고선에는 점 형태의 깜박임이 남는다. WebGL 2 전편과 관객 시험은 미실행이다. P8의 원본 크기 256 SPP 제작 진행률은 그대로다.

**구판 기록** · 당시 새 출력 폴더에서 아래 명령을 한 번에 하나씩 실행한다. 각 촬영의 JSON에 `nextFrame`이 있으면 다음 시작 번호와 남은 수를 각각 그 값과 288에서 그 값을 뺀 수로 바꾸어 이어서 실행한다. `.raw`는 필터 적용 전, `.rgb`는 적용 후의 RGB24 프레임이다.

```sh
d=artifacts/runtime-scan
t=packages/rendering/tools/offline
node --import tsx "$t/trace.mjs" "$d" webgpu structure runtime 160x240 1 0 288
node --import tsx "$t/trace.mjs" "$d" webgpu desert runtime 344x144 1 0 288
node_modules/.bin/vite build --config examples/rendering/spatial-scan/vite.config.ts --outDir "$PWD/$d/scan"
node --import tsx "$t/trace-ui.mjs" "$d" scan webgpu 1 runtime
node --import tsx "$t/trace-ui.mjs" "$d" scan webgpu 2 runtime
node docs/features/rendering/offline-path-tracing/evidence/03-unified/runtime.mjs "$d"
```

## 03 당시의 미완료 항목과 제작 재개 지점

**03 Ultra 재개** · [검산기](evidence/03-native/verify.mjs)로 원본 크기 장치 기록부터 대조한다. 이전 격자와 `trace.mis.f32.1` 결과를 `trace.mis.f32.2`에 이어 쓰지 않는다. 작업 경로는 `artifacts/pt-release/exports`다. `trace-metrics.mjs`로 봉인된 기준의 분할 오차와 9개 영역을 확인한 뒤 `node docs/features/rendering/offline-path-tracing/evidence/03-native/score.mjs`로 두 API의 결과를 재집계한다. 다음 측정은 이동 경계와 2 px 발광선, R4~R6의 8시드 후보별 광량 대조, 전체 재생 구간 지연과 통합 P8의 두 편이다.

구판 구조물 184번 7/96타일과 사막 184번 112/112타일은 과거 크기의 기록이다. 새 제작 경로는 두 장면 모두 0~287번 중 검증된 184번을 건너뛴다. 저장 위치의 `webgpu` 폴더에 원본과 복원본이 있고 `trace-work`에 재개용 타일이 있다. `node --import tsx packages/rendering/tools/offline/trace-sequence.mjs artifacts/pt-release/exports structure webgpu 1 0 288`로 한 번에 한 구간을 수행하며, 사막은 `structure`를 `desert`로 교체한다. 중단 시 마지막 보고서의 `traceMs`는 해당 구간에만 해당한다. CPU 독립 적분 파일은 `artifacts/pt-native/oracle`, 검증 로그는 `artifacts/pt-native/oracle-seal.log`다. 모든 입력이 안정성 기준을 만족할 때만 `artifacts/pt-native/stratified/sealed.json`을 사용한다. [03 소스](evidence/03-resume/sources.sha256), [04A 소스](evidence/04/A/sources.sha256), [검토 영상](evidence/03-resume/screening.html)은 비교용으로 보존한다. 이전 CPU·래스터 작업에 쓴 54분을 포함한 [누적 장부](evidence/04/usage.json)와 [04의 중단 판정](#live)을 먼저 확인한다.

관객 검토 H는 별도 미실행이다. 기존 영상에 대한 사용자의 노이즈 지적은 제작 품질 개선 근거로 기록한다. 새 두 편을 처음 보는 관객의 응답은 실제로 확보할 때만 기록한다. 관객 검토로 독립 구현을 막지 않는다. 최종 05에서는 [기존 회귀 재현](measurements.ko.md#05에서-다시-검증하는-방법)과 [추가 시험 K~O](contract.ko.md#tests), [R0~R7](contract.ko.md#performance-tests)을 함께 검증한다.
