import { combine, define, type Catalog, type Channel } from './catalog.js'

function names<const N extends string[]>(...values: N) {
  return Object.freeze(Object.fromEntries(values.map((k) => [k, k]))) as { readonly [K in N[number]]: K }
}
function group<const Names extends readonly string[], const C extends Channel>(
  channels: Names,
  spec: C,
) {
  return Object.fromEntries(channels.map((k) => [k, spec])) as Record<Names[number], C>
}
const button = { type: 'boolean', neutral: false } as const
const scalar = { type: 'scalar', range: [0, 1], neutral: 0 } as const
const point = { type: 'vector2', unit: 'px', space: 'viewport', sample: 'path' } as const
const movement = { type: 'vector2', sample: 'delta', unit: 'px', neutral: [0, 0] } as const
const stick = { type: 'vector2', range: [-1, 1], neutral: [0, 0], space: 'rightUp' } as const
const text = { type: 'string', sensitive: true, sample: 'event' } as const
export const Key = Object.freeze({
  A: 'KeyA',
  B: 'KeyB',
  C: 'KeyC',
  D: 'KeyD',
  E: 'KeyE',
  F: 'KeyF',
  G: 'KeyG',
  H: 'KeyH',
  I: 'KeyI',
  J: 'KeyJ',
  K: 'KeyK',
  L: 'KeyL',
  M: 'KeyM',
  N: 'KeyN',
  O: 'KeyO',
  P: 'KeyP',
  Q: 'KeyQ',
  R: 'KeyR',
  S: 'KeyS',
  T: 'KeyT',
  U: 'KeyU',
  V: 'KeyV',
  W: 'KeyW',
  X: 'KeyX',
  Y: 'KeyY',
  Z: 'KeyZ',
  ...names(
    'Space',
    'Escape',
    'Tab',
    'Backspace',
    'Enter',
    'ShiftLeft',
    'ShiftRight',
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'MetaLeft',
    'MetaRight',
    'CapsLock',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Insert',
    'Home',
    'PageUp',
    'Delete',
    'End',
    'PageDown',
    'BracketLeft',
    'BracketRight',
    'Backslash',
    'Semicolon',
    'Quote',
    'Backquote',
    'Comma',
    'Period',
    'Slash',
    'Minus',
    'Equal',
    'Digit0',
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'Digit5',
    'Digit6',
    'Digit7',
    'Digit8',
    'Digit9',
    'Numpad0',
    'Numpad1',
    'Numpad2',
    'Numpad3',
    'Numpad4',
    'Numpad5',
    'Numpad6',
    'Numpad7',
    'Numpad8',
    'Numpad9',
    'NumLock',
    'NumpadEnter',
    'NumpadDecimal',
    'NumpadAdd',
    'NumpadSubtract',
    'NumpadMultiply',
    'NumpadDivide',
    'F1',
    'F2',
    'F3',
    'F4',
    'F5',
    'F6',
    'F7',
    'F8',
    'F9',
    'F10',
    'F11',
    'F12',
    'Pause',
    'ScrollLock',
    'PrintScreen',
    'ContextMenu',
    'IntlBackslash',
    'IntlYen',
    'IntlRo',
    'Lang1',
    'Lang2',
    'Convert',
    'NonConvert',
  ),
} as const)
export type Key = (typeof Key)[keyof typeof Key]
export const LogicalKey = names('Down', 'Up')
export type LogicalKey = keyof typeof LogicalKey
/** Browser button index order. */
export const MouseButton = names('Left', 'Middle', 'Right', 'Back', 'Forward')
export type MouseButton = keyof typeof MouseButton
export const MouseAxis = names('Position', 'Delta', 'Wheel')
export type MouseAxis = keyof typeof MouseAxis
/** Button order on a pad with the standard mapping. */
export const GamepadButton = names(
  'South',
  'East',
  'West',
  'North',
  'LeftShoulder',
  'RightShoulder',
  'LeftTrigger',
  'RightTrigger',
  'Select',
  'Start',
  'LeftStickButton',
  'RightStickButton',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
)
export type GamepadButton = keyof typeof GamepadButton
export const GamepadAxis = names('LeftStick', 'RightStick', 'LeftPressure', 'RightPressure')
export type GamepadAxis = keyof typeof GamepadAxis
export const TouchChannel = names('Contact', 'Position', 'Pressure')
export type TouchChannel = keyof typeof TouchChannel
export const PointerButton = names('Contact', 'Primary', 'Secondary', 'Auxiliary')
export type PointerButton = keyof typeof PointerButton
export const SensorChannel = names('Acceleration', 'AngularVelocity', 'Orientation')
export type SensorChannel = keyof typeof SensorChannel
export const XRButton = names('Select', 'Squeeze')
export type XRButton = keyof typeof XRButton
export const XRAxis = names('Stick', 'Position', 'Rotation', 'Pose')
export type XRAxis = keyof typeof XRAxis
export const HapticChannel = names('Vibration', 'LeftMotor', 'RightMotor')
export type HapticChannel = keyof typeof HapticChannel

const channels = {
  keyboard: group(Object.values(Key), button),
  logical: group(Object.values(LogicalKey), text),
  text: { Commit: text, Composition: text },
  mouse: {
    ...group(Object.values(MouseButton), button),
    Position: point,
    Delta: movement,
    Wheel: movement,
  },
  gamepad: {
    ...group(Object.values(GamepadButton), button),
    LeftStick: stick,
    RightStick: stick,
    LeftPressure: scalar,
    RightPressure: scalar,
  },
  touch: { Contact: button, Position: point, Pressure: scalar },
  pointer: {
    ...group(Object.values(PointerButton), button),
    Position: point,
    Pressure: scalar,
    Tilt: { type: 'vector2', unit: 'deg' },
  },
  sensor: {
    Acceleration: { type: 'vector3', unit: 'm/s²', space: 'device' },
    AngularVelocity: { type: 'vector3', unit: 'deg/s', space: 'device' },
    Orientation: { type: 'vector3', unit: 'deg', space: 'device' },
  },
  xr: {
    ...group(Object.values(XRButton), button),
    Stick: stick,
    Position: { type: 'vector3', space: 'reference', unit: 'm' },
    Rotation: { type: 'quaternion', space: 'reference' },
    Pose: { type: 'transform', space: 'reference' },
  },
  haptic: group(Object.values(HapticChannel), { ...scalar, direction: 'output' }),
} as const
/** Built-in channel names, value metadata, normalization and recording policy. */
export const catalog: Catalog = combine(
  ...Object.entries(channels).map(([kind, channels]) => define(kind, { channels })),
)

function ref<const K extends keyof typeof channels>(kind: K) {
  return <N extends keyof (typeof channels)[K] & string>(channel: N): `${K}.${N}` => {
    if (!Object.hasOwn(channels[kind], channel)) throw new RangeError('input.channel')
    return `${kind}.${channel}`
  }
}
export const keyboard = ref('keyboard')
export const keyboardCharacter = ref('logical')
export const textInput = ref('text')
export const gamepad = ref('gamepad')
export const mouse = ref('mouse')
export const pointer = ref('pointer')
export const touch = ref('touch')
export const sensor = ref('sensor')
export const xr = ref('xr')
export const haptic = ref('haptic')
