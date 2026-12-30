export type Track = '+X' | '-X' | '+Y' | '-Y';
type Opening =
  | [id: string, kind: 'open' | 'fixed' | 'hinge', spaceA: string, spaceB: string]
  | [id: string, kind: 'pocket' | 'slider', spaceA: string, spaceB: string, track: Track];

// The expected connections identify missing nodes, including openings without
// a mesh. Dimensions and travel limits come from the model.
export const plan: { storey: string; rooms: string[]; openings: Opening[] }[] = [
  { storey: 'cy-site', rooms: [], openings: [] },
  {
    storey: 'cy-ground',
    rooms: ['cy-r01', 'cy-r02', 'cy-r03', 'cy-r04', 'cy-r05', 'cy-r06'],
    openings: [
      ['cy-d01', 'hinge', 'cy-r01', 'outside'],
      ['cy-d02', 'open', 'cy-r01', 'cy-r03'],
      ['cy-d03', 'open', 'cy-r01', 'cy-r02'],
      ['cy-d04', 'open', 'cy-r03', 'cy-r05'],
      ['cy-d05', 'pocket', 'cy-r01', 'cy-r04', '-Y'],
      ['cy-d08', 'slider', 'cy-r03', 'outside', '-X'],
      ['cy-a01', 'open', 'cy-r03', 'cy-r06'],
      ['cy-w02', 'fixed', 'cy-r01', 'outside'],
      ['cy-w03', 'slider', 'cy-r02', 'outside', '+X'],
      ['cy-w04', 'slider', 'cy-r02', 'outside', '-Y'],
      ['cy-w05', 'slider', 'cy-r03', 'outside', '-Y'],
      ['cy-w06', 'slider', 'cy-r03', 'outside', '-X'],
      ['cy-w07', 'fixed', 'cy-r06', 'outside'],
      ['cy-w08', 'fixed', 'cy-r05', 'outside'],
    ],
  },
  {
    storey: 'cy-upper',
    rooms: ['cy-r07', 'cy-r08', 'cy-r09', 'cy-r10', 'cy-r11'],
    openings: [
      ['cy-d06', 'pocket', 'cy-r09', 'cy-r07', '-Y'],
      ['cy-d07', 'pocket', 'cy-r07', 'cy-r08', '+X'],
      ['cy-d09', 'slider', 'cy-r07', 'cy-r11', '-X'],
      ['cy-d10', 'slider', 'cy-r09', 'cy-r10', '-Y'],
      ['cy-a02', 'open', 'cy-r06', 'cy-r09'],
      ['cy-w01', 'fixed', 'cy-r09', 'cy-r11'],
      ['cy-w09', 'slider', 'cy-r07', 'outside', '+Y'],
      ['cy-w10', 'fixed', 'cy-r08', 'outside'],
      ['cy-w11', 'slider', 'cy-r08', 'outside', '+X'],
      ['cy-w13', 'slider', 'cy-r06', 'outside', '+X'],
    ],
  },
  { storey: 'cy-roof', rooms: [], openings: [['cy-w12', 'fixed', 'cy-r07', 'outside']] },
];
