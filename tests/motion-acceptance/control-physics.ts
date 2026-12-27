import assert from 'node:assert/strict'
import type { Vec3 } from 'everlight-engine/spatial'
import { dynamics } from '@everlight/dynamics'
import { secondary } from '@everlight/secondary'
import { controller, ragdoll, physics } from '@everlight/physical-control'
import { check } from './check.js'

const z: Vec3 = [0, 0, 0],
  x: Vec3 = [1, 0, 0],
  ones: Vec3 = [1, 1, 1],
  bad: Vec3 = [NaN, 0, 0]
const p = { position: z, velocity: x, inverseMass: 1 },
  fixed = { ...p, velocity: z, inverseMass: 0 },
  invalid = { ...p, inverseMass: -1 }
const f = dynamics.force(z),
  tau = dynamics.torque(x)
check(
  867,
  () => assert.equal(dynamics.mass(2), 0.5),
  () => assert.equal(dynamics.mass(0.5), 2),
  () => dynamics.mass(0),
)
check(
  868,
  () => assert.deepEqual(dynamics.inertia([1, 2, 4]), [1, 0.5, 0.25]),
  () => assert.deepEqual(dynamics.inertia(ones), ones),
  () => dynamics.inertia(x),
)
check(
  869,
  () => assert.deepEqual(dynamics.velocity(z, x, 0.5), [2, 0, 0]),
  () => assert.deepEqual(dynamics.velocity(x, x, 1), z),
  () => dynamics.velocity(x, x, 0),
)
check(
  870,
  () => assert.deepEqual(dynamics.angularVelocity(x, 0.25), [4, 0, 0]),
  () => assert.deepEqual(dynamics.angularVelocity(z, 0.5), z),
  () => dynamics.angularVelocity(x, -1),
)
check(
  871,
  () => assert.equal(dynamics.force(x).unit, 'N'),
  () => assert.deepEqual(dynamics.force(z).value, z),
  () => dynamics.force(bad),
)
check(
  872,
  () => assert.equal(dynamics.torque(x).unit, 'Nm'),
  () => assert.deepEqual(dynamics.torque(z).value, z),
  () => dynamics.torque(bad),
)
check(
  873,
  () => assert.deepEqual(dynamics.impulse(p, x).velocity, [2, 0, 0]),
  () => assert.deepEqual(dynamics.impulse(fixed, x).velocity, z),
  () => dynamics.impulse(invalid, x),
)
check(
  874,
  () => assert.equal(dynamics.gravity(p)[1], -9.80665),
  () => assert.equal(Math.hypot(...dynamics.gravity(fixed)), 0),
  () => dynamics.gravity(invalid),
)
check(
  875,
  () => assert.equal(dynamics.drag(p, 2)[0], -2),
  () => assert.equal(Math.hypot(...dynamics.drag(p, 0)), 0),
  () => dynamics.drag(p, -1),
)
check(
  876,
  () => assert.equal(dynamics.damping(p, Math.log(2), 1).velocity[0], 0.5),
  () => assert.deepEqual(dynamics.damping(p, 0, 1).velocity, x),
  () => dynamics.damping(p, -1, 1),
)
check(
  877,
  () => assert.equal(dynamics.friction(x, 2, 0.5)[0], -1),
  () => assert.deepEqual(dynamics.friction(z, 2, 0.5), z),
  () => dynamics.friction(x, 1, -1),
)
check(
  878,
  () => assert.deepEqual(dynamics.spring(p, x, 2, 1), x),
  () => assert.deepEqual(dynamics.spring(p, x, 0, 0), z),
  () => dynamics.spring(p, x, -1, 0),
)
check(
  879,
  () => assert.equal(dynamics.motor(x, z, 4, 2)[0], 2),
  () => assert.deepEqual(dynamics.motor(x, z, 4, 0), z),
  () => dynamics.motor(x, z, -1, 1),
)
check(
  880,
  () => assert.equal(dynamics.integrate(p, x, 1).position[0], 2),
  () => assert.equal(dynamics.integrate(fixed, x, 1), fixed),
  () => dynamics.integrate(p, x, 0),
)
check(
  881,
  () => assert.deepEqual(dynamics.predict(p, z, 1).position, x),
  () => assert.equal(dynamics.predict(fixed, x, 0.5), fixed),
  () => dynamics.predict(invalid, z, 1),
)
check(
  882,
  () => assert.equal(dynamics.step([p], [f], [], 1, 2).points[0].position[0], 1),
  () => assert.equal(dynamics.step([p], [f], [], 1, 4, 8).points[0].velocity[0], 1),
  () => dynamics.step([p], [f], [], 1, 5),
)

check(
  896,
  () => assert.equal(secondary.springBone(p, x, 2, 1, 1).position[0], 2),
  () => assert.equal(secondary.springBone(fixed, x, 2, 1, 1), fixed),
  () => secondary.springBone(p, x, -1, 1, 1),
)
check(
  897,
  () => assert.equal(secondary.chain([p], [], z, 1).points[0].position[0], 1),
  () => assert.equal(secondary.chain([fixed], [], x, 1, 4).points[0], fixed),
  () => secondary.chain([p], [], z, 1, 5),
)
check(
  898,
  () => assert.equal(secondary.inertia(p, x).velocity[0], 2),
  () => assert.deepEqual(secondary.inertia(fixed, x).velocity, z),
  () => secondary.inertia(invalid, z),
)
check(
  899,
  () => assert.equal(secondary.followThrough(p, z, 1, 0.5, 1).position[0], 0.5),
  () => assert.equal(secondary.followThrough(fixed, x, 1, 1, 1), fixed),
  () => secondary.followThrough(p, x, 1, 1, 0),
)
check(
  900,
  () => assert.equal(secondary.drag(p, Math.log(2), 1).velocity[0], 0.5),
  () => assert.deepEqual(secondary.drag(p, 0, 1).velocity, x),
  () => secondary.drag(p, -1, 1),
)
check(
  901,
  () => assert.deepEqual(secondary.wind(x).value, x),
  () => assert.equal(secondary.wind(z).unit, 'N'),
  () => secondary.wind(bad),
)
check(
  902,
  () => assert.equal(secondary.collide(p, 1).position[1], 1),
  () => assert.equal(secondary.collide(fixed, 1), fixed),
  () => secondary.collide(p, NaN),
)
check(
  903,
  () => assert.equal(secondary.limit(fixed, { ...p, position: x }, 0.5, 1).b.position[0], 0.5),
  () => assert.equal(secondary.limit(fixed, p, 0, 1).lambda, 0),
  () => secondary.limit(fixed, fixed, 1, 1),
)
check(
  904,
  () => assert.deepEqual(secondary.pin(p, x).position, x),
  () => assert.equal(secondary.pin(fixed, z).inverseMass, 0),
  () => secondary.pin(p, bad),
)
check(
  905,
  () => assert.deepEqual(secondary.reset(p, x).velocity, z),
  () => assert.equal(secondary.reset(fixed, z).inverseMass, 0),
  () => secondary.reset(p, bad),
)

const pose = { axis: 'hip.x', owner: 'pose' } as const,
  motor = { ...pose, owner: 'motor' } as const
check(
  935,
  () => assert.equal(ragdoll.define([pose])[0].axis, 'hip.x'),
  () => assert.deepEqual(ragdoll.define([]), []),
  () => ragdoll.define([pose, motor]),
)
check(
  936,
  () => assert.equal(ragdoll.fromSkeleton({ keys: ['hip', 'knee'] }).length, 6),
  () => assert.equal(ragdoll.fromSkeleton({ keys: ['hip'] })[0].owner, 'passive'),
  () => ragdoll.fromSkeleton({ keys: ['hip', 'hip'] }),
)
check(
  937,
  () => assert.equal(ragdoll.collider(0.2, 1).radius, 0.2),
  () => assert.equal(ragdoll.collider(0.5, 0).length, 0),
  () => ragdoll.collider(-1, 1),
)
check(
  938,
  () => assert.equal(ragdoll.joint('elbow', -1, 2).max, 2),
  () => assert.equal(ragdoll.joint('hand', 0, 0).min, 0),
  () => ragdoll.joint('arm', 2, 1),
)
check(
  939,
  () => assert.deepEqual(ragdoll.activate([pose], [motor]), [motor]),
  () => assert.deepEqual(ragdoll.activate([pose], []), [pose]),
  () => ragdoll.activate([pose], [motor, pose]),
)
check(
  940,
  () => assert.ok(Math.abs(controller.targetPose(1.5 * Math.PI, 0) + Math.PI / 2) < 1e-10),
  () => assert.equal(controller.targetPose(1, 1), 0),
  () => controller.targetPose(NaN, 0),
)
check(
  941,
  () => assert.equal(controller.targetVelocity(1, 2), -1),
  () => assert.equal(controller.targetVelocity(1, 1), 0),
  () => controller.targetVelocity(1, Infinity),
)
check(
  942,
  () => assert.equal(controller.pd(0.5, -0.5, 10, 2, 3).torque, 3),
  () => assert.equal(controller.pd(1, 1, 1, 1, 0).saturation, 2),
  () => controller.pd(1, 1, -1, 1, 1),
)
check(
  943,
  () => assert.equal(controller.pid(1, 0, 0, 0.5, 1, 0, 1, 2).integral, 0.5),
  () => assert.equal(controller.pid(1, 0, 0, 0.5, 1, 0, 1, 1).integral, 0),
  () => controller.pid(1, 0, 0, 0.5, -1, 0, 1, 1),
)
check(
  944,
  () => assert.equal(controller.stiffness(2), 2),
  () => assert.equal(controller.stiffness(0), 0),
  () => controller.stiffness(-1),
)
check(
  945,
  () => assert.equal(controller.damping(2), 2),
  () => assert.equal(controller.damping(0), 0),
  () => controller.damping(-1),
)
check(
  946,
  () => assert.equal(controller.maxForce(10), 10),
  () => assert.equal(controller.maxForce(0), 0),
  () => controller.maxForce(Infinity),
)
check(
  947,
  () => assert.deepEqual(controller.track(tau, ones, z, 1), x),
  () => assert.deepEqual(controller.track(dynamics.torque(z), ones, x, 0.1), x),
  () => controller.track(tau, ones, z, 0),
)
check(
  948,
  () => assert.equal(controller.balance(0.5, 0, 2, 0, 2).torque, -1),
  () => assert.equal(controller.balance(0, 0, 2, 0, 2).saturation, 0),
  () => controller.balance(0.1, 0, 1, 1, -1),
)
check(
  949,
  () => assert.deepEqual(controller.recover([motor], [pose]), [pose]),
  () => assert.deepEqual(controller.recover([motor], []), [motor]),
  () => controller.recover([], [motor]),
)
check(
  950,
  () => assert.equal(physics.blendPose(1, 3, 0.5), 2),
  () => assert.equal(physics.blendPose(1, 3, 1), 3),
  () => physics.blendPose(1, 3, 2),
)
