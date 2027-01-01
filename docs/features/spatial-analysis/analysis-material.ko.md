# 01 Ultra · 실제 Poly Haven 머티리얼에서 무엇을 읽을 수 있는가

[첫 도메인의 요구](proposal.ko.md#material) · [실행 코드](material.probe.mjs) · [재현 방법](#replay)

**이미지를 다시 보지 않고도 다음 가설을 좁힐 수 있었다.** 콘크리트 잔해는 원본보다 낮은 영역이 덜 잘게 나뉘고, 높은 곳과 낮은 곳의 밝기 차가 작았다. 생성 함수의 입력 하나를 바꾸면 세 시드에서 모두 밝기 차가 원본에 가까워졌지만 법선의 스케일별 에너지 분포는 멀어졌다. 높이 영점만 바꾼 별도 대조에서는 종합 점수가 올라도 여섯 개 조명 영상의 픽셀이 하나도 달라지지 않았다.

<a id="source"></a>
## 1. 입력과 실행 경계

[앞선 검산의 개발 자료 3종](../composable-learning/verification-revised.ko.md#L53)을 다시 읽고 기존 절차적 선언을 직접 베이크했다. [원본 대조](material.probe.mjs#L16)는 카탈로그 판본, 제작 정보, 물리 크기와 [출처 기록](../procedural-material/catalog/improvement/source.jsonl)을 맞추고 각 재질의 1K 원본 `Diffuse.jpg`, `Rough.jpg`, `nor_gl.jpg`, 16비트 `height.png` 총 12개 파일의 바이트를 SHA-256으로 확인한다. 이번 실행에서 원본을 다시 축소하지 않았다. [기존 로더](../procedural-material/catalog/improvement/reference.mjs#L34)가 저장된 128² 격자의 기록과 해시를 검증하고 색을 선형화하며 접선 공간 법선을 정규화한다. 금속성은 세 제작 선언 모두 상수 0이다.

- **높이 기준**　참조는 제작 정보의 `(값 − 영점) × 배율(m)`이다. 후보는 [중립면 변환](../procedural-material/catalog/improvement/observations.mts#L27)으로 `materialSamples`의 높이에서 각 표본의 깊이 절반을 뺀다. 두 값 모두 m로 표시되므로 단위 검사만으로 영점 누락을 찾기 어렵다.
- **생성 경로**　[카탈로그](../../../examples/rendering/materials/catalog/index.ts) → [`createMaterialGraph`, `read`, `propose`, `bakeMaterial`](material.probe.mjs#L87) 순서로 현재 선언을 실행했다. 매번 원래 그래프의 digest가 유지되고 새 계획이 유효하며 모든 단계의 `reads`가 비고 `imageMask`가 없는지 확인했다. 참조와 일치하는 물리 폭·높이를 지정했다. 원본 픽셀을 생성 입력에 연결하지 않았고 캡처와 격자는 저장하지 않는다.
- **평가 경로**　[개발용 어댑터](../procedural-material/catalog/improvement/observations.mts#L45)가 표본과 CPU 캡처를 [`compareMaterial`](../../../packages/rendering/src/features/material/research-quality.ts#L148)에 넘긴다. EMSS는 외관·주파수·색·구조·요철·거칠기·조명을 합친 [기존 개발 지표](../procedural-material/catalog/improvement.ko.md#L72)다. 이전에 이 자료로 조정된 카탈로그를 쓰므로 독립 검증 자료에 대한 일반화나 사람의 유사도 판정을 의미하지 않는다.

<a id="relationship"></a>
## 2. 위치가 맞아야 보이는 채널 관계

[검산 프로파일](material.probe.mjs#L44)은 같은 위치의 높이 `h`, 선형 색의 밝기 `Y = 0.2126R + 0.7152G + 0.0722B`, 거칠기 `r`를 한 행으로 받는다. `operation.fields`에 높이 상·하위 집단별 `collection.filter`, `count`, `avg`를 합성했다. 컴파일한 `document`를 JSON으로 왕복한 뒤 한 번 다시 컴파일해 모든 자료에 같은 계획을 실행했다. 아래의 `D(X)`는 높은 집단 평균에서 낮은 집단 평균을 뺀 값이다. 양수이면 높은 부분에서 값이 더 크다.

호스트가 표본 정렬, 행 변환, 최종 차이와 성분 집계를 맡았다. 각 표면의 양쪽에서 `floor(16384/5) = 3276`번째 높이를 경계로 정하고 동률까지 포함한다. 벽 참조의 하위 집단은 3,277셀이다. 두 경계가 겹치면 `null`을 돌려주는 조건을 상수 높이로 검사했다. 모든 표본이 불투명하고 등면적인 이번 자료에서만 셀 평균을 그대로 썼다. 마스크나 면적이 다르면 두 채널의 공통 유효 범위와 분모를 다시 정해야 한다.

| 재질 · 대략적인 한 축 표본 간격 | D(Y) 참조 → 후보 | D(r) 참조 → 후보 | 높이·거칠기 상관 거리 | 낮은 영역 성분 수 참조 → 후보 | 평면 EMSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| [concrete_debris](../procedural-material/catalog/improvement/source.jsonl#L173) · 15.625 mm | +0.026743 → +0.012081 | −0.004961 → −0.006350 | 0.000285 | 212 → 47 | 95.06192 |
| [concrete_wall_009](../procedural-material/catalog/improvement/source.jsonl#L205) · 14.102 mm | +0.006526 → +0.007545 | −0.011468 → −0.062800 | 0.267074 | 335 → 578 | 91.73689 |
| [aerial_beach_03](../procedural-material/catalog/improvement/source.jsonl#L4) · 156.250 mm | −0.000100 → −0.002290 | −0.001100 → −0.003910 | 0.033120 | 30 → 38 | 92.75464 |

[상관 거리](../../../packages/rendering/src/features/material/research-metrics.ts#L70)는 이 자료에서는 두 Pearson 계수 차의 절댓값이다. [성분 수](../procedural-material/catalog/improvement/structure.mjs#L10)는 각 표면의 하위 집단을 8방향으로 연결한 결과다. 타일의 반대 끝으로 이어지지 않는다. 서로 다른 물리 간격이므로 세 재질 사이의 성분 수를 그대로 비교할 수 없다.

- 잔해의 `D(Y)` 오차는 후보 기준 −0.014661이다. `D(r)`와 상관 거리가 작아도 저지대의 연결 수는 165개 적다. 밝기와 높이가 얼마나 함께 변하는지, 영역이 더 크거나 가느다란 다리로 합쳐졌는지를 따로 확인할 근거가 된다. 개수만으로 어느 쪽인지 확정할 수 없다.
- 벽의 `D(r)` 오차는 −0.051332다. 높은 영역이 상대적으로 지나치게 매끈하다. 해변 참조의 `D(Y)`는 0에 가깝다. 이 경우 작은 분모로 나눈 상대 오차보다 부호가 있는 절대 단위 차이와 표본 간격이 유용하다.
- **위치 대조**　[잔해 원본의 거칠기만 가로 64셀, 즉 1 m 순환 이동](material.probe.mjs#L146)했다. 정렬한 모든 거칠기 값이 일치했고 [19개 분위수 평균 절대차](../../../packages/rendering/src/features/material/research-samples.ts#L109)인 `roughnessQ`와 `heightQ`는 둘 다 0이었다. 상관 거리는 0.105509, `D(r)`는 −0.004961에서 +0.000950으로 부호가 바뀌었다. `D(Y)`는 그대로였다. 분포가 맞더라도 채널의 UV 방향과 정렬을 먼저 확인할 이유가 있다. 이 대조에는 조명 캡처를 넣지 않아 EMSS가 `null`이다.

<a id="seeds"></a>
## 3. 함수 입력 하나의 영향과 시드별 반례

잔해의 [밝기 입자](../../../examples/rendering/materials/catalog/art-detail.ts#L204)와 [요철 입자](../../../examples/rendering/materials/catalog/art-detail.ts#L229)는 별개다. 두 채널이 같은 입자 신호를 쓰면 `D(Y)`가 더 커질지 시험했다. [시드별 대조](material.probe.mjs#L167)에서 `inline`만 적용한 결과가 원래 표본 전체와 같은지 먼저 확인한 뒤, `pores.amount` 입력을 `reliefGrain.value`에서 `pigmentGrain.value`로 연결했다. 각 시드에서 변경 전후의 색·거칠기·금속성 배열은 정확히 일치했다.

| 시드 | D(Y) · 목표 +0.026743 | 법선 에너지 거리 ↓ | 평면 EMSS ↑ | 구 EMSS ↑ |
| --- | ---: | ---: | ---: | ---: |
| 7 | 0.012081 → 0.012930 | 0.098615 → 0.100110 | 95.06192 → 95.07906 | 95.21742 → 95.23883 |
| 8 | 0.009656 → 0.010815 | 0.090393 → 0.091418 | 94.93583 → 94.89402 | 95.18294 → 95.14902 |
| 9 | 0.017016 → 0.017795 | 0.093944 → 0.096155 | 94.80532 → 94.76896 | 94.95906 → 94.93199 |

세 번 모두 밝기와 높이의 관계는 목표에 가까워졌고 [법선 접선 성분 길이의 스케일별 잔차 에너지 거리](../../../packages/rendering/src/features/material/research-metrics.ts#L42)는 증가했다. 이 지표는 2×2 블록 평균에서 벗어난 제곱량을 모아 128²에서 8²까지 네 단계의 비중을 비교한다. 방향별 주파수나 어느 대역이 과한지는 거리 하나로 알 수 없다. 종합 점수는 시드 7에서만 올랐다. 그때도 평면 외관 항목은 98.24436에서 98.21782로 내려갔다.

생성 함수 하나를 연결해 두 입력 신호의 일치도와 함께 입자의 크기·진폭까지 바꿨으므로 어느 성질이 지배적인지는 분리되지 않는다. 다음 판단에는 대역별 값과 위치별 경사, 같은 물리 간격을 유지한 다른 표본이 필요하다. 세 시드의 차이를 전체 모집단의 개선 확률로 사용하지 않는다.

<a id="appearance"></a>
## 4. 종합 점수가 올라가도 영상이 같을 때

시드 7의 원래 잔해에 [기존 실험의 고정 높이 이동값](../composable-learning/verification-revised.ko.md#L156)을 적용했다. [`displace@1` 대조](material.probe.mjs#L191)는 `datumM = −0.001336`, `amplitudeM = 0`, `gain = 1`이며 앞 절의 포트 변경과 독립이다.

| 관측 | 기본 | 영점 이동 |
| --- | ---: | ---: |
| 중립면 변환 전 `heightQ` | 55.036487 mm | 55.036487 mm |
| 중립면 변환 후 `heightQ` | 1.444636 mm | 0.315135 mm |
| 참조 절대 높이 경계 아래의 후보 성분 수 | 40 | 48 |
| 후보의 하위 약 20% 성분 수 | 47 | 47 |
| 평면 / 구 EMSS | 95.06192 / 95.21742 | 95.53165 / 95.68715 |
| 평면 외관 / 조명 | 98.24436 / 99.49219 | 98.24436 / 99.49219 |

첫 행은 캡처 없는 공개 표본 추출 경로다. 두 건 모두 `incomplete`, `capture.missing`, `emss = null`을 반환했다. [엔진의 구조 평가](../../../packages/rendering/src/features/material/research-quality.ts#L185)는 참조의 보간된 20% 높이 한 개를 두 표면에 공통 적용하고 [경계 미만만 집계한다](../../../packages/rendering/src/features/material/research-metrics.ts#L100). 따라서 같은 굴곡이라도 높이 기준면이 움직이면 집계 대상이 달라진다. 절대 수위 아래 면적을 묻는 경우와 비슷한 점유율에서 패인 형태를 묻는 경우의 차이다.

[CPU 조명](../procedural-material/catalog/improvement/light.mjs#L14)은 색·법선·거칠기·금속성·피복을 읽고 실제 정점 변위는 적용하지 않는다. 변경 전후 이 입력들이 같았다. 참조와 후보의 물체 마스크를 맞추고 평면 16,384픽셀과 구 11,896픽셀을 확산광·방향광·합성 스튜디오 조명에서 [직접 대조](material.probe.mjs#L225)했다. 각 영상에 0이 아닌 값이 있고, 두 후보의 전체 출력 배열이 정확히 같았다. **마스크 안 84,840개 비교에서 RGB가 달라진 픽셀은 0개**다. `hdri`라는 슬롯에는 합성 조명이 들어간다.

물리 단위로 잰 높이 분위수 오차가 줄어도 이 시편의 영상은 그대로였다. 실루엣·접촉·자기 그림자까지 평가하려면 실제 높이 변위를 소비하는 독립 렌더 경로가 필요하다. 사람의 선호나 지각적 동등성, 실제 HDR 환경, GPU 렌더링은 이번 결과로 검증되지 않는다.

<a id="replay"></a>
## 5. 재현과 02 Max에 넘길 사항

저장소 루트, `24a12e1f` 기반 작업 트리, Node 22.16.0에서 실행했다. [카탈로그 04](../procedural-material/catalog/improvement.ko.md#p0)의 로컬 캐시 경로는 기본적으로 `.worktrees/procedural-material-03/artifacts/catalog/04`다. 다른 위치라면 `PH04`에 `authoring/`, `grid/`, `reference/`를 포함한 상위 폴더를 지정한다. 세 재질 또는 근거가 빠지면 검산은 실패한다. 원본이 없는 환경에서도 아래 두 번째 명령의 기존 테스트는 독립적이다.

```sh
node --import tsx docs/features/spatial-analysis/material.probe.mjs
node --import tsx --test packages/rendering/tests/procedural-research-{quality,evidence,benchmark}.test.ts packages/rendering/tests/material-displacement.test.ts
```

첫 명령이 세 자료와 모든 대조를 끝까지 실행하고 정상 종료했다. 두 번째 명령은 기존 [품질](../../../packages/rendering/tests/procedural-research-quality.test.ts), [근거](../../../packages/rendering/tests/procedural-research-evidence.test.ts), [벤치마크 계약](../../../packages/rendering/tests/procedural-research-benchmark.test.ts), [변위](../../../packages/rendering/tests/material-displacement.test.ts) 테스트 16건 통과, 실패·건너뜀 0건이다. 카탈로그 전수 평가, 최적화 탐색, A/B/C 작업 비용 비교는 수행하지 않았다.

**02 Max에서 구분할 계약**은 세 가지다. 첫째, 공통 기반에 조건별 표본 수·가중치와 양쪽 값·부호 있는 차이를 남겨야 한다. 둘째, 머티리얼 프로파일에서 영점, 채널 정렬, 경계와 연결 기준을 지정해야 한다. 셋째, 시드별 변화와 캡처가 실제로 읽은 채널을 함께 조회해야 한다. 그러면 AI는 수치만으로 판단할 수 있는 변경과 별도 시편이 필요한 변경을 구분할 수 있다.
