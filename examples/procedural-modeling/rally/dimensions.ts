// Dimensions in millimetres shared with the pressed floor and the two axles.
// Both undertrays are centred on the chassis. Suspension travel moves only the tyres.
export const undertrays = [
  { id: 'Floor', size: [975, 30, 2990] },
  { id: 'CentreFloor', size: [1435, 30, 1550] },
] as const
export const floorHeight = 175
export const wheelCentre = [770, 326, 1210] as const
