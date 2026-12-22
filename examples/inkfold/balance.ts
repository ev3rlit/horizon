import { journey } from './pilgrims'
const size = Number(process.argv[2] ?? 12)
console.log(
  JSON.stringify(
    Array.from({ length: size }, (_, i) => i + 317).flatMap((seed) =>
      (['idle', 'repeat', 'brush', 'read', 'ridge'] as const).map((style) => journey(seed, style)),
    ),
    null,
    2,
  ),
)
