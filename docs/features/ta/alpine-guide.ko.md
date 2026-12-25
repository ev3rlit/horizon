# 아이거와 라우마강의 짧은 풀밭

[TA 피처](README.md) · [실사 세 장과 이용 조건](../../references/alpine/README.md) · [고산 월드](../../../examples/studio/worlds/07-jungfrau.json) · [협곡 월드](../../../examples/studio/worlds/08-romsdalen.json) · [프레임 집계](../../measurements/ta/alpine/results.json) · [원시 시간 표본](../../measurements/ta/alpine/samples.json.gz) · [카메라와 픽셀 기록](../../measurements/ta/alpine/evidence.json)

![풀포기와 암반 너머로 눈을 이고 있는 아이거](../../stills/07-jungfrau.jpg)

먼저 스위스의 `cushion`에서 긴 잎을 모두 끈다. 이끼 둔덕이 스스로 빛을 받고 앞쪽이 뒤를 가리는지 본다. 같은 자리를 위에서 내려다보며 510m까지 올라간다. 멀리 가도 숱이 옅은 흙과 마른 띠, 돌 사이의 군락이 같은 위치에 남아야 한다. 이것이 이 구현의 판단 기준이다.

## 화면에서 확인하는 순서

처음 실행할 때는 저장소의 [준비 절차](../../../README.md#실행)에 따라 `npm ci`와 `npm --prefix examples/studio run build`를 먼저 실행한다. 한 번에 한 명령을 실행한다.

```sh
npm --prefix examples/studio run play:jungfrau -- --bookmark=cushion --gate
npm --prefix examples/studio run play:jungfrau -- --bookmark=underleaf --gate
npm --prefix examples/studio run play:romsdalen -- --bookmark=riverside --gate
npm start -- --world=07-jungfrau.json --bookmark=heath --gate
npm start -- --open=./docs/references/worlds/rainline.json --bookmark=field --gate
```

- `Space`로 경로를 재생하거나 멈춘다. `T`는 지표 추적, `F`는 자유 비행이다. 마우스를 드래그해 시선을 옮긴다. `WASD`로 이동하고 자유 비행에서 `Q/E`로 높이를 조절한다. `G`는 2.40:1 화면, `P`는 캡처다.
- Player에서 `V`는 원본과 비교 화면을 오간다. 처음 비교하면 잎과 꽃을 뺀 이끼층이다. `Shift+V`로 기존 인스턴스 초지, 피복 0, 표면 피복, 이끼 둔덕, 9겹 셸, 이끼층만 순서로 넘긴다. `V`로 원본에 돌아온 뒤 다시 누르면 선택했던 단계를 불러온다. `I`로 현재 단계를 확인한다. 프레임을 고정하려면 먼저 재생을 멈춘다. 모드 전환 때는 재질을 다시 준비하는 시간이 든다.
- 고산 Player에서 `M`으로 바람 소리를 켜거나 끈다. 노르웨이의 `riverside`에서 시선을 돌리면 물소리가 들리는 방향도 달라진다. 시작할 때는 무음이며, 카메라를 멈춰도 환경음은 이어진다.
- Studio에서 `I`를 눌러 속성을 연다. 환경 탭에서 **풀과 이끼 피복**, **이끼층 두께**와 풀 높이를 별도로 편집한다. 피복을 0으로 바꾸면 바탕만 남는다. 두께를 0으로 낮추면 표면이 평평해진다.
- 렌더 패스에서 낱잎·중거리·원거리 풀을 모두 끄고 지표 피복과 이끼층을 남긴다. **표면 교차 추적**을 끄면 9겹 셸, **끝순과 섬유층**을 끄면 둔덕 몸체를 본다. **입체 표면**까지 끄면 지표에 적분한 피복만 남는다. 개발용 비교기는 [여기](../../../examples/studio/tests/alpine-cases.mjs)의 JSON 설정을 사용한다.
- `ridge`와 `pass`에서는 설산과 원경을, 노르웨이의 `reach`와 516프레임에서는 노출된 강둑과 물에 비치는 풀을 살핀다. 매우 낮은 북마크에서 먼저 `T`를 누르면 보행 눈높이로 바뀐다.

| 같은 자리의 이끼층만 | 이끼 위에 잎과 꽃 추가 |
|---|---|
| ![형상과 끝순에 의한 잔결](../../stills/alpine-cushion-trace.jpg) | ![이끼 사이에 자란 넓은 잎과 흰 꽃](../../stills/alpine-cushion.jpg) |

![지면에서 약 29센티미터 높이에서 풀 사이로 올려다본 설산](../../stills/alpine-leaves.jpg)

## 무엇을 참고했나

[코지마 프로덕션의 기술·레벨 디자인 답변](https://www.reddit.com/r/DeathStranding/comments/ic0ij3/ama_with_kojima_productions_akio_sakamoto_chief/)에서 사사키 히데키는 잔디에 알파 텍스처와 직접 만든 모델을 함께 사용했다고 밝혔다. 원작이 여기서 시험한 셸이나 이끼 교차점 추적을 썼는지는 확인되지 않았다. 원작의 캐릭터, 지도, 지형이나 재질은 사용하지 않았다.

- [DICE의 포토그래메트리 발표](https://www.gdcvault.com/play/1023272/Photogrammetry-and-Star-Wars-Battlefront)와 [Guerrilla의 절차적 배치 발표](https://www.guerrilla-games.com/read/gpu-based-procedural-placement-in-horizon-zero-dawn)를 바탕으로 측정값과 배치 규칙을 분리했다. 바위의 경사와 수분, 식생의 피복이 한 위치에서 서로 맞는지 관찰했다.
- [Lengyel 외의 셸과 핀 연구](https://www.hhoppe.com/proj/fur/)는 두께가 있는 섬유층의 대조군, [Tatarchuk의 시차 폐색 발표](https://gdcvault.com/play/1013438/Practical-Parallax-Occlusion-Mapping-for)는 얇은 층의 첫 교차점 계산에 참고했다. 여기서 구현한 셸은 높이에 따라 희박해지는 9겹이다. 별도의 핀 생성기는 포함하지 않는다.
- [Heitz와 Neyret](https://eheitzresearch.wordpress.com/722-2/), [Deliot의 구현 설명](https://thomasdeliot.wixsite.com/blog/single-post/2018/10/08/procedural-stochastic-textures-by-tiling-and-blending-gpu-zen-2)에서 삼각 격자 혼합을 참고했다. 원본 히스토그램 전체를 보존하는 변환까지 구현하지 않았다.
- [클라이네 샤이데크 촬영본](https://commons.wikimedia.org/wiki/File:Eiger%2C_M%C3%B6nch_und_Jungfrau_von_der_kleinen_Scheidegg_aus.jpg)에서는 서로 다른 색의 목초지와 어두운 암벽, [라우마강 사진](https://commons.wikimedia.org/wiki/File:Rauma_river_at_Horgheim_and_Trolltindan_in_Romsdalen%2C_Rauma%2C_M%C3%B8re_og_Romsdal%2C_Norway%2C_2025_May.jpg)에서는 물가의 노출된 퇴적층과 관목 사이의 높이 차이를 관찰했다. 스위스의 마른 풀색과 노르웨이의 강가 녹색에 차이를 두었다. 사진과 런타임의 렌즈, 계절, 시점은 다르다.

## 한 점의 땅을 가까이서 멀리까지

### 지표와 풀의 위치를 먼저 고정한다

1. [측량 자료](../../../examples/studio/scripts/alpine-relief.py)를 중앙의 32km 격자와 80km 외곽에 연결한다. 중앙 격자는 2,049 × 2,049이며 그중 13.6km 구간의 고해상도 표면 정보는 4,096 × 4,096으로 보관한다. 원자료는 2m 간격이고 런타임 지형의 삼각형 간격은 지역에 따라 달라진다. [국부 지형](../../../packages/engine/src/alpine.ts)이 눈높이 산책로, 절리, 골과 물길을 더한다.
2. [서식 조건](../../../packages/engine/src/sward.ts)은 경사, 바람 가림, 유출 추정량과 여러 크기의 토양 변이를 이용한다. 낭떠러지와 물속을 제외한다. [지면 샘플러](../../../packages/engine/src/turf.ts)는 걷는 삼각형의 높이와 서식 가능성을 무게중심 좌표로 보간한다. 같은 삼각형에서 반복되는 조회는 평면식을 재사용한다.
3. [지표 재질](../../../src/three/turf-material.ts)은 돌 노출, 상대 고도, 설선, 강둑, 습도와 스캔 기반의 표면 정보를 합친다. 긴 잎이 자랄 확률과 낮은 이끼의 두께를 구분한다. `curing`이 식생의 건조도를 계산하고 [풀 재질](../../../src/three/grass-material.ts)도 같은 좌표에서 이 값을 읽는다. 카메라와 해가 움직여도 마른 띠의 위치는 고정된다.

### 거리에 따라 전달할 정보를 바꾼다

| 층 | 구현 | 거리가 멀어질 때 |
|---|---|---|
| 지표 피복 | 8.1m와 29m 두 축척의 생육·기울기·명도·높이를 읽고, 암반과 적설은 따로 계산한다. | 화면의 픽셀 크기에 맞춰 측정값을 필터링한다. 미세 경사와 가림, 낮은 시선의 가장자리 산란을 남긴다. |
| 이끼 둔덕 | 4m 타일에 64칸, 6.25cm 간격의 삼각형을 실제로 들어 올린다. 바닥까지 이어지는 위치에 뿌리를 둔다. | 14m에서 낮아지기 시작해 27m에서 광물 지표와 합쳐진다. |
| 이끼 끝순 | 기본 경로는 바깥면 한 겹에서 최대 24회 높이를 조회하고 첫 교차를 보간한다. 햇빛 방향 두 지점으로 이웃 끝순의 가림을 추정한다. | 9m까지 깊이를 줄이며 아래 둔덕으로 복귀한다. 9겹 셸은 비교용으로 남겼다. |
| 접사 지형 | 50cm를 64칸으로 나눈 7.8125mm 간격에서 측정한 끝순 높이를 실제 정점에 반영한다. 아래 격자가 뚫고 올라오지 않게 낮춘다. | 1.56m 이내에만 세밀한 표면을 둔다. 먼 장면에서는 큰 타일의 높이 범위로 작은 타일 요청을 건너뛴다. |
| 가까운 풀 | 한 뿌리에 가는 잎 14장과 넓은 잎 6장의 후보가 있다. 꽃은 개화 후보만 별도로 그린다. | 4.25m 안에서 곡선을 따라 142개 삼각형을 568개로 세분한다. 바람 응답까지 원래 삼각형의 중점으로 수렴시킨 뒤 묶음을 바꾼다. |
| 중거리와 원경 | 중간은 포기당 54개, 먼 곳은 15개 삼각형이다. 여러 갈래의 실제 잎이 윤곽을 만든다. | 화면 높이, 렌즈, 풀 높이에 따라 마지막 거리를 계산한다. 낱잎은 14~25m, 중앙 군락은 86~139m, 먼 군락은 182~334m 안에서 사라진다. |

[이끼 타일](../../../src/three/turf-tiles.ts)과 [풀포기](../../../src/three/grass-tiles.ts)는 정수 좌표를 사용한다. 반사 카메라와 접지 그림자의 범위도 고려한다. [타일 저장소](../../../src/three/tile-window.ts)는 현재 창 외에 최대 두 창 분량의 CPU 자료를 보존하며, 같은 장소로 돌아오면 세계 좌표 순서대로 다시 묶는다. WebGPU에서는 [생육 계산](../../../src/three/grass-growth.ts)을 뿌리마다 한 번 수행해 정점과 그림자가 공유한다. WebGL 2에서는 정점에서 계산한다.

[삼각 격자 혼합](../../../src/three/turf-patches.ts)은 세 꼭짓점에서 좌표를 뒤집고 이동한다. 표본의 기울기와 미분 방향도 같이 변환한다. 가중치를 제곱하고 평균을 뺀 값의 분산을 보정해 무늬를 약화시킬 때 입자감까지 사라지는 문제를 줄였다. 미세한 끝순은 32m 단위로 좌표를 옮겨 보간한다. 이는 멀리서 커지는 부동소수점 오차를 줄이기 위한 처리다.

![강둑의 이끼와 노출된 퇴적층, 짙은 골짜기 사이로 비치는 햇빛](../../stills/08-romsdalen.jpg)

## 실기 검증과 채택 근거

2026년 12월 14일 KST에 MacBookPro18,2, Apple M1 Max 10코어, 통합 메모리 32 GiB, AC 전원, macOS 26.2 arm64, Node.js 24.18.0, Chrome 157.0.8103.81의 WebGPU apple metal-3에서 측정했다. 소프트웨어 장치와 폴백은 거부했다. 권장 설정은 월드에 저장된 값, 출력과 내부 모두 1920 × 800, 배율 1, MSAA 4×, 반전 깊이, 하늘과 물 반사를 포함한 기본 패스다. 사진은 별도 실행에서 3840 × 1600으로 저장했다. **아래 속도는 1920 × 800 측정치다.**

### 30초 재생

브라우저가 다음 애니메이션 콜백을 호출하기까지의 간격이다. FPS는 전체 간격 수를 실제 합계 시간으로 나눴다. 매 프레임 GPU 완료를 기다리지 않으므로 화면 표시 장치의 스캔아웃 주파수, 영상 인코딩 프레임률과 구분해야 한다.

| 월드 | 표본 | 평균 FPS | p50 ms | p95 | p99 | 최대 | CPU 제출 p50 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 스위스 | 1964 | 65.42 | 16.6 | 18.1 | 18.8 | 20.6 | 1.4 |
| 노르웨이 | 1034 | 34.45 | 29.8 | 32.6 | 33.7 | 36.0 | 2.2 |

스위스도 p95에서 16.67ms를 넘었다. 노르웨이는 같은 해상도에서 물과 반사 패스를 포함하며 60fps에는 이르지 못했다. 촬영한 두 지역은 장면 자체가 달라 차이 전부를 물의 비용으로 돌릴 수 없다.

### GPU 완료를 기다린 프레임

구간마다 한 프레임을 그린 뒤 큐가 끝날 때까지 기다렸다. p50·p95·p99는 이 구간의 벽시계 시간이며 단위는 ms다. CPU는 자바스크립트 제출 구간, GPU는 별도 실행에서 유효한 타임스탬프가 있는 프레임의 중앙값이다. CPU와 GPU의 표본 시각은 서로 다르다.

| 월드와 조건 | 표본 | p50 | p95 | p99 | CPU | GPU |
|---|---:|---:|---:|---:|---:|---:|
| 스위스 · 전체 경로 | 181 | 18.9 | 21.6 | 22.1 | 2.5 | 19.92 |
| 노르웨이 · 전체 경로 | 181 | 32.4 | 34.4 | 36.3 | 3.1 | 35.72 |
| 스위스 · 걷기 | 241 | 19.5 | 21.8 | 24.2 | 2.7 | — |
| 노르웨이 · 걷기 | 241 | 30.9 | 34.8 | 36.5 | 3.0 | — |
| 스위스 · 저시점 | 241 | 14.1 | 14.3 | 14.4 | 1.3 | — |
| 노르웨이 · 저시점 | 241 | 25.0 | 25.4 | 25.5 | 2.0 | — |
| 스위스 · 한 바퀴 회전 | 241 | 18.9 | 21.4 | 22.0 | 2.4 | — |
| 노르웨이 · 한 바퀴 회전 | 241 | 28.9 | 33.7 | 35.5 | 2.4 | — |
| 스위스 · 북마크 순회 | 40 | 17.2 | 23.7 | 26.9 | 4.1 | — |
| 노르웨이 · 북마크 순회 | 30 | 33.5 | 40.0 | 43.5 | 6.2 | — |
| 스위스 · 같은 장소에서 바람 진행 | 1260 | 18.6 | 19.2 | 19.4 | 1.3 | — |
| 노르웨이 · 같은 장소에서 바람 진행 | 1260 | 32.4 | 35.2 | 36.4 | 1.9 | — |
| 스위스 · 시간까지 고정 | 48 | 18.6 | 19.1 | 19.3 | 1.3 | 17.37 |
| 노르웨이 · 시간까지 고정 | 48 | 30.4 | 32.7 | 33.1 | 1.9 | 29.69 |

전체 경로의 GPU 시계는 스위스 20개 중 18개, 노르웨이 20개 중 20개가 유효했다. 피복 0처럼 유효 시각이 없는 항목은 —로 남겼다. 구간별 수치는 같은 이름의 겹치는 시간대를 합집합으로 측정했다. 타일 기반 GPU의 패스들은 서로 겹치며 행을 더해 총 GPU 시간을 구할 수 없다.

| 전체 경로 · GPU 구간 p50 ms | 스위스 | 노르웨이 |
|---|---:|---:|
| growth | 0.262 | 0.197 |
| landscape | 15.466 | 24.511 |
| stone-shadow | 0.197 | 0.393 |
| turf-shadow | 1.245 | 1.114 |
| sky | 4.260 | 6.881 |
| resolve | 8.782 | 17.039 |
| bloom | 10.289 | 18.416 |
| reflection | — | 14.090 |
| reflection-sky | — | 8.127 |

### 같은 지형과 카메라의 단계별 비용

각 월드의 0~143프레임에서 48개 시점을 같은 간격으로 뽑았다. 18회 예열 후 순방향과 역순으로 각 기법을 한 번씩 돌려 기법별 96개 구간을 얻었다. GPU는 별도의 두 묶음에서 20개씩 요청했다. 월드 전환과 컴파일은 구간 밖에서 수행했다. **인스턴스 초지**는 같은 버전에서 이끼층 두께 필드를 빼고 이전 재질 경로를 선택한 대조군이다. 같은 시점에서 비교하기 위해 현재 렌더러에 두 경로를 함께 두었다. **피복 0**은 새 재질의 피복을 0으로 설정한다. 숨은 셰이더 비용은 남을 수 있다.

| 조건 | 스위스 p50 | p95 | GPU | 노르웨이 p50 | p95 | GPU |
|---|---:|---:|---:|---:|---:|---:|
| 인스턴스 초지 | 10.2 | 11.2 | 8.32 | 19.0 | 20.3 | 16.65 |
| 피복 0 | 11.6 | 12.3 | — | 23.1 | 24.9 | — |
| 표면 피복 | 11.3 | 11.8 | 9.76 | 22.7 | 24.2 | 21.10 |
| 둔덕 | 14.1 | 16.5 | 13.24 | 26.8 | 28.9 | 25.10 |
| 9겹 셸 | 18.8 | 20.9 | 17.83 | 39.5 | 42.0 | 37.36 |
| 이끼층 교차점 추적 | 15.0 | 17.3 | 13.83 | 28.9 | 31.1 | 26.67 |
| 최종 조합 | 18.9 | 21.0 | 18.15 | 32.3 | 34.6 | 31.33 |
| 잎 세분화 끔 | 18.6 | 21.1 | 17.96 | 31.7 | 33.7 | 30.54 |
| 접사 격자 끔 | 18.9 | 21.1 | 18.28 | 32.1 | 34.4 | 30.93 |
| 중원경 카드 | 17.6 | 19.6 | 16.91 | 30.4 | 32.3 | 29.16 |
| 식생 컬링 끔 | 28.0 | 30.6 | 26.94 | 43.0 | 47.0 | 42.80 |
| 생육 계산 공유 끔 | 21.8 | 24.1 | 20.12 | 35.7 | 37.9 | 33.55 |
| 무늬 혼합 끔 | 14.7 | 16.6 | 14.09 | 25.3 | 27.4 | 24.51 |
| 접지 그림자 끔 | 17.4 | 19.2 | 16.71 | 30.5 | 32.0 | 30.02 |
| 반사용 하늘 원래 크기 | — | — | — | 33.1 | 35.3 | 31.92 |
| 식생의 수면 반사 끔 | — | — | — | 30.4 | 32.3 | 29.36 |

교차점 추적과 9겹 셸에서는 긴 잎을 모두 숨겼다. 교차점 추적에서 전체 조합으로 갈 때 낱잎·꽃·군락과 그림자가 더해진다. 두 지역에서 셸보다 교차점 추적의 비용이 낮았고, 근접 화면의 층 사이 빈틈도 줄었다. 반면 중원경의 입체 풀포기와 무늬 혼합은 시간을 더 쓴다. 반복 주기와 실루엣을 먼저 고정하고 이 비용을 수용했다. GPU에서 빈 뿌리를 거른 간접 제출 실험은 효과가 작았고 삼각형 집계도 일치하지 않아 채택하지 않았다.

스위스의 이끼 둔덕만 26cm 옆으로 훑은 별도 시험에서는 미세 격자를 끄면 p50 10.3ms, 잎의 곡률 세분화만 끄면 11.6ms, 둘 다 켜면 12.3ms였다. 이끼층만 그린 셸과 교차점 추적은 각각 17.6ms, 10.3ms였다. 각 설정은 따로 측정했다. 차이를 중복해 더하지 않는다.

### 로드, 캐시와 순간적인 지연

| 월드 | 첫 로드 ms | 그중 워커 | 새로 로드 | 지형·노이즈 배열 MiB | 로드 직후 JS 힙 MiB | 방문 후 JS 힙 MiB |
|---|---:|---:|---:|---:|---:|---:|
| 스위스 | 3720.3 | 2359.5 | 3281.8 | 42.2 | 45.5 | 43.8 |
| 노르웨이 | 3365.9 | 2288.3 | 3284.5 | 42.1 | 62.9 | 41.9 |

브라우저와 개발 서버를 이미 시작한 상태에서 측정했다. 이동할 때 지형 원본을 다시 다운로드하지 않는다. 원경과 스캔은 로드할 때 준비하고 카메라에 필요한 뿌리·지표 타일을 메모리에서 꺼내거나 새로 계산한다. GC를 시간 측정 밖에 두고 타일 보존 끔·켬·켬·끔 순서로 북마크 전체를 각각 예열한 뒤 6바퀴씩 측정했다.

| 월드 | 재사용 끔 CPU p50 ms | 켬 | 끔 버퍼 MiB | 켬 버퍼 MiB | 추가 MiB |
|---|---:|---:|---:|---:|---:|
| 스위스 | 21.7 | 4.4 | 185.8 | 217.7 | 31.9 |
| 노르웨이 | 20.5 | 6.3 | 178.4 | 208.0 | 29.6 |

버퍼는 CDP Runtime.getHeapUsage의 backingStorageSize 관찰값이다. JS 힙, 프로세스 전체의 물리 메모리와 GPU의 실제 상주량은 서로 다르다. 여기서 전용 VRAM, OS 디스크 캐시 적중률이나 디스플레이 출력 지연은 측정하지 못했다. 첫 순간 이동에는 스위스 wild가 87.6ms, 노르웨이 trail이 60.8ms까지 걸렸다. 같은 순회의 다음 방문은 각각 21.9ms와 31.0ms였다. 이 두 값은 한 번씩 관찰한 예다. 급격한 전환의 지연은 남아 있다.

### 거리에 따라 남는 것

스위스 평탄부에서 카메라 각도와 시각을 고정하고 높이만 바꿨다. 아래는 긴 잎과 군락을 끈 장면과 최종 화면을 같은 위치에서 비교한 RGB 채널별 절대 차이다. 0~255 단위다. p99가 0이어도 일부 픽셀은 다를 수 있다.

| 고도 m | 평균 | p99 | 최대 |
|---:|---:|---:|---:|
| 1.6 | 9.003802 | 80 | 200 |
| 5 | 3.012400 | 51 | 191 |
| 9 | 3.229226 | 54 | 197 |
| 14 | 1.346367 | 36 | 184 |
| 22 | 0.930500 | 27 | 185 |
| 27 | 0.903937 | 25 | 151 |
| 55 | 0.667246 | 17 | 144 |
| 97 | 0.211728 | 7 | 140 |
| 145 | 0.097622 | 3 | 147 |
| 218 | 0.000023 | 0 | 12 |
| 280 | 0.000011 | 0 | 4 |
| 345 | 0.000005 | 0 | 2 |
| 510 | 0.000004 | 0 | 2 |

지표 융기와 끝순, 잎의 세분화와 거리별 군락 등 여덟 경계에서 카메라를 앞뒤로 0.04%씩 옮겼다. 중앙 320 × 180픽셀의 평균 밝기 차이는 최대 0.0140, 녹색 초과량 G−(R+B)/2의 차이는 최대 0.0153이었다. 그 사이 개별 채널의 차이 p99는 최대 14였다. 아주 짧은 이동 검사이므로 모든 움직임에서 깜빡임이 없다고 해석할 수 없다.

지형과 하늘의 영향을 줄인 가로 324m 시험 구역에서 국소 평균을 뺀 밝기를 한 주기 옮겨 겹쳤다. 두 축 중 높은 상관계수가 8.1m에서 0.2760 → 0.0084, 29m에서 0.1019 → 0.0051이 됐다. 잔차 RMS는 15.26 → 15.57이었다. 이는 두 기준 주기의 결과이며 다른 방향과 주기의 반복은 남을 수 있다.

- 스위스에서 식생 컬링을 끈 쌍과 생육 계산 공유를 끈 쌍을 합쳐 가장 큰 p99는 0, 최대 차이는 86이었다. 멀리 갔다 돌아오거나 다시 로드한 쌍의 최대 차이는 1이었다.
- 노르웨이에서 식생 컬링을 끈 쌍과 생육 계산 공유를 끈 쌍을 합쳐 가장 큰 p99는 0, 최대 차이는 53이었다. 멀리 갔다 돌아오거나 다시 로드한 쌍의 최대 차이는 0이었다.

### 움직이며 거리를 바꾼 검사

[30초 상승 촬영](../../measurements/ta/alpine/lift.json)에서 같은 풀밭을 내려다보며 22초 동안 지면 위 0.72m에서 510m까지 올라간다. 좌측은 기존 인스턴스 방식, 우측은 이끼층과 잎을 함께 그린 화면이다. 상승을 멈춘 다음 경계선을 왼쪽으로 걷고 8초에 걸쳐 설산으로 시선을 옮긴다. 두 조건 모두 같은 시각과 카메라를 사용했다.

[분석기](../../../examples/studio/scripts/alpine-ascent-audit.mjs)는 압축 전 PNG 1,440장의 해시를 대조한다. 수직 구간 529장씩의 중앙 320 × 180에서 바로 전 화면을 높이 비율에 맞게 다시 투영한다. 밝기 차이의 절댓값을 안쪽에서 평균했다. 지면이 평평하다고 가정하므로 이 값에는 시차와 바람, 가려짐의 변화도 포함된다. 단독으로 깜빡임을 판정할 수는 없다. [집계](../../measurements/ta/alpine/ascent.json) · [매 프레임 표본](../../measurements/ta/alpine/ascent.json.gz)

| 8비트 화면에서 본 값 | 기존 인스턴스 | 이끼층과 잎 |
|---|---:|---:|
| 수직 이동 중 평균 밝기 잔차의 p50 | 2.99 | 3.68 |
| 같은 잔차의 p99 | 3.80 | 6.80 |
| 전환 시점 잔차 ÷ 전후 10장씩의 중앙값, 여덟 지점 범위 | 0.988~1.020 | 0.947~1.040 |
| 지상 510m에서 G − (R+B)/2 평균 | 24.89 | 20.99 |
| 지상 510m에서 밝기 표준편차 | 16.08 | 15.43 |

1.56, 4.25, 9, 14, 약 17, 27, 101.4, 225.9m의 각 경계에서 주변보다 유독 큰 변화는 관측하지 못했다. 반면 전체 상승 구간의 p99는 커졌다. 가장 큰 잔차는 지상 0.746m인 18번 프레임에서 나왔다. 이 지점에서 시간을 1/24초 진행하고 카메라를 고정했을 때 RGB 채널 평균 차이는 0.51, 시간만 고정하고 카메라를 옮겼을 때는 9.15, 둘 다 옮기면 9.18이었다. 이 구간은 시점 변화에 민감하다. 먼 거리의 개선 기준은 같은 지점에서 흙, 암반, 마른 풀, 젖은 군락을 구별할 수 있는지다. 전역 대비가 올라갔다고 해석할 근거는 없다.

[같은 화면 반복](../../measurements/ta/alpine/isolation.json)은 18번과 367번에서 8개 방식을 각각 22회 대조했다. 이번 352회에서 중앙 영역의 채널 차이는 0이었다. 그 전에는 9겹 셸 검사 중 최대 20의 차이로 첫 시도가 중단됐고, [다음 실행](../../measurements/ta/alpine/isolation-first.json)에서는 초근접 격자를 끈 조건의 첫 비교에서 172,800채널 중 85개가 달랐다. 이때 최대 차이는 5, p99는 0이었다. 원인은 확정하지 못했다. 전체 프레임이나 모든 하드웨어에서 동일한 픽셀이 보장되는 것은 아니다.

## 같은 식생을 다른 지형에 쓰기

![가까운 물가와 건너편 바위 사이의 깊이](../../stills/alpine-ford.jpg)

1. [스위스](../../../examples/studio/worlds/07-jungfrau.json) 또는 [노르웨이](../../../examples/studio/worlds/08-romsdalen.json) 문서를 `my-valley.json`으로 복사한다. 표고를 사용하는 `terrain.profile = "tundra"`에서 `terrain.elevation.alpine`이 이 경로를 연다. 전체 [월드 규격](../../guides/world/worlds.ko.md)과 [JSON 스키마](../../schemas/world.schema.json)를 같이 본다.
2. `focus`를 옮기면 주변의 삼각형 밀도가 바뀐다. `alpine.fracture`는 바위의 파쇄 강도(0~2)다. 보행 면을 직접 조성하려면 `bench`의 반지름(8~2,000m), 중심의 로컬 Y, X·Z 방향 기울기를 정한다. `bench`를 생략하면 측량 지형 위에 국부 평탄화를 가하지 않는다. 강을 만들 때는 `bench.course`의 방향과 폭(1~400m), 수면과 양수인 `channelDepth`를 함께 설정한다.
3. `terrain.cover`로 피복, `alpine.turfDepth`(0~0.28m)로 이끼 두께, `alpine.grassHeight`(0.06~0.52m)로 풀의 크기를 각각 조절한다. `turfDepth: 0`은 평평한 피복을 유지한다. 필드를 지우면 기존 인스턴스 경로로 돌아간다. 눈, 강, 식생의 경계에 카메라를 두고 아래 예처럼 긴 잎 세 단계를 끈다. 젖은 자갈과 잔설, 바위에 걸쳐 초록색이 번지는지를 확인한다.
4. `npm start -- --open=./my-valley.json --gate`로 주변을 걸어 본 뒤 북마크와 경로를 저장한다. `node examples/check-world.mjs my-valley.json`으로 카메라의 지표 간격을 확인한다. 새 장소에 맞춰 경로와 조명을 함께 조절한다.

긴 잎을 끄고 접사와 원경의 바탕을 확인할 때 기존 `render.passes`에 다음 속성을 병합한다.

```json
{
  "grassBlades": false,
  "grassClumps": false,
  "grassFringe": false
}
```

### 원자료와 배포

[측량 자료, 변경 내용과 이용 조건](../../../examples/studio/worlds/relief/NOTICE.txt) · [가공 표면의 출처](../../../examples/studio/assets/alpine/NOTICE.txt) · [현장 사진과 저작자](../../references/alpine/README.md)

완성된 높이와 표면은 앱에 들어 있다. 월드 편집과 재생은 오프라인에서도 된다. 새로 가공할 때만 다음 작업이 필요하다.

- [지형 가공](../../../examples/studio/scripts/relief.mjs)은 GDAL과 Python의 NumPy, Rasterio를 사용한다. `node examples/studio/scripts/relief.mjs jungfrau`와 `node examples/studio/scripts/relief.mjs jungfrau --surround`로 중앙과 외곽을 각각 다시 만든다. 노르웨이의 ID는 `romsdalen`이다. 고해상도 측량은 [이 스크립트](../../../examples/studio/scripts/alpine-relief.py)가 처리한다.
- [암벽](../../../examples/studio/scripts/crags.mjs)과 [이끼](../../../examples/studio/scripts/heath.mjs)는 `node examples/studio/scripts/crags.mjs`, `node examples/studio/scripts/heath.mjs`로 다시 가공한다. 원본을 따로 보관했다면 `CRAG_CACHE`와 `HEATH_CACHE`를 사용한다. 자료를 교체한 뒤에는 다시 빌드하고 원본 해시와 측정 결과를 새로 기록한다.

## 두 장면을 다시 만든 결과

| 이전 | 현재 |
|---|---|
| ![돌이 골고루 깔린 비구름 아래 들판](../../stills/ta-rainline-before.jpg) | ![비구름 아래 이끼와 초지 사이로 노출된 암반](../../stills/rainline.jpg) |
| ![구릉이 비슷한 높이로 보이던 고원의 156프레임](../../stills/ta-landmannalaugar-before.jpg) | ![재구성한 고원의 첫 프레임](../../stills/05-landmannalaugar.jpg) |

[비구름 아래 이끼밭](../../references/worlds/rainline.json)과 [란드만날뢰이가르](../../../examples/studio/worlds/05-landmannalaugar.json)는 지형, 카메라, 노출과 식생 분포를 함께 다시 잡았다. 아래쪽 이전 사진은 156프레임, 현재 사진은 첫 프레임이다. 이 표는 구도를 포함한 재작업을 보여 준다. 기법 하나의 효과를 판별할 때는 위쪽의 같은 카메라 실험을 사용한다.

## 재현과 독립 검사

[측정 프로그램](../../../examples/studio/tests/alpine.mjs) · [프레임별 재계산](../../../examples/studio/tests/alpine-records.test.mjs) · [픽셀 검사](../../../examples/studio/tests/alpine-views.mjs) · [렌더 검증 결과](../../measurements/ta/alpine/verification.json) · [오프라인 비교기 검사](../../measurements/ta/alpine/viewer-test.json) · [고해상도 캡처](../../measurements/ta/alpine/stills.json) · [Studio 저장과 재시작](../../measurements/ta/alpine/studio.json) · [WebGL 2](../../measurements/ta/alpine/webgl2.json)

```sh
npm ci
npm --prefix examples/studio run build
npm test
node --test examples/studio/tests/alpine-records.test.mjs examples/studio/tests/alpine-media.test.mjs
export CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
export NATIVE_GPU=1
npm --prefix examples/studio run bench:alpine
npm --prefix examples/studio run test:alpine-views
npm --prefix examples/studio run report:alpine
npm --prefix examples/studio run test:alpine-report
npm --prefix examples/studio run stills:alpine
GL=1 WIDTH=1152 HEIGHT=480 npm --prefix examples/studio run test:alpine-views
```

실제 GPU로 별도 창을 열 수 있는 환경에서 차례로 실행한다. 벤치마크와 이미지 저장을 동시에 실행하면 측정이 오염된다. `artifacts/alpine/compare.ko.html` 한 파일에 화면과 측정 자료가 내장된다. 좌우 조건을 고른 뒤 가로로 밀거나 확대한다. **스위스 → 이끼 둔덕 → 표면 피복과 이끼층만**에서 시작하고 원거리에서도 같은 두 조건을 살핀다. 비교기의 시점 수와 프레임 검사용 전체 PNG 수는 서로 다르다. WebGL 2 검사는 별도 해상도에서 실행했고, 그 결과로 두 백엔드의 성능을 비교할 수 없다.

```sh
npm run package:desktop
export EVERLIGHT_EXECUTABLE="$PWD/artifacts/everlight-engine-0.2.0-darwin-arm64/Everlight Engine.app/Contents/MacOS/Everlight Engine"
npm --prefix examples/studio run test:alpine-studio
npm --prefix examples/studio run test:alpine-player
npm --prefix examples/studio run test:alpine-sound
npm --prefix examples/studio run test:alpine-launchers
WIDTH=1920 WALK_SECONDS=20 npm --prefix examples/studio run record:walk -- --alpine --sound --paced
OUT=artifacts/alpine-paced npm --prefix examples/studio run test:alpine-replay
npm --prefix examples/studio run reel -- --alpine
npm --prefix examples/studio run reel:detail
npm --prefix examples/studio run reel:ascent
ALPINE_EVIDENCE=artifacts/alpine/evidence.json npm --prefix examples/studio run audit:ascent
npm --prefix examples/studio run test:alpine-motion
ASCENT_ROOT=artifacts/alpine-ascent npm --prefix examples/studio run reel:sound
npm --prefix examples/studio run screen:alpine
npm --prefix examples/studio run test:alpine-screen
```

Mac용 명령이다. 다른 플랫폼에서는 실행 경로를 바꾸고 `.command` 바로가기 전용 검사는 생략한다. 녹화와 영상 도구에는 FFmpeg와 ffprobe가 필요하다. 프레임별 촬영은 압축 전 PNG를 모두 남겨 두므로 수십 GB의 여유 공간을 준비한다. [세 바로가기의 검사](../../measurements/ta/alpine/launchers.json)와 [Player의 표현 전환](../../measurements/ta/alpine/player.json)에서는 배포 ZIP에서 꺼낸 앱의 동일한 ASAR를 확인했다.

`artifacts/Everlight-Alpine/index.html`에서 영상과 사진을 오프라인으로 본다. 함께 있는 폴더도 유지한다. 두 번째 영상의 아홉 버튼은 이 경로에서 계산한 여덟 경계와 상승 끝이다. 누르면 해당 높이를 처음 넘거나 같은 프레임에 멈춘다. 버튼에는 경계값, 좌측 상단에는 실제 지상고를 표시한다. `−1 프레임`과 `+1 프레임`으로 앞뒤를 확인한다. 사진을 열고 다시 누르면 원본 크기다. 좌우 방향키로 사진을 넘긴다. [오프라인 상영실 검사](../../measurements/ta/alpine/screen.json)는 화면 폭 320~1440px, 영상 다섯 편의 재생 시작, 이동·원본 저장 경로, 사진 열두 장과 45개 파일의 무결성을 검사했다.

### 영상이 보여 주는 것

- [경관 영상의 기록](../../measurements/ta/alpine/film.json)은 1920 × 800, 24fps, 1,440장이다. 각 월드를 30초씩 순서대로 담았다. 스위스 186프레임과 노르웨이 516프레임을 다시 그려 원래 프레임과 비교했다. 두 비교에서 채널 차이의 최댓값은 0이었다.
- [접사 비교 기록](../../measurements/ta/alpine/motion.json)에는 카메라, 시각, 각 PNG와 MP4의 SHA-256이 있다. [촬영기](../../../examples/studio/tests/alpine-detail.mjs)가 동일한 288개 위치에서 긴 풀을 끄고 켠다. 최저 지표 간격은 28.5cm다. 세 번째 영상은 두 패스의 픽셀을 수직선 기준으로 선택한다. 좌측은 이끼층만 켠 상태이고 오른쪽은 잎과 꽃이 있는 원본이다. 각 패스만 담은 영상도 함께 만든다.
- [실제 입력 녹화](../../../examples/studio/tests/landscape-walk.mjs)는 패키지 Player의 지표 추적과 키보드·마우스 처리, 캔버스 스트림을 사용한다. 프레임 번호를 직접 넘기거나 동영상을 이어 붙이지 않는다. 컨트롤 입력은 자동화했다. 이 영상과 위의 24fps 고정 영상 모두 성능 측정 경로와 구분한다.

### 캔버스 녹화 간격과 실제 재생

`captureStream(30)`으로 바로 녹화하면 일부 인접한 프레임이 2~3ms 간격으로 몰렸다. 인코딩이 끝난 뒤 크롬에서 두 원본을 각각 한 번 더 처음부터 끝까지 재생했다. 파일에 든 프레임 수, 재생기가 표시하지 못한 수, 손상 수를 구분했다. [기본 녹화](../../measurements/ta/alpine/live.json) · [다른 작업 중 재생](../../measurements/ta/alpine/replay-busy.json) · [따로 재생](../../measurements/ta/alpine/replay.json)

`--paced`에서는 `captureStream(0)`의 비디오 트랙에 `requestFrame()`을 호출한다. 화면 갱신 콜백에서 초당 30회를 목표로, 직전 요청 이후 최소 22ms를 두고 녹화한다. 밀린 프레임을 한꺼번에 요청하지 않는다. 키보드·마우스 입력, 물리 시간과 소리는 계속 흐른다. 별도의 프레임 보간, 녹화 후 재배열, 편집과 재인코딩은 없다. 표의 누락은 크롬의 `getVideoPlaybackQuality()`가 해당 1회 재생에서 보고한 값이다. 요청 간격과 영상의 타임스탬프 간격도 구분해야 한다.

| 방식 | 스위스 표시 누락 / 파일 프레임 | 노르웨이 표시 누락 / 파일 프레임 | 스위스·노르웨이의 가장 긴 파일 간격 |
|---|---:|---:|---:|
| 기본 녹화, 따로 재생 | 32 / 586 | 8 / 482 | 71 · 76 ms |
| [간격 조절 첫 녹화](../../measurements/ta/alpine/paced-first.json)와 [재생](../../measurements/ta/alpine/paced-first-replay.json) | 0 / 541 | 1 / 395 | 55 · 244 ms |
| [전 경로 재녹화](../../measurements/ta/alpine/paced.json)와 [재생](../../measurements/ta/alpine/paced-replay.json) | 0 / 536 | 0 / 404 | 67 · 85 ms |

상영실에는 세 번째 행의 녹화 원본을 실었다. 노르웨이 첫 녹화에는 2.3초 부근의 긴 정지가 있었고 같은 입력을 다시 적용했을 때 재현되지 않았다. 두 번째 녹화에서도 요청 시각을 제어한 만큼 파일에 기록하는 장수가 줄었다. 이 숫자는 렌더링 FPS를 대신하지 않는다. 재생기의 손상 프레임 수는 0이었다. FFmpeg 8.0.1의 기본 파서가 끝에서 Opus 헤더 경고를 냈다. [독립 재생 검사](../../../examples/studio/tests/alpine-replay.mjs)에서 파서를 우회한 디코딩과 기본 디코딩의 PCM 해시는 같았다. [FFmpeg의 관련 수정](https://github.com/FFmpeg/FFmpeg/commit/618fc15e65)을 참고한다.

### 바람과 물소리

[Jacob Job이 미국 콜로라도 로키산맥 국립공원에서 녹음한 자료](https://www.nps.gov/romo/learn/photosmultimedia/soundlibrary.htm) 중 Gem Lake의 바람과 Black Canyon Trail의 물소리를 사용했다. [발췌·가공과 공개 조건](../../../examples/studio/assets/field-audio/NOTICE.txt)을 함께 제공한다. 위치별로 [돌풍과 바람 가림, 하상과 카메라의 방향](../../../examples/studio/player/sound-field.ts)을 읽고 바람과 물소리의 음량과 음색을 바꾼다. 스위스와 노르웨이의 현장음 녹취로 쓸 수는 없다.

[패키지의 오디오 검사](../../measurements/ta/alpine/sound.json)는 무음 시작, `M`을 누른 뒤의 지연 로드와 재생, 끄기와 다시 켜기를 확인한다. 스위스에서는 바람만, 노르웨이에서는 바람과 물소리가 로드됐다. 24fps로 만든 세 편에는 각 프레임의 카메라로 같은 오디오 그래프를 오프라인에서 평가해 소리를 붙였다. [영상별 SHA-256](../../measurements/ta/alpine/mix.json)에서 소리를 더하기 전후 영상 패킷이 같은지 확인할 수 있다. 보행 원본은 녹화 시점의 실제 오디오 출력을 담는다.

## 남아 있는 한계

- 이끼 교차점은 두께가 있는 표면 안의 첫 가시 지점을 추정한다. 바깥 윤곽과 깊이 버퍼는 지지 메시의 영향을 받는다. 부피를 통째로 표본화하거나, 모든 섬유 사이에서 빛의 다중 산란을 풀지는 않는다. 접사에서 옆으로 보면 겹침과 뿌리 가장자리가 보일 수 있다.
- [고산 보행](../../../packages/engine/src/walking.ts)은 지표와 수면 위로 바위의 회전과 크기를 반영한 완만한 높이 범위를 더한다. 바위의 개별 삼각형이나 움직이는 잎, 이끼의 미세 형상까지 충돌 검사하지 않는다. 수로와 산책 지형은 작가가 일부 조형했다. 실제 측량과 사진 속 해당 지점의 식생을 일대일로 복원한 결과로 쓸 수 없다.
- 지표의 평균색은 여전히 재질과 필터링에 의존한다. 매우 먼 곳의 개별 잎은 화면보다 작아 측면 산란과 군락의 요철, 색 차이만 남는다. 510m 검사에서 보존되는 정보는 촬영 조건에 의존한다.
- 장거리 순간 이동의 첫 프레임에는 새 타일 준비 비용이 든다. 통합 메모리 환경에서 독립적인 VRAM 총량은 측정하지 못했다. 이 장면의 시간 결과는 Apple Silicon과 명시한 Chrome에 한정된다. Windows와 별도 그래픽 카드 성능, 서명·공증한 공개 배포판은 검증 범위 밖이다.
