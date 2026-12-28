# Graphics v3 03 · 공간 선택과 형상, 지형

[전체 계약](architecture.ko.md) · [설계 4·5군](techniques.ko.md) · [공개 모듈](../../../../packages/rendering/src/far/space/index.ts) · [대규모 입력](../../../../examples/rendering/valley/directory.ts)

## 실행 결과의 범위

공용 연산은 `@everlight/rendering/host`의 `farSpace`로 내보낸다. T1~T4의 아래 시험은 CPU에서 원본의 공간 소유, 페이지, 경계, 교차를 대조한다. Valley의 기록 장치 시험은 실제로 선택한 배치와 자산을 호스트가 준비해 렌더링 명령을 제출하는 경로를 확인한다. 실기 픽셀과 시간은 따로 측정해야 한다. 특히 **절두체 내 원본 수, 대표가 소유하는 원본 수, 제출한 인스턴스 수, 화면에 직접 기여한 고유 ID 수**는 서로 다른 값이다.

```sh
node --import tsx --test packages/rendering/tests/far-space*.test.ts
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test examples/rendering/valley/directory.test.ts
```

- [T1](../../../../packages/rendering/tests/far-space.test.ts)에서 4,096개 배치가 자산 노드 31개를 공유한다. 가려진 자손 수를 2→20개로 늘려도 방문 1, 읽기 0이다. 미상주 형제가 있으면 선택 이력을 포함한 부분 결과를 취소하고 부모의 초과 오차를 보인다.
- [T2·T3](../../../../packages/rendering/tests/far-space-brick.test.ts)에서 4광선 마스크 쌍 256개, 8³·16³ 블록, 팔면체 접합부와 두 깊이층을 시험한다. 별도 팔분 트리와 비교해 빈 광선과 첫 교차 깊이를 확인한다. 깊이 타일 위치는 패딩된 복셀 큐브 중심 대신 실제 형상의 경계로 정한다.
- [T4](../../../../packages/rendering/tests/far-space-ground.test.ts)에서 257² 창의 원본 갱신은 (0,0) 0개, (1,0) 257개, (1,1) 513개, (2,2) 1,024개, (257,0) 66,049개였다. 음수 좌표와 순간 이동의 표본, 접촉 높이와 실제 삼각형 중심 및 경계가 일치했다. 두 가지 높이 함수를 사용했다.
- [Valley](../../../../examples/rendering/valley/directory.test.ts)의 500² 셀에 셀당 400개, 합계 100,000,000개의 원본을 결정적으로 주소 지정한다. A 최초 120프레임 카메라가 같음을 검사하고 원본 구의 절두체 교차를 FHD·4K에서 독립 집계했다. 두 크기에서 각각 30,275,185개다. 셀 전체가 평면 안팎에 든다는 증명을 하지 못한 465,600개 원본만 개별 판정했다. 추가 거리 절단이나 가림을 적용하지 않은 카메라 절두체의 수다.
- A의 FHD 기록 장치에 원본, 집합, 복셀, 방향 영상, 256구간 13단 지형을 함께 제출했다. C의 4K 기록 시험은 같은 관측 지점에서 50,100,000번 배치 제거 전·후·복귀의 각 판을 분리해 해당 잎의 400→399→400개와 ID·세대를 확인한다. 이 C 시험에서는 지형을 끈다. 시간축의 전 구간 재생과 최종 화질은 이 검사의 범위에 들어가지 않는다.

## 추가 자료 4군 · 지오메트리

| 번호 | 구현 위치와 검증 범위 |
| --- | --- |
| 4.01 | [clipmap.ts](../../../../packages/rendering/src/far/space/clipmap.ts)의 `morph`, `vertex`에서 이전·현재 위치와 홀수 격자의 부모 삼각형 대응을 검산한다. 임의 토폴로지 사이에 대응을 추정하지 않는다. |
| 4.02 | [hierarchy.ts](../../../../packages/rendering/src/far/space/hierarchy.ts)의 `partition`, `choose`에서 반열린 셀과 과밀 잎을 분할하고 뷰별로 한 덮개를 선택한다. `refine`이 제한돼도 완전한 부모가 없으면 내려간다. |
| 4.03 | [assets.ts](../../../../packages/rendering/src/far/space/assets.ts)의 `assetForest`, `assetCut`은 고유 자산 디렉터리와 배치 루트를 분리한다. 기존 가상 메시의 별도 GPU 경로 전체를 교체하지 않는다. |
| 4.04 | `spaceProjection`은 무지터 카메라와 원본 픽셀의 축별 확대, 근평면을 사용한다. 직교는 투영 높이를 사용한다. 무한 오차는 영수증에서 `Number.MAX_VALUE`와 `overLimit`으로 표시한다. |
| 4.05 | `applySplits`는 정점 사전을 공유하는 순서 있는 인덱스 복원 대조군이다. 순번 누락과 잘못된 이전 위상을 거부한다. |
| 4.06 | `assetCut`과 기존 `openGeometrySource`를 사용한다. 활성 자식의 전체 상주, 누락된 페이지 ID와 초과 부모를 구분한다. |
| 4.07 | `clusterPage`는 지역 8비트 인덱스, 정점 사전과 군집 구를 반환한다. 예산 초과 시 전체 원본 메시를 돌려준다. |
| 4.08 | [tile.ts](../../../../packages/rendering/src/far/space/tile.ts)의 `directionTiles`, `tileBasis`가 4×4·8×8 팔면체와 삼각 가중치를 제공한다. |
| 4.09 | `bakeTile`, `intersectTile`, `tileCache`는 무조명 색·법선·지역 깊이·원본 면, 투영 광선 재교차와 판별 캐시를 구현한다. Valley는 최대 가중치 한 방향을 사용해 해당 오차를 미달로 기록한다. |
| 4.10 | [brick.ts](../../../../packages/rendering/src/far/space/brick.ts)의 `octree`는 같은 Morton 점유 자료를 자식 마스크와 오프셋으로 다시 순회하는 CPU 대조군이다. 기본 블록은 삼각형과 셀의 분리축을 검사하고 광선이 지나는 셀의 면과 교차한다. |
| 4.11 | [alternatives.ts](../../../../packages/rendering/src/far/space/alternatives.ts)의 `projectPoints`는 원본 ID와 유한한 화면 반경을 가진 점 투영 대조군이다. |
| 4.12 | `splatDisc`는 앞면의 방향성 타원 교차와 투영 면적을 대조한다. |
| 4.13 | `integrateGaussians`는 화면 공분산과 깊이 순서로 특정 표본의 투과율과 색을 적분한다. 4.11~13은 가림 증명에 사용하지 않는다. |
| 4.14 | `bakeProxy`는 동일 재질의 원본 ID 목록과 합친 메시, 선택적 단순화 단계를 제공한다. 축소본의 외관·깊이 보장은 별도다. |

## 추가 자료 5군 · 월드와 지형

| 번호 | 구현 위치와 검증 범위 |
| --- | --- |
| 5.01 | `createClipmap`은 다단 창, 내부 제외와 전환 띠, 접촉과 일반 메시를 공유한다. 갱신 실패는 전 판을 보존한다. |
| 5.02 | `mapRing`, `updateStrips`가 겹치지 않는 절대 격자 띠와 물리 경계 분할을 정한다. 정지 시 추가 표본은 0이다. |
| 5.03 | [ground.ts](../../../../packages/rendering/src/far/space/ground.ts)의 `sparseTable.lookup`은 물리 슬롯 세대를 대조하고 유효한 상위 밉을 찾는다. |
| 5.04 | `texturePage`는 이웃 필드에서 여백을 채우며 확정된 빈 타일과 미상주를 구분한다. 5.03~04는 단일 채널 CPU 공급자로 시험했다. |
| 5.05 | [pages.ts](../../../../packages/rendering/src/far/space/pages.ts)의 BRK1·VEW1과 기존 EVG1 디코더를 분리한다. 바이트 수, 내용 검사값 및 색인 범위를 점검한다. 외부 전송은 세션의 판·전체 내용 지문 검사가 추가로 필요하다. |
| 5.06 | `rankRequests`가 조상·현재·예측 순으로 정렬하고 같은 페이지의 뷰 참조를 합친다. Valley의 원본은 주소로 생성하므로 이 경로는 외부 I/O 벤치마크가 아니다. |
| 5.07 | `relative`는 기존 카메라 셀과 지역 잔차를 나눠 차이를 구한다. |
| 5.08 | `rebase`가 이전과 현재의 원점에 대응하는 같은 점의 좌표를 반환한다. |
| 5.09 | `tileSample`은 절대 타일 시드, 네 이웃, 회전한 UV와 법선 역회전을 공유한다. |
| 5.10 | `stampNeighbors`는 이웃 9셀의 무늬를 우선순위 순서로 반환하는 대조군이다. |
| 5.11 | `blendMaterial`은 화면 발자국을 단조 대역 사이에서 부드럽게 잇는다. 5.09~11은 공통 표본 함수로 제공하며 Valley의 전체 재질에서 사용하지 않는다. |
| 5.12 | `ownedSites`가 기존 산포 연산의 예산 오류에만 반응해 구역을 나눈다. 밀집 128m 요청의 자동 분할과 32m 독립 호출의 ID 집합을 대조한다. |

## 품질 판정에 남은 제한

현재 Valley의 집합은 지역의 5×5 결정적 원본 표본에서 색과 면적을 추정한다. 예산을 지키기 위해 상세화 후보를 거리와 원본 격자로 정하고 최대 370개 잎과 그 형제를 연다. 그 밖의 집합·미보정 영상·지형에는 보수적인 면적과 광량 차 1을 넣어 `overLimit`으로 남긴다. 4K에서도 내부 격자를 축소하지 않는다. 원경 표본 수와 밀도를 바꿀 때 원본 빈터·윤곽 및 광량의 정량 오차가 설계 한도를 만족하는지는 검증되지 않았다.

기본 복셀 경로는 점유 셀의 원본 면 참조를 유지한다. 방향별 적중을 완전히 압축한 독립 자료로 대체한 경우의 메모리 절감은 주장할 수 없다. 지형 갱신은 새 표본만 채우지만 움직인 뒤 표시 메시와 업로드까지 모두 부분 갱신하지 않는다. 능선별 적응 패치, 모든 편집의 증분 색인 재구축, 시점 변경 시 깊이 타일의 다방향 보간, 대규모 원본의 완전한 고표본 기준 화질 비교가 후속 과제다.
