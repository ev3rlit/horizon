# MapSynth로 검증한 절차적 재질 생성과 평가

[제안서 원문](proposal.ko.md) · [Everlight 적용안](#everlight) · [재현 절차와 입력](verification/replay.ko.md) · 2026-12-27

**색을 맞춘 다음에도 표면의 형상을 따로 검증해야 한다.** [MapSynth](https://github.com/xirtus/Mapsynth/tree/2c8be180657b053fc8b63aac1c7341d3ec8683d2)의 Rust 구현을 Poly Haven 스캔으로 시험했다. 콘크리트의 평균 색상은 보정 후 참조에 가까워졌지만, 빛을 비추면 벽의 패인 자리와 슬래브의 빗자루 자국이 뚜렷하게 구별됐다. [원문 57장의 첫 실험](proposal.ko.md#57-가장-먼저-구현해야-할-one-thing)에 **형상을 고정하고 색과 거칠기만 보정한 대조군**을 추가하면 생성 원리를 바꾼 효과를 가려낼 수 있다.

## 콘크리트 한 장에서 확인한 차이

[Concrete Wall 005](https://polyhaven.com/a/concrete_wall_005)는 표면이 벗겨지고 얼룩과 균열이 남은 미장 벽이다. [MapSynth의 콘크리트](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/solid.rs#L638-L677)는 빗자루로 마감한 타설면을 모델링한다. 이 스캔에 맞춘 전용 프리셋은 확인되지 않았다. 아래는 **서로 다른 마감의 차이를 색 보정으로 얼마나 줄일 수 있는지** 이번에 직접 비교한 결과다.

[![왼쪽은 Poly Haven 미장 벽, 오른쪽은 색과 거칠기를 보정한 MapSynth 타설면. 위부터 같은 조명, 바탕색, 법선이다.](verification/tone.jpg)](verification/tone.jpg)

*왼쪽은 Poly Haven의 원본 맵, 오른쪽은 시드 7의 보정본이다. 위부터 같은 조명 아래의 결과, 바탕색, OpenGL 법선이다. [보정 전과 비교](verification/raw.jpg) · [시드별 측정값](verification/result.csv) · 사진 Dimitrios Savva, 처리 Dario Barresi, [Poly Haven CC0](https://polyhaven.com/license).*

[공식 크기](https://api.polyhaven.com/info/concrete_wall_005)에 맞춰 1.15 m 정사각형을 1,024²로 샘플링했다. [별도로 작성한 실험](verification/mapsynth_probe.rs)은 건조한 `+Z` 마감면에서 `solid::look`이 돌려준 법선을 그대로 쓴다. 시드 7에서 [밝기·채도·색 균형·거칠기 보정](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/calib.rs#L90-L139)을 한 번 구해 8~11에도 고정했다. 이 실험은 정해진 스캔 하나에서 생성 시드를 바꾼 것이므로 새 재질에 대한 일반화는 별도로 검증해야 한다.

| 1K 입력 | 평균 색상 거리 ↓ | 밝기 대역 거리 ↓ | 기울기 대역 거리 ↓ | 평균 경사각 | 거칠기 표준편차 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 참조 미장 벽 | 0 | 0 dB | 0 dB | 5.87° | 0.00403 |
| 타설면 원본 · 시드 7 | 82.91 | 2.37 dB | 7.00 dB | 3.50° | 0 |
| 같은 타설면 보정 후 | 4.58 | 1.85 dB | 7.00 dB | 3.50° | 0 |

평균 색상 거리는 0~255 sRGB 세 채널 평균 벡터 사이의 유클리드 거리다. 보정한 다섯 시드에서 이 거리는 4.58~7.06이었다. 기울기 대역 거리는 6.21~7.00 dB로 각 시드의 보정 전과 같았다. 거칠기는 일정한 0.88에서 0.78431로 바뀌었지만 공간 변화가 생기지 않았다. 보정 곡선은 입력이 같은 두 위치에 같은 값을 돌려준다. 벗겨진 면적과 깊이, 오염 경로와 재료별 거칠기를 각각 바꿀 수 있어야 한다.

**법선 방향을 틀려도 통과하는 반례가 있다.** 참조 법선의 Y 성분만 반전하자 두 대역 거리와 평균색 거리는 모두 0이고 평균 경사각도 같았다. 그러나 [같은 광원으로 계산한](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ab.rs#L126-L157) 두 영상의 선형 RGB 평균 절대 오차는 0.033102였다. 이 수치는 표시 변환 전의 채널별 오차다. 법선 방향은 부호 있는 높이 미분과 방향광으로 따로 검사해야 한다.

## MapSynth가 스캔에서 가져오는 정보

[고정한 판본](https://github.com/xirtus/Mapsynth/commit/2c8be180657b053fc8b63aac1c7341d3ec8683d2)에서 같은 스캔 이름이라도 실행 경로에 따라 저장한 정보와 결과가 다르다.

| 경로 | 제작 단계에서 하는 일 | 재생에 남기는 정보 |
| --- | --- | --- |
| [`gen`과 `ab`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/lib.rs#L75-L124) | 나무껍질, 숲 바닥, 암벽, 진흙과 낙엽을 코드에 정한 방식으로 생성한다. `ab`는 스캔과 비교하고 `ab --fit`은 색·거칠기 보정을 다시 맞춘다. | 생성 함수, 시드, 내장된 `.calib`. 기본 네 종은 이름이 유사한 `.preset`과 구분한다. |
| [`fit`과 `preset`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/preset.rs#L101-L130) | 수피·지면·암석·석조 중 생성 방식을 고르고 구조와 색, 풍화 정도를 조정한다. | 매개변수와 보정 곡선을 [빌드에 포함](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/build.rs)한다. 120개 파일 합계 160,498바이트다. 공통 코드와 실행 중 텍스처 메모리는 별도다. |
| [`solid::look`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/solid.rs#L153-L197) | 원래 부품의 위치·크기·시드, 면의 가공 방식과 픽셀 폭을 받는다. 절단과 파단은 같은 내부 골재를 다른 요철로 드러낸다. | 물체 공간의 3D 함수와 상태. Rust와 [WGSL](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/shaders/solid.wgsl#L326-L357)에 대응 구현이 있다. |
| [`holo-fit`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/micro_stats.rs#L33-L45) | 기울기·방위·거칠기·높이 분포, 여러 크기의 기복, 임계값별 영역 구조를 통계로 요약해 탐색한다. | `.mstat`은 적합의 목표다. 생성에는 선택한 함수와 매개변수가 필요하다. 색과 조명까지 이 통계로 판정할 수 없다. |
| [`trace`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/trace.rs#L1-L24) | 원본의 개별 돌 위치와 64방향 윤곽, 높이와 색 분포를 추출한다. | 원본 배치를 보존하는 재구성 데이터다. 새 시드로 다른 배치를 만드는 시험과 성적을 분리한다. |

[프리셋 목록 설명](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/README.md#L100-L128)은 세 부류를 소개한다. 실제 `list`와 파일을 대조하니 수피 22개, 암석 35개, 지면 35개에 석조 28개가 더 있었다. [생성기 4종과 공통 마감](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/preset.rs#L30-L58)을 공유한다. 또 [보정 파일 형식](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/calib.rs#L140-L151)은 밝기·거칠기 각각에 입력과 출력 분위수 17개씩, 채도 하나와 RGB 이득 세 개를 저장한다. 내장 파일 네 개가 각각 72개 숫자였다. 크기를 비교할 때는 문서의 추정치보다 실제 배포 데이터를 센다.

### 적합 순서와 연산의 범위

1. [스캔을 읽을 때](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ab.rs#L27-L57) 바탕색을 선형으로 바꾸고 GL 법선을 정규화한다. 비정사각형이면 좌상단 정사각형을 쓴다. [`Target`](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/fit.rs#L29-L58)은 선택적으로 결 방향을 정렬하며, 변위 맵과 축소본, 색 군집 다섯 개를 준비한다.
2. [템플릿 선택](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/fit.rs#L135-L179)에서 암석의 절리 방향과 석조의 줄눈 간격을 참조에 맞춘다. 낮은 해상도에서 사라질 균열 폭은 원래 해상도에서 측정한다. [구조 탐색](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/fit.rs#L180-L238)은 256²에서 변수별로 값을 바꾸고 마지막에 원래 크기로 다시 평가한다. 512²에서 균열 모양을 다듬는 [추가 단계](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/fit.rs#L451-L478)는 수피에 한정된다.
3. [탐색 비용](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/fit.rs#L119-L132)은 보정 후의 밝기 대역 거리와 기울기 대역 거리, 경사각 차이의 0.12배를 더한다. 결 정렬을 켜면 결 강도 차이의 4배도 더한다. 작은 값이 유리하다. 평균 거칠기, 조명별 외관, GPU 비용은 이 식에 직접 들어가지 않는다.
4. [암석](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/rock.rs#L94-L201)은 먼저 난 절리에서 다음 균열을 멈추고 거리와 연결 영역을 계산한다. [숲 바닥](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ground.rs#L175-L232)은 퇴적 순서에 따라 위에 남은 물질을 정한다. 픽셀 하나에서 독립 평가할 수 있는 3D 콘크리트와 달리, 이런 연산에는 영역 전체나 이웃과 순서가 필요하다. 원문 23장의 연산 분류를 실행 계획에 반영할 근거다.

## 네 가지 기본 재질 재현

Poly Haven에서 받은 1K JPEG와 `mapsynth ab --seed 7`을 사용했다. [대역 거리](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ab.rs#L215-L241)는 밝기와 법선의 가로·세로 성분 크기 `√(nx² + ny²)`를 각각 최대 8개 옥타브로 분해하고, 각 대역에서 에너지 차이(dB)를 구해 제곱한 뒤 평균의 제곱근을 취한다. 수치는 작을수록 가깝다. [저자의 1차 보고](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/README.md#L45-L60)와 이번 측정값을 구분했다. 저자가 1차 보고에 쓴 소스와 입력의 정확한 판본을 확인하지 못해 차이의 원인은 특정하지 않았다.

| 참조 스캔 | 저자 밝기 거리 | 이번 밝기 거리 | 이번 기울기 거리 | 평균 경사각 차이 |
| --- | ---: | ---: | ---: | ---: |
| [나무껍질](https://polyhaven.com/a/bark_willow) | 3.22 dB | 2.24 dB | 3.96 dB | 2.1° |
| [숲 바닥](https://polyhaven.com/a/forrest_ground_01) | 3.59 dB | 3.59 dB | 5.03 dB | 6.8° |
| [암벽](https://polyhaven.com/a/rock_face_04) | 2.06 dB | 2.18 dB | 3.18 dB | 0.2° |
| [진흙과 낙엽](https://polyhaven.com/a/brown_mud_leaves_01) | 1.41 dB | 1.40 dB | 8.68 dB | 5.5° |

[대역별 원자료](verification/ab.md)에서 진흙과 낙엽은 밝기가 가장 가까운데 기울기 거리는 가장 컸다. [기본 생성 폭](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ground.rs#L484-L495)은 2 m이고, [공식 스캔](https://api.polyhaven.com/info/brown_mud_leaves_01)과 [동명 프리셋](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/presets/brown_mud_leaves_01.preset#L1-L9)은 약 1.3 m다. 기본 생성기의 폭만 1.3 m로 바꾸자 밝기와 기울기 거리는 각각 2.84와 9.32 dB가 됐다. 폭에 따라 타일 전체의 배치 수와 샘플 간격이 함께 달라지므로, **실물 크기를 먼저 고정하고 그 조건에서 보정과 탐색을 새로 해야 한다.**

[암벽 재적합과 모래 탐색](verification/replay.ko.md#fit)에서도 한계가 보였다. 암벽은 한 차례 탐색 후 기본값보다 두 대역 거리가 작아졌지만 결 강도는 참조에서 더 멀어졌다. 모래는 `auto`가 결정질 후보만 탐색해 현무암을 골랐다. 바람이 만든 모래 함수를 직접 지정했을 때 같은 통계 거리에서 더 가까운 결과가 나왔다. 자동 탐색 기록에는 후보군과 제외한 이유까지 필요하다.

<a id="everlight"></a>

## Everlight 제안서 보강안

이하 내용은 [원문](proposal.ko.md)의 후속 설계 제안이다. Everlight 현행 코드는 `9d146ca7` 기준으로 대조했다. MapSynth의 코드를 제품에 이식하거나 런타임 의존성을 추가하지 않았다.

### 17~29장 · 표면과 실행 계약

| 쟁점 | 기존 경로에서 확인한 점 | 제안하는 확인 방법 |
| --- | --- | --- |
| 표면 원본 | [기존 콘크리트](../../../examples/rendering/materials/concrete.ts#L38-L70)는 기공과 균열을 바탕색·높이·차폐에 공유한다. 얼룩 규모 0.5 m, 입자 3 mm, 기공을 배치하는 셀 30 mm, 높이 범위 6 mm다. | 이 예제를 기준으로 마감과 박리, 노출된 골재와 오염을 따로 교체한다. 박리 마스크를 0으로 두면 노출 면적이 사라지고 다른 층의 배치는 고정돼야 한다. 완성 재질은 [기존 결정](../../records/history.ko.md#엔진과-예제의-경계)대로 예제에 둔다. |
| 색과 차폐 | MapSynth [암석](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/rock.rs#L325-L329)·[지면](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/ground.rs#L228-L232)·[수피](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/bark.rs#L623-L651)는 높이에서 구한 AO를 바탕색에도 곱한다. | 재료 자체의 착색과 광학적 차폐를 분리한다. AO를 끄고 켤 때 바탕색 출력은 바뀌지 않아야 한다. 틈에 낀 오염은 별도 원인으로 남긴다. |
| 높이의 단위와 방향 | [MapSynth 출력](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/material.rs#L72-L97)은 미터 높이를 [타일별 최솟값과 최댓값](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/field.rs#L96-L101)으로 정규화해 PNG에 쓴다. Everlight의 [표면 선언](../../../packages/rendering/src/features/material/surface.ts#L319-L370)은 상대 높이와 미터 깊이를 함께 받는다. | 공통 영점·높이 범위·좌표축·물리 폭을 기록한다. 경사면 한 장을 두 타일로 잘라 구워도 경계의 높이와 법선이 전체 굽기 결과와 일치해야 한다. |
| 직접 평가와 베이킹 | [재질 슬롯](../../../packages/rendering/src/features/material/field.ts#L227-L230)은 스칼라를 [상수 필드](../../../packages/rendering/src/features/material/shaders/field.ts#L9-L22)로 읽어 기울기와 미세 경사 분산을 0으로 둔다. [최종 셰이딩](../../../packages/rendering/src/features/material/shaders/matter.ts#L168-L183)은 분산을 거칠기에 반영한다. | [표면 합성 중](../../../packages/rendering/src/features/material/shaders/matter.ts#L28-L42)에 높이를 추출한다. 법선 또는 복원한 경사를 한 번만 반영하고, 근거리 법선과 원거리 반사 폭을 직접 평가·굽기·혼합에서 각각 비교한다. |
| 지역 갱신 | MapSynth [이벤트 표면](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/events.rs#L1093-L1144)은 바뀐 영역의 높이를 먼저 갱신한 뒤 이웃을 읽어 법선을 만든다. | [모서리 회귀 시험](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/tests/events.rs#L180-L215)처럼 반복 타일 모서리에 물이나 발자국을 놓는다. 부분 갱신과 전체 재계산을 바이트 단위로 대조한다. 연결 영역이나 전역 통계에 의존하는 연산은 영향 범위를 따로 정한다. |

[`bakeField`](../../../packages/rendering/src/features/field/declare.ts#L238-L265)는 지면 격자에 값을 굽고 입체 필드를 거절한다. [`gridOf`](../../../packages/rendering/src/features/field/raster.ts#L49-L65)에서 폭 1 m, 간격 1/512 m는 양끝을 포함해 513개 표본이다. 512개 텍셀 중심을 쓰는 반복 이미지와 비교하려면 원점과 반 텍셀 오프셋, 끝점 중복과 경계 처리부터 맞춰야 한다. 기존 [재질 셰이더 생성](../../../packages/rendering/src/features/material/define.ts#L15-L39)과 지면 굽기만으로 여러 PBR 채널의 일괄 굽기가 검증된 것은 아니다.

### 37~45장 · 생성 규칙과 보정값의 분리

[역탐색](proposal.ko.md#42-inverse-procedural-material-generation)의 결과로 **어떤 함수를 합성했는지, 어떤 값만 조정했는지, 어떻게 평가했는지**를 각각 확인할 수 있게 한다. 먼저 기존 [암석](../../../examples/rendering/materials/rock.ts#L12-L64)과 콘크리트 예제에서 공통으로 쓸 수 있는 셀·균열·침전 마스크를 찾는다. 새 연산이 필요하면 기존 합성으로 실패한 입력부터 제시한다.

- **함수와 매개변수**에는 원본 선언의 판본, 조정할 값의 경로·단위·범위와 고정할 값을 둔다. 색을 보정해도 골재 위치와 높이는 유지한다. 구조를 교체한 실험은 별도 후보로 추적한다.
- **적합 기록**에는 참조 파일 식별값, 자른 영역·회전·물리 폭, 색 공간, 법선 축, 시드, 후보군, 목적함수 판본과 전후 지표를 둔다. 원본 배치를 보존하는 데이터는 따로 표시한다.
- **실행 결과**에는 선택한 직접 평가·굽기·혼합 경로와 실제 할당량을 둔다. 같은 선언에서 해상도만 바꾸면 원본은 유지하고 해당 해상도에 의존하는 산출물만 갱신한다. 보정 곡선을 교체하면 구조와 법선을 다시 계산하지 않는지 확인한다.

### 41~45장과 57장 · 첫 인수 실험

1. **비교 조건을 고정한다.** 같은 1.15 m 미장 벽, 좌표계, 카메라, 노출과 조명을 쓴다. 참조 이미지와 통계 추출은 제작·평가에서만 수행한다. 배포한 선언은 스캔 파일을 치워도 재생돼야 한다. 스캔의 개별 위치와 윤곽을 저장한 경우는 재구성 시험으로 표시한다.
2. **세 결과를 남긴다.** A는 기존 `concrete`, B는 같은 표면에 색·거칠기 보정만 적용한 결과, C는 박리·골재·오염의 생성 규칙까지 바꾼 결과다. 보정에 사용한 시드와 나머지 시드를 분리한다. C에서 B보다 개선된 대역과 악화된 대역, 패임의 크기·밀도와 깊이, 방향별 반사 차이를 함께 제시한다. 최종 판정에는 별도의 미사용 스캔도 필요하다.
3. **실패를 먼저 재현한다.** Y 반전, 높이 단위 1,000배 오류, 비주기 경계, 차폐 이중 적용을 각각 주입한다. 종합점수가 높아도 해당 검사에서 잡히지 않으면 평가기를 보완한다. 변위의 절대 높이가 없으면 추정 방법과 오차를 기록하고 실측 높이 판정을 보류한다.
4. **실제 렌더러에서 확인한다.** [Graphics v2의 미세 표면](../graphics/v2/micro-surface.ko.md)과 [물리 기반 소재](../graphics/v2/materials.ko.md) 검증에 연결한다. 동일 경로에서 정면·사광, 거리 변화, 곡면과 움직임을 확인하고 WebGPU와 WebGL 2의 화면·GPU 시간·메모리·재생성 비용을 구분한다. 직접 산출하지 못한 지표는 미측정으로 남긴다.

[EMSS 90점과 개별 80점](proposal.ko.md#54-최종-성공-기준)은 원문의 연구 목표다. 이번 실험은 MapSynth CPU 경로의 진단 지표를 측정했다. dB 거리와 `.mstat` 거리에는 EMSS로 환산할 검증된 관계가 없으며, 인간의 블라인드 비교와 Everlight 실기 평가는 남아 있다.
