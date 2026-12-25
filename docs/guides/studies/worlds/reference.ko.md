# Everlight Reference · 작업등 아래의 간접광

첫 실험은 **광원이 보이지 않는 벽에 바닥을 거쳐 빛이 도달하는지**를 검증한다. 카메라와 작업등을 고정하고 반사 횟수 또는 바닥 반사율만 바꾼다. 장면의 단위는 미터다. 눈은 반사율 0.8의 흰색 확산면으로 단순화했다. 질감, 대기, 반사 금속, 눈 입자는 사용하지 않는다.

## 같은 통로에서 바꾼 한 가지 조건

| 직접광만 | 간접 반사 1회 |
| --- | --- |
| ![선반 아래가 완전히 가려진 통로](../../../stills/reference/direct-64.png) | ![첫 간접 반사로 벽에 빛이 돌아온 통로](../../../stills/reference/once-64.png) |
| **다중 반사** | **다중 반사 · 검은 바닥** |
| ![전체 경로에서 밝아진 선반 아래 벽](../../../stills/reference/path-64.png) | ![바닥 반사율을 0으로 바꾼 통로](../../../stills/reference/black-floor-64.png) |

카메라 왼쪽의 가로 선반 아래에서 24 × 12픽셀을 측정했다. 좌상단 원점 기준으로 x는 42부터 65까지, y는 127부터 138까지다. 네 장 모두 320 × 180, 시드 7, 픽셀당 64표본, 노출 0 EV다. 수치는 표시용 PNG에 색 변환을 적용하기 전의 선형 RGB로 계산했다.

| 조건 | 선반 아래 평균 휘도 Y |
| --- | ---: |
| 직접광만 | 0 |
| 간접 반사 1회 | 0.019090 |
| 다중 반사 | 0.022322 |
| 다중 반사, 바닥 반사율 0 | 0.000269 |

검은 바닥에서 평균 휘도가 **98.8% 감소**했다. 벽과 난간, 선반 자체에서 돌아오는 빛은 남을 수 있다. 첫 세 장의 직접광 패스는 바이트 단위로 동일했다. 이 값은 장면에 설정한 상대 방사휘도에 따른 결과이며 실제 기지의 조도를 측정한 값으로 해석할 수 없다.

## 실행

저장소 루트에서 Node.js 24와 `npm ci`로 준비한다. 별도 창, Vite 서버, WebGPU가 필요하지 않다.

```sh
npm run test:reference
npm run reference -- --scene=empty --spp=1
npm run reference -- --scene=walkway --mode=direct
npm run reference -- --scene=walkway --mode=once
npm run reference -- --scene=walkway --mode=path
npm run reference -- --scene=black-floor --mode=path
```

[CLI](../../../../scripts/reference.ts)의 기본값은 `--scene=walkway --mode=path --width=320 --height=180 --spp=64 --seed=7 --exposure=0`이다. 빠르게 확인하려면 `--width=80 --height=45 --spp=4`를 추가한다. 각 실행은 `artifacts/reference/<scene>/<mode>/<run-id>/`를 새로 만든다.

| 출력 파일 | 읽는 방법 |
| --- | --- |
| `scene.json`, `stats.json` | 입력 스냅샷과 해시, 코드 버전·수정 여부, 카메라, 종료 조건, 시드, 표본 수, 광선 수, CPU, BVH 구축·렌더 시간, 프로세스 최대 RSS, 비정상 값과 파일 해시 |
| `radiance.pfm`, `preview.png` | 선형 RGB 원본과 노출을 적용한 sRGB 미리보기. 1보다 밝은 광원은 PFM에 보존한다. |
| `direct`, `indirect`, `emission` | 각 패스의 PFM과 PNG. 카메라가 바로 본 작업등과 환경은 emission에만 들어간다. 세 패스의 합이 radiance다. |
| `depth`, `normal`, `material` | 픽셀 중심을 지나는 광선의 첫 교차까지 거리(m), 월드 공간 기하 법선, 0부터 시작하는 재질 ID. 빗나간 광선은 거리 0, 영벡터, ID −1로 구분한다. |

| 깊이 | 기하 법선 | 재질 ID |
| --- | --- | --- |
| ![중심 광선의 첫 교차 거리](../../../stills/reference/depth.png) | ![월드 공간 기하 법선](../../../stills/reference/normal.png) | ![바닥과 벽, 선반과 난간, 작업등을 구분한 ID](../../../stills/reference/material.png) |

PFM은 아래 행부터 기록하는 리틀엔디언 float32 RGB다. 누적은 float64로 한다. 거리와 ID는 세 채널에 같은 값을 넣는다. 진단 PNG의 깊이는 `1 / (1 + 0.15 t)`, 법선은 `(n + 1) / 2`, ID는 구분용 색으로 표시한다. 진단에는 카메라 지터나 노출을 적용하지 않는다.

## 독립 검증 재현

1. [Cycles 장면](../../../../scripts/reference/cycles.py)을 Blender 백그라운드에서 실행한다. 설치된 Blender 실행 파일을 지정한다. 아래는 macOS 예시다.
2. [Everlight 표본 누적](../../../../scripts/reference/sweep.ts)을 실행한다. 동시에 돌릴 프로세스 수는 `JOBS`로 1에서 8까지 조절할 수 있다. 시드마다 한 프로세스에서 16, 64, 256, 1,024 spp 순서로 누적한다.
3. [비교 명령](../../../../scripts/reference/compare.ts)으로 보존한 PFM과 EXR을 다시 읽는다. 검증 기준을 넘거나 소스와 산출물의 해시가 다르면 실패한다. 비교만 재실행할 때는 Blender가 필요하지 않다.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 \
  -P scripts/reference/cycles.py -- --out artifacts/reference/validation/cycles
JOBS=8 npm run reference:sample
npm run reference:compare
```

검증 명령은 `artifacts/reference/validation/` 아래 고정 경로를 사용한다. 과거 검증을 보존하려면 해당 폴더를 먼저 복사한다. 실패한 시드만 다시 계산하려면 예를 들어 `npm run reference:sample -- 37`로 실행한다.

- `report.json`에는 시드별 측정값과 자동 판정, `index.html`에는 오프라인 비교 화면이 담긴다. 방향키나 포인터로 같은 픽셀의 선형 휘도를 읽는다. 노출을 올려 선반 아래를 보고 낮춰 광원을 확인한다.
- `path.png`와 `cycles-mean.png`는 각 렌더러의 8개 시드를 선형 공간에서 평균한 사진이다. `direct.png`는 비교를 위해 직접광과 보이는 광원을 합쳤다. `absolute-difference-x16.png`는 두 평균 영상의 채널별 절대차를 16배 키웠다.
- 비교 화면 회귀 검사는 `npm run test:reference-report`로 실행한다. Playwright의 Chromium 또는 `CHROMIUM_PATH`로 지정한 Chrome이 필요하다.

## 수치 검증

2026-12-19 · Apple M1 Max · Node.js 24.18.0 · Blender 5.2.4 LTS · [검증 원자료와 시드별 오차](../../../measurements/reference-r3.json)

| Everlight | Blender Cycles |
| --- | --- |
| ![Everlight 통로의 선형 평균을 표시한 이미지](../../../stills/reference/path.png) | ![독립적으로 작성한 Cycles 통로](../../../stills/reference/cycles-mean.png) |
| **Everlight 간접광** | **두 평균 영상의 절대차 ×16** |
| ![간접광 패스](../../../stills/reference/indirect.png) | ![광원 윤곽과 바로 아래 벽에 차이가 모인 확대 영상](../../../stills/reference/absolute-difference-x16.png) |

두 렌더러에서 각각 8개 시드로 픽셀당 1,024표본을 계산했다. **세 영역 모두 평균 차이 5% 이하, 양쪽 신뢰구간 반폭 2% 이하**를 충족했다. 표의 신뢰구간 반폭은 각 렌더러의 평균에 대한 백분율이다.

| 영역 | Everlight Y | Cycles Y | 상대 오차 | Everlight 95% 반폭 | Cycles 95% 반폭 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 바닥 | 0.21826447 | 0.21827816 | 0.0063% | 0.0336% | 0.0202% |
| 벽 | 0.06375003 | 0.06374228 | 0.0121% | 0.0615% | 0.0195% |
| 선반 아래 | 0.02229923 | 0.02230128 | 0.0092% | 0.4524% | 0.0853% |

- **직접광** — 바닥 수치 적분 기준 0.20471321, 렌더 평균 0.20471214로 상대 오차 0.00052%다. 합격선은 1%다. 완전 차폐한 선반 아래의 최대 직접광은 0으로 상한 1e−7을 충족했다.
- **수렴** — 16, 64, 256, 1,024 spp의 시드별 RMSE 평균은 차례로 0.060982, 0.029593, 0.014823, 0.007378이다. 256 spp는 16 spp의 24.31%로 합격선 50% 이하다. 두 렌더러의 최종 평균 영상 간 RMSE는 0.002731이다. 광원 윤곽과 바로 아래 벽에는 차이가 남는다. 표의 상대 오차는 지정 영역의 평균에만 적용된다.
- **누적과 재현성** — 카메라 광선 471,859,200개에서 비정상 값은 없었다. 패스 합과 최종 영상의 최대 절대차는 배정밀도에서 1.43e−14 미만, 개별 PFM을 다시 더했을 때 4.81e−7 미만이었다. 시드 7의 64 spp 단독 실행과 누적 중간 결과의 PFM은 바이트가 일치했다.
- **독립 검산** — [검산 스크립트](../../../../scripts/reference/crosscheck.py)는 FFmpeg 8.0.1과 NumPy 2.5.3으로 PFM·EXR을 다시 읽어 시드별 오차와 신뢰구간을 재계산했다. 광원 경계를 따라 [투영 입체각](https://momentsingraphics.de/Media/Siggraph2021/peters2021-brdf_importance_sampling_for_polygonal_lights-paper.pdf#page=3)을 적분한 바닥 직접광은 0.20470971이다. 재검산은 비교 명령 이후 `python3 scripts/reference/crosscheck.py`로 실행한다.
- **시간** — 8개 프로세스의 시드별 누적 시간은 723–728초였다. 다른 실험과 동시에 실행한 기록이므로 단일 프로세스의 성능 기준으로 사용하지 않는다.

### 비교 조건

- [Everlight 통로](../../../../packages/reference/src/fixtures.ts)와 Cycles의 메시·카메라·재질을 각각 작성했다. 두 장면은 모두 52개 삼각형이다. Blender의 9개 메시 중 바닥·왼쪽 벽·끝 벽·작업등은 각각 2개, 선반과 두 기둥, 중간 가로대는 각각 8개, 상단 손잡이는 12개 삼각형이다. 겹치는 접합면을 제외했다. 무늬 없는 단색 면이라 UV를 사용하지 않는다.
- Y 위쪽 좌표의 카메라 위치는 `(1, 1.48, 4.2)`, 주시점은 `(−0.54, 1.04, −1.5)`다. Blender에서는 `(x, −z, y)`로 회전한다. 수직 화각 47°, 정사각 픽셀, 1픽셀 박스 필터를 사용한다.
- 광원 크기는 1.6 × 0.6 m, 앞면 방출 RGB는 `(14, 10, 6.5)`다. 뒷면은 불투명한 검정이다. 벽 반사율은 0.52, 난간과 선반은 `(0.17, 0.19, 0.22)`다. 환경광은 0이다.
- Blender 5.2.4 LTS Cycles CPU에서 32비트 RGB EXR을 출력했다. 적응형 표본화, 디노이징, 직접·간접광 클램프를 껐다. Cycles의 확산 반사 상한은 64회다. Everlight는 3회 산란부터 생존 확률을 최대 0.95로 제한하는 러시안 룰렛을 쓴다.
- [측정 영역](../../../../scripts/reference/protocol.ts)은 렌더러 간 비교에 앞서 고정했다. 바닥은 (140, 135)에서 50 × 28, 벽은 (22, 58)에서 35 × 30, 선반 아래는 (42, 127)에서 24 × 12픽셀이다. 휘도 계산은 `Y = 0.2126 R + 0.7152 G + 0.0722 B`다.
- [통계 계산](../../../../scripts/reference/metrics.ts)에서 95% 신뢰구간은 독립 시드 8개의 영역 평균으로 계산한다. 자유도 7의 t 계수와 표본 표준편차를 사용하며 영역 안의 픽셀을 독립 실험으로 세지 않는다. 같은 시드의 표본 단계들은 앞 단계 표본을 공유한다.
- 수렴 검사는 각 Everlight 영상과 Cycles 8장 평균 사이의 전체 RGB RMSE를 구한 다음 8개 오차의 산술평균을 낸다. 별도 수치 적분은 광선 교차나 광원 표본 코드를 사용하지 않는다. 바닥의 각 픽셀을 2 × 2로 나누고 광원 면적을 32 × 32, 64 × 64로 세분해 중점 적분한다.

## 구현과 한계

[입력](../../../../packages/reference/src/scene.ts)은 독립적인 삼각형과 직사각형 면광원이다. [BVH](../../../../packages/reference/src/bvh.ts)는 긴 축을 따라 면 중심을 정렬해 중앙에서 나눈다. [교차 검사](../../../../packages/reference/src/intersect.ts)는 광선 방향의 주축으로 투영한 모서리 함수를 사용한다. [10만 광선 검사](../../../../tests/reference-intersect.test.ts)에서 BVH 순회와 같은 교차 커널을 쓰는 전수 순회를 대조한다. [PBRT의 삼각형 교차](https://pbr-book.org/4ed/Shapes/Triangle_Meshes)와 [BVH](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies)를 참고했다.

[적분기](../../../../packages/reference/src/integrator.ts)는 확산면에서 [면광원 표본](../../../../packages/reference/src/lights.ts)과 [코사인 가중 반구 표본](../../../../packages/reference/src/bsdf.ts)을 하나씩 뽑는다. 두 확률밀도를 입체각으로 맞추고 제곱 가중치로 합쳐 같은 광원 기여를 중복 계산하지 않는다. 상수 환경광은 반구 표본으로만 추정한다. [PBRT의 광수송 적분기](https://pbr-book.org/4ed/Light_Transport_I_Surface_Reflection/A_Better_Path_Tracer)와 [반사·종료 검사](../../../../tests/reference-path.test.ts)를 함께 볼 수 있다.

현재 검증 범위는 이 확산면 장면과 작은 해석적 시험 장면들이다. Studio·Player의 월드 입력, 실제 눈의 산란, 광택 반사와 안개는 아직 지원하지 않는다. [다음 단계](../../../roadmap/reference.ko.md#두-번째-마일스톤--polar-relay)는 고정 구도를 만들고 월드 어댑터를 연결하는 작업이다.
