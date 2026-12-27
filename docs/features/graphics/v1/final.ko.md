# Graphics v1 · 05 Ultra 독립 검증

> 이 문서는 최초 04 결과를 독립 검증한 시점의 기록이다. 후속 실기와 잔여 조건은 [04 재개 결과](recovery.ko.md)와 [16개 설정 비교](measurements/recovery/costs.html)에 있다.

[03 구현](implementation.ko.md) · [04 측정 조건](measurement.ko.md) · [04 결과](results.ko.md) · [05 수치 원장](measurements/audit-05.json) · [화면 비교](measurements/frames/index.html#taa) · [미완료와 재개 조건](#remaining)

**1~4순위의 합성은 두 기록 장치에서 통과했다. 04에서 채택한 WebGPU 3개 설정의 판정을 재현했다. 두 API 공통 성능 목표는 미완료다.** 2026-12-27, 기존 `graphics-v1-03` 워크트리의 `bec87a5e`에서 시작했다. 05에서는 실기 횟수를 늘리지 않고 해당 워크트리에 보관한 04 원자료와 Git의 압축본을 대조했다. 새 수정의 비용과 화질을 실기로 측정한 값은 없다. 기본값은 그대로다.

## 1. 설정별 판정

Apple M1 Max 32 GiB, Chrome 159.0.8154.113, Metal 한 환경의 04 기록이다. 수치는 GPU 시간의 회차별 p95를 5회에서 구한 중앙값(ms)이다. 예열 60장 뒤 정지 60장, 초속 46 m 이동 120장, 정지 60장을 사용했다. 원본은 내부 비율 1이고 ⅔는 각 축을 올림했다. [화면·비용 기준](measurement.ko.md#채택-기준)과 [변경 순서](measurements/choices.ko.md)를 그대로 적용했다.

| WebGPU | 기준 | 첫 후보 | 둘째 후보 | 다시 계산한 결론 |
| --- | ---: | ---: | ---: | --- |
| 720p 원본 공간 | 14.740273 | 12.780221 | 12.144730 | **17.61% 감소**. 첫 후보의 순서 대조가 미달해 상한과 날씨 기울기 재사용을 결합 |
| 720p 원본 TAA | 16.358791 | 11.884487 | 12.853556 | 미달. 첫 후보의 정지 변동이 6.89160에서 6.96276으로 증가. 둘째는 순서 대조 p50 비가 0.95517·0.95716으로 상한 0.95 초과 |
| 720p ⅔ 공간 | 10.932377 | 13.293715 | 12.995679 | 미달. 둘 다 기준보다 느림 |
| 720p ⅔ 복원 | 11.533950 | 12.593392 | 13.383630 | 미달. 둘 다 비용 초과. 첫 후보는 정지 변동과 이동 RGB p99도 초과 |
| 1080p 원본 공간 | 19.348830 | 16.338125 | 성공 후 종료 | **15.56% 감소**. 그림자 상한 |
| 1080p 원본 TAA | 21.660086 | 21.441840 | 18.395468 | **15.07% 감소**. 이력 보정과 그림자 상한 |
| 1080p ⅔ 공간 | 11.878069 | 12.670847 | 11.984444 | 미달. 둘 다 기준보다 느림 |
| 1080p ⅔ 복원 | 12.556852 | 12.563932 | 12.483808 | 미달. 둘 다 10% 절감 실패. 첫 후보는 이동 RGB p99가 2로 상한 1 초과 |

세 설정은 [명시적으로 선택](results.ko.md#적용-위치)한다. `boundedTaa`는 720p에서 그림자 상한만, 1080p에서 이력 보정과 상한을 사용했다. 채택한 720p 원본 공간의 유휴 p95는 순서별로 3.46%·3.29% 늘었다. 최대 동시 할당 추정은 720p에서 10.5 MiB와 130 KiB, 1080p 두 설정에서 각각 130 KiB 늘었다. 실측 VRAM과 자유 재생 FPS는 이 자료에 없다.

## 2. 구현과 통합에서 확인한 동작

| 영역 | 독립 검증과 근거 | 05에서 확인한 경계 |
| --- | --- | --- |
| 1 · 깊이·표면·HDR | [직접 작성한 v1 호출 원본](../../../../packages/rendering/tests/graphics-final-frame-ground.test.ts)을 새 등록표에서 연다. 계약 생략판과 작성 순서를 뒤집은 판도 검사한다. | WGSL·GLSL에서 193×117 출력과 129×78 내부의 자원 8개, 메시·수식·지면의 동일한 5개 첨부, 최초 지우기와 이후 읽기, 복원·톤 매핑·표시 1회를 대조했다. 모션 누락, 색 첨부 한도 27, 필수 형식 누락을 거부했다. |
| 2 · 지면·재질 | [격자 회귀](../../../../packages/rendering/tests/graphics-final-frame-ground-grid.test.ts)와 [주행 광선](../../../../examples/rendering/graphics/verify/surface.mjs)을 따로 계산했다. | 2.8 km 위치에서 0.8 m 바닥과 0.1 m 세부 격자로 경사면과 62.5 mm 변위를 복원했다. 본선의 세부 원점은 카메라를 따라 0.25 m 격자에서 −92 m까지 이동했다. |
| 3 · 시간축·해상도 | [두 뷰의 수락·재시도](../../../../packages/rendering/tests/graphics-final-temporal-light-receipts.test.ts)와 [지연·결측·단계 전환](../../../../packages/rendering/tests/graphics-final-temporal-light.test.ts)을 대조했다. | 각 기록 장치에서 128개 요청으로 197×103 출력, 내부 132×69 → 116×61 → 99×52 → 116×61과 37번 투영 컷을 확인했다. 비용은 가상 입력이다. |
| 4 · 대기·구름·조명·그림자 | [세 독자의 같은 완성본](../../../../packages/rendering/tests/graphics-final-temporal-light.test.ts)과 [04 주기 원자료](../../../../examples/rendering/graphics/verify/records.mjs)를 검사했다. | 옵션 생략과 명시적 false의 계획·출처가 같다. 문자열 'false'는 거부한다. AO·셔터와 세 옵션을 함께 켜고 직접광·안개·공중 원근의 그림자 판, 풍속과 누적 변위를 대조했다. |

### 발견한 결함과 수정

- **멀리 옮긴 정사각 격자가 거부됐다.** 두 축의 끝점에서 간격을 구할 때 반올림이 달랐다. [간격 계산](../../../../packages/rendering/src/features/field/raster.ts)을 지면 계획과 필드 게시에서 공유한다. 좌표의 산술 오차와 마지막 행의 10⁻⁸셀 한도를 동시에 적용한다. 한 축만 10⁻¹⁰ m 바꾼 경우와 큰 원점에서의 실제 비정사각 격자는 계속 거부한다.
- **같은 시각의 이전 제출을 다음 요청에 다시 귀속할 수 있었다.** [제출 영수증](../../../../packages/rendering/src/host/view.ts)에 원래 요청의 `sequence`를 보존한다. [시간축 수락](../../../../packages/rendering/src/host/temporal.ts)과 [증거 연결](../../../../packages/rendering/src/integration/evidence.ts)이 다른 순번을 거부한다. 기존 선언 원본은 열린다. 순번을 증명할 수 없는 과거 실행 영수증은 새 검사에서 거부한다. 정상 재시도는 같은 결과를 반환한다.

[03 통합 검사](contract.check.mjs)에서 두 장치 모두 1392×600과 928×400을 처리했다. 같은 뷰에서 크기 변경과 컷을 거친 이력 유효성은 0·1·1·0·1이다. [원래 측정판과 최종 소스의 재연결](../../../../examples/rendering/graphics/relink.ts)도 23개 설정 × 두 경로에서 일치했다. 첫 프레임의 계획과 정규화한 파이프라인 비교다. 수정 후 실기에서 프레임 전체가 동일하다는 판정까지 확대하지 않는다.

## 3. 보관 자료를 다시 계산한 방법

[독립 실행기](../../../../examples/rendering/graphics/verify/audit.mjs)는 Node 내장 모듈과 05 검산 파일만 사용한다. 엔진, 04 계산기와 판정기를 참조 계산에 불러오지 않는다. [입력 명세](measurements/input.json)의 SHA-256, 원본 파일 네 개와 마스크 해시, 장치·브라우저·빌드·세션·캡처 대응, 순번과 표본 수를 확인한다. 720p와 1080p의 동결 마스크를 [그대로 보관](measurements/masks/)해 다른 체크아웃에서도 광선·선형 지표를 다시 계산할 수 있다.

- **장치 시간**. WebGPU 기준 40회와 후보 75회에서 예열을 뺀 27,600건이 유효했다. [정수 ns로 정렬한 패스 구간](../../../../examples/rendering/graphics/verify/clock.mjs)의 오른쪽 끝을 연장해 중첩을 한 번만 센다. 240개 중 228번째 값이 p95다. CPU 준비·제출·유휴·요청, 업로드와 최대 할당 추정도 보관값에 대조했다. [영역별 구간](../../../../examples/rendering/graphics/verify/areas.mjs)은 모든 시작·종료 시각으로 잘라 별도 계산했다. 23개 설정의 p50·p95가 [04 표시 정밀도](measurements/groups.ko.md)인 0.001 ms에서 일치했다. 겹치는 네 구간을 더해 전체 비용으로 쓰지 않는다.
- **화면과 지면**. 720p·1080p의 35개 캡처 8,400장에 쓰인 고정 표본 좌표에서 카메라 광선을 다시 만들었다. 상자는 면 교차, 구는 중심과 광선 사이의 수직 거리, 바닥과 돌출면은 평탄 영역의 위치로 구분했다. 선택한 역깊이 1,168,638건에서 상대 오차 0.001 초과가 없었다. 접점 955,385건의 최대 오차는 0.081781 mm였다. 작은 입력은 별도로 90p 770,136건, 180p 789,720건을 대조했고 접점 최대 오차는 각각 0.742504·0.316015 mm 미만이었다.
- **시간축 화질**. 정지 두 구간은 픽셀마다 온라인 누적 분산을 구했다. 가림 해제 후 3회의 휘도 오차는 같은 API와 출력에서 지터 없는 원본 공간 참조와 비교했다. 1080p 원본 TAA의 정지 표준편차 평균은 6.85401 → 6.82591, 가림 해제 절대오차 p95는 70.4974 → 63.1336 cd/m²였다.
- **조명 반응**. 150번에 바람이 바뀌었다. 구름 그림자·하늘·구름 돔·환경광의 첫 반응은 각각 151·153·155·155번이었다. 240프레임의 완성 횟수 32·32·32·8, 최대 간격 8·8·8·30, 최대 원본 나이 8·8·9·29를 확인했다. 캡처에 남은 복사본·혼합률·판과 주기 이력이 본선 기록과 같았다.

### 화면 전체와 국소 열화

[표시 RGB 검산기](../../../../examples/rendering/graphics/verify/rgb.mjs)는 프레임의 크기와 SHA-256을 대조한 뒤 두 영상의 시간 차분을 각각 구한다. 이동 시작 시 119→120번을 포함한다. 정지·이동·전체와 경계·평면·가림 해제 영역별로 평균, p99, 최대 오차와 위치를 비교한다. 초기 비교 4건에는 최초 차이 위치가 없다. [파일별 집계](measurements/rgb-05.json)의 `rgbPass`는 색 기준 통과 수다. 다른 복원 방식과의 진단, 직전 후보와의 비교, API 사이의 비교도 포함하므로 성능 채택 수와 구분한다.

| 원자료 | 프레임 | 비교와 판정 |
| --- | ---: | --- |
| 720p·1080p 본선 | 8,400 | 기준 대비 32건, 직전 후보 대비 6건, API 간 12건. 43,130,880,000채널의 비교 통계가 모두 일치했다. |
| 90p·180p 사전 검사 | 11,520 | 7건. 본선과 합치면 19,920장, 57건, 43,296,768,000채널에서 해시·통계 불일치 0건이다. |
| 별도 낮 장면 RGBA | 297 | 04에 개별 해시가 없어 크기와 세션, 반복된 173장의 바이트 일치까지만 확인했다. |

본선 비교 50건 중 38건이 표시 색 기준에 들었다. 미달한 12건 중 9건은 서로 다른 복원 방식과 원본 공간 참조의 진단이다. 같은 설정의 후보가 기준을 넘은 세 건은 모두 ⅔ 시간축의 첫 이력 보정이다. 이동 오차 p99는 720p WebGPU와 WebGL 2에서 각각 4, 1080p WebGPU에서 2였다.

**국소 열화는 남아 있다.** 채택한 1080p TAA의 가림 해제 표본 14,730개 중 2,723개는 선형 오차가 줄었고 9,944개는 같았으며 2,063개는 커졌다. [표본별 차이 시험](../../../../examples/rendering/graphics/verify/audit.test.mjs)에서 [124번 (1000, 624)](measurements/frames/taa/124-after.png)의 오차는 1,755.7668 → 7.7112, [195번 (1065, 624)](measurements/frames/taa/195-after.png)는 378.1732 → 608.9996 cd/m²였다. 각각 구와 기둥 뒤가 드러난 첫 프레임이다. 고정 마스크의 표본 수이며 전체 화면의 열화 비율로 환산할 수 없다.

<a id="remaining"></a>

## 4. 미완료와 재개 조건

이후의 실기·개선은 [04 재개 기록](recovery.ko.md)에 구분한다.

| 구분 | 이번 자료로 남는 한계 | 재개 시 확인할 것 |
| --- | --- | --- |
| WebGL 2 | 기본 경로의 첫 소형 타이머는 8/120이다. 당시 탈락 112건은 원시 쿼리 수치가 남아 있지 않다. 별도 명령 경로의 90p는 두 번 모두 13/120, 180p는 5/120과 1/120이다. 720p 진단 20회의 쿼리 4,800개는 모두 같은 요청의 벽시계 +0.35 ms를 넘었다. 후보 GPU 비용과 1080p는 미실행이다. | [타이머 자격](measurements/probes.ko.md)부터 해결한다. 단일 제출의 실제 구간을 식별하는 경로로 필드·소형 장면·320×180·720p를 순서대로 통과해야 한다. 유휴 시간이나 WebGPU 결과를 대입하지 않는다. |
| 순서 대조 8세트 | AB·BA의 실행 신원, 순번, 유휴·요청 시간, 유효 표식과 비율을 대조했다. WebGPU 2,400건과 WebGL 2 1,440건의 판정 표식은 각각 유효와 결측이었다. 각 대조의 GPU 구간과 조명 이력은 당시 실행 중 검사 후 저장되지 않았다. | 05에서 [새 기록](../../../../examples/rendering/graphics/pairs.ts)에 원래 타이밍과 주기·조명·캐스케이드를 보존한다. [직렬화와 실패 예](../../../../examples/rendering/graphics/pairs.test.ts)를 확인했다. 과거 증거는 소급해 채우지 않았고 새 수집 경로는 아직 실기로 돌리지 않았다. |
| 1 · 표면 | 04는 선택한 광선의 깊이와 표시 전 휘도를 남겼다. 전체 G-buffer와 선형 색 패치는 저장하지 않았다. | 평면 법선·거칠기, 근평면 교차와 순서 반전, 0.18·1·4 고정 계조의 감마·하이라이트를 실기 픽셀로 비교한다. |
| 2 · 지형 | 두 평탄 영역의 92 m 이동을 확인했다. 2.8 km 격자 수정은 CPU에서 확인했다. | 급경사·곡면과 외곽 자갈의 접지, 장거리 이동 후 재질·산포 연속성을 실기에서 검증한다. |
| 3 · 시간축 | 720p TAA와 두 출력의 ⅔ 공간·시간축 총 5개 설정은 후보 2개를 소진했다. 실제 주행의 배율은 고정했고 셔터를 껐다. | 가림 해제 시 지터가 전경에 닿는 위치와 이력 선택을 분리한다. 새 실험에서는 전환 직후 이력·셔터·지연 표본을 함께 관측한다. |
| 4 · 빛 | 하늘과 단색 필드의 소형 기록 일부는 전체 픽셀 대신 첫 값·개수·최대 오차를 남겼다. 본선의 각 독자도 공통 판 하나로 요약됐다. ⅔ 비용 목표가 남아 있다. | 원시 읽기와 독자별 판을 보존하고 구름 추적·체적 적분이 겹치는 프레임을 분리한다. 수식 형상의 별도 광원 투영이 없는 경우 수광만 확인한다. |

**중단 조건을 유지한다.** 동일 입력을 다시 돌려 실패한 값을 교체하지 않는다. 04의 [마지막 요청과 중단 이력](results.ko.md), 기존 회차와 후보 횟수를 이어받는다. 두 API 공통 기본값, 다른 장치에서의 성능, 작품 전체 적용은 보류한다. 5~7순위와 데모 제작은 이번 검증 범위 밖이다.

## 5. 재현

Node 22.16.0으로 워크트리 루트에서 실행했다. 아래 단계는 브라우저와 GPU를 열지 않는다.

### Git에 보관된 자료만 사용

```sh
v=examples/rendering/graphics/verify
d=docs/features/graphics/v1/measurements
node --test --test-reporter=spec "$v"/*.test.mjs
node "$v/audit.mjs" > /tmp/graphics-v1-audit.json
diff -u "$d/audit-05.json" /tmp/graphics-v1-audit.json
node "$v/areas.mjs" > /tmp/graphics-v1-areas.txt
node --import tsx examples/rendering/graphics/groups.ts "$d"/webgpu-*-{baseline,bounds,weather,surface,boundedTaa}.json.gz > /tmp/graphics-v1-04-areas.txt
LC_ALL=C sort /tmp/graphics-v1-04-areas.txt | diff -u - /tmp/graphics-v1-areas.txt
```

마지막 두 줄은 zsh·bash용이다. 05에서 구한 수치와 04 출력의 비교를 마지막에 수행한다. 압축본만으로 실행하면 표시 색은 보관 통계를 사용한다. [독립 시험](../../../../examples/rendering/graphics/verify/audit.test.mjs)은 한 API 누락, 순서 대조 누락, 재사용 세션, 제출 혼동, 빈 필수 패스, 측정·기대값 동시 변조, 1 mm 초과 등을 거부한다.

### 같은 워크트리의 원본까지 사용

```sh
v=examples/rendering/graphics/verify
d=docs/features/graphics/v1/measurements
node "$v/audit.mjs" --raw > /tmp/graphics-v1-raw.json
diff -u "$d/audit-05.json" /tmp/graphics-v1-raw.json
node "$v/rgb.mjs" > /tmp/graphics-v1-rgb.json
diff -u "$d/rgb-05.json" /tmp/graphics-v1-rgb.json
```

`artifacts/graphics-v1-04/`의 실행별 JSON, 마스크 및 프레임이 필요하다. 누락 시 해당 검사를 중단한다. 두 수치 실행의 표준 출력은 바이트 단위로 같았고 작은 해상도의 추가 진단은 표준 오류로 분리했다. 최초 720p 기준 캡처에는 빌드 지문이 없어서 세션·입력·장치·시작 계획과 별도 본선의 빌드를 대조했다. 가장 이른 90p·180p WebGPU 기준 캡처에는 드라이버 프로필도 없어 원래 HEAD `3d29f34a`를 대조했다.

### 엔진 회귀와 기존 검사

```sh
npm --prefix packages/rendering run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node --import tsx --test --test-concurrency=3 --test-reporter=spec packages/rendering/tests/*.test.ts
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test --test-concurrency=1 --test-reporter=spec examples/rendering/graphics/*.test.ts
node --import tsx docs/features/graphics/v1/contract.check.mjs
for step in recheck verdict report relink; do node --import tsx "examples/rendering/graphics/$step.ts" || break; done
npm --prefix packages/compose run prebuild
npm run build:core
npm run check:public-api
node --import tsx --test --test-reporter=spec tests/docs.test.ts tests/ta-docs.test.mjs
```

- 렌더링 패키지 521건, 계측 35건, 독립 검산 12건 통과. 렌더링·예제 타입 검사, 코어 빌드와 공개 진입점 95개 분류 검사, 03 통합 및 04 보관 자료 검사도 통과했다.
- 이 워크트리에는 Passage가 없다. 기본 체크아웃의 당시 로컬 `examples/passage`에서 TS·WGSL·JSON을 임시 폴더에 복사하고 기존 오디오를 읽기용으로 연결했다. 이 워크트리의 패키지와 렌더링 설정으로 `npm test` 22건이 통과했다. 작품 소스와 음원은 변경하거나 커밋하지 않았다. 이 보조 시험에는 별도 작품 파일이 필요하다.
- 전체 문서 검사 6건 중 4건 통과, 상대 링크와 색인 도달성 2건 실패. 수정 전후의 끊긴 링크 139개와 미연결 문서 4개가 목록까지 같았다. Graphics v1에서 새로 발생한 실패는 없다.

### 별도 Passage 복사본으로 확인한 방법

해당 워크트리가 기본 체크아웃의 `.worktrees/graphics-v1-03`에 있을 때 사용한 zsh·bash 명령이다. 임시 폴더에서 작품의 기존 테스트만 실행한다.

```sh
tmp=$(mktemp -d)
mkdir -p "$tmp/examples/passage"
ln -s "$PWD/packages" "$tmp/packages"
ln -s "$PWD/node_modules" "$tmp/node_modules"
ln -s "$PWD/examples/rendering" "$tmp/examples/rendering"
cp tsconfig.json "$tmp/"
cp ../../examples/passage/*.{ts,json,wgsl} "$tmp/examples/passage/"
ln -s "$PWD/../../examples/passage/audio" "$tmp/examples/passage/audio"
npm --prefix "$tmp/examples/passage" test
```
