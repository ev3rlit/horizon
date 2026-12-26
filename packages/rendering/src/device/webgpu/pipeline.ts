import type { Binding, LinkedProgram } from '../../shader/types'
import type { PipelineDescription } from '../types'
import {
  DeviceFault,
  attributeTypes,
  blendStates,
  programFault,
  samplerClass,
  sourceOf,
  type AttributeType,
  type ProgramMessage,
} from '../shared'
import { shaderStage } from './flags'

type Stage = keyof typeof shaderStage

const topologies = {
  triangles: 'triangle-list',
  'triangle-strip': 'triangle-strip',
  lines: 'line-list',
  points: 'point-list',
} as const

/** Describes the bind group of a program. The layout is explicit because an automatic one
 * leaves out bindings the shader does not use and cannot be shared between pipelines. */
export function layoutEntries(program: LinkedProgram): GPUBindGroupLayoutEntry[] {
  const all = program.stages.reduce((bits, stage) => bits | shaderStage[stage], 0)
  // Vertex shaders may not write: a GPU can run them more than once per vertex.
  const writers = all & ~shaderStage.vertex
  const entry = (binding: Binding): Omit<GPUBindGroupLayoutEntry, 'binding'> => {
    switch (binding.kind) {
      case 'view':
      case 'uniforms':
      case 'draw':
        return { visibility: all, buffer: { type: 'uniform', hasDynamicOffset: true } }
      case 'texture': {
        const sampleType = (
          {
            float: 'float',
            unfilterable: 'unfilterable-float',
            uint: 'uint',
            depth: 'depth',
            compare: 'depth',
          } as const
        )[binding.sample]
        return { visibility: all, texture: { sampleType, viewDimension: binding.shape } }
      }
      case 'sampler': {
        const type = ({ compare: 'comparison', filter: 'filtering', point: 'non-filtering' } as const)[
          samplerClass(binding.sampler)
        ]
        return { visibility: all, sampler: { type } }
      }
      case 'buffer':
        return { visibility: all, buffer: { type: 'read-only-storage' } }
      case 'storageBuffer':
        return { visibility: writers, buffer: { type: 'storage' } }
      case 'storageTexture':
        return {
          visibility: writers,
          storageTexture: { access: 'write-only', format: binding.format, viewDimension: binding.shape },
        }
    }
  }
  return program.bindings.map((binding, index) => ({ binding: index, ...entry(binding) }))
}

/** Compiles the WGSL of a program. Rejects with a fault that names the module and line. */
export async function compileModule(
  device: GPUDevice,
  program: LinkedProgram,
): Promise<GPUShaderModule> {
  const { source } = program.wgsl!
  device.pushErrorScope('validation')
  const module = device.createShaderModule({ label: program.label, code: source.code })
  // Popped before anything is awaited, so errors of other work never land in this scope.
  const scope = device.popErrorScope()
  const [info, error] = await Promise.all([module.getCompilationInfo(), scope])
  const messages = info.messages.map((message): ProgramMessage => {
    const at = sourceOf(source.lines, message.lineNum)
    return {
      origin: at?.origin ?? null,
      line: at?.line ?? message.lineNum,
      column: message.linePos,
      severity: message.type,
      text: message.message,
    }
  })
  if (error || messages.some((message) => message.severity === 'error'))
    throw programFault(
      program,
      program.stages.join('+'),
      messages.length || !error
        ? messages
        : [{ origin: null, line: 0, column: 0, severity: 'error', text: error.message }],
    )
  return module
}

const entryPoint = (program: LinkedProgram, stage: Stage): string => {
  const name = program.wgsl!.entries[stage]
  if (!name)
    throw new DeviceFault('programEntry', [program.label], `The program names no ${stage} entry point`, {
      stage,
      entries: program.wgsl!.entries,
    })
  return name
}

/** Creates the GPU pipeline of a description without blocking the page. */
export async function buildPipeline(
  device: GPUDevice,
  { program, targets, raster }: PipelineDescription,
  module: GPUShaderModule,
  bindings: GPUBindGroupLayout,
): Promise<GPURenderPipeline | GPUComputePipeline> {
  const label = program.label
  const layout = device.createPipelineLayout({ label, bindGroupLayouts: [bindings] })
  try {
    if (!raster)
      return await device.createComputePipelineAsync({
        label,
        layout,
        compute: { module, entryPoint: entryPoint(program, 'compute') },
      })
    const { depth, cull, topology, vertices } = raster
    return await device.createRenderPipelineAsync({
      label,
      layout,
      vertex: {
        module,
        entryPoint: entryPoint(program, 'vertex'),
        buffers: vertices.map(({ stride, step, attributes }) => ({
          arrayStride: stride,
          stepMode: step,
          attributes: attributes.map(({ location, offset, type }) => {
            const { base, components } = attributeTypes[type as AttributeType]
            return {
              shaderLocation: location,
              offset,
              format: (components === 1 ? base : `${base}x${components}`) as GPUVertexFormat,
            }
          }),
        })),
      },
      ...(program.stages.includes('fragment') && {
        fragment: {
          module,
          entryPoint: entryPoint(program, 'fragment'),
          targets: targets.map(({ format, blend }) => ({
            format,
            ...(blend && { blend: blendStates[blend] }),
          })),
        },
      }),
      primitive: {
        topology: topologies[topology],
        cullMode: cull,
        ...(topology === 'triangle-strip' && { stripIndexFormat: 'uint32' }),
      },
      ...(depth && {
        depthStencil: {
          format: depth.format,
          depthWriteEnabled: depth.write ?? true,
          depthCompare: depth.compare ?? 'greater-equal',
          ...(depth.bias && { depthBias: depth.bias.constant, depthBiasSlopeScale: depth.bias.slope }),
        },
      }),
    })
  } catch (error) {
    if (error instanceof DeviceFault) throw error
    throw new DeviceFault(
      'pipeline',
      [label],
      error instanceof Error ? error.message : 'The pipeline could not be created',
      { program: program.key, targets: targets.map((target) => target.format) },
      'failure',
    )
  }
}
