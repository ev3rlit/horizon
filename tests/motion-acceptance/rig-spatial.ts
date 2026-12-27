import assert from 'node:assert/strict'
import { quat, transform } from 'everlight-engine/spatial'
import { check } from './check.js'
import {
  x,
  y,
  z,
  zero,
  ones,
  bad,
  negX,
  xy,
  unit,
  invalid,
  quarter,
  half,
  identity,
  tx,
  turn,
  flat,
  plane,
  near,
  vector,
  total,
} from './rig-data.js'
const point = (m: readonly number[]) => transform.applyPoint(m, x)
const spin = (q: Parameters<typeof quat.rotateVector>[0]) => quat.rotateVector(q, x)
const shear = transform.compose(
  transform.scale([2, 1, 1]),
  transform.rotation(quat.fromAxisAngle(z, Math.PI / 4)),
)
const minus = quat.normalize([0, 0, 0, -1])
check(
  19,
  () => vector(point(transform.identity()), x),
  () => assert.notEqual(transform.identity(), identity),
  total('The identity matrix is a fresh constant with no input.'),
)
check(
  20,
  () => vector(point(transform.translation(y)), xy),
  () => vector(transform.translation(zero), identity),
  () => transform.translation(bad),
)
check(
  21,
  () => vector(point(transform.rotation(quarter)), y),
  () => vector(transform.rotation(minus), identity),
  () => transform.rotation(invalid),
)
check(
  22,
  () => vector(point(transform.scale([2, 1, 1])), [2, 0, 0]),
  () => vector(point(transform.scale(zero)), zero),
  () => transform.scale(bad),
)
check(
  23,
  () => vector(point(transform.trs(x, quarter, [2, 1, 1])), [1, 2, 0]),
  () => vector(transform.trs(zero, unit, ones), identity),
  () => transform.trs(x, invalid, ones),
)
check(
  24,
  () => vector(point(transform.compose(tx, turn)), xy),
  () => vector(transform.compose(identity, shear), shear),
  () => transform.compose([], turn),
)
check(
  25,
  () => vector(point(transform.inverse(tx)), zero),
  () => vector(transform.compose(transform.inverse(shear), shear), identity),
  () => transform.inverse(flat),
)
check(
  26,
  () => vector(transform.relative(tx, transform.compose(tx, turn)), turn),
  () => vector(transform.relative(tx, tx), identity),
  () => transform.relative(flat, identity),
)
check(
  27,
  () => near(transform.interpolate(identity, tx, 0.5)[12], 0.5),
  () => vector(transform.interpolate(tx, turn, 1), turn),
  () => transform.interpolate(shear, identity, 0),
)
check(
  28,
  () => vector(transform.decompose(tx).translation, x),
  () => assert.equal(transform.decompose(transform.scale([-1, 1, 1])).reflection, 0),
  () => transform.decompose(flat),
)
check(
  29,
  () => vector(transform.applyPoint(tx, y), xy),
  () => vector(transform.applyPoint(tx, zero), x),
  () => transform.applyPoint(tx, bad),
)
check(
  30,
  () => vector(transform.applyVector(tx, y), y),
  () => vector(transform.applyVector(flat, y), zero),
  () => transform.applyVector([], x),
)
check(
  31,
  () =>
    vector(transform.applyNormal(transform.scale([2, 1, 1]), xy), [
      1 / Math.sqrt(5),
      2 / Math.sqrt(5),
      0,
    ]),
  () => vector(transform.applyNormal(tx, x), x),
  () => transform.applyNormal(flat, y),
)
check(
  32,
  () => vector(transform.toLocal(tx, identity), transform.translation(negX)),
  () => vector(transform.toLocal(turn, turn), identity),
  () => transform.toLocal(flat, tx),
)
check(
  33,
  () => vector(point(transform.toGlobal(tx, turn)), xy),
  () => vector(transform.toGlobal(identity, flat), flat),
  () => transform.toGlobal(tx, []),
)
check(
  34,
  () => vector(transform.changeBasis(tx, identity, turn), transform.compose(turn, tx)),
  () => vector(transform.changeBasis(tx, tx, identity), identity),
  () => transform.changeBasis(tx, flat, turn),
)
check(
  35,
  () => vector(point(transform.reflect(plane)), negX),
  () => vector(point(transform.reflect({ ...plane, offset: 1 })), x),
  () => transform.reflect({ normal: zero, offset: 0 }),
)
check(
  36,
  () => vector(transform.applyVector(transform.lookAt(zero, x, y), z), x),
  () => vector(transform.lookAt(zero, z, y), identity),
  () => transform.lookAt(zero, y, y),
)
check(
  37,
  () => vector(point(transform.align(x, y)), y),
  () => vector(point(transform.align(x, negX, z)), negX),
  () => transform.align(x, negX),
)
check(
  38,
  () => vector(transform.extractTwist(z, turn), quarter),
  () => vector(transform.extractTwist(y, turn), unit),
  () => transform.extractTwist(z, flat),
)
check(
  46,
  () => vector(spin(quat.identity()), x),
  () => assert.notEqual(quat.identity(), unit),
  total('The XYZW identity has no caller-supplied data.'),
)
check(
  47,
  () => vector(spin(quat.fromEuler('XYZ', [0, 0, Math.PI / 2])), y),
  () => vector(quat.fromEuler('ZYX', zero, 'extrinsic'), unit),
  () => quat.fromEuler('XYZ', bad),
)
check(
  48,
  () => vector(quat.fromAxisAngle(z, Math.PI / 2), quarter),
  () => vector(quat.fromAxisAngle(x, 0), unit),
  () => quat.fromAxisAngle(zero, 1),
)
check(
  49,
  () => vector(quat.fromMatrix(turn), quarter),
  () => vector(quat.fromMatrix(tx), unit),
  () => quat.fromMatrix(transform.reflect(plane)),
)
check(
  50,
  () => vector(spin(quat.fromTo(x, y)), y),
  () => vector(spin(quat.fromTo(x, negX, z)), negX),
  () => quat.fromTo(x, negX),
)
check(
  51,
  () => vector(spin(quat.multiply(quarter, quarter)), negX),
  () => vector(quat.multiply(unit, quarter), quarter),
  () => quat.multiply(invalid, unit),
)
check(
  52,
  () => vector(spin(quat.inverse(quarter)), [0, -1, 0]),
  () => vector(quat.inverse(unit), unit),
  () => quat.inverse(invalid),
)
check(
  53,
  () => vector(quat.normalize([0, 0, 2, 0]), half),
  () => vector(quat.normalize([1e-300, 0, 0, 0]), [1, 0, 0, 0]),
  () => quat.normalize(invalid),
)
check(
  54,
  () => near(quat.dot(unit, quarter), Math.SQRT1_2),
  () => near(quat.dot(unit, minus), -1),
  () => quat.dot(invalid, unit),
)
check(
  55,
  () => near(quat.angle(quarter, unit), Math.PI / 2),
  () => near(quat.angle(unit, minus), 0),
  () => quat.angle(invalid, unit),
)
check(
  56,
  () => vector(quat.slerp(unit, half, 0.5), quarter),
  () => vector(quat.slerp(unit, [0, 0, -1, 0], 0.5), quarter),
  () => quat.slerp(unit, unit, NaN),
)
check(
  57,
  () => vector(quat.nlerp(unit, half, 0.5), quarter),
  () => vector(quat.nlerp(unit, minus, 0.5), unit),
  () => quat.nlerp(unit, invalid, 0),
)
check(
  58,
  () => vector(quat.squad(unit, unit, half, half, 0.5), quarter),
  () => vector(quat.squad(unit, quarter, half, half, 0), unit),
  () => quat.squad(unit, invalid, half, half, 0),
)
check(
  59,
  () => vector(quat.swingTwist(z, quarter).twist, quarter),
  () => vector(quat.swingTwist(y, quarter).swing, quarter),
  () => quat.swingTwist(x, half),
)
check(
  60,
  () => vector(quat.log(quarter), [0, 0, Math.PI / 4]),
  () => vector(quat.log(minus), zero),
  () => quat.log(invalid),
)
check(
  61,
  () => vector(quat.exp([0, 0, Math.PI / 4]), quarter),
  () => vector(quat.exp(zero), unit),
  () => quat.exp(bad),
)
check(
  62,
  () => vector(quat.average([unit, half], [1, 1], unit), quarter),
  () => vector(quat.average([unit, minus], [1, 1], unit), unit),
  () => quat.average([unit], [0], unit),
)
check(
  63,
  () => vector(quat.rotateVector(quarter, x), y),
  () => vector(quat.rotateVector(quarter, zero), zero),
  () => quat.rotateVector(invalid, x),
)
