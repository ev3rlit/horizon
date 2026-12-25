# Brimvík · 해식 협곡

아이슬란드의 화산암을 사용해 창작한 해안이다. [월드](../../../../examples/studio/worlds/10-brimvik.json)의 시드는 19031이다. 건축물과 식생은 없다. 해변에서 출발해 동쪽 주상절리와 서쪽 해식 아치 사이로 외해가 열리도록 구성했다.

![검은 자갈 해변에서 보는 외해](../../../stills/10-brimvik.jpg)

## 실행

현재 월드의 스캔 재질에는 136MiB 예산을 적용한다. [고해상도 고정과 예산별 비교](../rendering/texture-budget.ko.md)에 최신 측정값과 재현 방법을 정리했다.

이 컴퓨터에선 `npm --prefix examples/studio run play:coast`로 연다. 첫 화면에서 1.7m 높이로 지표를 따라 걸으며 파도가 재생된다.

| 조작 | 동작 |
| --- | --- |
| WASD, Shift, 왼쪽 드래그 | 이동, 가속, 시선 회전 |
| T, Q/E | 지표 추적 전환, 높이 조절 |
| B, Space | 다음 북마크에서 정지, 시간 재생 또는 정지 |
| F, R | 자유 카메라와 경로 전환, 경로 처음으로 이동해 정지 |
| K, Shift+K | WebGPU에서 가상화, 최상세 고정, 일반 메시, 클러스터 표시를 순방향과 역방향으로 전환 |
| I, P | 진단 표시, 현재 장면 저장 |

처음부터 30초 경로를 보려면 R을 누른 뒤 Space를 누른다. 12개 시점 중 아치 안쪽은 `pool`, 주상절리는 `basalt`, 자갈 위 30cm는 `grains`, 상공은 `flight`다. 특정 시점은 `npm --prefix examples/studio run play:coast -- --bookmark=pool`처럼 연다.

![해식 아치를 통과하는 빛](../../../stills/brimvik-pool.jpg)

## 자산과 제작

[원자료 목록](../../../../examples/studio/scripts/coast/sources.json)에 Quixel Megascans의 Fab 링크, ZIP 이름과 SHA-256을 기록했다. [대형 용암 절벽](https://www.fab.com/listings/dd3a3428-2a8e-4a1b-8019-ee64770e3050), [화산암 절벽](https://www.fab.com/listings/8e1530d1-b337-476f-996d-eafd83250050) 등 3D 스캔 5개와 [화산 자갈](https://www.fab.com/listings/3ca1a0c0-7a72-45f2-b7ba-78e47e3f53ff) 등 표면 스캔 3개를 사용했다. 로컬 ZIP과 변환 결과는 버전 관리에 넣지 않는다. 새 환경에서는 권한이 있는 8개 ZIP과 ffmpeg가 필요하다. 기본 입력 위치는 `~/Downloads`이며 `MEGASCANS_DIR`로 지정할 수 있다.

```sh
npm --prefix examples/studio run build:coast
npm --prefix examples/studio run build
npm --prefix examples/studio run play:coast
```

변환 결과는 `examples/studio/assets/coast/generated/`에 약 41MiB가 생긴다. 이 폴더가 없으면 단순 대체 암석으로 열린다. 로컬 빌드의 dist에는 생성된 파일이 들어가므로 외부 공유 전 사용 범위를 확인해야 한다.

- [지형](../../../../packages/engine/src/coast.ts)과 [아치·해식 기둥](../../../../src/three/coast/stonework.ts)은 미터 단위로 저작했다. 아치 구멍은 실제로 뚫려 있다. 자갈은 시드와 격자 좌표에 고정하고, 본 화면과 수면 반사 양쪽에 필요한 돌을 남긴다.
- [스캔 배치](../../../../src/three/coast/outcrops.ts)는 Everlight의 WebGPU 가상화 경로를 사용한다. 메시릿의 계층에서 화면 오차에 따라 상세도를 정하고 압축 페이지를 요청한 뒤 간접 드로를 제출한다. 같은 스캔을 여러 위치에서 공유하되 각 클러스터의 가시성은 별도로 판정한다. WebGL 2는 고정 단계의 인덱스 메시를 사용한다.
- [수면](../../../../src/three/coast/ocean.ts)은 [Tessendorf의 해양 모델](https://jtessen.people.clemson.edu/reports/papers_files/waterslides2001.pdf#page=17)을 참고했다. 128²와 64²의 두 역 FFT 파동장, 장주기 너울, 수심에 따른 흡수와 굴절, 거울 카메라 반사를 합성한다. 암반과 해수면의 교차선에 포말과 물보라를 만들고, 지나간 파봉의 위상으로 남는 거품을 근사한다.

![자갈 위 30cm](../../../stills/brimvik-grains.jpg)

## 검증 기록

2026-12-18, Apple Metal WebGPU. 아래 비교 판은 제작 중 1120×630에서 찍었다. 새 월드의 기준 A는 지형과 바다에 산란광만 둔 상태다. B는 암석과 자갈, C는 직사광과 태양, D는 둘을 모두 더했다. 각 판의 왼쪽 위부터 A, B, C, D 순이다. 노출, 시드, 카메라, 시간, 식생 0개를 고정했다.

![해변의 네 조합](../../../stills/brimvik-strand-matrix.jpg)
![상공의 네 조합](../../../stills/brimvik-inlet-matrix.jpg)

B에서 아치와 바늘바위가 겹치며 협곡의 크기가 읽힌다. C에서는 태양의 반사만 강하고 전경의 크기를 가늠하기 어렵다. D에서는 밝은 수면과 양쪽의 어두운 암벽이 외해까지 이어져 이 안을 골랐다.

![각 열은 A부터 D까지 폭 320px로 축소한 화면](../../../stills/brimvik-small.jpg)

나머지 검사는 왼쪽 A, 오른쪽 D다. 위부터 불투명 물체를 무채색 무광으로 통일한 장면, 최종 RGB의 휘도 흑백, 표면 맵의 긴 변을 256px로 줄여 실제 로드한 장면이다. 바다와 하늘의 셰이더, 파동장, 지형, 절차적 잡음, 그림자 해상도는 유지했다. D의 표면 맵은 24개다. 저해상도에서도 아치 윤곽과 바위의 가림은 남는다. 무채색 전경에서 발견한 해변 줄무늬는 이후 그림자 보정으로 줄이고 해안 뒤쪽에는 낙석 띠를 더했다.

![해변 진단](../../../stills/brimvik-strand-checks.jpg)
![상공 진단](../../../stills/brimvik-inlet-checks.jpg)
![30초 이동 경로에서 뽑은 여섯 프레임](../../../stills/brimvik-motion.jpg)

최종 장면의 스캔 인스턴스는 2,927개다. 반복 배치까지 합산한 원본은 10,498,990면이다. 1552×873 해변 북마크에서 표시 후보 3,093,893면 중 920,052면을 그렸다. 전경은 4,953,360면 중 1,260,254면이다. 지형·아치·주상절리·소형 자갈·물은 이 집계에서 제외했다. Chrome의 51개 형상 범위 요청이 모두 206으로 응답했다.

초기 1280×720 동일 구도 비교에서 해변 GPU 패스 구간 중앙값은 가상화 7.08ms, 최상세 고정 10.68ms, 일반 인덱스 메시 7.01ms였다. 이후 자갈 업로드와 클러스터 가시성을 최적화하고 포말을 바꿨다. 이 측정은 최종 앱의 재생 FPS로 환산하지 않는다.

![그림자와 해안 뒤편을 수정한 최종 전경](../../../stills/brimvik-inlet.jpg)

```sh
npm test
npm --prefix examples/studio run test:coast:player
NATIVE_GPU=1 npm --prefix examples/studio run test:coast -- --modes=A,B,C,D,clayA,clay,lowA,low,calm --views=strand,inlet --width=1120
NATIVE_GPU=1 npm --prefix examples/studio run test:coast -- --modes=full,fixed,main,clusters --views=strand,grains,pool,inlet --width=1280 --frames=12 --travel=48
NATIVE_GPU=1 npm --prefix examples/studio run test:coast -- --gl --views=strand,grains,pool,inlet
NATIVE_GPU=1 npm --prefix examples/studio run test:coast -- --film --stride=12 --views=strand --out=artifacts/coast/proof
```

이동 검사는 경로를 따라 간격을 두고 렌더한 연속 프레임과 플레이어 조작으로 진행했다. `--stride=1`은 24fps 전체를 기록한다. 지표 추적은 바위의 외접 범위와 수면 높이를 이용하므로 바다에서는 물 위를 이동한다. 해식 동굴 내부의 정밀 충돌이나 수영은 구현하지 않았다. 파도는 30초 카메라 시계가 반복될 때 초기 위상으로 돌아간다.
