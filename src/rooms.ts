export const roomNames = {
  'cy-r01': 'Hall',
  'cy-r02': 'Kitchen',
  'cy-r03': 'Living',
  'cy-r04': 'Guest WC',
  'cy-r05': 'Utility',
  'cy-r06': 'Stair',
  'cy-r07': 'Bedroom',
  'cy-r08': 'Shower',
  'cy-r09': 'Landing',
  'rv-r01': 'Kitchen',
  'rv-r02': 'Laundry',
  'rv-r03': 'Bedroom',
  'rv-r04': 'Passage',
  'rv-r05': 'Bathroom',
  'rv-r06': 'Workroom',
  'rv-r07': 'Living',
  'rv-attic': 'Roof void',
};

// Separate openings in one room can carry air in opposite directions.
export const exteriorOpeningNames: Record<string, string> = {
  'cy-d01': 'Entrance door',
  'cy-d08': 'Pool slider',
  'cy-d09': 'Balcony door',
  'cy-d10': 'Terrace door',
  'cy-w01': 'Fixed south pane',
  'cy-w02': 'Fixed east pane',
  'cy-w03': 'North window',
  'cy-w04': 'East window',
  'cy-w05': 'West window',
  'cy-w06': 'North window',
  'cy-w07': 'Fixed north pane',
  'cy-w08': 'Fixed north pane',
  'cy-w09': 'West window',
  'cy-w10': 'Fixed west pane',
  'cy-w11': 'North window',
  'cy-w12': 'Fixed rooflight',
  'cy-w13': 'High north window',
};

export type RoomId = keyof typeof roomNames;

export function isRoomId(id: string): id is RoomId {
  return Object.hasOwn(roomNames, id);
}

export function formatC(temperatureC: number) {
  return `${temperatureC.toFixed(1)}°`;
}

// Equally spaced sRGB stops from 20 to 32 °C.
export const airStops: readonly [number, number, number][] = [
  [58, 139, 207],
  [62, 171, 193],
  [96, 197, 186],
  [172, 224, 198],
  [244, 234, 188],
  [238, 204, 132],
  [213, 122, 67],
  [184, 67, 55],
  [135, 43, 55],
];

export const airGradient = `linear-gradient(to right in srgb, ${airStops.map((rgb) => `rgb(${rgb})`).join(', ')})`;

function airRgb(airC: number) {
  const offset = Math.max(0, Math.min(airStops.length - 1, (airC - 20) / 1.5));
  const index = Math.floor(offset);
  const start = airStops[index];
  const end = airStops[index + 1] ?? start;
  if (!start || !end) throw new RangeError('Invalid air temperature');
  return start.map((value, i) =>
    Math.round(value + ((end[i] ?? value) - value) * (offset - index)),
  );
}

export function airColor(airC: number) {
  return `rgb(${airRgb(airC)})`;
}

// Choose the higher contrast ink from the relative luminance of the chip.
export function markerStyle(airC: number) {
  const rgb = airRgb(airC);
  const luminance = rgb.reduce((sum, channel, index) => {
    const s = channel / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    return sum + linear * ([0.2126, 0.7152, 0.0722][index] ?? 0);
  }, 0);
  return { backgroundColor: `rgb(${rgb})`, color: luminance > 0.179 ? 'black' : 'white' };
}

export function floorOf(room: RoomId) {
  return room === 'cy-r07' || room === 'cy-r08' || room === 'cy-r09' ? 'upper' : 'ground';
}

export function onPlan(id: RoomId, floor: 'ground' | 'upper') {
  return id !== 'rv-attic' && (id === 'cy-r06' || floorOf(id) === floor);
}

export function formatPower(watts: number) {
  if (watts > 0 && watts < 10) return '<0.01 kW';
  return `${(watts / 1000).toFixed(2)} kW`;
}

export function formatEnergy(joules: number) {
  if (joules > 0 && joules < 36000) return '<0.01 kWh';
  return `${(joules / 3.6e6).toFixed(2)} kWh`;
}
