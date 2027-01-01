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

const riverPlan: typeof plan = [
  { storey: 'rv-site', rooms: [], openings: [] },
  {
    storey: 'rv-ground',
    rooms: ['rv-r01', 'rv-r02', 'rv-r03', 'rv-r04', 'rv-r05', 'rv-r06', 'rv-r07'],
    openings: [
      ['rv-d01', 'hinge', 'rv-r07', 'outside'],
      ['rv-d02', 'hinge', 'rv-r01', 'outside'],
      ['rv-d03', 'open', 'rv-r01', 'rv-r04'],
      ['rv-d04', 'open', 'rv-r01', 'rv-r02'],
      ['rv-d05', 'pocket', 'rv-r04', 'rv-r03', '-Y'],
      ['rv-d06', 'pocket', 'rv-r04', 'rv-r05', '-Y'],
      ['rv-d07', 'open', 'rv-r04', 'rv-r06'],
      ['rv-d08', 'open', 'rv-r04', 'rv-r07'],
      ['rv-w01', 'slider', 'rv-r07', 'outside', '+X'],
      ['rv-w02', 'slider', 'rv-r07', 'outside', '+X'],
      ['rv-w03', 'slider', 'rv-r02', 'outside', '+Y'],
      ['rv-w04', 'slider', 'rv-r05', 'outside', '+Y'],
      ['rv-w05', 'slider', 'rv-r06', 'outside', '+Y'],
      ['rv-w06', 'slider', 'rv-r07', 'outside', '+Y'],
      ['rv-w07', 'slider', 'rv-r01', 'outside', '+X'],
      ['rv-w08', 'slider', 'rv-r02', 'outside', '+X'],
      ['rv-w09', 'slider', 'rv-r01', 'outside', '+Y'],
      ['rv-w10', 'slider', 'rv-r03', 'outside', '+Y'],
      ['rv-w11', 'slider', 'rv-r07', 'outside', '+Y'],
    ],
  },
  { storey: 'rv-roof', rooms: [], openings: [] },
];

export const houses = {
  courtyard: {
    id: 'courtyard',
    name: 'Courtyard House',
    description: 'Courtyard House with a pool and garden',
    plan,
    water: 'Pool water',
    waterline: undefined,
    upper: true,
    airflow: true,
    historyDays: 13,
    cut: { min: -5.75, max: 5.7, initial: -1.41 },
    planHeight: 1.8,
  },
  river: {
    id: 'river',
    name: 'River House',
    description: 'River House on timber piles with a covered veranda and a canoe',
    plan: riverPlan,
    water: 'River water',
    waterline: 0,
    upper: false,
    airflow: false,
    historyDays: 1,
    cut: { min: -4.09, max: 4.09, initial: 0.05 },
    planHeight: 3.52,
  },
} as const;

export type HouseId = keyof typeof houses;
export type House = (typeof houses)[HouseId];
