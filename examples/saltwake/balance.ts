import { voyage } from './pilots'
const sample = Number(process.argv[2] ?? 12)
console.log(
  JSON.stringify(
    Array.from({ length: sample }, (_, i) => 73 + i).flatMap((seed) =>
      (['idle', 'repeat', 'crossfire', 'lens'] as const).map((style) => voyage(seed, style, true)),
    ),
    null,
    2,
  ),
)
