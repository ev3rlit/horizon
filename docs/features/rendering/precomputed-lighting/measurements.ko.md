# Precomputed Lighting & Hybrid Rendering · 04 Persistent

[03 통합본](progress.ko.md#handoff) · [측정표와 판정 기준](development.ko.md#matrix) · [관측·화질 계약](contract.ko.md#gates) · [실행과 증거](evidence/04/)

**결과 요약** · [원본 전후 비교](evidence/04/compare.html) · [거대 구조물](evidence/04/b6/tower.png) · [검은 사막](evidence/04/b6/basin.png) · [부유체 근접](evidence/04/b6/detail.png)

B6의 간접광 오차는 기준 래스터 대비 원본 지정 영역에서 구조물 35.76%, 사막 55.98~73.76% 감소했다. [편집과 원복](#b6-편집-반응) 480건은 모두 요청한 뷰에 도달했다. 첫 편집과 WebGL 2의 긴 지연, [2초 수렴](#b6의-2초-수렴과-광량)은 미달이다. 변경안 6개를 모두 사용했다. 실제 표시와 B6의 장시간 처리량은 미확인이다.

## 04A · 변경 전 상태

시작 시점은 2026-12-31 KST, HEAD는 `3d8fe0cf`다. 이전 04 기록과 사용한 변경안이 없어 **0/6**에서 시작했다. 기존 수정이 있는 워크트리에서 [B0 소스 52개](evidence/03/b0/source.sha256)를 검산하고 03에서 사용한 빌드를 따로 보존했다. 독립 실행본은 `44bd19659d3a`, 에디터는 `a39f9d86ec28`로 시작하는 SHA-256이다. 03의 단일 회차를 새 표에 합치지 않는다.

**비교 조건** · Apple M1 Max 24 GPU 코어, 통합 메모리 32 GiB, Darwin 25.2.0, AC 전원, Chrome 159.0.8154.113, ANGLE Metal이다. 실행기를 통해 매 세션 새 브라우저를 연다. 소프트웨어 장치와 중복 GPU 사용을 거부한다. 세션당 GPU 작업 90초 한도다. 다른 프로세스와 온도는 완전히 통제하지 못한다. 헤드리스의 장치 완료와 GPU 시각, 실제 모니터 표시는 별개다. 표시 ID를 확보하지 못하면 표시 주사율과 고유 표시 fps는 미확인이다.

- `fixtures/02/observations.json`의 세로 1080×1920, 가로 1920×1080, 원본 1280×1920·2582×1080·1400×1960을 유지한다. 매 시각 가시성·깊이·표면·조명·합성·출력 격자와 월드·카메라 지문을 확인한다. 화면 축소, 반복 표시, 생성 프레임을 쓰지 않는다.
- 회차 1~3마다 위 관측 순으로 WebGL 2 → WebGPU를 실행한다. 각 조건에서 A → B 순서로 열고 각각 빈 캐시 → 재방문 → 편집 → 원복을 720시각씩 잰다. 구간 시작 전 예열은 없다. 기기 잠금 대기는 열기 요청 전에만 가능하다. 실패한 세션은 따로 남기고 도중 결과를 이어 붙이지 않는다.
- 숫자는 장치 완료 알림 기준이다. 719개 간격의 684번째 값이 16.667 ms 이내이고 고유 완료가 60 fps 이상이어야 한 구간을 통과한다. 같은 시각에 묶인 알림은 0 ms 간격으로 보존한다. 주 화면 12 ms·갱신 2 ms의 비용과 2초 안에 신뢰도 0.8 이상인 유효 표면 90%는 따로 본다. GPU의 겹친 패스 시간은 더하지 않는다.
- `time=7.68`, `travel=0`에서 두 시드 1306·1879의 픽셀마다 실제 256개 경로를 검산한다. A와 B는 톤 매핑 전의 발광·직접광·간접광·전체광을 분리한다. 정지 비교와 이동 재생, 원본 9개 영역과 FHD 전체 화면을 섞지 않는다. 화면과 신뢰도를 진단할 때의 부하를 처리량 수치로 쓰지 않는다.

### 재현 절차

저장소 루트에서 실행한다. `work`에는 원래 실행본과 회차별 원시 기록을 둔다. 경로가 이미 있으면 덮어쓰지 않는다. `n=0`은 변경 전 빌드이고 이후 번호는 해당 실험을 가리킨다. 다른 버전의 소스에서 다시 빌드한 출력은 새 지문으로 분리한다.

```sh
p=docs/features/rendering/precomputed-lighting
e=$p/evidence/04
work=/private/tmp/everlight04
n=0
shasum -a 256 -c "$p/evidence/03/b0/source.sha256"
node_modules/.bin/vite build --config examples/rendering/spatial-scan/vite.config.ts --outDir "$work/scan$n"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$work/editor$n"
node "$e/matrix.mjs" "$work/scan$n" "$work/m$n" AB 123
node --import tsx "$p/evidence/03/verify.mjs" "$work/m$n"
node --import tsx "$p/evidence/03/summary.mjs" "$work/m$n"
node "$e/matrix.mjs" "$work/scan$n" "$work/layers$n" AB 1 all webgl2,webgpu layers
node --import tsx "$e/cpu.mjs" tower-fhd webgl2
node "$e/instrument.mjs" "$work/prof$n"
node "$e/matrix.mjs" "$work/prof$n" "$work/perf$n" B 1 tower-fhd,basin-fhd webgpu,webgl2 200
```

[직렬 실행기](evidence/04/matrix.mjs)는 기존 [단일 작업](evidence/03/run.mjs)의 기기 잠금과 마감 시간을 그대로 적용한다. [CPU 경로 검사](evidence/04/cpu.mjs)는 기록 장치를 쓰고 [패스별 계측용 빌드](evidence/04/instrument.mjs)는 기존 보고서의 지연 표본만 추가로 복사한다. 이 둘은 원인을 찾는 데만 쓴다. 합격표에는 제품 실행본의 720시각 전 구간만 포함한다.

### 04A · 원인 분리

- [월드 셀 요청](evidence/04/b0/requests.json) · 각 관측에서 기본값과 편집값 각각 정지 1개와 이동 720개를 확인한다. 원본과 FHD에서 구조물은 첫 목록을 포함해 41번, 사막 전경은 5번, 근접은 1번의 서로 다른 연속 구간이 나왔다. 해시 입력에는 매번 원본·뷰 키와 순서가 있는 최대 16개 주소를 모두 넣었다. 촬영 방향이 달라지면 새 광선을 검사해야 한다.
- 구조물 FHD의 [CPU 기록](evidence/04/b0/profile.json)에서는 같은 3,946행을 가진 인스턴스 배열에 발행 정보가 없었다. 조명만 달라져도 검증·패킹에서 바뀐 행이 없다는 사실을 이용하지 못했다. 요청 25개 광선도 모든 상자를 순회했다. 정지·이동을 섞은 [요청 단독 측정](evidence/04/requests.mjs)에서 이 부분의 중앙값은 1.92 ms였다.
- [원본 사막의 첫 표시 준비](evidence/04/b0/profile-open.json)에서 CPU 기록 장치로 잰 투영 준비는 11.53초였다. 2,278,970개 삼각형 중 양쪽 부유체의 변위 결과가 299,812개다. 노이즈와 변위 평가, 할당이 상위 표본이었다. 이 시간에는 프로파일러 영향이 있어 브라우저 개방 시간과 분리한다.
- [정지 광량 비교](evidence/04/b0/signals.json)에서 A와 B0의 피복 차이는 10조건 모두 0픽셀이다. **원본 구조물은 두 API 모두 A와 B0의 전체광이 같고 간접광이 0**이었다. 발광 고리도 주변의 밝은 벽에 묻힌다. 10조건 모두 신뢰도 0.8 도달이 없었다. 이 통계는 래스터 표면으로 집계한 진단이다. 2초를 넘긴 판은 기한 내 통과로 볼 수 없다.
- 원본 세로 구도와 FHD의 종횡비가 다르다. 같은 하늘과 태양을 유지할 때 FHD 상단에 태양 원반이 들어오고 원본에는 나타나지 않는다. 구도를 자르거나 카메라를 바꾸지 않고 같은 관측끼리 비교한다.


### 격자 상한 검산

[독립 1차 광선 기록](evidence/04/b0/primary-support.json)은 B0가 수렴하지 못하는 원인을 분리한다. [검산기](evidence/04/support.mjs)에 `--primary`를 주면 오프라인 경로의 정중앙 광선과 알파 검사를 사용한다. 노출 전의 거리와 법선으로 수신점을 복원한다. 모든 위치에 2·4·8 m 격자가 끝없이 있고, 거리 분포 16개가 전부 유효하며 가시성은 무조건 1인 경우를 가정한다. 법선 뒤 2 cm를 초과하는 후보만 제거한 뒤 같은 삼선형 가중치 합을 구한다. 세 계층 중 가장 높은 값까지 허용한다.

| 관측 | 유효 중심 광선 수 | 이 가정에서 `c ≥ 0.8`인 비율 |
| --- | ---: | ---: |
| 구조물 FHD | 2,043,463 | 48.50% |
| 사막 FHD | 879,962 | 10.31% |
| 구조물 원본 | 2,433,109 | 44.76% |
| 사막 원본 | 1,163,085 | 7.82% |
| 사막 근접 | 1,177,804 | 24.42% |

이 수치는 해당 중심점·법선·간격에서의 낙관적인 상한이다. GPU 법선 양자화와 실제 첫 적중 차이는 별도다. 다른 셀 배치의 한계로 일반화할 수 없다. 예를 들어 격자 중심 두 층 사이의 수평면이 두 층의 정중앙에 놓이면 뒤쪽 네 셀이 탈락하므로 앞쪽을 전부 채워도 합은 0.5다. 유효 후보만으로 분모를 줄이거나 탈락한 후보를 채운 것으로 집계하지 않는다.

[구조물](evidence/04/b0/tower.png) · [사막](evidence/04/b0/basin.png) · [근접](evidence/04/b0/detail.png)은 03과 같은 독립 실행본의 원본 WebGPU 캔버스를 CSS 1대1로 다시 촬영했다. 브라우저의 렌더링 완료와 물리 패널 주사 완료를 구분한다.


### 조작 응답

[두 호스트의 입력 기록](evidence/04/b0/edits.json) · 각 조건에서 편집과 원복을 20회씩 번갈아 수행했다. 12조건 480번 모두 요청한 정지 화면 키와 완료 키가 일치했다. 첫 조작도 포함한 p95 범위다. 편집 요청과 같은 단계에서 `dataset.rendered`의 변화를 구독했다. 이 값은 기기 완료 알림에 해당하며 실제 표시 지연 판정은 보류했다.

| 대상 | 편집 p95 | 원복 p95 |
| --- | ---: | ---: |
| 구조물 gain | 84.3~100.1 ms | 80.7~92.6 ms |
| 사막 전경 sunSide | 320.8~337.9 ms | 315.1~337.0 ms |
| 사막 근접 seam | 321.9~346.9 ms | 318.7~335.8 ms |

[조작 실행기](evidence/04/native.mjs)에서 `review`는 화면을 열린 상태부터 종료와 재개까지 확인한다. `edits`는 자동으로 입력을 한 번에 하나씩 전달한다. [검산기](evidence/04/edits.mjs)는 입력 순서, API, 활성 격자, 첫 직접광, 하이브리드 정책과 키를 대조한다.

```sh
node --import tsx "$e/requests.mjs"
node --import tsx "$e/cold.mjs" basin
node "$e/signals.mjs" "$work/layers$n" "$work/layers0"
node "$e/suite.mjs" "$work" "$n" edits tower,basin,detail
node "$e/edits.mjs" "$work/native$n"
for v in tower-fhd basin-fhd tower basin detail; do
  node --import tsx "$e/support.mjs" --primary "$v"
done
```

### 기준 광량과 이동 표본

정지는 [오프라인 네이티브 실행기](evidence/04/film.mjs)를 이용한다. 03과 같은 동결 프레임과 `scanPolicy(256, seed)`에 작업자 8개를 쓴다. 4 SPP 단위의 64개 경계와 각 픽셀의 최종 경로 수를 확인한다. 작업 도중의 합은 메모리에 두고 시드가 끝나면 선형 원본과 1차 적중 정보를 게시하고 다시 읽어 지문을 확인한다. 게시에 성공한 온전한 시드만 같은 입력으로 다시 쓸 수 있다. 광원·렌즈·시간·입력의 키를 바꾸거나 구간표를 합쳐 256으로 간주하지 않는다.

[이동 기준](evidence/04/motion-reference.mjs)은 구조물 두 관측과 사막 전경에 WebGPU, 사막 FHD와 근접에 [오프라인 네이티브 실행기](evidence/04/motion-native.mjs)를 쓴다. 한 관측의 이동 중에는 실행기를 바꾸지 않는다. 근접의 WebGPU 사전 시험은 채점에서 제외한다. 정지와 이동, 서로 다른 실행기의 수치를 구분한다. 네이티브 작업자와 GPU가 동시에 독립적인 기준 영상을 만든 구간은 성능 측정에서 제외한다.

- [WebGPU 작업](evidence/04/motion-run.mjs)은 `observations.reference`와 `scanTracePolicy`를 사용한다. 첫 구조물 시도는 90초 한도로 취소돼 채택한 경로가 0개다. 이후 54초가 지나면 진행 중인 타일을 끝내고 잠금을 반환한다. 다음 작업은 같은 키의 [완성 타일](../../../../packages/rendering/tools/offline/trace-store.mjs)과 누적 경로 수를 확인하고 나머지만 추적한다.
- 기기별로 두 시드의 모든 픽셀에서 256개 표본, 첫 적중, 발광·직접·간접과 그 합, 복원 전후 지문을 확인한다. 정지 필름은 [독립 채점기](evidence/03/score.mjs)가 읽고 [미리보기 추출기](evidence/04/reference-preview.mjs)는 기존 출력용 RGB를 PNG로 저장해 픽셀마다 재검산한다. 이동은 전체광과 간접광의 선형 휘도를 별도의 f32 쌍으로 보관한다. 제품은 이 영상을 읽지 않는다.
- [이동 진단](evidence/04/replay.mjs)은 제품의 `open`, `draw`, `layers`, `confidence`로 고정 입력을 재생한다. [표본 비교](evidence/04/motion-score.mjs)는 구간마다 0·1·2·119·359·719번 시각을 대조한다. 재방문과 원복은 동결된 원본·뷰·시각·크기가 모두 일치할 때만 같은 시각의 R을 공유한다.
- [프레임별 추가 검증](evidence/04/sweep.mjs)에서는 [검사 패스](evidence/04/check-pixels.mjs)가 실제 해상도에서 8×8 픽셀씩 빠짐없이 읽고 64비트 피복 마스크, 발광 체크섬, 신뢰도와 잘못된 행의 수를 기록한다. 그룹당 16바이트는 검사용 통계로만 쓴다. 구간을 나눴을 때 편집 직전에는 직전 구간의 마지막 시각을 다시 실행한다. 진단 실행의 시간과 재사용량은 연속 성능 측정에서 제외한다.

```sh
ref=artifacts/hybrid-lighting/04
node "$e/replay-build.mjs" "$work/trace04" motion-reference
for v in tower-fhd basin-fhd tower basin detail; do
  node --import tsx "$e/film.mjs" "$ref/reference" "$v"
  node --import tsx "$e/support.mjs" "$ref/reference" "$v"
  for phase in cold edit; do
    case $v in
      basin-fhd|detail) node --import tsx "$e/motion-native.mjs" "$ref/motion-native" "$v" "$phase" ;;
      *) node --import tsx "$e/motion-run.mjs" "$work/trace04" "$ref/motion-reference" "$v" "$phase" ;;
    esac
  done
done
```

### 공통 재현 순서

각 번호의 제품 빌드와 60회 실행 뒤 직전 채택본의 변경하지 않은 빌드로 B 30회를 반복한다. B0에서는 재측정을 생략한다. A는 같은 직접광 문서로 다시 실행하며 B0의 A와 정지 선형 채널 전체의 해시를 비교한다. 이동·피복 검사의 A는 처음 확보한 결과를 고정한다.

```sh
if [ "$n" != 0 ]; then
  node "$e/matrix.mjs" "$work/scan$prev" "$work/aft$n" B 123
fi
node "$e/replay-build.mjs" "$work/replay$n"
node "$e/replay-build.mjs" "$work/sweep$n" sweep
node "$e/replay-build.mjs" "$work/chamber$n" chamber
node "$e/matrix.mjs" "$work/scan$n" "$work/layers$n" AB 1 all webgl2,webgpu layers
node "$e/suite.mjs" "$work" "$n" edits tower,basin,detail
node "$e/suite.mjs" "$work" "$n" review
roles=B
if [ "$n" = 0 ]; then roles=AB; fi
node "$e/suite.mjs" "$work" "$n" motion all "$roles"
node --import tsx "$e/sweep-run.mjs" "$work/sweep$n" "$work/audit$n" all webgl2,webgpu "$roles" start,end 720
node --import tsx "$e/sweep-run.mjs" "$work/sweep$n" "$work/audit$n" all webgl2,webgpu B still 720
node --import tsx "$e/chamber-run.mjs" "$work/chamber$n" "$e/b$n/chamber"
node "$e/review.mjs" "$work/native$n" > "$e/b$n/review.json"
node "$e/edits.mjs" "$work/native$n" > "$e/b$n/edits.json"
node "$e/signals.mjs" "$work/layers$n" "$work/layers0" > "$e/b$n/signals.json"
node --import tsx "$e/report.mjs" "$work/m$n" > "$e/b$n/measurements.json"
if [ "$n" != 0 ]; then
  node --import tsx "$e/report.mjs" "$work/aft$n" --partial > "$e/b$n/previous.json"
  node "$e/paired.mjs" "$e/b$prev/measurements.json" "$e/b$n/measurements.json" "$e/b$n/previous.json" > "$e/b$n/comparison.json"
fi
for api in webgl2 webgpu; do
  dir="$e/b$n/$api"
  mkdir -p "$dir"
  for v in tower-fhd basin-fhd tower basin detail; do
    file="$work/layers$n/standalone-$api-$v"
    case $v in basin-fhd|detail) moving=motion-native ;; *) moving=motion-reference ;; esac
    node --import tsx "$p/evidence/03/score.mjs" --observation "$v" --a "$file-A-1-layers.json" --b "$file-B-1-layers.json" --reference "$ref/reference/$v/cold/still/pair.json" --out "$dir/$v.json"
    node --import tsx "$e/motion-score.mjs" "$ref/$moving" "$work/motion0" "$work/motion$n" "$v" "$api" > "$dir/$v-motion.json"
  done
  node --import tsx "$p/evidence/03/score.mjs" --summary "$dir" > "$dir/summary.json"
done
node "$e/sweep-check.mjs" "$work/audit0" "$work/audit$n" "$e/b$n" > "$e/b$n/audit.json"
node "$e/result.mjs" "$e/b$n" > "$e/b$n/result.json"
```

### 초기 광량과 가림

두 시드 모두 원본 구조물은 629,145,600경로, 사막 전경은 713,871,360경로, 근접은 702,464,000경로다. 구조물 다리의 41×41 영역에서 R의 평균 선형 휘도는 4.62 cd/m²이고 이 중 간접광은 2.97이다. [WebGPU의 정지 채점](evidence/04/b0/webgpu/tower.json)과 [A·B0의 평균](evidence/04/b0/signals.json)을 보면 두 실시간 경로 모두 평균 91.52에 간접광 0이다. 하늘이 직접 보이지 않는 표면에서도 주변광을 채워 입체감이 사라진다. 같은 지문에서 원본 전체의 A와 B0 사이 피복 차이는 0픽셀이고, 오프라인 정중앙 광선과는 양쪽 모두 1픽셀 차이다.

- [어깨](evidence/04/b0/webgpu/basin.json)의 간접광 오차는 1 → 0.7574, [근접 왼쪽 면](evidence/04/b0/webgpu/detail.json)은 1 → 0.4965였다. WebGL 2는 이 두 구도의 오차가 1이었다. 진단 판을 따로 읽을 때 WebGL 2는 다섯 관측 모두 2초 안에 한 셀도 게시하지 못했다. 사막 원본의 마지막 완료 지연은 13.30 ms였으나 채택한 타이머 창의 p95는 48.32 ms였다.
- [별도 시험실](evidence/04/chamber.mjs)은 네이티브 1920×1080에서 검은 칸막이를 넣고 뺀다. 광원의 범위는 수신면에 미치지 않는다. 화면 중앙 64×64의 간접광을 켰을 때와 껐을 때의 차이로 비교한다. 관측 위치가 같은 자동 셀 하나가 수신에 쓰인 순간을 고정한다. 03의 합성 거리 시험과 별개로 상자 반사까지 포함한다. WebGPU의 [모멘트](evidence/04/b0/chamber/webgpu-moments.json)는 7.90%, [평균 거리](evidence/04/b0/chamber/webgpu-distance.json)는 7.82%로 모두 5%를 넘었다. 평균 거리에서 확산 신뢰도가 0이어도 반사가 남는 경로가 있다. [WebGPU 시험 장치 재생성](evidence/04/b0/chamber/webgpu-reset.json)은 이전 셀이 비어 있고 새 셀이 같은 값을 내는 것까지 확인했다. 실제 하드웨어 고장과 물리 메모리 해제를 입증하지 않는다.


### B0 비교 결과

[60회 집계와 세부 구간](evidence/04/b0/measurements.json) · [개별 결과](evidence/04/b0/result.json) · [정지 기준의 두 시드 및 1차 광선 재검산](evidence/04/b0/films.json) · [두 호스트 20개 조작 순서](evidence/04/b0/review.json) · [편집·원복 480건](evidence/04/b0/edits.json)

기기 잠금을 얻지 못한 43번째 시도는 유효 표본이 없어 제외하고 처음부터 다시 열었다. A와 B0 각각 86,400행이며 03의 검증기도 `complete=true`다. 다음 표의 각 칸은 해당 조건의 3회 × 4구간에서 최저 완료 fps와 최장 p95 간격(ms)이다. 최저와 최장이 같은 구간에서 발생했다는 뜻은 아니다.

| 관측 | WebGPU | WebGL 2 |
| --- | ---: | ---: |
| 구조물 FHD | 59.8 / 34.7 | 59.2 / 34.7 |
| 사막 FHD | 103.8 / 19.7 | 97.9 / 22.9 |
| 구조물 원본 | 55.6 / 36.5 | 56.0 / 38.4 |
| 사막 전경 | 92.9 / 22.0 | 84.7 / 23.7 |
| 사막 근접 | 81.0 / 26.3 | 88.6 / 24.1 |

- 완료율만 통과한 구간은 WebGPU 45/60, WebGL 2 47/60이다. 완료율과 간격 동시 통과는 0/120이다. 예컨대 구조물 WebGPU의 연속 알림에는 약 32 ms와 0 ms가 번갈아 나온다. 두 제출의 알림 간격을 임의로 나누지 않았다. 실제 표시 ID는 없다.
- 첫 완료의 절대 시간은 WebGPU 1.26~8.70초, WebGL 2 0.98~8.31초였다. 준비 이후 A와의 완료 지연 차이는 각각 −841~434 ms와 −489~314 ms다. 편집과 원복 각 20건의 95백분위 완료 지연은 80.7~346.9 ms다. 처음 들어온 입력은 버리지 않았다. 에디터도 별도 입력에 대해 같은 해상도와 장면 키를 유지한다.
- 가장 큰 WebGPU 주 화면 비용 p95는 14.0 ms이다. WebGL 2의 전체 타이머로 주 화면과 갱신을 개별 판정하지 않는다. 같은 회차 A와 B0의 계획 자원 최고점 차이는 598,088바이트다. 드라이버와 교체 중 여유분을 포함한 물리 메모리 판정은 별도다.
- 다섯 정지 관측마다 256 SPP 두 시드에서 모든 경로의 표본 수와 전체 격자의 독립 마스크를 검증했다. 마스크로 계산한 건수와 앞서 `--primary`로 구한 상한 히스토그램도 일치했다. [WebGPU](evidence/04/b0/webgpu/summary.json)는 사막의 고정 두 영역 중앙 오차가 37.31% 줄었다. [구조물 FHD](evidence/04/b0/webgpu/tower-fhd.json)는 간접광 오차가 A의 1.000에서 1.063으로 늘었다. [WebGL 2](evidence/04/b0/webgl2/summary.json)는 두 장면 모두 개선 폭 0%다.

### B0 이동·물리 검산

- [이동 R 120장](evidence/04/b0/moving-films.json)에서 정규 6시각 × 기본·편집 × 두 시드 × 5관측의 실제 **74,571,939,840개 경로**를 재검산했다. 재방문·원복 공유는 동일한 프레임 키를 대조한 뒤에만 허용했다. 마지막 타일을 마친 직후 제한 시간이 된 경우 다음 작업의 새 경로 수는 0이다. 두 번 합산하지 않았다. 네이티브의 `seam`은 발광 상수가 바뀌어 입력별로 생성 코드 지문이 다르다. 각 입력에서 두 시드와 전 시각의 실행본이 같은지 별도로 검사했다.
- [프레임 검사](evidence/04/b0/audit.json)에서 B0의 28,800시각에 대해 A와 피복·발광 체크섬·제어 입력 불일치, 잘못된 값·이전 판 기여는 0건이다. 2초 안에 신뢰도 0.8을 넘긴 픽셀의 관측 상한은 10조건 모두 0%다. 전수 진단은 읽기 비용을 포함한다. 연속 측정과 구분한다.
- 이동 채점기가 제품용 관측 객체에서 영역을 찾으면서 처음에 전체 화면만 비교했다. [고정 표](fixtures/02/observations.json)를 읽고 원본의 세 영역이 모두 없으면 거부하도록 바꿔 재채점했다. [구조물 FHD](evidence/04/b0/webgpu/tower-fhd-motion.json) 16건, [구조물 원본](evidence/04/b0/webgpu/tower-motion.json) 2건에서 WebGPU 전체 화면 I가 A보다 나빠졌다. FHD 원복 i=119에서 1.000 → 1.55472가 최악이다. 원본 9영역, 나머지 조건과 전체광은 정규 표본에서 오차 상한 이내다. 전 시각에 R이 있지는 않다.
- [WebGPU](evidence/04/b0/chamber/webgpu-basis.json) · [WebGL 2](evidence/04/b0/chamber/webgl2-basis.json)에서 같은 조도 투영을 실행했다. 균일광의 RGB별 최대 상대 오차는 0.03453%, 여섯 축 단위광의 최대 절대 오차는 0.00408이다. 기기 잠금 대기 초과 1회는 실행에서 제외했다. [시야 분석](evidence/04/b0/aperture.json)은 원본 구조물의 위쪽 1,024개 방향 중 10개, 사막 전경은 601개 중 580개가 열린 하늘임을 보여 준다.

```sh
node --import tsx "$e/aperture.mjs" "$ref/reference"
node --import tsx "$e/reference-check.mjs" "$ref"
node --import tsx "$e/calibration-run.mjs" --record
node "$e/replay-build.mjs" "$work/cal$n" calibration
node --import tsx "$e/calibration-run.mjs" "$work/cal$n" "$e/b$n/chamber"
for phase in list device native reference score; do
  node "$e/extremes.mjs" "$work" "$n" "$ref" "$phase"
done
node "$e/result.mjs" "$e/b$n" > "$e/b$n/result.json"
```

[추가 재생](evidence/04/extremes.mjs)은 전수 진단에서 피복·발광·이전 판 등 오류가 처음 나타난 지점과 지원 비율이 최소인 첫 시각을 고른다. 정규 표본과 겹치지 않을 때만 추가한다. 지원 비율의 분모는 이동 중인 래스터의 유효 표면이다. 정지 수렴의 독립 마스크와 구별한다. 지문과 요약은 `evidence/04`, 장치 알림 원시 행·제품 빌드와 보조 검증은 로컬 `artifacts/hybrid-lighting/04/raw`, 큰 선형 채널은 재현 작업 폴더와 `artifacts/hybrid-lighting/04`에 둔다.


근접 WebGPU [추가 두 시각](evidence/04/b0/webgpu/detail-extremes.json)인 재방문 i=3, 원복 i=5도 두 시드의 R과 비교해 오차 상한 이내였다. WebGL 2는 칸막이 기본·거리 역할과 장치 복구 시험 모두 240회 안에 첫 셀을 못 받아 응답을 측정할 수 없었다. [실패 기록](evidence/04/b0/chamber/)도 남겼다.

## 04B · 변경안 기록

번호는 기각·원복과 세션 재개를 포함해 6개까지다. 실제 제품 빌드를 기기에 넣기 전에 가설과 판정 조건을 고정한다. 채택 전후의 3회씩과 후보 3회가 겹치면 속도 차이를 개선으로 단정하지 않는다. 공통 거부 사유는 원본·입력·A·R 지문 이탈, 확인된 피복·발광·원복·복구·자원 결함, 이전에 통과한 품질·수렴·응답·처리율 판정의 상실이다. 처리율은 같은 구간에서 완료율과 간격을 함께 판정한다. 분포와 개별 미달도 보관한다. 실물 표시를 확인하지 못한 경우 완전 통과로 올리지 않는다.

### 1/6 · 가려진 환경에서의 간접광

**사전 가설** · A의 열린 하늘과 B0의 가시성 검사 없는 상자 반사가 벽·다리의 그늘까지 채운다. 이 상태에서 셀 게시만 늘리면 잘못된 빛을 더 많이 공급할 수 있다. 비교 순서는 B0 → B1 → B0이다.

**바꿀 부분** · 선택 가능한 `lighting.horizon()`에서 현재 시야의 1,024개 방향으로 표면의 실제 반사율·법선·일조·그림자와 열린 방향을 표집한다. 위아래 반구별로 한 번 확산 반사한 휘도와 가림 비율을 추정한다. 불투명 표면마다 기존 주변광의 해당 비중만 교체하고, 상자 반사도 셀의 거리 관측을 먼저 검사한다. 이 값은 화면별로 계산한다. 월드 셀·신뢰도·이력에 넣지 않는다. 진단층은 표면에서 돌아온 성분만 I로 센다. 하늘의 감소분을 I에 더하지 않는다.

**예상과 기각 조건** · 다리·벽의 전체광과 다리의 I 오차가 줄고, 칸막이 시험에서 반사 누광이 줄어야 한다. 이 효과가 없거나 기존에 통과한 사막의 품질, 직접 조명과 발광, 여섯 격자, 입력 복구, 기기 복구가 깨지면 기각한다. 화면 밖의 기하를 볼 수 없는 시야 통계는 근사다. 정확한 경로 추적 또는 셀 수렴으로 해석하지 않는다.

**기각** · [제품 빌드 `7b014e7abf8f`](evidence/04/b1/measurements.json)와 [전후 대조](evidence/04/b1/comparison.json)를 보존했다. 속도만 보면 WebGPU 42/60구간, WebGL 2 49/60구간이 60 fps 이상이었다. 간격과 함께 통과한 구간은 각각 0개와 2개다. 후보의 처리율 범위가 전후 6회보다 낮은 조건이 40개 중 24개였다. [전수 진단](evidence/04/b1/audit.json) 28,800시각에서 피복·발광·세대·입력 불일치는 없고 2초 수렴은 0/10이다. WebGPU 칸막이의 닫힘/열림은 0.0804%로 줄었다. 복구 전후 차이는 0이다. WebGL 2는 계속 셀을 게시하지 못했다. [두 호스트의 20개 검토](evidence/04/b1/review.json)에서 구조물 원본의 검정 픽셀은 79.79%다. 차광 후 중앙 휘도가 약 1.2 cd/m²인 그늘을 열린 하늘에 맞춘 노출로 표시하면 벽과 다리가 사라진다.

- 사막 정지의 지정 I 오차 개선은 WebGPU 73.76%, WebGL 2 55.70%다. 이동 240표본은 모두 상한 이내다. 그러나 [정지 진단 20개 중 4개 실패](evidence/04/b1/invalid.json)로 구조물 정지 I는 판정하지 않는다. 검증기를 완화하거나 실패 파일을 덮어쓰지 않았다.
- [원인 검산](evidence/04/quantization.mjs)에서 빌드와 입력을 그대로 유지하고 `readLayers`의 결과를 다시 읽었다. API별로 FHD 53,341채널, 원본 69,805채널의 음수가 모두 `f32((T−E)−f32(T−E))`와 정확히 일치했다. 최솟값은 −2.3842×10⁻⁷이었다. [FHD](evidence/04/b1/webgpu-tower-fhd-precision.json) · [원본](evidence/04/b1/webgl2-tower-precision.json). 전수 진단의 분모에 한해 독립 R과 비교한 B0 표면 마스크가 해당 시험에서 먼저 저장된 마스크와 바이트 단위로 동일함을 확인했다. 다른 수치로 누락값을 채우지 않았다.

### 2/6 · 가려진 환경의 작은 광량 보존

**사전 가설** · 환경 가림으로 약해진 빛이 선형 출력에서 반올림되고 화면에서 잘린다. B0 → B2 → B0로 비교한다. 1번의 반사 모델을 바탕으로 출력을 다시 구성한다. 선형 경로의 잔여분을 두 번 반올림하는 문제와 그늘을 구분할 수 없는 표시 변환을 분리 검증한다.

**바꿀 부분** · `readLayers`에서 T−E를 계산한 정밀도로 몫을 나누고 D와 I를 마지막에 각각 한 번 저장한다. 별도 합성 가능한 `lighting.horizonExposure`는 이미 측정한 상반구 차폐율로 표시 노출을 최대 5.75 EV까지 보상한다. 밝은 발광선이나 시간에 따라 노출을 추정하지 않는다. 입력·태양·발광·직접 그림자·A·R은 고정하고 측정 층에는 노출을 적용하지 않는다.

**예상과 기각 조건** · 음수 거부 조건을 유지하면서 20개 정지 기록이 모두 유효해야 한다. 구조물 원본의 검정 픽셀 비중은 두 API 모두 5% 미만이고 다리와 벽의 세부 명암이 보여야 한다. 두 장면의 지정 I 오차 개선이 20% 미만이거나 기존에 통과한 전수 피복·측광·가림·복구·입력 조건이 깨지면 기각한다. 수렴·실물 표시·완료 간격은 따로 판정한다.

**B2 중간 판정** · [정지 20건](evidence/04/b2/signals.json)이 모두 유효하다. 두 API에서 다리의 I 오차는 35.76% 줄었고 사막의 두 지점은 WebGPU 73.76%, WebGL 2 55.70% 줄었다. 검은 영역을 살리면서 원본 WebGPU의 흰색 포화가 전체의 5.80%, 고리 영역의 32.90%가 됐다. 시간에 따른 선형 오차와 복구는 별도 검산한다.

### 3/6 · 발광 판독성과 재질

2026-12-31 사용자가 프레임보다 다른 개선을 우선하도록 요청했다. B2의 진행 중인 검사는 보존하고 네이티브 실기 화면, 입력과 광량 회귀를 먼저 확인한다. 프레임 수치의 반복 측정과 표시 합격 주장은 유보한다. 전체 재측정 전에는 후보를 최종 통과로 판정하지 않는다.

**사전 가설** · 선형 광량을 그대로 노출 보상하면 스캔 선과 밝은 하늘에 벽·고리·중앙 발광부의 차이가 묻힌다. B2의 선형 조명 이후 합성 단계를 한 가지 선언으로 교체한다. 최초 적중의 발광을 별도로 읽고 표면의 법선·거리·조도와 하늘의 가림에 따라 거칠기, 먼지, 하이라이트와 신호의 응답을 조절한다. 모든 화면 픽셀은 원본 위치에서 평가한다. A와 R, 현장 측광, 카메라·시계·편집값은 유지한다.

**기대와 기각 조건** · B2 → B3 → B2의 동일 입력에서 고리의 포화를 줄이고, 어둠에 다리와 벽이 사라지지 않으며 사막의 지형파와 발광 틈이 보여야 한다. 장면 ID에 따른 분기, 입력·해상도 변경, 선형 측정 혼입, 장치 오류나 편집·원복 결함은 거부한다.

**B3 우선 확인** · [구조물 WebGPU 원본](evidence/04/b3/tower.png)에서 난간·철망과 고리 뒤 수직 표식을 분리할 수 있다. 정점과 카메라를 변경하지 않았다. 발광 스냅샷과 합성 프로그램의 순서를 검사했다. 최초 시험은 서로 독립인 진단 복사까지 순서가 고정된다고 가정해 실패했다. 복원된 패스 집합·합성 프로그램과 실제 선후 의존성을 확인하도록 수정한 뒤 양쪽 장치 계획에서 통과했다. B3의 고정 실행 파일은 그대로 보존한다.

### 4/6 · 편집과 원복의 반복 작업

**사전 가설** · [B2 기록](evidence/04/b2/edit-cpu.json)에서 두 번째 편집도 사막 약 300 ms, 구조물 약 46 ms를 같은 선언 재구성에 쓰고 있다. 정지·이동에서 인스턴스가 고정되어도 행을 검사하고 수요 광선이 모든 상자를 매번 훑는다. B3의 동일 영상 구성을 두고 CPU 쪽의 불변 입력만 재사용한다.

**바꿀 부분과 판정** · 관측의 고정값마다 처음 요청받은 시점에만 장면을 보유한다. 렌더러에는 현재 기하 판의 행을 한 번 게시한다. 기존 상자 트리 순회와 프레임 내 호스트 입력 문맥을 재사용한다. 7,210개 관측의 셀 요청 순서와 입력 지문, 60 Hz 시계, 변형·컷·다중 뷰 격리, 편집 복원이 유지되어야 한다. 반복 조작에서 장면 구성 시간이 줄지 않거나 다른 판을 재사용하면 기각한다. 최초 요청과 재방문을 구분한다.

**B4 우선 확인** · [요청 순서](evidence/04/b4/requests.json) 7,210건의 주소와 순서가 일치했다. CPU 수요 질의 중앙값은 구조물 FHD에서 1.92 → 0.47 ms, 사막 FHD에서 0.96 → 0.041 ms다. [반복 입력](evidence/04/b4/edit-cpu.json)의 장면 구성 비용은 두 장면에서 0.01 ms 미만이다. 최초 편집에서는 구조물 약 57 ms, 사막 약 302 ms가 들었다. CPU 구간 측정이며 GPU 완료와 실제 표시는 별개다.

### 5/6 · 발광선의 두께와 대기 원근

**사전 가설** · [구조물](evidence/04/b3/tower.png)의 고리 가장자리가 하늘에 묻히고, [사막](evidence/04/b3/basin.png)과 [근접 화면](evidence/04/b3/detail.png)의 원경은 거의 단색이다. B4의 합성 단계에서 발광 중심과 주변광의 응답을 분리하고, 하늘 방향을 따라 먼지와 구름의 흡수량을 바꾼다. 낮은 고도의 원경은 하늘의 각도 기반 실루엣으로만 그린다. 접촉부와 거친 표면의 밝기를 낮추고 반사된 빛은 유지한다.

**기대와 기각 조건** · 고리 안쪽의 눈금, 발광 틈과 모래의 등고선이 분리되고, 하늘과 지형의 경계에 깊이가 생겨야 한다. B3와 B4의 기하·입력·원본 출력 크기 및 선형 신호가 같아야 한다. 하늘의 실루엣은 충돌·그림자·간접광에 기여하지 않는다. 카메라 이동에 따라 화면에 붙는 무늬, 고리의 흰색 포화 재발, 네이티브 크기·측광·편집 회귀는 거부한다.

**B5 우선 확인** · [고리와 수직 신호](evidence/04/b5/tower.png), [원경과 모래](evidence/04/b5/basin.png), [부유체](evidence/04/b5/detail.png)를 Chrome의 WebGPU에서 원본 크기로 캡처했다. B3와 B5의 하늘과 재질은 광량 측정 뒤에 합성한다. 같은 9영역의 I 오차에 이 화면 효과를 개선분으로 합산하지 않는다.

### 6/6 · 주 화면 시간 표본이 부족할 때의 회복

**사전 가설** · [기존 시험실의 시간 관측](evidence/04/b5/admission.json)에서 WebGL 2의 240번 제출 중 유효한 타이머 결과는 30개의 서로 다른 제출에 해당한다. 모두 전체 시간만 있고 개별 패스는 알 수 없다. 시작 샘플 20.00 ms가 60개 창에 남아 있어, 직전 완료 지연이 9~11 ms인 구간에도 요청 16건에 한 번도 기회가 돌아오지 않았다. 첫 시각·미완료·가득 찬 큐와 명확한 주 화면 과부하는 계속 보류한다.

**변경과 판정** · 주 화면과 갱신을 구분한 유효 GPU 측정은 기존처럼 즉시 존중한다. 전체 시간 상한만 관측되는 장치는 60개가 쌓이기 전까지 [계약](contract.ko.md)의 직전 완료 지연과 단일 작업 규칙을 적용한다. CPU 지연을 GPU 시간으로 기록하지 않는다. 측정 종류는 섞지 않는다. 입력·대상·해상도·14 ms와 갱신 2 ms·최종 면 뒤 게시 규칙은 유지한다. 두 장치에서 차폐와 복구, 주 화면 우선순위, 부하·큐·잘못된 표본·다중 뷰·무효화, 고정 원본과 입력을 재검사한다. 조명 조사 결과를 못 얻을 때 숫자를 대입하지 않는다. 여섯 번째 변경 뒤 미달과 미실행은 기록한 채 종료한다.

## 우선 검증한 결과

사용자가 요청한 순서에 맞춰 노출, 편집과 조명 회복을 먼저 확인했다. [비교 화면](evidence/04/compare.html)은 저장소에서 브라우저로 바로 열 수 있다. 왼쪽의 비교 대상을 고르고 구분선을 움직인다. **원본 1:1**에서는 한 CSS 픽셀이 캡처의 한 픽셀을 나타낸다. 화면에 맞춰서 볼 때도 읽는 파일의 픽셀 수는 같다. 모든 캡처의 소스·뷰 지문과 네이티브 크기를 대조한다. B0의 정지 캡처는 B0 편집 검토와 별개로 연 세션이며 캐시의 게시 시점에 따라 픽셀이 달라질 수 있다.

### 고리와 사막

- 구조물 원본에서 고리의 고정된 41×41 픽셀 영역을 측정했다. [B2](evidence/04/b2/review.json)의 표시 휘도 255 비중이 양쪽 API에서 32.897%였다. [B3](evidence/04/b3/stills.json)와 [B5](evidence/04/b5/stills.json)에서 0%였다. 같은 위치의 평균 표시 휘도는 B3의 101.50에서 B5의 129.48로 올랐다. B5 전체 화면에서 255는 2,457,600픽셀 중 한 개다. 이 값은 PNG에 기록된 RGB로 계산했으며 선형 조도와 구분한다.
- [B3의 부유체](evidence/04/b3/detail.png)와 [B5의 부유체](evidence/04/b5/detail.png)는 광원과 기하를 유지했다. 재질에 묻힌 중앙선을 따로 조절하고 수평선의 농도와 원경의 광량을 나눴다. 능선은 하늘에 표현한 실루엣이라 가까이 접근할 수 있는 지형이 아니다.
- 전역 조명 역할은 [두 반구의 표면 반사와 노출 보상](../../../../packages/rendering/src/lighting/horizon.ts)에 있다. [예제의 화면 합성](../../../../examples/rendering/spatial-scan/aerial.ts)은 월드 위치, 최초 적중의 발광과 노멀, 시선과 하늘 가림을 받는다. [장면과 합성 연결](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts)은 두 장면과 두 장치에서 같다. `lighting.layers()`의 측정 버퍼는 대기·표면·번짐을 합성하기 전에 읽는다. 캡처의 밝기 변화 전체를 간접광 개선으로 계산하지 않는다.

### 독립 실행본의 편집과 원복

[B2](evidence/04/b2/edits.json)와 [B4](evidence/04/b4/edits.json)의 원본 조건에서 각 조작을 20회씩 측정했다. 다음 수치는 ms 단위의 입력부터 해당 뷰 키가 완료될 때까지다. p95는 20개 값의 19번째여서 가장 느린 첫 조작을 따로 적었다. 첫 편집을 숨기기 위한 사전 생성은 하지 않았다. B3에 화면 합성도 달라졌으므로 이 비교만으로 CPU 개선분을 모두 분리할 수 없다.

| API | 관측과 조작 | 편집 p95 B2 → B4 | 원복 p95 B2 → B4 | B4 첫 편집 |
| --- | --- | ---: | ---: | ---: |
| WebGPU | 구조물 스캔 끄기 | 99.14 → 36.31 | 99.25 → 35.74 | 118.13 |
| WebGPU | 사막 해 반전 | 340.55 → 34.30 | 324.75 → 33.86 | 365.94 |
| WebGPU | 근접 틈 끄기 | 327.98 → 34.44 | 325.07 → 31.82 | 355.03 |
| WebGL 2 | 구조물 스캔 끄기 | 98.33 → 46.02 | 99.42 → 37.70 | 78.61 |
| WebGL 2 | 사막 해 반전 | 323.48 → 31.17 | 320.38 → 30.56 | 335.46 |
| WebGL 2 | 근접 틈 끄기 | 316.38 → 33.80 | 314.22 → 32.81 | 339.11 |

### 조명 검증과 장치 복구

[시간 기록](evidence/04/admission.mjs)은 원래 시험실 실행에 계측만 추가한다. B5의 WebGL 2에서 같은 타이머 결과가 여러 번 돌아왔다. 240행 중 0번은 미측정이고 나머지 239행 중 제출 번호가 다른 값은 30개다. 시작 시각의 빈 값은 유효 표본이 아니다. 주 화면 비용을 직접 얻을 때는 느린 샘플 한 개도 무시하지 않는다. 전체 시간만 있는 상태에서 직전 완료 지연을 사용할 때는 동일 완료로 여러 작업을 발행할 수 없다. 두 번째 제출이 대기하면 새 작업을 보류한다.

- [기본 가시성](evidence/04/b6/chamber/webgl2-moments.json)에서 첫 유효 셀이 0부터 센 프레임 인덱스 16, 17, 13, 14, 18에 도착했다. 칸막이 뒤/열린 상태의 간접광 차이 비는 0.08036%다. [평균 거리](evidence/04/b6/chamber/webgl2-distance.json)에서는 0%였다. 둘 다 격리실 5% 기준을 통과했다.
- [WebGL 2 장치 복구](evidence/04/b6/chamber/webgl2-reset.json)에서 시험 컨텍스트를 잃기 전과 재생성 후 중앙의 64×64 수신면 간접광 평균이 각각 1.54712224였다. 양쪽 모두 첫 화면 게시 수 0이고 재생성은 한 번이다.
- [WebGPU](evidence/04/b6/chamber/webgpu-basis.json)와 [WebGL 2](evidence/04/b6/chamber/webgl2-basis.json)의 균일광 최대 상대 오차는 0.03453%, 여섯 방향 최대 절대 오차는 0.00408이다. 이 작은 실험으로 제품 전체의 2초 수렴을 판정할 수 없다.

- [WebGPU 기본 가시성](evidence/04/b6/chamber/webgpu-moments.json)과 [평균 거리](evidence/04/b6/chamber/webgpu-distance.json)의 칸막이 뒤/열린 상태 비는 각각 0.08036%, 0%였다. [복구 시](evidence/04/b6/chamber/webgpu-reset.json) 수신면 간접광 차이는 0이었다. [시간 기록을 다시 켠 WebGL 2](evidence/04/b6/admission.json)에서도 5개 입력을 모두 완료했다. 첫 유효 프레임 인덱스는 19, 17, 15, 13, 16이었다. 이 별도 실행의 수치를 앞의 수치와 섞지 않았다.
- WebGL 2 복구, WebGPU 시험실, B4의 마지막 편집 조작과 B6 첫 검토에서 먼저 실행 중인 기기 작업의 잠금 대기가 만료됐다. 마감된 요청은 장치에 제출되지 않았다. 실행 중인 잠금을 건드리지 않고 같은 빌드와 입력을 사용해 빈 항목만 재개했다. `.failed-*`는 이력에 남긴다.

### B2에서 끝까지 실행한 범위

[장시간 측정](evidence/04/b2/result.json)은 독립 실행본에서 A와 B2 각 30회, [다시 연 B0](evidence/04/b2/previous.json) 30회다. B2에서 처리율과 완료 간격을 함께 충족한 구간은 WebGPU 0/60, WebGL 2 3/60이다. 표시 증거는 없다. [대조표](evidence/04/b2/comparison.json)의 회차별 차이를 B6의 수치로 사용하지 않는다.

[이동 및 편집 검사](evidence/04/b2/audit.json)에서 5개 관측 × 2개 API × 4구간 × 720시각의 피복·발광·입력 비교와 무효 값·이전 세대 검사에서 오류가 없었다. 별도로 10조건에서 24개 시각씩 총 240개를 뽑아 선형 간접광과 전체광을 비교했으며 회귀가 없었다. 정지 시한 안에 신뢰도 0.8을 충족한 픽셀은 없었다. B2의 WebGL 2 [격리실](evidence/04/b2/chamber/)은 기본 가시성, 평균 거리, 복구 전 세 경우 모두 첫 셀을 받지 못했다. 실패로 남은 기록의 비율 또는 복구 차이는 미측정이다.

### B6 네이티브 화면

[검토한 20조건](evidence/04/b6/review.json)은 5개 관측 × 2개 API × 2개 호스트다. 첫 직접광, 원래 관측의 하이브리드 화면, 한 번 이동한 뒤 값 편집과 원복, 직접광과 하이브리드 전환, 닫고 다시 열기의 키와 해상도가 일치했다. 세로 FHD는 1080×1920, 가로 FHD는 1920×1080이고 원본 세 관측의 크기도 그대로다. 편집과 원복은 같은 이동 시점의 두 화면을 비교했다. 최초 화면과 원복 화면은 카메라 시점이 다르다.

| 독립 실행본 WebGPU | 네이티브 크기 | 정지 사진에서 참조한 월드 셀 수 WebGPU / WebGL 2 |
| --- | ---: | ---: |
| [거대 구조물 원본](evidence/04/b6/tower.png) | 1280×1920 | 0 / 0 |
| [거대 구조물 FHD](evidence/04/b6/tower-fhd.png) | 1080×1920 | 2 / 0 |
| [검은 사막 원본](evidence/04/b6/basin.png) | 2582×1080 | 3 / 3 |
| [검은 사막 FHD](evidence/04/b6/basin-fhd.png) | 1920×1080 | 4 / 2 |
| [부유체 근접](evidence/04/b6/detail.png) | 1400×1960 | 4 / 2 |

초기 B0와 중간 B2의 문제는 달랐다. [B0](evidence/04/b0/review.json) 독립 실행본 WebGPU의 원본 구조물에서 다리·벽·고리 영역의 평균 표시 휘도는 각각 60.03, 53.67, 85.05였다. B2는 밝기를 올리면서 고리가 포화됐다. B6에서는 40.95, 84.72, 129.48로 가까운 다리, 뒤쪽 벽, 발광선의 명암이 분리됐다. 이 값은 고정된 사각형의 평균으로 선 한 가닥의 밝기를 뜻하지 않는다.

[사진별 조명 상태](evidence/04/b6/publication.json)를 픽셀 신뢰도와 분리했다. 구조물 원본의 고리 영역 평균은 양쪽 호스트와 양쪽 API에서 129.48이고 휘도 255인 픽셀은 없다. 이때 독립 실행본의 주 화면 측정 p95는 각각 15.27, 26.10 ms였다. 이 관측에서는 네 경우 모두 연결된 셀이 없었다. 따라서 고리가 읽히고 벽 명암이 살아난 것은 하늘 조명과 최종 합성의 효과다.

같은 API와 시점에서 두 호스트의 정지 화면 10쌍 중 8쌍은 RGB가 일치했다. WebGL 2 사막 FHD와 사막 원본은 0~255 범위의 채널별 평균 절대 차이가 각각 0.0521, 0.0268이고 최대 차이는 20, 19다. FHD에서는 두 호스트가 연결한 셀이 2개와 6개였다. 사막 원본은 양쪽 모두 3개였으므로 개수만으로 차이의 원인을 알 수 없다. 서로 다른 세션의 사진을 동일한 캐시 상태로 간주하지 않는다.

### B6 편집 반응

[원본 조작 480건](evidence/04/b6/edits.json)은 모두 올바른 상태를 반환했다. 각 칸은 빈 세션에서 편집과 원복을 20회씩 번갈아 실행한 결과다. 단위는 ms다. 첫 편집을 포함하며 GPU 완료를 통지한 시각까지 잰다. p95 기준 33.33 ms 이하인 경우는 편집·원복을 따로 세어 8/24다. [B0](evidence/04/b0/edits.json)와 [B2](evidence/04/b2/edits.json)는 각각 0/24다.

| 대상 | API | 독립 실행 편집 / 원복 p95 | 에디터 편집 / 원복 p95 | 첫 편집 독립 실행 / 에디터 |
| --- | --- | ---: | ---: | ---: |
| 구조물 `gain` | WebGPU | 35.78 / 36.55 | 38.41 / 36.63 | 121.85 / 121.06 |
| 전경 `sunSide` | WebGPU | 25.40 / 24.05 | 31.26 / 29.74 | 344.73 / 344.50 |
| 근접 `seam` | WebGPU | 34.34 / 26.18 | 25.07 / 25.51 | 344.12 / 348.19 |
| 구조물 `gain` | WebGL 2 | 42.51 / 35.47 | 38.10 / 37.74 | 90.93 / 82.77 |
| 전경 `sunSide` | WebGL 2 | 37.71 / 39.21 | 33.18 / 33.74 | 350.69 / 459.61 |
| 근접 `seam` | WebGL 2 | 332.39 / 37.19 | 38.06 / 34.43 | 332.39 / 338.27 |

WebGL 2에서 1초를 넘긴 경우가 세 번 있었다. 독립 실행의 전경 세 번째 원복이 1,336.77 ms, 근접 세 번째 편집이 1,332.75 ms, 에디터의 근접 네 번째 원복이 1,343.26 ms다. 독립 실행 근접의 편집 중앙값은 24.14 ms다. 느린 두 번이 있는 20개 중 19번째는 332.39 ms가 된다.

이 조작의 [두 번째 세션](evidence/04/b6/repeat/webgl2-detail-2.json)과 [세 번째 세션](evidence/04/b6/repeat/webgl2-detail-3.json)에서 같은 실행본·기기·해상도 및 순서를 확인했다. 첫 편집은 각각 1,689.93 ms와 371.81 ms, 편집 p95는 38.91 ms와 63.93 ms다. 80건의 별도 재현은 앞선 480건에 섞지 않았다. 입력 요청과 해당 키의 완료만으로 긴 지연이 브라우저·CPU·그래픽 드라이버 중 어디서 발생했는지는 구분할 수 없다.

```sh
for n in 2 3; do
  node --import tsx "$e/native.mjs" "$work/scan6" "$work/detail6-$n" webgl2 detail standalone edits
done
```

### B6의 2초 수렴과 광량

[정지 시계 검산기](evidence/04/still-check.mjs)를 전체 이동 검사와 분리했다. B2에서 두 검산기의 결과가 10조건 모두 일치했다. 원래 관측과 대조하는 값은 최초 적중, 발광, 제어값과 시점이다. 신뢰도를 매 프레임 모든 픽셀에서 구하고 8×8 단위로 개수만 합친다. 마지막 한 장의 값이나 게시 셀의 개수로 대체하지 않는다. 첫 제출 뒤부터 2.5초 동안 관측하며 2초를 넘긴 결과는 기한 안에 포함하지 않는다. 이 계측은 매번 GPU 완료를 기다리고 요약값을 읽으므로 제품의 갱신 시점과 달라질 수 있다.

독립 중심 광선과 화면 피복의 차이를 감안해도, [2초 진단](evidence/04/b6/still.json) 10조건 중 신뢰도 0.8 이상인 유효 표면이 90%에 도달한 조건은 0개다. 1,060회 중 기한 내 813회에서 기준을 넘긴 픽셀은 한 개도 없었다. 정지 전 구간의 무효 값과 오래된 세대의 게시도 각각 0건이다. 신뢰도가 조금이라도 양수인 화면 수신면 비중의 최댓값은 WebGPU 사막 FHD 8.37%, 원본 6.33%, 근접 34.74%다. 다른 일곱 조건은 0%였다. 사진 촬영 때 사막의 셀이 이미 연결된 사례와 검증용 연속 읽기에서 늦어진 사례를 함께 보존한다.

[구조물 WebGPU](evidence/04/b6/webgpu/tower-fhd.json)와 [WebGL 2](evidence/04/b6/webgl2/tower-fhd.json)의 FHD 전체 화면에서 A 대비 간접광 오차가 각각 41.47% 줄었다. [사막 WebGPU](evidence/04/b6/webgpu/basin-fhd.json)와 [WebGL 2](evidence/04/b6/webgl2/basin-fhd.json)에서는 27.42%, 23.92% 줄었다. 이 값은 [두 시드 평균에 대한 선형 휘도 오차](../../../../packages/rendering/src/lighting/metrics.ts)의 변화율이다. FHD의 전체 화면 오차와 원본의 지정 영역 중앙값을 구분한다.

[광량 검산 결과](evidence/04/b6/quality.json)는 256 SPP씩 시드 두 개의 평균 R에 대한 A와 B6의 오차를 비교한다. 노출과 합성 전의 선형 RGB를 휘도로 바꾸고 영역마다 절대 오차 합을 기준 신호의 크기로 정규화했다. 원본의 지정 영역은 구조물 다리 하나, 사막의 어깨와 부유체 왼쪽 두 곳이다. 지정 영역 오차의 중앙값으로 감소율을 계산한다. 기준 영상은 시험에서만 읽는다.

| API | 구조물 A → B6 | 감소율 | 사막 A → B6 | 감소율 |
| --- | ---: | ---: | ---: | ---: |
| [WebGPU](evidence/04/b6/webgpu/summary.json) | 1.0000 → 0.6424 | 35.76% | 1.0000 → 0.2624 | 73.76% |
| [WebGL 2](evidence/04/b6/webgl2/summary.json) | 1.0000 → 0.6424 | 35.76% | 1.0000 → 0.4402 | 55.98% |

- [A·B의 선형 자료](evidence/04/b6/signals.json) 20건을 검산했다. A의 채널 지문은 B0와 모두 같았다. 열 쌍 모두 A와 B의 표면 마스크 차이는 0픽셀이다. 독립 중심 광선과의 차이는 별도로 기록했다. 원본 9영역과 다섯 관측의 전체 화면에서 전체광·간접광 오차가 허용치보다 커진 곳은 없었다.
- 이 선형 채널의 마지막 완료 시각은 2,002.5~2,024.5 ms다. 이때도 최고 신뢰도는 0.7261이었다. 2초 판정에는 별도 정지 시계 검사를 썼다. WebGPU 사막 FHD·전경·근접에서 2초 내 참조한 셀의 나이 p95는 각각 1,366, 1,329, 1,311 ms다. 셀을 참조하지 못한 일곱 조건의 나이는 미측정이다.
- B6가 사용하는 화면 기반 환경 조명은 셀을 처음 받기 전부터 작동한다. 현재의 간접광 오차 감소를 월드 셀의 기여로만 해석할 수 없다. 자연스러운 명암과 신뢰도 높은 공간 캐시를 서로 다른 항목으로 본다.

**04 종료** · B0를 복원 기준으로 보관하고 B6를 워크트리에 남긴다. 변경안 6개를 모두 사용했다. 정지 화질과 편집 동작은 확인했지만 수렴과 입력 지연은 미달이며, 사용자 요청에 따라 B3~B6의 장시간 처리율 반복을 보류했다. [실행 명령과 재개 지점](progress.ko.md#quality-review)에 미실행 항목과 다음 확인 대상을 적었다.
