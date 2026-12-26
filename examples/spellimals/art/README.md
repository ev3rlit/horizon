# Spellimals 미술과 소리

**평화로운 자연, 복슬복슬한 동물, 터무니없는 마법 전투.** 배포용 HTML에 모두 포함하므로 플레이 중 외부 요청을 보내지 않습니다.

## 지키는 기준

| 항목 | 한다 | 하지 않는다 |
| --- | --- | --- |
| 동물 | 실제 해부 구조, 둥근 비율, 자연스러운 눈, 무표정 | 갑옷, 지팡이, 빛나는 무늬, 과장된 표정 |
| 표면 | 빽빽한 털. 하마는 맨살 | 모든 종에 같은 털 |
| 자연 | 부드러운 기복, 자연광, 접촉 그림자 | 유적, 수정, 포털, 판타지 건물 |
| 마법 | 집속 에너지, 방전, 굴절, 압력, 열, 서리 | 마법진, 룬, 문자 |
| 화면 | 직교 쿼터뷰, 강한 빛에만 번짐, 가까이 볼 때만 얕은 심도 | 전투를 가리는 효과 누적 |
| UI | 현대적이고 단순한 자연 도감 | 양피지, 금장, 보석 |

발밑의 얇은 고리와 장판 경계선은 진영과 위험 범위를 알리는 표시이며 장식을 넣지 않습니다.

## Blender 에셋

| 파일 | 원본 | 내용 |
| --- | --- | --- |
| [animals.glb](animals.glb) | [animals.py](source/animals.py) | 라마, 토끼, 사슴, 하마, 쌍봉낙타, 양, 고양이. 종마다 관절 14개, 발사 위치 `muzzle`·`crown`·`chest` |
| [nature.glb](nature.glb) | [nature.py](source/nature.py) | 나무, 침엽수, 관목, 꽃, 갈대, 바위, 통나무, 울타리, 건초, 헛간 |

RPG의 [hamlet.glb](hamlet.glb)는 [hamlet.py](source/hamlet.py)로 제작합니다. 목장 종, 종탑, 방울, 가판대, 집, 이정표, 과녁, 수차를 한 재질에 정점 색으로 담았습니다. 소품의 중심은 바닥에 두며 회전하는 수차와 방울은 중심을 축으로 씁니다. [현장 로더](../field/models.ts)에서 이름으로 찾아 배치합니다.

동물은 해부 덩어리의 목록으로 선언합니다. 덩어리마다 따르는 뼈, 털색, 털 길이가 있고, 모두를 한 표면으로 이어 관절과 색 경계가 자연스럽게 섞입니다. 털 길이는 정점 색의 알파에 담깁니다. 예제 폴더에서 Blender 5.3으로 다시 만듭니다.

```sh
blender -b --factory-startup -P art/source/animals.py -- art/animals.glb
blender -b --factory-startup -P art/source/nature.py -- art/nature.glb
# RPG 소품은 Blender 5.2.4 LTS에서 검증했습니다.
blender -b --factory-startup --python-exit-code 1 -P art/source/hamlet.py -- art/hamlet.glb
```

- 털은 [herd.ts](../herd.ts)가 표면을 여러 겹 띄워 그립니다. 화면에서 동물이 차지하는 픽셀 수에 맞춰 가닥 굵기를 바꿉니다.
- 초상화와 카드 속 동물은 같은 모델을 촬영한 사진입니다. 카드의 풍경과 기호는 [plates.ts](../plates.ts)의 선언에서 SVG로 그립니다. 생성형 이미지는 쓰지 않습니다.
- 모래와 자갈 표면은 [Poly Haven](https://polyhaven.com/license)의 CC0 스캔입니다. 출처는 [NOTICE.txt](NOTICE.txt)에 있습니다. 글꼴은 기기에 설치된 시스템 글꼴을 씁니다.

## 소리

평소에는 바람과 물, 새와 곤충, 발소리와 가끔의 울음만 들립니다. 전투가 커지면 자연 소리가 작아지고, 끝나면 다시 돌아옵니다. 라마는 레이저를 충전할 때 평소처럼 한 번 웁니다.

| 소리 | 만드는 방법 |
| --- | --- |
| 바람, 시냇물 | 미국 국립공원관리청의 퍼블릭 도메인 녹음. [출처](../../studio/assets/field-audio/NOTICE.txt) |
| 새, 곤충, 발소리, 동물 울음 | [voices.ts](../voices.ts)에서 합성. 울음은 성대 진동을 공명에 통과시킨 소리이며 실제 녹음이 아닙니다. |
| 레이저, 전기, 중력, 보호막, 폭발 | [voices.ts](../voices.ts)에서 합성. 중력은 약 40 Hz의 저음, 보호막은 짧은 전자기 충격, 폭발은 야외 잔향을 씁니다. |

재생 위치, 속도, 동시 재생 수는 [sound.ts](../sound.ts)에서 정합니다.
