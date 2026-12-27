# Rally 07 · 03 Ultra 구현 기록

[계약](contract.ko.md) · [통합 인수 기준](acceptance.ko.md) · [그래픽스](architecture.ko.md) · [모델링](../../procedural-modeling/architecture-v4.ko.md)

## P0 · 변경 전 대조

`main` `9c1b89ac`의 새 워크트리에서 Node 24.18.0으로 [준비와 비교](verification/rally-07.ko.md)를 실행했다. [결과](verification/03/baseline.json)의 네 윤곽, 기본·편집 GLB와 이동 600쌍이 기존 값과 일치했다. 자동 축소 201회, 선택 27,000건 일치, 최대 1px다.

기존 `capture`와 공용 `withGpuPage`가 한 프로세스에서 같은 잠금을 중복 획득해 최초 브라우저 진입 전에 중단됐다. 반납을 확인하고 `83638647`에서 단일 획득으로 수정했다. 잠금과 회귀 시험 15개 통과 후 단독 실행을 확인하고 [WebGL 2 10장](verification/03/before.json)을 새로 촬영해 모든 PNG 지문을 대조했다. 아래는 그중 한 장이다. 전체 촬영표와 04 측정은 별도다.

![기준 전방 ¾](verification/03/m0r0.png)

검수용 실차·시편 RAW, 회색 카드·구와 촬영 보정, 독립 보류 환경은 미확보다. 공개 HDRI는 조명 개발 자료로만 쓴다. 사진 적합 판정은 보류한다.

## P1 · 표시한 차와 편집 원본

[연결표](../../../../examples/procedural-modeling/rally/binding.ts)는 배치마다 편집 권한, 부품 경로, 마감, 좌표와 광학 판을 검사한다. 앞 펜더는 편집 원본의 `left/flare` 또는 `right/wing`에 연결한다. 같은 메시를 사용하는 메달과 칼라에는 별개의 마감을 유지한다. 형상 지문, 조립 지문, 촬영 환경과 마감 지문, 파일 교체 판은 각각 독립적이다.

[편집기](../../../../examples/procedural-modeling/rally/viewer.ts)는 표시 시점의 상세본을 임대한다. 장치가 제출을 확인한 뒤에 `ModelFrame`과 선택본을 갱신한다. 전면 펜더를 클릭하면 원본 패치와 매개변수가 보인다. Alt를 누른 채 클릭하면 유리를 통과한다. 소유자가 다르거나 장치 세대가 끝난 토큰으로는 다시 선택할 수 없다.

## P2 · 형상과 빛의 분리

### M1의 기하

[앞](../../../../examples/procedural-modeling/rally/source/front.source.json) 32패치와 [뒤](../../../../examples/procedural-modeling/rally/source/rear.source.json) 24패치의 경계는 기존 `workshop@4`의 G2 판정을 거친다. 미리보기는 512삼각형에 고정 이웃의 빠진 경계점 48개를 연결한다. +12mm에서 바뀌는 원형은 왼쪽 앞 외판, 말아 넣은 립과 라이너 세 개다.

| [기본형 윤곽](verification/03/prepared.json) | p95 (px) | 최대 (px) |
| --- | ---: | ---: |
| 측면 | 1.243 | 4.632 |
| 평면 | 1.848 | 4.692 |
| 정면 | 1.957 | 3.414 |
| 후면 | 1.957 | 3.414 |

기준 전장 3,000px에서 네 방향 모두 2px·5px 한도에 들어온다. 기본형과 편집형은 각각 앞 240자세·뒤 48자세·문 54자세와 추가 22자세에서 간섭이 없었다. [단면 시험](../../../../examples/procedural-modeling/rally/sections.test.ts)은 1.5mm 말림과 8mm 되접기, 창 끝 3mm 삽입, 휠 안착부 24방향과 타이어 192위상, 스티치 끝과 중앙 1,524개를 확인한다. 주등 중앙에서 고정 링을 먼저 맞히고 외곽에서 반사경이 커버를 뚫은 두 반례를 고쳤다. 좌우 각 73광선이 광학 판 한 장을 통과해 반사경 또는 전구에 닿는다.

[같은 C-42 다섯 광선 쌍](../../../../examples/procedural-modeling/rally/sections.ts)의 반사 고도 변화 최대값은 원형 1.111296°/px, 횡분할만 28→56으로 늘리면 1.008219°/px, 28분할을 유지하고 앞 코너 전이 폭을 0.09→0.07로 바꾸면 0.832383°/px다. 원형에서 맞힌 다섯 단면을 3차원 호 길이 1mm 간격으로 다시 샘플링했다. 평면 투영의 부호 곡률은 각 단면에서 변곡 한 번을 유지했다. [원자료](verification/03/sections.json.gz)에 전체 곡률·인접 차와 삼각형·좌표가 있다. 이동 중 반사선은 별도로 판정한다.

### R1의 조명과 소재

[변환기](../../../../examples/procedural-modeling/rally/bake-light.mjs)는 Sergej Majboroda의 [Studio Small 09](https://polyhaven.com/a/studio_small_09), [Industrial Sunset 02](https://polyhaven.com/a/industrial_sunset_02)를 [CC0](https://polyhaven.com/license)로 사용한다. 원본과 변환기의 SHA-256, 광량 배율, 주광 영역과 회전은 [메타데이터](../../../../examples/procedural-modeling/rally/lighting/sources.json)에 있다. `2048×1024` 선형 RGBA16F를 고정하고 주광과 주변 환경의 중복을 줄였다. 이 조도는 상대값이다.

[그래픽스 구성](../../../../examples/procedural-modeling/rally/photography.ts)은 기존 장면·캐스케이드·접촉 그림자·IBL·주변 차폐·지역 프로브·4층 유리와 재질 필드를 합성한다. 차체 도료는 코트 코드 194, 입자와 오렌지 필의 공유 법선을 사용한다. 가죽과 고무의 결, 금속 연마축을 분리했다. 유리 두께는 연결표에서 온다. 정지 촬영은 수동 노출, 32표본, AgX와 sRGB 표시를 쓴다. 두 기록 장치에서 같은 환경 업로드 1회와 최초 IBL 포착 1회, 스튜디오의 2면씩 6회와 뒤이은 0면 3회를 확인했다.

## P3 · 재개와 정적 전달

[저장기](../../../../examples/procedural-modeling/rally/project-v4.ts)는 기존 편집기의 새 폴더 작성과 교체 직전 판 검사를 쓴다. JSON·YAML 원본과 뒤쪽 제어망, 경계 대응표, 배치, 마감, 시드를 다시 확인한다. 다른 프로세스에서 다시 열어 조립 지문이 같았다. 이전 판의 쓰기와 교체 직전 중단은 기존 파일을 보존한다. 뷰어의 ‘설정 저장’은 자세와 색상 프리셋이며, 전체 저작 원본은 `saveV4`와 `readV4`로 저장·재개한다.

- 증분 편집은 `stage → complete`와 `evaluateModelCandidate.next`, `openModelMaterializer`를 사용한다. 6→12→0mm에서 매번 한쪽 외판만 다시 만들고 오른쪽 메시의 동일성과 전체 평가와의 일치를 확인했다.
- [GLB 내보내기](../../../../examples/procedural-modeling/rally/export.ts)는 기본형 24,115,524바이트와 편집형 24,136,660바이트를 엔진 로더와 GLTFLoader로 검증했다. 각 파일은 원형 433개, 배치 1,301개, 배치 후 삼각형 983,156개다. 배치 경로와 손실 종류가 승인 목록과 다르면 발행을 거절한다. 도장·가죽·고무의 절차 결 및 금속 방향성은 정적 PBR 계수로 근사한다. 광학 두께는 정면 투과 근사다.
- 주행 상세·자동 600쌍의 CPU 비교에서 자동 축소 201회, 선택 27,000건 일치, 경계 차 최대 1px와 상세 복귀를 확인했다. 도어 번호용 아틀라스의 밉 0~3 검사도 통과했다. [저장·배포·윤곽 및 이동 요약](verification/03/prepared.json)의 `complete`는 이 CPU 검사 범위다.

## P4 · 첫 실기에서 발견한 반례

`4fe65ce0`의 [WebGL 2 최초 기록](verification/03/cold-gl-report.json.gz)에서 1,359장, 첫 표본 32장과 제출 2,351건의 [지문과 순서 검사](verification/03/cold-gl.json)는 통과했다. 그러나 F-0 상세와 자동을 실제로 비교하니 픽셀마다 RGB 중 최대 차를 취한 화면 평균이 8비트 기준 20.905였다. 두 장은 같은 해상도·자세·상세 단계였지만 상세 주행 첫 장에서는 지역 프로브 2면을 갱신했고 자동 주행은 이미 완성된 반사를 사용했다. 이 결과로 상세와 자동의 동등성을 판정할 수 없다.

## 실행과 재검사

저장소 루트에서 Node 24.18.0을 사용한다. [뷰어](../../../../examples/procedural-modeling/rally/serve.ts)는 탭을 닫고 서버를 종료할 때까지 공용 GPU 잠금을 보유한다. `--check`는 브라우저를 열지 않는다.

```sh
A=examples/procedural-modeling/rally
node --import tsx "$A/serve.ts" --check
node --import tsx "$A/serve.ts" 4177
```

브라우저에서 [로컬 스튜디오](http://127.0.0.1:4177/)를 연다. 기본값은 v4·HDR이다. ‘모델과 렌더링’으로 두 세대의 네 조합을 선택하고 ‘비교 단계’로 환경, 재질, 결, 사진 출력의 기여를 순서대로 확인한다. 조명 교체 시 새 뷰의 장치 제출과 스튜디오 프로브 준비가 끝나기 전까지 기존 화면을 유지한다.

[검증기](../../../../examples/procedural-modeling/rally/verify-v4.ts)의 입력은 새 디렉터리 한 곳이다. `--prepare`는 파일 저장, 재개, 두 GLB와 원시 비교 자료를 생성한다. 같은 커밋에서 실기 API를 하나씩 지정한다.

```sh
A=examples/procedural-modeling/rally
ROOT="$(mktemp -d)/run"
node --import tsx "$A/verify-v4.ts" --prepare "$ROOT"
```

| 목적 | 개별 명령 |
| --- | --- |
| 첫 실기 | `node --import tsx "$A/verify-v4.ts" --functional "$ROOT" webgl2` |
| 반납 확인 뒤 다음 실기 | `node --import tsx "$A/verify-v4.ts" --functional "$ROOT" webgpu` |
| 기존 한 API의 파일·장치 기록 검사 | `node --import tsx "$A/verify-v4.ts" --check "$ROOT" webgl2` |
| CPU 자료 재생과 양쪽 API 대조 | `node --import tsx "$A/verify-v4.ts" --verify "$ROOT"` |
| 한 대조군의 촬영 예 | `node --import tsx "$A/verify-v4.ts" --control "$ROOT/m0r1-light" webgl2 M0R1 light` |
| 두 출력 폴더의 표시값 차이 | `node --import tsx "$A/picture-diff.ts" "$ROOT/webgl2" "$ROOT/webgpu"` |
| 진단용 시편과 유리 6시점 | `node --import tsx "$A/diagnose.ts" "$ROOT/glass-gl" webgl2` |
| 지터와 시간 누적을 끈 법선·반사선 | `node --import tsx "$A/diagnose.ts" "$ROOT/sweep-gl" webgl2 --sweep` |

대조군은 `M0R0`, `M1R0`, `M0R1`, `M1R1` 중 하나다. `M0R1`에서 `light → material → grain → photo` 순으로 누적할 때마다 다른 출력 폴더를 사용한다. `--verify-control`은 같은 인수로 이미 촬영한 폴더를 검사한다. 두 장치의 동시 실행과 실패 자동 재시도를 금한다. `rally07-v4`의 CPU 자료와 기능 촬영은 04의 비용 장부에 산입하지 않는다.
