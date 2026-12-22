// Source pixels on the two 1254 × 1254 sheets. Trim transparent gutters, keep
// one scale for an entire strip and register the feet, not the weapon tip.
export type Cell = readonly [left: number, top: number, right: number, feet: number, pivot: number]
type Strip = readonly [stride: Cell, passing: Cell, windup: Cell, strike: Cell]

// prettier-ignore
export const portraits = {
  blue: [[24,10,610,603,283],[620,32,1232,605,943],[7,630,607,1244,256],[609,649,1252,1243,910]],
  red:  [[56,31,598,598,301],[616,20,1230,597,927],[11,654,593,1237,275],[638,647,1249,1234,940]],
} as const satisfies Record<string, readonly Cell[]>

// prettier-ignore
export const poses = {
  blue: [
    [[37,20,292,284,151],[344,22,605,281,459],[659,17,878,279,758],[952,35,1248,275,1073]],
    [[27,330,283,592,166],[328,332,589,585,467],[629,335,909,586,770],[938,337,1220,585,1082]],
    [[41,636,296,904,153],[352,636,605,902,466],[634,635,900,900,761],[943,644,1247,899,1069]],
    [[32,958,303,1224,151],[341,959,609,1221,459],[626,940,874,1218,758],[925,985,1242,1223,1058]],
  ],
  red: [
    [[68,44,291,292,179],[354,39,595,288,472],[660,41,874,293,769],[899,55,1189,296,1069]],
    [[58,345,307,592,184],[344,344,594,586,470],[628,338,888,588,760],[909,340,1211,591,1072]],
    [[56,637,279,893,165],[348,636,601,890,465],[643,625,858,894,755],[873,657,1217,890,1084]],
    [[40,944,300,1213,168],[333,943,590,1200,463],[639,925,870,1203,747],[897,968,1221,1205,1090]],
  ],
} as const satisfies Record<keyof typeof portraits, readonly Strip[]>

export function paintCell(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  [left, top, right, feet, pivot]: Cell,
  x: number,
  y: number,
  scale: number,
) {
  const w = right - left,
    h = feet - top + 4
  ctx.drawImage(
    image,
    left,
    top,
    w,
    h,
    x - (pivot - left) * scale,
    y - (h - 4) * scale,
    w * scale,
    h * scale,
  )
}
