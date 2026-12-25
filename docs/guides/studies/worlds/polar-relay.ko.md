# Polar Relay · Everlight R4

**이 문서는 카메라와 구조를 맞춘 고유 메시 8개의 구도 검증용 장면을 다룬다.** [설원 장면과 조명 비교](polar-relay-winter.ko.md)에는 추가 설비와 적설, 발자국, WebGL 걷기와 별도의 패스 트레이싱 결과가 있다. 두 장면은 같은 기준 카메라를 사용한다.

![Polar Relay 64 spp 패스에 표면 질감과 눈보라를 적용한 결과](../../../stills/polar-relay/path-weather.png)

*1620 × 929 · 64 spp · 시드 7 · 0 EV. CPU의 반사광을 깊이·법선·재질 경계 안에서 필터링하고 마모, 서리, 안개, 광원 번짐과 눈발을 더한 표시용 결과다.*

| [사용자 제공 원본](../../../references/polar-relay.png) | [같은 구도의 CPU 패스 원본](../../../stills/polar-relay/path.png) |
| --- | --- |
| ![기준 구도](../../../references/polar-relay.png) | ![확산 반사와 광원 64개, 후처리 전](../../../stills/polar-relay/path.png) |
| [첫 교차점으로 만든 구도 시안](../../../stills/polar-relay/study.png) | [Blender Cycles 128 spp](../../../stills/polar-relay/cycles.png) |
| ![표면과 날씨를 빠르게 살피는 시안](../../../stills/polar-relay/study.png) | ![금속과 서리, 부피 안개를 적용한 대조 렌더](../../../stills/polar-relay/cycles.png) |

## 비교 화면 열기

저장소 루트에서 Node.js 24로 실행한다. [Blender 부품 데이터](../../../../examples/studio/assets/polar-relay/kit.json)가 있어서 기본 렌더에는 Blender가 필요 없다.

```sh
npm ci
npm --prefix examples/studio run test:reference:polar
npm --prefix examples/studio run reference:polar
```

- `artifacts/reference/polar-relay/index.html`을 브라우저에서 연다. 경계를 드래그하거나 반투명으로 겹친다. **측정점**은 원본 좌표와 렌더에서 보이는 위치를 나란히 표시한다. **차이 ×3**은 선택한 화면과 원본의 채널 차이를 현재 표시 배율에서 세 배로 강조한다.
- **3D 구조 검수**는 같은 폴더의 `geometry.html`이다. WebGL 2에서 방향키나 드래그로 시점을 움직이고 휠로 확대한다. **Home**으로 원래 구도에 돌아온다. 출입구, 열교환기, 연결교를 가까이서 보고 단색이나 구조별 색상으로 분리할 수 있다.
- 첫 실행에는 구도 시안과 깊이가 비교 목록에 나오며 **눈길 걷기**가 별도로 열린다. 아래의 패스와 Cycles를 렌더한 뒤 `npm --prefix examples/studio run reference:polar -- --compare-only`로 목록을 갱신한다. 장면·소스·이미지 해시와 해상도를 확인한다. 표시용 날씨는 위치 기반 광원 선택, 0 EV, 16 spp 이상에서 제공한다.

## 같은 구도를 어떻게 판정했나

[원본 주석](../../../references/polar-relay-r4.json)에는 사진에서 직접 읽은 좌표와 통로 외곽을 기록했다. [장면 생성](../../../../examples/studio/polar-relay/reference/station.ts)과 렌더에는 사진 픽셀이나 주석을 입력하지 않는다. 미터 단위, 카메라 높이 2.16 m, 수직 화각 77.37983°, 우측 회전 4.31645°, 상향 회전 5.75949°는 한 장의 이미지로 추정한 제작값이다. 렌더 후 크롭이나 위치 보정은 없다.

| 측정 대상 | 원본 좌표 (px) | 첫 교차점에서 측정 (px) |
| --- | ---: | ---: |
| 주 작업등 | 569, 427 | 569, 427 |
| 출입문 | 369, 472 | 368.5, 470.5 |
| 중앙 탑 항공등 | 821, 58 | 822, 58.5 |
| 오른쪽 탑 항공등 | 1184, 206 | 1183.5, 206 |
| 연결교 창 | 1134, 560 | 1134, 560 |
| 난간 소실점 | 766, 523 | 765.71, 523.06 |

[측정 코드](../../../../examples/studio/scripts/reference/polar/measure.ts)는 각 부품의 보이는 범위 중심 22곳, 지정한 행이나 열에서 찾은 외곽선 31곳, 양쪽 난간 윗선에 회귀 직선을 맞춰 구한 교점 1곳을 검사한다. 처음 잡았던 작업등 (35%, 46%)과 소실점 (47%, 59%)에도 축별 ±3% 허용치를 따로 적용한다.

**54곳 모두 통과했다.** 최대 편차는 가로 4.5 px, 세로 3.5 px다. 손으로 표시한 통로와 실제 보이는 통로의 교집합을 합집합으로 나눈 IoU는 **98.07%**다. 이 수치의 범위는 통로 윤곽에 한정된다. [원본과 구도 시안 50% 중첩](../../../stills/polar-relay/overlay.png) · [전체 측정값](../../../measurements/polar-relay-r4.json)

원본의 LG HDR WQHD ICC 프로필을 확인했다. [표시 색 변환](../../../../examples/studio/scripts/reference/polar/colour.ts)은 프로필의 전달 곡선과 D50 색도 행렬을 이용해 원본과 시안 팔레트를 sRGB로 옮긴다. 원본 파일, 선형 PFM, 기존 sRGB 패스 미리보기와 Cycles 출력은 보존한다. 원본 해상도에서 브라우저의 3배 차이 표시와 별도 계산을 비교한 최대 오차는 8비트 3단계다.

표시용 패스와 원본의 sRGB 채널 평균 절대 차이는 전체 12.59/255다. 오른쪽 아래 안개는 4.77, 작업등은 22.01, 계단은 29.33, 조명이 비친 눈은 30.86이다. 계단 아래 설비의 배치, 작업등이 바닥에 퍼지는 모양과 쌓인 눈의 두께가 남은 차이다. 이 값은 구도 조정에 쓴 같은 이미지에서 얻었다. 광량의 정확도는 [R3 통로 실험](reference.ko.md)에서 별도로 평가한다.

## 메시와 드로우 콜

![열교환기의 팬 가드, 루버, 판금 이음새와 녹 자국을 보여주는 WebGL 근접 화면](../../../stills/polar-relay/view-plant.png)

[Blender 부품 제작](../../../../examples/studio/scripts/reference/polar/kit.py)에서는 해치, 윈치, 기지 모듈, 안테나의 실루엣과 틈을 형상으로 만들었다. 실외기는 [Poly Haven 원본](../../../../examples/studio/assets/polar-relay/NOTICE.md)에서 외형을 추출하고 [다방향 투영](../../../../examples/studio/scripts/reference/polar/aircon_bake.py)으로 촘촘한 보호망과 판금 마감을 남겼다. [구조 검수 셰이더](../../../../examples/studio/scripts/reference/polar/weather.glsl)는 부품 좌표와 월드 좌표를 이용해 표면의 마모와 서리를 표현한다.

| 고유 메시 | 저장 삼각형 | 배치 수 |
| --- | ---: | ---: |
| 고정 구조물과 면광원 | 218 | 1 |
| 각재 | 12 | 2,483 |
| 원통 | 44 | 72 |
| 해치 | 604 | 9 |
| 열교환기 | 640 | 14 |
| 윈치 | 1,332 | 3 |
| 기지 모듈 | 440 | 2 |
| 접시 안테나 | 800 | 11 |
| **합계** | **4,090** | **고정 1 + 반복 2,594** |

- 삼각형을 모두 펼치면 61,254개다. 고유 형상 저장량은 93.32% 줄었다. 인덱스를 사용하는 두 모델의 공백 없는 장면 JSON을 비교하면 4,577,399바이트에서 768,073바이트로 83.22% 줄었다.
- [GPU 입력](../../../../examples/studio/scripts/reference/polar/batches.ts)은 좌표와 변환 축을 2,799개 벡터로 공유한다. 16비트 참조에 인덱스 12비트, X/Z 교환 1비트, 부호 3비트를 담았다. 부품마다 원점 12바이트와 축·재질·구조 참조 8바이트를 쓴다. 모든 삼각형의 정점과 배치 축을 float32 단위로 복원해 검사한다.
- Chrome에서 실측한 지오메트리 전송량은 버퍼 88,370바이트와 공용 표 33,792바이트로 **122,162바이트**다. float32 정점과 3×4 변환 행렬을 쓴 버전보다 40.86% 작다. 실외기용 256² RGB565 텍스처를 포함한 전송량은 253,234바이트다. 셰이더, 프레임 버퍼, 드라이버 할당을 포함한 전체 VRAM은 측정하지 않았다.
- [가시성 검사](../../../../examples/studio/scripts/reference/polar/visibility.mjs)는 배치별 경계 상자를 카메라 절두체와 대조한다. 그리기 순서를 유지하고 남는 호출 수만큼 화면 밖 구간 중 삼각형이 많은 곳부터 생략한다. 시점이나 재질 표시를 바꿀 때 버퍼를 다시 전송하지 않는다.

| WebGL 2 시점 | 제출한 삼각형 | 전체 대비 감소 | 그리기 횟수 |
| --- | ---: | ---: | ---: |
| 원래 구도 | 61,034 | 0.36% | 8 |
| 출입구 | 32,066 | 47.65% | 8 |
| 열교환기 | 23,566 | 61.53% | 8 |
| 연결교 | 8,670 | 85.85% | 8 |

[브라우저 검사](../../../../examples/studio/tests/reference-polar-geometry.mjs)는 시점과 확대를 바꾼 28개 프레임에서 전체 그리기와 생략 적용 후의 구조·재질 ID를 비교했다. 매번 1,504,980픽셀이 일치했다. 원래 구도의 GPU와 CPU를 직접 대조하면 118픽셀이 달랐다. 각 픽셀 중심에서 축별 ±1/512 px 이내에 광선을 다시 쏴 모두 같은 면을 찾았다.

## 경로 추적과 검증

```sh
npm --prefix examples/studio run reference:polar:path -- --spp=64 --seed=7 --sampling=spatial --jobs=6
npm --prefix examples/studio run reference:polar:path -- --spp=64 --seed=7 --sampling=spatial --jobs=1
npm --prefix examples/studio run reference:polar:path -- --spp=64 --seed=7 --sampling=uniform --jobs=6
node --import tsx examples/studio/scripts/reference/polar/audit.ts
node --import tsx examples/studio/scripts/reference/polar/sampling.ts
npm --prefix examples/studio run reference:polar -- --compare-only
```

빠른 확인에는 `npm --prefix examples/studio run reference:polar:path -- --width=480 --spp=4`를 쓴다. 전체 비교에는 원본 해상도가 필요하다. 각 실행은 `artifacts/reference/polar-relay/path/<run-id>/`에 따로 보관한다.

[2단계 BVH](../../../../examples/studio/polar-relay/reference/index.ts)는 배치와 메시 내부를 분리한다. 반복 각재는 로컬 좌표에서 상자와 직접 교차한다. [펼친 삼각형 BVH와 대조](../../../../examples/studio/scripts/reference/polar/benchmark.ts)한 결과 전체 픽셀의 가시성·구조·재질·법선·깊이가 허용 오차 안에서 일치했다. 최대 깊이 차이는 1.47×10⁻¹² m다. 화면 내 광선 10만 개, 임의 위치 광선 10만 개와 유효 그림자 구간 55,506개에서도 불일치가 없었다.

Apple M1 Max에서 양쪽을 한 번씩 예열한 뒤 같은 카메라 광선 5만 개를 검사했다. 먼저 실행하는 방식을 번갈아 바꾸며 5회 측정했다. 교차 검사 중앙값은 펼친 삼각형 BVH 591.40 ms, 인스턴스 BVH 167.10 ms로 **3.54배** 차이가 났다. 장면 빌드, 광원 표본화와 파일 출력은 제외했다. 동시 실행의 영향이 있어 처리 시간은 이 실행의 관측값으로만 사용한다. [측정 파일](../../../measurements/polar-relay-r4.json)의 `timing`에 각 실행 시간을 남겼다.

[광원 선택](../../../../packages/reference/src/spatial.ts)은 1.75 m 격자에서 면적·휘도·방향·거리를 반영하고 균일 선택을 4% 섞는다. 같은 산란점에서 출발한 직접광과 BSDF 표본 양쪽에 실제 선택 확률을 적용한다. [8개 시드 대조](../../../measurements/polar-relay-sampling.json)는 영역당 32 × 32개의 고정 위치에서 시드마다 64 spp를 추적한다. 직접 보이는 하늘과 광원을 제외한 반사광의 선형 휘도 분산을 픽셀별로 구한 뒤 평균했다.

| 측정 영역 | 균일 선택 대비 분산 감소 | 평균 차이의 상대 상한 |
| --- | ---: | ---: |
| 작업등 외벽 | 54.52% | 1.75% |
| 조명이 비친 통로 | 97.17% | 2.30% |
| 오른쪽 기지 | 28.53% | 0.17% |
| 전체 구도에서 뽑은 표본 | 90.50% | 0.63% |

시드가 같은 두 추정량의 차이에 자유도 7의 t 구간을 사용했다. 상대 상한은 95% 구간 양 끝값의 절댓값 중 큰 값을 균일 선택 평균으로 나눈 값이다. 분산 감소율은 같은 표본 수 기준이다. 위치 기반 선택은 이 장면에서 그림자 광선을 더 많이 쐈다.

- [파일 검증](../../../../examples/studio/scripts/reference/polar/audit.ts)에서 16 × 16 타일을 처리한 워커 6개와 직렬 실행의 파일 15개 및 광선 수가 일치했다. 각각 카메라 광선 96,318,720개, 반사 광선 74,770,709개, 그림자 광선 47,726,607개다. 비정상 값은 0개였다. PFM을 다시 읽어 계산한 패스 합산 오차는 `max(1, |L|)`로 나눴을 때 위치 기반 선택에서 최대 약 1.02×10⁻⁷이다.
- Apple M1 Max, Node 24.18.0에서 위치 기반 선택과 워커 6개를 사용한 프로세스의 최대 RSS는 1,068,672 KiB였다. 동시에 다른 렌더가 실행되어 경과 시간 차이를 워커 성능 판정에 쓰지 않았다.
- [검증 기록](../../../measurements/polar-relay-validation.json)에 경로별 해시, 메모리, Chrome에서 읽은 픽셀 및 Blender 검사 결과를 보관했다. 오프라인 UI는 Playwright의 Chromium으로 `npm --prefix examples/studio run test:polar-report`를 실행해 검사한다. 설치된 Chrome을 사용할 때는 환경 변수 `CHROMIUM_PATH`에 실행 파일 경로를 지정한다.

## Blender로 부품과 기지 재생성

Blender 5.2.4 LTS에서 실행했다. macOS에서는 `B=/Applications/Blender.app/Contents/MacOS/Blender`로 지정할 수 있다.

```sh
B=blender
P=artifacts/reference/polar-relay
# 배포된 실외기 데이터를 다시 만들 때만 다음 세 명령을 실행한다.
python3 examples/studio/scripts/reference/polar/aircon_source.py "$P/sources/exterior_aircon_unit" --fetch
"$B" -b --factory-startup --disable-autoexec --python-exit-code 1 -P examples/studio/scripts/reference/polar/aircon.py -- \
  --source "$P/sources/exterior_aircon_unit" --out "$P/aircon"
cmp "$P/aircon/aircon.json" examples/studio/assets/polar-relay/aircon.json

"$B" -b --factory-startup --python-exit-code 1 -P examples/studio/scripts/reference/polar/kit.py -- \
  --blend "$P/Relay-Kit.blend" --export "$P/kit.json"
cmp "$P/kit.json" examples/studio/assets/polar-relay/kit.json
npm --prefix examples/studio run reference:polar -- --scene-only
"$B" -b --factory-startup -t 5 --python-exit-code 1 -P examples/studio/scripts/reference/polar/scene.py -- \
  --station "$P/station.json" --out "$P/cycles" --samples 128 --render
"$B" -b --factory-startup -t 5 --python-exit-code 1 -P examples/studio/scripts/reference/polar/pack.py -- \
  --source "$P/cycles.blend" --out "$P/Polar-Relay.blend" --render
npm --prefix examples/studio run reference:polar
```

`Relay-Kit.blend`에는 원형 5개, `cycles.blend`에는 배치별 편집이 가능한 기지가 들어 있다. [경량본 제작](../../../../examples/studio/scripts/reference/polar/pack.py)은 Geometry Nodes에서 변환 행렬과 도장 RGB·금속도를 포인트 속성으로 전달한다. `Polar-Relay.blend`에는 카메라, 대기, 고정 구조물, 배치용 포인트 클라우드가 있다. 별도 라이브러리 원형은 8개다. 대기는 기존 각재 메시를 공유한다.

경량본을 저장한 뒤 다시 열어 **2,594개 배치의 변환과 재질을 모두 확인했다.** 활성 오브젝트 수는 2,597개에서 4개로, 파일 크기는 1,246,897바이트에서 1,066,684바이트로 줄었다. 128 spp 렌더를 대조한 채널별 평균 절대 차이는 0.0063, 0.0076, 0.0099이다. 픽셀별 최대 채널 차이의 99백분위는 1, 최댓값은 16이다. 판정 한도는 채널별 평균 1, 99백분위 8이다.

R4는 독립 장면이다. Cycles는 같은 기지에 금속·범프·대기·디노이즈를 사용한 시각 대조본이다. Everlight의 선형 패스는 확산 반사와 상수 환경광을 사용한다. [다음 단계](../../../roadmap/reference.ko.md#다음-작업--r5부터)에서 Studio·Player 월드 연결, 금속과 눈의 반사, 공기 중 산란을 차례로 검증한다.
