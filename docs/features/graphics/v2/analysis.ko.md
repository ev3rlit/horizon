# Graphics v2 · 왜 Rally 07의 도장이 번들거리는가

2026-12-27 · 01 Ultra · `main` `0e21e824` · [공동 기준](verification/rally-07.ko.md)

현재 화면에서 **빛의 모양이 너무 쉽게 읽힌다.** 스튜디오의 밝은 띠 세 개가 넓고 균일한 도장면에 반복된다. 재질 상수, 차체 곡면, 마지막 표시 변환이 모두 하이라이트에 영향을 준다. 아래는 코드와 기존 화면에서 관찰한 사실, 원인을 판별할 변경을 구분한 것이다. 아직 각 항목의 기여율은 측정하지 않았다.

## 한 픽셀이 화면까지 가는 경로

| 경로 | 현재 호출과 근거 | 판별할 질문 |
| --- | --- | --- |
| 광원과 배경 | [scene.ts](../../../../examples/procedural-modeling/rally/scene.ts)에서 `garage.sky`가 위·옆·테두리 카드에 24,500·31,900·18,700을 곱해 벽에 더한다. 별도 주광의 조도는 12,000, 야외는 하늘 그라데이션과 55,000이다. | 회색구와 크롬구에도 같은 흰 띠가 남는가? 주광을 끄면 접지와 하이라이트가 함께 사라지는가? |
| 주변 반사 | [환경광](../../../../packages/rendering/src/features/lighting/environment.ts)이 하늘을 큐브에 잡아 거칠기별 반사와 9계수 확산광을 만든다. 예제에는 주변 벽과 문을 담을 지역 프로브가 없다. | 하늘을 돌렸을 때 멀리 있는 반사와 문 옆의 가까운 반사가 구별되는가? |
| 접지 | 두 캐스케이드 2,048, 접촉 그림자 길이 0.14, 두께 0.025, 바닥 거칠기 0.66이다. `geometry({ occlusion: false })`는 가시성 선별에 관한 설정이다. | 접촉점 자체가 뜨는지, 그림자만 사라지는지 깊이와 바닥 조도를 같이 본다. |
| 차체 | [paint.ts](../../../../examples/procedural-modeling/rally/paint.ts)의 단일 색상·금속도 0.45·거칠기 0.31에 `scene.ts`의 `shading.clearCoat(0.8, 2 / 15)`가 붙는다. 색 텍스처는 문 번호 하나다. | 같은 도료를 평판·곡면·차체에 칠했을 때 모두 번들거리는가? 편집한 값이 실제 프로그램에도 갔는가? |
| 투명 부품 | [주등](../../../../examples/procedural-modeling/rally/nose.ts)의 커버 안에는 `flute` 금속도 0.97인 불투명 관 21개가 있다. [유리 합성](../../../../packages/rendering/src/features/glass.ts)은 최대 네 층에서 같은 픽셀의 배경에 반사와 감쇠를 합친다. | 리브를 끌 때 가림이 없어지는가? 커버 반사가 남는가? 굴절에 따른 배경 위치 변화가 꼭 필요한가? |
| 표시 | [카메라](../../../../examples/procedural-modeling/rally/camera.ts)는 f/8, ISO 100, 스튜디오 1/125초, 야외 1/500초다. `bilinearResolve → simpleToneMap({ white: 4 }) → present`로 끝난다. | 노출 전에는 구별되는 하이라이트가 표시 변환에서 합쳐지는가? 이동 중에만 계단이 생기는가? |

기존 [C-42 계측](../../procedural-modeling/rally-verification-v3.ko.md)에서 `LeftNose`의 반사 방향은 가로 1px당 0.556~1.111°, 보닛 표본은 0.015~0.027° 변했다. 이 진단 장면은 유리를 유지한 채 불투명 면을 금속도 0.92·거칠기 0.08로 통일한다. 12° 주기의 약 4° 폭 띠가 이 위치에 몰리는 현상은 차체 도장 없이도 관찰된다. 그 수치로 도장 강도나 물리 곡률을 역산할 수 없다. 무광도 투명 부품을 유지하므로 기하 단독 검사에는 깊이와 법선이 필요하다.

## 재사용을 막는 세 가지 반례

[실행 가능한 검사](verification/composition.probe.mts)는 실제 `documentFor('studio')`와 `buildCar`를 연다. [공개 피처 목록](../../../../packages/rendering/src/features/index.ts)과 [호스트](../../../../packages/rendering/src/host/index.ts)를 사용한다. 기록 장치의 compute 꺼짐·켜짐에서 각각 5개, 총 10개 시험이 통과했다.

| 조작 | 관측 | 설계에 미치는 영향 |
| --- | --- | --- |
| 시간축 복원 또는 톤매핑을 그대로 추가 | `render.ambiguousOrder`가 각각 `scene.resolved`, `display.color`를 지목 | 기존 출력을 제거하고 대체할 패스를 명시한다. |
| `reflectionProbes`만 추가하고 장면과 그림자 호스트로 열기 | `render.missingInput`, `probes.*` 입력 누락 | 기능 선언과 호스트 자원 공급을 함께 구성한다. |
| `probeHost()`를 넣고 월드에 상자를 넣지 않기 | 7프레임 모두 포착한 면 0 | 활성화 플래그와 실제 캡처 수를 구분한다. |
| 상자 1개, 크기 64, 프레임당 2면, 2회 포착 | `2, 2, 2, 2, 2, 2, 0`. AO와 `glass.compose → temporal.accumulate → toneMapping → present.show` 순서를 확인 | 안정된 물체 참조에서 멈추는 대조군이다. 움직임과 재생성 시 갱신 비용은 별도다. |

```sh
npm run build:core
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/features#layeredGlass' --json
node --import tsx --test docs/features/graphics/v2/verification/composition.probe.mts
```

장치 기록은 320×180에서 제출 순서와 해제 후 자원 수만 확인했다. 드라이버의 셰이더 실행, 픽셀, 프레임 비용은 확인하지 않았다. [기존 Graphics v1](../v1/implementation.ko.md)의 [04 재개 결과](../v1/recovery.ko.md)는 16개 중 11개 설정 통과다. WebGPU 미달 5개 설정의 후보 한도는 소진됐다. 그 수치로 자동차의 성능을 예측하거나 재실행하지 않는다.

## 기존 시험을 재현하는 방법

저장소 루트의 zsh에서 아래 23개 파일을 지정해 111개 시험이 통과했다. 별도로 `tests/modeling-network.test.ts` 6개와 위 기록 장치 10개도 통과했다. [공동 준비 결과](verification/baseline.json)는 이 묶음과 별도로 실행했다. 시험 수를 합칠 때 준비기가 내부에서 호출하는 시험을 다시 세지 않는다.

```sh
node --import tsx --test --test-concurrency=3 \
  packages/rendering/tests/{glass,model-glb-static,material,lighting,post,temporal,temporal-policy,sky-lighting,graphics}.test.ts \
  tests/{modeling-merge,modeling-v3-link,modeling-v3-evaluation,modeling-transfer,modeling-session}.test.ts \
  examples/procedural-modeling/rally/{atlas,cabin,compare,flank,nose,seams,export,interior,residuals}.test.ts
```
