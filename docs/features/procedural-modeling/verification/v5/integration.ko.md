# TALUS v5 · 03 시험 재현

[통합 결과와 빌드 방법](../../execution-v5.ko.md) · [입력과 종료 조건](../../acceptance-v5.ko.md) · [원자료](integration/reports.json)

## CPU

저장소 루트에서 Node 24와 zsh를 사용한다. 기준 코드와 기준기 커밋은 [reference.sh](reference.sh)가 지정한다. [offline.sh](offline.sh)는 독립 플레이어를 만들고 Node의 파일 접근을 새 임시 폴더 안으로 제한한다. 예제 앱을 실행할 필요가 없다.

```sh
P=examples/procedural-modeling/pickup
V=docs/features/procedural-modeling/verification/v5
node --import tsx --test --test-concurrency=3 tests/model-project-*.test.ts tests/modeling-*.test.ts \
  tests/operation-{analysis-geometry,geometry,geometry-quality,curve,execution,math-model,modifier,surface}.test.ts \
  tests/composition-{authoring,units,language,schema-set}.test.ts packages/cli/tests/model*.test.ts "$P"/*.test.ts
node --import tsx "$V/evidence.mts"
```

03 기준 회귀 348건과 실기 기록 12건, 보관 PNG 15개다. [검사기](evidence.mts)는 로컬에서 새로 수집한 보고서에도 적용할 수 있다. 저장된 기록만 읽는 실행은 GPU 시험을 반복하지 않는다.

## 새로 촬영할 때

빌드가 끝난 뒤 출력 폴더를 새로 정한다. 아래 명령은 **한 줄씩** 실행한다. 각 장치 실행 전 다른 작업이 없는지 확인한다. 장치 하나에 세션 하나만 사용한다. `browser.ts`와 `capture.ts`가 프로세스 검사와 공용 잠금을 사용한다. 잠금 충돌·장치 소실·정지·근거 누락 시 해당 실행을 중단하고 마지막 정상 상태와 재개 조건을 기록한다. 재시도 루프를 사용하지 않는다. CPU 작업인 `relay.mts`는 패키징한 CLI로 입력의 사본을 편집한다.

```sh
P=examples/procedural-modeling/pickup
V=docs/features/procedural-modeling/verification/v5
R=$(mktemp -d)
node --import tsx "$P/exercise.ts" editor webgl2 "$R/editor-webgl2"
node --import tsx "$P/exchange.ts" example webgl2 "$R/to-app" "$R/editor-webgl2/talus.json"
node --import tsx "$V/relay.mts" "$R/editor-webgl2/talus.json" "$R/from-editor-cli"
node --import tsx "$V/relay.mts" "$R/to-app/changed.model.json" "$R/from-app-cli"
node --import tsx "$P/exercise.ts" file webgl2 "$R/file-webgl2"
node --import tsx "$P/exercise.ts" example webgl2 "$R/example-webgl2"
node --import tsx "$P/exercise.ts" editor webgpu "$R/editor-webgpu"
node --import tsx "$P/exercise.ts" example webgpu "$R/example-webgpu"
node --import tsx "$P/exchange.ts" editor webgl2 "$R/to-editor" "$R/from-app-cli/relay.model.json"
node --import tsx "$P/exchange.ts" example webgl2 "$R/reverse-app" "$R/from-editor-cli/relay.model.json"
node --import tsx "$P/exchange.ts" editor webgl2 "$R/reverse-editor" "$R/reverse-app/changed.model.json"
node --import tsx "$P/capture.ts" --prepare "$R/bundle"
node --import tsx "$P/capture.ts" webgl2 "$R/bundle" front rear side head tail wheel pillar wiper bed box rear-paint
cp -R "$R/bundle/webgl2" "$R/views"
node --import tsx "$V/evidence.mts" "$R" "$R/verified"
```

`reports.json`의 `phase`는 호스트 작업 상태다. `open`과 `before`, `dragging`, `after`에서 입력과 리비전을 확인한다. `sentValues.from`은 이전 호스트가 내보낸 파일의 SHA-256이다. `exchange.ts`의 정상 종료는 브라우저가 내려받은 원본에서 블록 수와 배치 공유까지 확인했음을 뜻한다. 종료 코드와 보고서를 함께 본다. `capture.ts`는 렌더러를 종료한 뒤 추적 자원 잔량을 검사한다.
