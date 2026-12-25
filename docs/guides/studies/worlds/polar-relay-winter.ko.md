# Polar Relay · 설원 장면과 빛의 경로

**걸을 때 보이는 빛은 WebGL 2가 계산한다.** 같은 기지에서 눈과 벽이 서로 얼마나 빛을 반사하는지는 Everlight CPU 패스 트레이서로 따로 측정한다. 금속의 반짝임과 안개 속 산란까지 포함한 아래 화면은 Blender Cycles 출력이다.

![작업등이 눈 쌓인 통로를 비추고, 오른쪽 안개 너머로 두 번째 기지가 보이는 Cycles 렌더](../../../stills/polar-relay/winter.png)

*Blender 5.2.4 LTS · Cycles CPU · 1620 × 929 · 192 spp · 2K 원본 재질, 체적 안개, 눈발, 디노이즈와 빛 번짐 포함*

## 걷고 조명 비교하기

저장소 루트에서 Node.js 24로 실행한다. 배포된 [설비와 텍스처](../../../../examples/studio/assets/polar-relay/level/)를 읽으므로 기본 실행에는 Blender와 원본 다운로드가 필요 없다.

```sh
npm ci
npm --prefix examples/studio run reference:polar
```

`artifacts/reference/polar-relay/index.html`에서 **눈길 걷기**를 연다. 걷기 화면만 만들 때는 `npm --prefix examples/studio run reference:polar:level`을 실행한 뒤 같은 폴더의 `level.html`에서 **걸어보기**를 누른다.

- WASD, 방향키 또는 화면 버튼으로 이동한다. 짧게 누르면 한 걸음이 약 0.635 m다. 드래그로 고개를 돌리고 **뒤돌기**로 발자국을 확인한다.
- 이동 범위는 주 통로다. 난간, 드럼통과 배관이 길을 막는다. 계단과 원격 기지는 카메라 버튼으로 살펴본다.
- **새 눈**은 발자국을 지우고 **자국 복원**은 초기 흔적을 불러온다. 브라우저에서 새로 밟은 자국은 현재 세션에서만 유지된다. 오프라인 촬영은 초기 적설 상태를 사용한다.

![눈길에 선 보행 시점의 WebGL 화면](../../../stills/polar-relay/walk.png)

**패스 트레이싱 결과를 추가**하려면 다음 명령을 실행한다.

```sh
npm --prefix examples/studio run reference:polar:winter -- --spp=64 --jobs=5
npm --prefix examples/studio run reference:polar -- --compare-only
python3 examples/studio/scripts/reference/polar/level/light_check.py
```

갱신한 비교 화면에서 **간접광 비교**를 누른다. **작업등 옆 외벽**을 선택하면 [측정 위치와 같은 노출의 확대 화면 세 장](../../../stills/polar-relay/light-comparison.png)이 보인다. **차이 ×3**은 표시용 RGB의 차이만 강조한다. 숫자는 선형 파일에서 계산한다. 빠르게 동작만 확인하려면 `npm --prefix examples/studio run reference:polar:winter -- --width=360 --spp=4 --jobs=4`를 쓴다. 작은 렌더는 별도 폴더에 저장된다.

## 작업등 옆 외벽에서 간접광은 얼마인가

| [Everlight 전체 조명](../../../stills/polar-relay/winter-path.png) | [간접광만 표시](../../../stills/polar-relay/winter-indirect.png) |
| --- | --- |
| ![작업등과 푸른 하늘빛이 외벽과 눈에 닿은 전체 패스](../../../stills/polar-relay/winter-path.png) | ![다른 면에서 튕겨 들어온 빛만 남은 계단 아래와 외벽](../../../stills/polar-relay/winter-indirect.png) |

[CPU 적분기](../../../../packages/reference/src/integrator.ts)는 카메라에서 광선을 쏘아 [원본 단계의 설비와 눈 표면](../../../../examples/studio/polar-relay/trace.ts)을 찾는다. 표면에서 면광원으로 향하는 그림자 광선을 쏘고, 확산 반사 방향으로 다음 표면을 찾는다. 두 방법으로 같은 광원을 찾을 때는 각각의 표본 확률로 가중치를 계산한다. 세 번째 반사부터 확률적으로 경로를 종료하며 살아남은 경로의 가중치를 보정한다.

| 파일 | 광원 또는 하늘에서 카메라까지 거친 표면 반사 횟수 |
| --- | --- |
| `emission.pfm` | 0회. 직접 보이는 광원과 하늘 |
| `direct.pfm` | 1회. 작업등이나 하늘빛이 눈에 닿고 카메라로 오는 경로 등 |
| `indirect.pfm` | 2회 이상. 눈에 반사된 빛이 외벽을 다시 밝히는 경로 등 |
| `radiance.pfm` | 위 세 성분의 합 |

`winter-path/`의 네 파일은 같은 표본에서 나온다. **간접광 끔**은 직접광과 카메라에 보이는 광원·하늘을 선형 공간에서 더해 만든다. 두 화면 모두 0 EV에서 sRGB로 변환한다. 고정한 [광원 64개와 하늘](../../../../examples/studio/polar-relay/lighting.ts) 아래의 확산 반사만 계산했다. 금속의 정반사, 체적 산란, 눈발, 디노이즈, 블룸은 이 측정에 들어가지 않는다.

| 구역 | 왼쪽 위 (px) | 오른쪽 아래 제외 (px) | 전체 선형 휘도에서 간접광 비율 |
| --- | ---: | ---: | ---: |
| 작업등 옆 외벽 | 516, 446 | 564, 510 | 30.50% |
| 계단 하부 | 168, 566 | 278, 637 | 17.14% |
| 작업등 아래 눈 | 594, 576 | 667, 590 | 8.97% |
| 전경의 눈 | 222, 755 | 734, 899 | 5.30% |

각 구역에서 픽셀별 선형 휘도 `Y = 0.2126 R + 0.7152 G + 0.0722 B`를 합산했다. 간접광 합계를 전체 휘도 합계로 나눴다. 이 비율은 64 spp로 얻은 한 장면의 추정값이다. 주변 작업등과 하늘빛을 모두 포함하며 개별 광원의 기여도는 분리하지 않았다.

이 촬영은 워커 5개로 약 14분 11초 걸렸다. 카메라 광선 96,318,720개, 반사 광선 75,206,698개, 그림자 광선 45,833,486개를 기록했다. 다른 렌더를 함께 실행한 환경에서 관측한 시간이다. [독립 검사](../../../../examples/studio/scripts/reference/polar/level/light_check.py)는 Python 3.10 이상에서 PFM을 직접 읽고 1,504,980픽셀 전체를 대조한다. 성분 합의 오차를 `max(1, 전체 광량)`으로 나눈 값은 RGB 채널별 최대 1.04 × 10⁻⁷ 미만이었다.

## 같은 기지에서 달라지는 부분

[구도 검증용 장면](polar-relay.ko.md)에서 기준 카메라와 기지의 골조, 통신탑, 연결교, 케이블을 유지했다. 기존 단순 배치 342개를 걷어내고 계단, 출입문, 작업등, 전기함, 덕트, 배관, 발전기, 호이스트, 드럼통 등 25종을 265곳에 설치했다. [모델 15세트와 표면 10종](../../../../examples/studio/assets/polar-relay/NOTICE.md)의 파일은 각각 길이와 SHA-256을 검사한다. 원본 이미지의 픽셀은 렌더 입력으로 사용하지 않는다.

눈은 위에서 본 2048² 높이 지도와 표면 방향으로 노출 여부를 판단한다. 난간, 문턱, 지붕, 계단 등 722곳은 윤곽이 보이도록 삼각형 3,084개로 눈을 얹었다. 통로 8.18 × 51.5 m에는 768 × 4096 크기의 [깊이와 압착 지도](../../../../examples/studio/polar-relay/snow.ts)를 사용한다. 109개의 초기 발자국 위에 뒤꿈치와 앞꿈치가 눌리고 가장자리가 솟는다. [CPU 광선 교차 검사](../../../../examples/studio/polar-relay/relief.ts)는 이 지도를 직접 읽는다. Blender는 완만한 굴곡을 메시로 옮기고 세부 자국은 범프로 표현한다.

| [통로의 눈과 압착 흔적](../../../stills/polar-relay/winter-snow.png) | [작업등과 설비](../../../stills/polar-relay/winter-service.png) |
| --- | --- |
| ![통로 눈의 긁힌 결, 눌린 자국과 발자국](../../../stills/polar-relay/winter-snow.png) | ![금속 벽면과 작업등 아래의 설비](../../../stills/polar-relay/winter-service.png) |

*저장한 Blender 파일에서 카메라를 전환한 근접 촬영 · 32 spp · 원래 가로·세로 해상도의 75% · [계단과 호이스트](../../../stills/polar-relay/winter-stairs.png)*

[원본 이미지](../../../references/polar-relay.png)와 설원 Cycles 결과를 같은 크기와 sRGB로 대조했다. RGB 채널 평균 절대 차이는 전체 12.60/255, 오른쪽 아래 안개 4.06, 계단 32.63, 작업등 37.87, 조명이 비친 눈 39.57이다. 작업등 아래 밝은 눈의 결이 약하고 램프와 계단의 윤곽도 다르다. 이 값으로 광수송의 정확도를 판단할 수는 없다.

### 걷기 화면의 비용

[WebGL 2 셰이더](../../../../examples/studio/polar-relay/surface.frag.glsl)는 근처 광원과 하늘빛, 표면 방향, 거칠기, 가림과 거리별 안개를 사용한다. 패스 트레이싱 결과를 화면에 합성하거나 조명 텍스처로 구워 사용하지 않는다. 표면 텍스처는 512², 설비 텍스처는 256²로 축소해 같은 재질을 공유하는 레이어를 하나로 합쳤다.

설비 원형 25종의 가장 세밀한 단계는 삼각형 168,179개다. [빌드](../../../../examples/studio/scripts/reference/polar/level/build.ts)에서 정점과 삼각형이 각각 최대 64개인 묶음을 만들고, 최대 16묶음마다 한 페이지로 저장한다. 모든 정밀도 단계에 걸쳐 총 5,797묶음이다. [실행 시](../../../../examples/studio/polar-relay/cache.ts) 카메라 밖 배치를 제외하고 각 설비의 화면상 오차를 추정해 정밀도를 정한다. 오프라인 HTML에는 압축된 전체 데이터가 들어 있다. GPU에는 필요한 단계의 인덱스와 아직 올리지 않은 정점만 보낸다. 단순화는 설비 단위이며 개별 묶음별 가시성 처리나 네트워크 스트리밍은 구현하지 않았다.

| 시점 | 원본 삼각형 | 자동 삼각형 | SSIM | 채널 평균 절대 차이 (0–255) |
| --- | ---: | ---: | ---: | ---: |
| 원래 구도 | 920,291 | 213,309 | 0.99623 | 0.096 |
| 눈길 | 387,498 | 76,779 | 0.99775 | 0.083 |
| 계단 | 506,653 | 275,205 | 0.99861 | 0.031 |
| 작업등 | 392,856 | 211,629 | 0.99771 | 0.089 |
| 외벽 | 166,526 | 89,729 | 1.00000 | 0.000 |
| 연결교 | 135,176 | 61,688 | 0.99973 | 0.005 |
| 동쪽 기지 | 98,008 | 67,636 | 0.99938 | 0.012 |

두 모드는 해상도 1620 × 929와 텍스처가 같다. 자동 모드의 기본 오차 설정은 0.65 px다. 원래 구도에서 제출한 삼각형은 76.82% 줄었고, 채널 하나라도 32단계를 초과해 달라진 픽셀은 1,595개였다. 이 측정은 메시 단순화의 영향만 다룬다. 원본 사진과의 구도 오차는 [별도 보고서](../../../measurements/polar-relay-r4.json)에 있다.

Chrome과 Apple M1 Max에서 원래 구도는 다중 그리기와 후처리로 총 2회 호출했다. `WEBGL_multi_draw`가 없으면 그룹별로 호출한다. 지오메트리 예약 용량은 6,113,572바이트, 첫 화면까지 쓴 양은 1,967,548바이트, 재질과 밉맵은 37,923,424바이트다. 전체 GPU 메모리 사용량은 별도로 측정하지 않았다. 한 걸음 검사에서는 압착 지도 3,588바이트만 갱신했다.

## Blender 원본 재현과 독립 검사

Blender 5.2.4 LTS, FFmpeg, Python 3.10 이상을 사용한다. 첫 두 명령은 없는 원본만 받는다. 이후 `--fetch`를 빼면 로컬 파일을 검증한다. 캐시와 촬영 결과는 `artifacts/reference/polar-relay/`에 둔다.

```sh
B=blender
P=artifacts/reference/polar-relay
R=scripts/reference/polar
python3 "$R/level/sources.py" --fetch
python3 "$R/aircon_source.py" "$P/sources/exterior_aircon_unit" --fetch
"$B" -b --factory-startup --disable-autoexec --python-exit-code 1 -P "$R/level/harvest.py" -- --out "$P/harvest"
node --import tsx "$R/level/build.ts"
node --import tsx "$R/level/textures.ts"
npm --prefix examples/studio run reference:polar:level
"$B" -b --factory-startup --disable-autoexec -t 6 --python-exit-code 1 -P "$R/level/cycles.py" -- --save --render --samples 192
"$B" -b --factory-startup --disable-autoexec -t 6 --python-exit-code 1 -P "$R/level/verify.py" -- --views snow service stairs
npm run test:reference
npm --prefix examples/studio run test:polar-level
npm --prefix examples/studio run reference:polar -- --compare-only
npm --prefix examples/studio run test:polar-report
```

먼저 위의 `npm --prefix examples/studio run reference:polar`로 기본 비교 자료를 생성해 둔다. 브라우저 검사는 Playwright Chromium을 사용한다. 로컬 Chrome은 `CHROMIUM_PATH`로 지정할 수 있다. 새로 만든 장면과 기존 패스의 해시가 달라지면 새 촬영을 마칠 때까지 해당 결과는 목록에 나타나지 않는다.

`Polar-Relay-Winter.blend`에서 프레임 1·11·21·31·41·51·61은 원래 구도·계단·외벽·눈길·작업등·동쪽 기지·연결교다. [검사 스크립트](../../../../examples/studio/scripts/reference/polar/level/verify.py)는 저장한 장면을 다시 열어 파일에 포함된 이미지 103장의 해시, 카메라 위치·방향·화각, 설비의 배치와 UV를 확인한다. 메시 오브젝트 2,754개가 메시 데이터 33개를 공유한다. [기록](../../../measurements/polar-relay-winter.json)에는 촬영 정보와 비교값, 소스 및 결과 해시가 있다.
