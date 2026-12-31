import Foundation
import Metal

struct ProbeError: Error, CustomStringConvertible {
  let description: String
  init(_ reason: String) { description = reason }
}

func require<T>(_ value: T?, _ label: String) throws -> T {
  guard let object = value else { throw ProbeError(label) }
  return object
}

final class Lease {
  weak var tree: MTLAccelerationStructure?
  weak var scratch: MTLBuffer?
  weak var vertices: MTLBuffer?
  weak var planes: MTLBuffer?
  weak var rays: MTLBuffer?
  weak var answers: MTLBuffer?
  var released: Bool {
    tree == nil && scratch == nil && vertices == nil && planes == nil && rays == nil
      && answers == nil
  }
}

func probe(_ root: URL, _ shader: URL, _ lease: Lease) throws -> [String: Any] {
  let device = try require(MTLCreateSystemDefaultDevice(), "No Metal device")
  guard device.supportsRaytracing else {
    throw ProbeError("supportsRaytracing=false on " + device.name)
  }
  let queue = try require(device.makeCommandQueue(), "Missing command queue")
  let options = MTLCompileOptions()
  if #available(macOS 15, *) { options.mathMode = .safe } else { options.fastMathEnabled = false }
  let program = try device.makeLibrary(
    source: String(contentsOf: shader, encoding: .utf8), options: options)
  let kernel = try require(
    program.makeFunction(name: "intersection"), "Missing intersection kernel")
  let pipeline = try device.makeComputePipelineState(function: kernel)
  func buffer(_ name: String, _ stride: Int) throws -> MTLBuffer {
    let data = try Data(contentsOf: root.appendingPathComponent(name), options: .mappedIfSafe)
    guard data.count > 0, data.count % stride == 0, data.count <= device.maxBufferLength else {
      throw ProbeError("Invalid Metal buffer length for " + name)
    }
    return try data.withUnsafeBytes { bytes in
      try require(
        device.makeBuffer(
          bytes: bytes.baseAddress!, length: bytes.count,
          options: .storageModeShared), "Allocation failed for " + name)
    }
  }
  let vertices = try buffer("vertices.f32", 36)
  let planes = try buffer("planes.f32", 32)
  guard planes.length / 32 == vertices.length / 36 else {
    throw ProbeError("Incomplete plane table")
  }
  let rays = try buffer("rays.f32", 32)
  let count = rays.length / 32
  let answers = try require(
    device.makeBuffer(length: count * 20, options: .storageModeShared),
    "Missing query output")
  let triangles = MTLAccelerationStructureTriangleGeometryDescriptor()
  triangles.vertexBuffer = vertices
  triangles.vertexFormat = .float3
  triangles.vertexStride = 12
  triangles.triangleCount = vertices.length / 36
  triangles.opaque = true
  let desc = MTLPrimitiveAccelerationStructureDescriptor()
  desc.geometryDescriptors = [triangles]
  desc.usage = .refit
  let sizes = device.accelerationStructureSizes(descriptor: desc)
  let acceleration = try require(
    device.makeAccelerationStructure(size: sizes.accelerationStructureSize),
    "Acceleration structure allocation failed")
  let scratch = try require(
    device.makeBuffer(
      length: max(1, sizes.buildScratchBufferSize, sizes.refitScratchBufferSize),
      options: .storageModePrivate), "Scratch allocation failed")
  lease.tree = acceleration
  lease.scratch = scratch
  lease.vertices = vertices
  lease.planes = planes
  lease.rays = rays
  lease.answers = answers
  var commands: [[String: Any]] = []
  func submit(_ label: String, _ encode: (MTLCommandBuffer) throws -> Void) throws {
    let cb = try require(queue.makeCommandBuffer(), "Missing command buffer")
    cb.label = label
    let start = ProcessInfo.processInfo.systemUptime
    try encode(cb)
    cb.commit()
    cb.waitUntilCompleted()
    guard cb.status == .completed else {
      throw ProbeError(label + " failed: " + (cb.error?.localizedDescription ?? "device lost"))
    }
    commands.append([
      "command": label, "status": "completed",
      "hostMs": 1000 * (ProcessInfo.processInfo.systemUptime - start),
      "gpuMs": 1000 * (cb.gpuEndTime - cb.gpuStartTime),
    ])
  }
  for pass in ["build", "refit"] {
    // Mirror the complete geometry and each ray across x = 0. IDs and distances
    // must survive an actual vertex edit, with the same allocated acceleration structure.
    if pass == "refit" {
      for (b, step) in [(vertices, 3), (rays, 4), (planes, 4)] {
        let p = b.contents().assumingMemoryBound(to: Float.self)
        for i in stride(from: 0, to: b.length / 4, by: step) { p[i] = -p[i] }
      }
    }
    try submit(pass) { cb in
      let encoder = try require(
        cb.makeAccelerationStructureCommandEncoder(), "Missing acceleration encoder")
      if pass == "build" {
        encoder.build(
          accelerationStructure: acceleration, descriptor: desc, scratchBuffer: scratch,
          scratchBufferOffset: 0)
      } else {
        encoder.refit(
          sourceAccelerationStructure: acceleration, descriptor: desc,
          destinationAccelerationStructure: nil,
          scratchBuffer: scratch, scratchBufferOffset: 0)
      }
      encoder.endEncoding()
    }
    memset(answers.contents(), 0, answers.length)
    try submit("closest+visibility." + pass) { cb in
      let encoder = try require(cb.makeComputeCommandEncoder(), "Missing compute encoder")
      encoder.setComputePipelineState(pipeline)
      encoder.setBuffer(rays, offset: 0, index: 0)
      encoder.setAccelerationStructure(acceleration, bufferIndex: 1)
      encoder.setBuffer(answers, offset: 0, index: 2)
      encoder.setBuffer(planes, offset: 0, index: 3)
      encoder.dispatchThreads(
        MTLSize(width: count, height: 1, depth: 1),
        threadsPerThreadgroup: MTLSize(
          width: min(pipeline.threadExecutionWidth, count), height: 1, depth: 1))
      encoder.endEncoding()
    }
    try Data(bytes: answers.contents(), count: answers.length).write(
      to: root.appendingPathComponent(pass + ".bin"))
  }
  return [
    "adapter": device.name, "registryID": String(device.registryID), "supportsRaytracing": true,
    "triangles": triangles.triangleCount, "queries": count, "commands": commands,
    "scratchBytes": scratch.length, "accelerationBytes": acceleration.size,
    "inputBytes": vertices.length + rays.length + planes.length, "planeBytes": planes.length,
    "outputBytes": answers.length,
  ]
}

func printJSON(_ data: [String: Any]) throws {
  print(
    String(
      decoding: try JSONSerialization.data(withJSONObject: data, options: .sortedKeys),
      as: UTF8.self))
}
do {
  guard CommandLine.arguments.count == 3 else {
    throw ProbeError("Expected geometry directory and kernel")
  }
  let lease = Lease()
  var result = try autoreleasepool {
    try probe(
      URL(fileURLWithPath: CommandLine.arguments[1]),
      URL(fileURLWithPath: CommandLine.arguments[2]), lease)
  }
  result["released"] = lease.released
  try printJSON(result)
} catch {
  try printJSON(["failure": String(describing: error)])
}
