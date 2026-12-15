import type { Viewport } from './viewport'
export function metrics(s: Viewport) {
  const d = s.renderer.device,
    view = s.display
  return [
    d.api +
      (d.software ? ' · 소프트웨어' : d.fallback ? ' · 대체 장치' : '') +
      '   ' +
      (s.fps ? s.fps + ' FPS' : '정지'),
    '내부 ' + s.canvas.width + ' × ' + s.canvas.height + ' · MSAA ' + (d.samples || 1) + '×',
    '창 ' + view.width + ' × ' + view.height + ' · DPR ' + view.dpr.toFixed(2),
    ...(s.automatic
      ? [
          '자동 해상도 · ' +
            (s.preview.reduced ? '이동 중 ' : '설정 ') +
            s.preview.scale.toFixed(2) +
            '×',
        ]
      : []),
    'CPU 제출 ' + s.stats.submitMs.toFixed(2) + ' ms',
    (d.api === 'WebGPU' ? 'GPU 큐 구간 ' : 'GPU 패스 ') +
      (s.gpuMs === null ? '미측정' + (d.timestamp ? '' : ' · 타이머 없음') : s.gpuMs.toFixed(2) + ' ms'),
    ...(s.following
      ? ['지표 추적 ' + s.engine.manual!.clearance!.toFixed(2) + ' m · ' + s.speed + ' m/s']
      : []),
    '월드 로드 ' + s.generation.toFixed(1) + ' ms',
    s.stats.calls + ' draws · ' + s.stats.triangles.toLocaleString() + ' tris',
    s.stats.textures + ' textures · ' + s.stats.geometries + ' geometries',
    'WebGPU ' + d.webgpu + ' · 컴퓨트 ' + (d.compute ? '지원' : '미지원'),
    '깊이 ' + (d.reversedDepth ? 'Reversed Z' : '표준 Z'),
    '최대 텍스처 ' + d.maxTexture + ' · 색상 타깃 ' + d.maxAttachments,
    d.name,
  ]
}
