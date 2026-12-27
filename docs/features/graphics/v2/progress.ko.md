# Rally 07 · 03 Ultra 구현 기록

[계약](contract.ko.md) · [통합 인수 기준](acceptance.ko.md) · [그래픽스](architecture.ko.md) · [모델링](../../procedural-modeling/architecture-v4.ko.md)

[조명과 반사의 기본 품질](../../../improvements/lighting-and-reflections/defaults.ko.md)은 별도의 미해결 과제다. 아래 실기 화면에는 Rally 07용 조명, 프로브, 바닥 차폐와 시간 복원 설정이 들어간다.

## P0 · 변경 전 대조

`main` `9c1b89ac`의 새 워크트리에서 Node 24.18.0으로 [준비와 비교](verification/rally-07.ko.md)를 실행했다. [결과](verification/03/baseline.json)의 네 윤곽, 기본·편집 GLB와 이동 600쌍이 기존 값과 일치했다. 자동 축소 201회, 선택 27,000건 일치, 최대 1px다.

기존 `capture`와 공용 `withGpuPage`가 한 프로세스에서 같은 잠금을 중복 획득해 최초 브라우저 진입 전에 중단됐다. 반납을 확인하고 `83638647`에서 단일 획득으로 수정했다. 잠금과 회귀 시험 15개 통과 후 단독 실행을 확인하고 [WebGL 2 10장](verification/03/before.json)을 새로 촬영해 모든 PNG 지문을 대조했다. 아래는 그중 한 장이다. 전체 촬영표와 04 측정은 별도다.

![기준 전방 ¾](verification/03/m0r0.png)

검수용 실차·시편 RAW, 회색 카드·구와 촬영 보정, 독립 보류 환경은 미확보다. 공개 HDRI는 조명 개발 자료로만 쓴다. 사진 적합 판정은 보류한다.

## P1 · 표시한 차와 편집 원본

[연결표](../../../../examples/procedural-modeling/rally/binding.ts)는 배치마다 편집 권한, 부품 경로, 마감, 좌표와 광학 판을 검사한다. 앞 펜더는 편집 원본의 `left/flare` 또는 `right/wing`에 연결한다. 같은 메시를 사용하는 메달과 칼라에는 별개의 마감을 유지한다. 형상 지문, 조립 지문, 촬영 환경과 마감 지문, 파일 교체 판은 각각 독립적이다.

[편집기](../../../../examples/procedural-modeling/rally/viewer.ts)는 표시 시점의 상세본을 임대한다. 장치가 제출을 확인한 뒤에 `ModelFrame`과 선택본을 갱신한다. 전면 펜더를 클릭하면 원본 패치와 매개변수가 보인다. Alt를 누른 채 클릭하면 유리를 통과한다. 소유자가 다르거나 장치 세대가 끝난 토큰으로는 다시 선택할 수 없다.

## P2 · 형상과 빛의 분리

### M1의 기하

[앞](../../../../examples/procedural-modeling/rally/source/front.source.json) 32패치와 [뒤](../../../../examples/procedural-modeling/rally/source/rear.source.json) 24패치의 경계는 기존 `workshop@4`의 G2 판정을 거친다. 미리보기는 512삼각형에 고정 이웃의 빠진 경계점 48개를 연결한다. +12mm에서 바뀌는 원형은 왼쪽 앞 외판, 말아 넣은 립과 라이너 세 개다.

| [기본형 윤곽](verification/03/prepared.json) | p95 (px) | 최대 (px) |
| --- | ---: | ---: |
| 측면 | 1.243 | 4.632 |
| 평면 | 1.848 | 4.692 |
| 정면 | 1.957 | 3.414 |
| 후면 | 1.957 | 3.414 |

기준 전장 3,000px에서 네 방향 모두 2px·5px 한도에 들어온다. 기본형과 편집형은 각각 앞 240자세·뒤 48자세·문 54자세와 추가 22자세에서 간섭이 없었다. [단면 시험](../../../../examples/procedural-modeling/rally/sections.test.ts)은 1.5mm 말림과 8mm 되접기, 창 끝 3mm 삽입, 휠 안착부 24방향과 타이어 192위상, 스티치 끝과 중앙 1,524개를 확인한다. 주등 중앙에서 고정 링을 먼저 맞히고 외곽에서 반사경이 커버를 뚫은 두 반례를 고쳤다. 좌우 각 73광선이 광학 판 한 장을 통과해 반사경 또는 전구에 닿는다.

[같은 C-42 다섯 광선 쌍](../../../../examples/procedural-modeling/rally/sections.ts)의 반사 고도 변화 최대값은 원형 1.111296°/px, 횡분할만 28→56으로 늘리면 1.008219°/px, 28분할을 유지하고 앞 코너 전이 폭을 0.09→0.07로 바꾸면 0.832383°/px다. 원형에서 맞힌 다섯 단면을 3차원 호 길이 1mm 간격으로 다시 샘플링했다. 평면 투영의 부호 곡률은 각 단면에서 변곡 한 번을 유지했다. [원자료](verification/03/sections.json.gz)에 전체 곡률·인접 차와 삼각형·좌표가 있다. 이동 중 반사선은 별도로 판정한다.

### R1의 조명과 소재

[변환기](../../../../examples/procedural-modeling/rally/bake-light.mjs)는 Sergej Majboroda의 [Studio Small 09](https://polyhaven.com/a/studio_small_09), [Industrial Sunset 02](https://polyhaven.com/a/industrial_sunset_02)를 [CC0](https://polyhaven.com/license)로 사용한다. 원본과 변환기의 SHA-256, 광량 배율, 주광 영역과 회전은 [메타데이터](../../../../examples/procedural-modeling/rally/lighting/sources.json)에 있다. `2048×1024` 선형 RGBA16F를 고정하고 주광과 주변 환경의 중복을 줄였다. 이 조도는 상대값이다.

[그래픽스 구성](../../../../examples/procedural-modeling/rally/photography.ts)은 기존 장면·캐스케이드·접촉 그림자·IBL·주변 차폐·지역 프로브·4층 유리와 재질 필드를 합성한다. 차체 도료는 코트 코드 194, 입자와 오렌지 필의 공유 법선을 사용한다. 가죽과 고무의 결, 금속 연마축을 분리했다. 유리 두께는 연결표에서 온다. 정지 촬영은 수동 노출, 32표본, AgX와 sRGB 표시를 쓴다. 두 기록 장치에서 같은 환경 업로드 1회와 최초 IBL 포착 1회, 스튜디오의 2면씩 6회와 뒤이은 0면 3회를 확인했다.

첫 야외 촬영에서 타이어의 접촉점은 맞았지만 하부와 바닥의 명암 차이가 작았다. [바닥 차폐 필드](../../../../examples/procedural-modeling/rally/ground.ts)는 하부 판 두 장과 타이어의 수평 단면 두 개가 바닥에서 차지하는 투영 면적을 근사한다. 하부와 차축은 [조립 치수](../../../../examples/procedural-modeling/rally/dimensions.ts)를 공유하며 앞바퀴의 조향과 상하 운동을 따라간다. 갤러리 차량의 대조 촬영에는 원래 축간거리와 윤거를 쓴다. 바닥의 간접광만 줄이고 화면 공간 차폐와 겹치면 더 큰 차폐를 한 번 적용한다. 직접광과 유리에는 적용하지 않는다. 반사광을 추적한 실측값과는 오차가 있다.

## P3 · 재개와 정적 전달

[저장기](../../../../examples/procedural-modeling/rally/project-v4.ts)는 기존 편집기의 새 폴더 작성과 교체 직전 판 검사를 쓴다. JSON·YAML 원본과 뒤쪽 제어망, 경계 대응표, 배치, 마감, 시드를 다시 확인한다. 다른 프로세스에서 다시 열어 조립 지문이 같았다. 이전 판의 쓰기와 교체 직전 중단은 기존 파일을 보존한다. 뷰어의 ‘설정 저장’은 자세와 색상 프리셋이며, 전체 저작 원본은 `saveV4`와 `readV4`로 저장·재개한다.

- 증분 편집은 `stage → complete`와 `evaluateModelCandidate.next`, `openModelMaterializer`를 사용한다. 6→12→0mm에서 매번 한쪽 외판만 다시 만들고 오른쪽 메시의 동일성과 전체 평가와의 일치를 확인했다.
- [GLB 내보내기](../../../../examples/procedural-modeling/rally/export.ts)는 기본형 24,115,524바이트와 편집형 24,136,660바이트를 엔진 로더와 GLTFLoader로 검증했다. 각 파일은 원형 433개, 배치 1,301개, 배치 후 삼각형 983,156개다. 배치 경로와 손실 종류가 승인 목록과 다르면 발행을 거절한다. 도장·가죽·고무의 절차 결 및 금속 방향성은 정적 PBR 계수로 근사한다. 광학 두께는 정면 투과 근사다.
- 주행 상세·자동 600쌍의 CPU 비교에서 자동 축소 201회, 선택 27,000건 일치, 경계 차 최대 1px와 상세 복귀를 확인했다. 도어 번호용 아틀라스의 밉 0~3 검사도 통과했다. [저장·배포·윤곽 및 이동 요약](verification/03/prepared.json)의 `complete`는 이 CPU 검사 범위다.

## P4 · 첫 실기에서 발견한 반례

`4fe65ce0`의 [WebGL 2 최초 기록](verification/03/cold-gl-report.json.gz)에서 1,359장, 첫 표본 32장과 제출 2,351건의 [지문과 순서 검사](verification/03/cold-gl.json)는 통과했다. 그러나 F-0 상세와 자동을 실제로 비교하니 픽셀마다 RGB 중 최대 차를 취한 화면 평균이 8비트 기준 20.905였다. 두 장은 같은 해상도·자세·상세 단계였지만 상세 주행 첫 장에서는 지역 프로브 2면을 갱신했고 자동 주행은 이미 완성된 반사를 사용했다. 이 결과로 상세와 자동의 동등성을 판정할 수 없다.

[600쌍 모두 비교한 결과](verification/03/cold-drive.json)에서 첫 축소는 314, 복귀는 515였다. 축소 전에 이미 314쌍이 달랐다. 이후 두 주행 모두 독립된 뷰에서 6회에 걸쳐 각각 12면을 준비하고, 같은 지터의 첫 표본에서 카메라 컷으로 누적 이력을 끊는다. 촬영표와 준비 프레임을 따로 기록한다. 움직임 두 집합은 첫 화면에서 프로브 갱신이 남아 있으면 거절한다.

### 광량과 유리 실기

`af7582c1`에서 Chrome 159.0.8154.113, Apple M1 Max의 WebGL 2와 WebGPU를 하나씩 실행했다. [진단 원자료](verification/03/optics.json)의 단색 HDR 4·축 표지·90° 회전·거울 방향이 기대값에 들어왔다. ISO 100→200에서 선형 입력 4,096의 노출 후 값이 0.426667→0.853333으로 바뀌었다. 16단계에서 단일 sRGB 변환과 단조성을 검사했다. 두 장치 경로의 시편 PNG 지문이 일치했다.

![회색구·거울구와 도장 4종, 고무·금속의 실제 WebGPU 출력](verification/03/specimens.png)

별도 진단 뷰에서 E 여섯 시점을 각 1,920×1,080으로 판독했다. 양쪽의 시점별 겹수 히스토그램이 같았고 동깊이 경합과 4층 초과는 0건이었다. 이 장면의 최대는 두 겹이다. 예를 들어 Eacross의 두 겹은 298,591픽셀, 운전자 시점은 0픽셀이다. 광학 판의 흡수·깊이 순서 대조에는 기존 유리 시험 장면도 사용한다.

### 주행 초기 조건을 맞춘 첫 대조

[두 API의 전체 검사와 전환별 차이](verification/03/warm.json) · [WebGL 2 제출 기록](verification/03/warm-webgl2.json.gz) · [WebGPU 제출 기록](verification/03/warm-webgpu.json.gz)

`af7582c1`에서 각각 1,359장, 정지 첫 표본 32장, 촬영용 제출 2,351건과 준비 12건을 검사했다. 같은 빌드로 CPU 재생과 두 API의 `--verify`가 통과했다. 상세와 자동은 두 API 모두 0~313에서 314쌍이 픽셀 단위로 같았다. 314에서 첫 축소와 함께 차이가 생겼고 515에서 상세로 돌아왔다. 대표 15장에 대해 같은 픽셀에서 RGB 채널 차이 중 최대를 취했을 때 각 장의 99백분위는 0~1이었고 단일 최대는 C-43의 34였다. 국소적인 차이가 남아 있어 픽셀 완전 일치로 판정하지 않는다.

[법선과 시간 누적을 끈 반사 띠](verification/03/sweep.json)는 API별로 각각 120장이다. C-42의 직접 출력을 보면 띠가 구분되지만 이동 중 10표본을 쓰는 출력은 크게 흐려졌다. F-314에는 지역 프로브의 사각 경계와 스튜디오 배경 윗선이 드러났다. 주등은 광원 위치를 가리는 전구 덮개를 도입한 뒤 전방 빔만으로 반사경을 충분히 밝히지 못했다. 첫 조합의 장치 검사를 통과했어도 이 품질 문제는 남았다.

### 수정 후 두 API 재검사

`a04f2f11` · [재조립 결과](verification/03/integrated-cpu.json) · [촬영·주행·표시값 비교](verification/03/integrated.json) · [WebGL 2 원자료](verification/03/integrated-webgl2.json.gz) · [WebGPU 원자료](verification/03/integrated-webgpu.json.gz)

| 실기 검사 | WebGL 2 | WebGPU |
| --- | ---: | ---: |
| 4K 정지 / 1080p 이동·감사 | 32 / 1,327 | 32 / 1,327 |
| 정지 첫 표본 추가 보관 | 32 | 32 |
| 촬영용 제출 / 사전 준비 | 2,351 / 12 | 2,351 / 12 |
| 상세·자동 주행 첫 차이 / 복귀 | 314 / 515 | 314 / 515 |
| 첫 축소 전 화면 일치 | 314 / 314 | 314 / 314 |
| 주행 쌍의 화면 평균 차이 중 최대 | 0.1095 | 0.1088 |

- **배경과 접지** · [주행 카메라 시험](../../../../examples/procedural-modeling/rally/cove.test.ts)에서 배경 원통과 화면 윗선 광선의 최고 교점은 8.848m였다. 기존 4m를 9.25m로 높였다. 프로브의 상자와 위치를 유지하고 외부 전환 거리 5m를 지정했다. F-314의 배경 윗선과 사각 경계가 사라졌다.
- **점등** · 전방 두 빔을 유지하고 실제 전구 배치의 중심에서 각 반사경 쪽으로만 비추는 짧은 광원 네 개를 추가했다. 주등은 65cd·0.124m, 보조등은 14cd·0.062m다. 광원 세기와 거리는 개발용 근사값이다. 정적 GLB는 장면 광원을 포함하지 않는다.
- **이동 반사** · 정지 32표본을 유지하고 이동 이력 한도를 10→2로 줄였다. 기존 복원기의 `limitMovingHighlights`와 `rejectDivergentHistory`를 켰다. [비교기](verification/03/compare-sweep.mts)가 같은 API의 원래 무지터 단일 표본에 대해 계산한 120장 평균 차이는 두 API 모두 24.281→9.371이다. 첫 프레임은 같고 119장이 개선됐다. 단일 최대는 170→175로 나빠졌고 밝은 띠 가장자리에는 톱니와 잔상이 남는다. 무지터 표본 자체에도 앨리어싱이 있다. [WebGL 2 수치](verification/03/sweep-delta-webgl2.json.gz) · [WebGPU 수치](verification/03/sweep-delta-webgpu.json.gz)
- **API 차이** · 같은 자세의 15장마다 8비트 표시값 차이의 99백분위가 0~1이다. 가장 큰 차이는 Eglass (1449,448)에서 31이다. 최대 평균은 F-auto-399에서 0.0542다. 구간별 수치를 분리하며 이 차이를 선형 광량 오차로 해석하지 않는다. 국소 원인을 확인하기 전까지 두 API의 시각적 동등성은 미확정이다.
- **재현 범위** · `--verify`로 저장 파일과 CPU 자료를 다시 만들고 촬영표, 제출 토큰, 광학 시험과 파일 지문을 검사했다. 기록된 자원은 11개 뷰 모두 반납됐다. 이 수치는 04의 세 쌍 비용 측정과 분리한다. 04·05는 실행하지 않았다.

### 대조군과 미완료 항목

[기능 촬영과 별개인 대조군](verification/03/controls.json)에서는 WebGL 2로 각 652프레임을 실행하고 15장씩 보관했다. 같은 빌드의 [기존 조합](verification/03/m0r0-p4.json.gz), [형상만 변경](verification/03/m1r0-phase4.json.gz), 기존 차량의 [조명 단계](verification/03/m0r1-light.json.gz)와 [재질 단계](verification/03/m0r1-material.json.gz)다. [다른 작업의 점유로 중단된 기록](verification/03/control-blocked.json)은 브라우저를 열기 전이다. 정상 반납과 단독 실행 확인 뒤 별도 경로에 촬영했다. 현재 빌드의 기존 차량 미세 결·사진 단계 두 대조군은 미촬영이다. 조명·재질 단계의 첫 정지 화면은 프로브가 준비 중이어서 32표본 통합본과 밝기 차이 전체를 한 요소의 효과로 해석할 수 없다.

실제 두 API의 통합 촬영은 끝났지만 전체 차체 품질, 독립 실차 대조와 대조군을 포함한 인수는 열려 있다. Node 24.18.0의 관련 회귀 시험 235개, 예제 타입 검사, 뷰어 번들·설정·선택 검사와 서식 검사는 통과했다. 아래는 WebGL 2의 원본 `Brear-clay`다. 무광에서도 창틀의 원형 단면과 평평한 뒤판이 드러난다.

![후면 무광 검토 화면](verification/03/rear-clay.png)

## 차량 도장 검수

[검사기](../../../../examples/procedural-modeling/rally/gloss.ts)는 선형 휘도 단면과 도장 영역의 포화 픽셀 수를 받는다. 실측 9건과 후보 3건을 [인수 기준](acceptance.ko.md)에 따라 각도별로 대조한다. 폭은 양끝 각 10% 표본의 중앙값을 뺀 뒤 반치점 두 곳을 선형 보간해 구한다. 높이는 회색 카드 휘도로 나눈다. 표시 채널 중 하나라도 255인 픽셀은 한 번만 센다.

- 실측 JSON은 `setup`과 `readings`를 가진다. `setup`은 보정·조명·표시 변환·도장 마스크의 SHA-256인 `calibration`, `illumination`, `display`, `mask`와 동일 배율 `mmPerPixel`, 유효 화소 수 `validPixels`를 담는다.
- 각 표본은 서로 다른 원자료 SHA-256 `source`, 입사각 `angle`(15·45·75), 같은 길이의 선형 휘도 배열 `linear`, 양수인 카드 휘도 `card`, 센서 포화 여부 `sensorClipped`와 출력 포화 픽셀 수 `anyChannel255`를 갖는다. 실측은 각도별 3건, 후보는 각도별 1건이며 후보에 커밋 `build`와 `api`를 추가한다.
- 검수자가 후보를 보기 전에 실측 허용 구간 파일과 출력 지문을 별도로 보관한다. 검사기는 같은 입력으로 구간을 다시 만들어 지문을 확인한다. RAW 현상·기기 보정·마스크 지정과 권리 확인은 외부 원자료에 의존한다. [합성 시험](../../../../examples/procedural-modeling/rally/gloss.test.ts)은 이 자료를 대신하지 않는다.

```sh
A=examples/procedural-modeling/rally
node --import tsx "$A/gloss.ts" --seal measurements.json sealed.json
node --import tsx "$A/gloss.ts" --compare measurements.json sealed.json trial.json "$PIN"
```

## 실행과 재검사

저장소 루트에서 Node 24.18.0을 사용한다. [뷰어](../../../../examples/procedural-modeling/rally/serve.ts)는 탭을 닫고 서버를 종료할 때까지 공용 GPU 잠금을 보유한다. `--check`는 브라우저를 열지 않는다.

```sh
A=examples/procedural-modeling/rally
node --import tsx "$A/serve.ts" --check
node --import tsx "$A/serve.ts" 4177
```

브라우저에서 [로컬 스튜디오](http://127.0.0.1:4177/)를 연다. 기본값은 v4·HDR이다. ‘모델과 렌더링’으로 두 세대의 네 조합을 선택하고 ‘비교 단계’로 환경, 재질, 결, 사진 출력의 기여를 순서대로 확인한다. 조명 교체 시 새 뷰의 장치 제출과 스튜디오 프로브 준비가 끝나기 전까지 기존 화면을 유지한다.

[검증기](../../../../examples/procedural-modeling/rally/verify-v4.ts)의 입력은 새 디렉터리 한 곳이다. `--prepare`는 파일 저장, 재개, 두 GLB와 원시 비교 자료를 생성한다. 같은 커밋에서 실기 API를 하나씩 지정한다.

```sh
A=examples/procedural-modeling/rally
ROOT="$(mktemp -d)/run"
node --import tsx "$A/verify-v4.ts" --prepare "$ROOT"
```

| 목적 | 개별 명령 |
| --- | --- |
| 첫 실기 | `node --import tsx "$A/verify-v4.ts" --functional "$ROOT" webgl2` |
| 반납 확인 뒤 다음 실기 | `node --import tsx "$A/verify-v4.ts" --functional "$ROOT" webgpu` |
| 기존 한 API의 파일·장치 기록 검사 | `node --import tsx "$A/verify-v4.ts" --check "$ROOT" webgl2` |
| CPU 자료 재생과 양쪽 API 대조 | `node --import tsx "$A/verify-v4.ts" --verify "$ROOT"` |
| 한 대조군의 촬영 예 | `node --import tsx "$A/verify-v4.ts" --control "$ROOT/m0r1-light" webgl2 M0R1 light` |
| 같은 API의 상세·자동 600쌍 | `node --import tsx "$A/picture-diff.ts" --drive "$ROOT/webgl2"` |
| 두 출력 폴더의 표시값 차이 | `node --import tsx "$A/picture-diff.ts" "$ROOT/webgl2" "$ROOT/webgpu"` |
| 진단용 시편과 유리 6시점 | `node --import tsx "$A/diagnose.ts" "$ROOT/glass-gl" webgl2` |
| 지터와 시간 누적을 끈 법선·반사선 | `node --import tsx "$A/diagnose.ts" "$ROOT/sweep-gl" webgl2 --sweep` |

대조군은 `M0R0`, `M1R0`, `M0R1`, `M1R1` 중 하나다. `M0R1`에서 `light → material → grain → photo` 순으로 누적할 때마다 다른 출력 폴더를 사용한다. `--verify-control`은 같은 인수로 이미 촬영한 폴더를 검사한다. 두 장치의 동시 실행과 실패 자동 재시도를 금한다. `rally07-v4`의 CPU 자료와 기능 촬영은 04의 비용 장부에 산입하지 않는다.
