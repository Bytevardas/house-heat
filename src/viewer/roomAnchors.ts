import { type OrthographicCamera, Vector3 } from 'three';
import type { HouseId } from '../plan.ts';
import type { RoomId } from '../rooms.ts';

// Label positions in surveyed metres. Keep the main furnishings clear.
interface SectionAnchor {
  id: RoomId;
  north: number;
  widthM?: number;
  west: number;
  east: number;
  height: number;
}

// The cut retains the east side. Each range is the clear span of a room.
// Use a second sightline in the landing's narrow terrace door recess.
const sections: SectionAnchor[] = [
  { id: 'cy-r01', west: 1.68, east: 5.94, north: 0.09, height: 2.51, widthM: 1.34 },
  { id: 'cy-r02', west: 1.68, east: 5.94, north: 2.63, height: 2.68 },
  { id: 'cy-r03', west: -5.86, east: 1.4, north: 0.11, height: 2.46, widthM: 1.49 },
  { id: 'cy-r04', west: 1.925, east: 3.85, north: -2.09, height: 2.35, widthM: 0.8 },
  { id: 'cy-r05', west: 0.25, east: 1.4, north: 2.49, height: 2.47 },
  { id: 'cy-r06', west: -1.89, east: 0.13, north: 2.64, height: 5.33 },
  { id: 'cy-r07', west: -5.81, east: -2.01, north: 0.44, height: 5.24, widthM: 1.48 },
  { id: 'cy-r08', west: -5.81, east: -2.01, north: 3.34, height: 5.86, widthM: 1.43 },
  { id: 'cy-r09', west: -1.89, east: 1.46, north: 0.28, height: 5.24, widthM: 1.16 },
  { id: 'cy-r09', west: 1.46, east: 1.8, north: 1.85, height: 5.24 },
];

const riverSections: SectionAnchor[] = [
  { id: 'rv-r01', west: -4.1, east: 1.29, north: 3.75, height: 4.16 },
  { id: 'rv-r02', west: 1.41, east: 4.1, north: 3.75, height: 4.16 },
  { id: 'rv-r03', west: -4.1, east: -0.69, north: 0.12, height: 4.16 },
  { id: 'rv-r04', west: -0.57, east: 0.67, north: 0.12, height: 4.16 },
  { id: 'rv-r05', west: 0.79, east: 4.1, north: 1.095, height: 4.16, widthM: 1.87 },
  { id: 'rv-r06', west: 0.79, east: 4.1, north: -0.88, height: 4.16, widthM: 1.84 },
  { id: 'rv-r07', west: -4.1, east: 4.1, north: -3.63, height: 4.16 },
];

export function sectionAnchors(sectionX: number, house: HouseId) {
  const anchors = house === 'river' ? riverSections : sections;
  return anchors.filter(({ west, east }) => sectionX >= west && sectionX < east);
}

export function positionAirMarkers(
  layer: HTMLElement,
  camera: OrthographicCamera,
  sectionX: number,
  house: HouseId,
) {
  const anchors = sectionAnchors(sectionX, house);
  const { clientWidth: width, clientHeight: height } = layer;
  const scale = (width * camera.zoom) / (camera.right - camera.left);
  const point = new Vector3();
  for (const button of layer.querySelectorAll('button')) {
    const anchor = anchors.find(({ id }) => id === button.dataset.room);
    if (!anchor || scale < 12) {
      button.hidden = true;
      continue;
    }
    point.set(sectionX, anchor.height, -anchor.north);
    point.project(camera);
    const x = ((1 + point.x) * width) / 2;
    const y = ((1 - point.y) * height) / 2;

    // Fit a 40 px reading between walls or keep just the colour in narrow spaces.
    const compact = scale < 20 || (anchor.widthM !== undefined && anchor.widthM * scale < 40);
    const named = scale >= 62;
    const halfWidth = named ? 46 : 24;
    button.hidden = Math.min(x, width - x) < halfWidth || Math.min(y, height - y) < 24;
    button.dataset.size = named ? 'named' : compact ? 'dot' : 'value';
    button.style.left = `${x}px`;
    button.style.top = `${y}px`;
  }
}
