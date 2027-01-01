//! Raised timber house. Clear room rectangles omit wall and jamb returns.
//! Each shared wall spans the common clear part of its two room faces.
use super::Survey;
use super::geometry::Kind::{Hinge, Open, Pocket, Slider};
use super::geometry::Normal::{self, Down, East, North, South, Up, West};
use super::geometry::{
    self, Face, OUTSIDE, Opening, Plane, Shade, Zone, assembly, face, passage, plane, shade, zone,
};

pub(super) const KITCHEN: &str = "rv-r01";
pub(super) const LAUNDRY: &str = "rv-r02";
pub(super) const BEDROOM: &str = "rv-r03";
pub(super) const PASSAGE: &str = "rv-r04";
pub(super) const BATH: &str = "rv-r05";
pub(super) const WORK: &str = "rv-r06";
pub(super) const LIVING: &str = "rv-r07";
pub(super) const ATTIC: &str = "rv-attic";

const FLOOR: f64 = 2.18;
const CEILING: f64 = 5.08;
const WALL: [f64; 2] = [FLOOR, CEILING];
const DOOR: [f64; 2] = [FLOOR, 4.38];
const LOW: [f64; 2] = [3.06, 4.57];
const HIGH: [f64; 2] = [3.25, 4.57];
const ENTRY: [f64; 2] = [FLOOR, 4.54];
pub(super) const SLOPE: f64 = 2.15 / 5.08;
const RIDGE: f64 = 7.20;
const KNEE: f64 = RIDGE - 4.25 * SLOPE;
const VOID_HEIGHT: f64 = (RIDGE + KNEE) / 2.0 - 5.095;

const fn room(id: &'static str, width: f64, depth: f64) -> Zone {
    zone(id, width * depth, width * depth * 2.9)
}

pub const ZONES: &[Zone] = &[
    room(KITCHEN, 5.39, 3.20),
    room(LAUNDRY, 2.69, 3.20),
    room(BEDROOM, 3.41, 3.83),
    room(PASSAGE, 1.24, 3.83),
    room(BATH, 3.31, 1.87),
    room(WORK, 3.31, 1.84),
    room(LIVING, 8.20, 3.43),
    zone(ATTIC, 93.5, 93.5 * VOID_HEIGHT),
];

const KITCHEN_PLAN: [f64; 4] = [-4.10, 2.15, 1.29, 5.35];
const LAUNDRY_PLAN: [f64; 4] = [1.41, 2.15, 4.10, 5.35];
const BEDROOM_PLAN: [f64; 4] = [-4.10, -1.80, -0.69, 2.03];
const PASSAGE_PLAN: [f64; 4] = [-0.57, -1.80, 0.67, 2.03];
const BATH_PLAN: [f64; 4] = [0.79, 0.16, 4.10, 2.03];
const WORK_PLAN: [f64; 4] = [0.79, -1.80, 4.10, 0.04];
const LIVING_PLAN: [f64; 4] = [-4.10, -5.35, 4.10, -1.92];

pub(super) fn footprint(id: &str) -> &'static [[f64; 4]] {
    match id {
        KITCHEN => &[KITCHEN_PLAN],
        LAUNDRY => &[LAUNDRY_PLAN],
        BEDROOM => &[BEDROOM_PLAN],
        PASSAGE => &[PASSAGE_PLAN],
        BATH => &[BATH_PLAN],
        WORK => &[WORK_PLAN],
        LIVING => &[LIVING_PLAN],
        _ => &[],
    }
}

const fn entry(
    id: &'static str,
    room: &'static str,
    normal: Normal,
    at: f64,
    span: [f64; 2],
) -> Opening {
    let clear = (span[1] - span[0] - 0.09 - 0.04) * (2.36 - 0.045);
    assembly(
        id,
        room,
        OUTSIDE,
        Hinge,
        plane(normal, at, span, ENTRY),
        0.0,
        [0.0, 0.0, clear],
    )
}

// Equal sashes on two tracks. The meeting stiles coincide in projection.
// Full travel stacks the glass, leaving the low-coordinate half unobstructed.
const fn window(
    id: &'static str,
    room: &'static str,
    normal: Normal,
    at: f64,
    span: [f64; 2],
    rise: [f64; 2],
) -> Opening {
    let width = span[1] - span[0] - 0.10;
    let height = rise[1] - rise[0] - 0.10;
    let sash = (width + 0.045) / 2.0;
    let glass = (sash - 0.09) * (height - 0.09);
    let free = (width - sash) * height;
    assembly(
        id,
        room,
        OUTSIDE,
        Slider,
        plane(normal, at, span, rise),
        2.0 * glass,
        [0.0, glass, free],
    )
}

pub(super) fn free_span(o: Opening) -> Option<[f64; 2]> {
    let axis = usize::from(matches!(o.plane.normal, East | West));
    let (a, b) = (o.plane.min[axis], o.plane.max[axis]);
    match o.kind {
        Hinge => Some([a + 0.045 + 0.040, b - 0.045]),
        Slider => Some([a + 0.05, (a + b - 0.045) / 2.0]),
        _ => None,
    }
}

/// Receivers at the survey depth, with reveals measured to the gross hole.
/// With both sashes stacked, the fixed pane also represents the overlap.
pub(super) fn receivers(opening: Opening) -> (Plane, Option<[Plane; 2]>) {
    let gross = opening.plane;
    let u = usize::from(matches!(gross.normal, East | West));
    let region = |[left, right]: [f64; 2], bottom: f64, head: f64| {
        let mut part = gross;
        part.min[u] = left;
        part.max[u] = right;
        part.min[2] += bottom;
        part.max[2] -= head;
        part
    };
    let clear = free_span(opening).expect("surveyed exterior aperture");
    if opening.kind == Hinge {
        return (region(clear, 0.0, 0.045), None);
    }
    let moving = region([clear[0] + 0.045, clear[1]], 0.095, 0.095);
    let fixed = region([clear[1] + 0.045, gross.max[u] - 0.095], 0.095, 0.095);
    (region(clear, 0.05, 0.05), Some([moving, fixed]))
}

#[rustfmt::skip]
pub const OPENINGS: &[Opening] = &[
    entry("rv-d01", LIVING, South, -5.425, [-0.57, 0.67]),
    entry("rv-d02", KITCHEN, North, 5.425, [-0.47, 0.53]),
    passage("rv-d03", KITCHEN, PASSAGE, Open,  plane(South, 2.09, [-0.57, 0.67], DOOR)),
    passage("rv-d04", KITCHEN, LAUNDRY, Open,  plane(East,  1.35, [2.74, 3.74], DOOR)),
    passage("rv-d05", PASSAGE, BEDROOM, Pocket, plane(West, -0.63, [-1.41, -0.45], DOOR)),
    passage("rv-d06", PASSAGE, BATH,   Pocket, plane(East,  0.73, [0.27, 1.15], DOOR)),
    passage("rv-d07", PASSAGE, WORK,   Open,  plane(East,  0.73, [-1.05, -0.03], DOOR)),
    passage("rv-d08", PASSAGE, LIVING, Open,  plane(South, -1.86, [-0.57, 0.67], DOOR)),
    window("rv-w01", LIVING, South, -5.425, [-3.37, -1.25], LOW),
    window("rv-w02", LIVING, South, -5.425, [1.39, 3.42],   LOW),
    window("rv-w03", LAUNDRY, East,  4.175, [3.01, 4.64],   HIGH),
    window("rv-w04", BATH,   East,  4.175, [0.52, 1.60],   [3.79, 4.57]),
    window("rv-w05", WORK,   East,  4.175, [-1.53, -0.24], LOW),
    window("rv-w06", LIVING, East,  4.175, [-4.56, -2.64], LOW),
    window("rv-w07", KITCHEN, North, 5.425, [-2.87, -0.95], HIGH),
    window("rv-w08", LAUNDRY, North, 5.425, [1.93, 3.47],   HIGH),
    window("rv-w09", KITCHEN, West, -4.175, [2.94, 4.54],   HIGH),
    window("rv-w10", BEDROOM, West, -4.175, [-0.77, 1.13],  LOW),
    window("rv-w11", LIVING, West, -4.175, [-4.56, -2.64], LOW),
];

const fn exterior(id: &'static str, index: usize, span: [f64; 2]) -> Face {
    let opening = OPENINGS[index];
    let normal = opening.plane.normal;
    let at = match normal {
        East => 4.25,
        West => -4.25,
        North => 5.5,
        South => -5.5,
        _ => panic!("wall"),
    };
    face(
        id,
        opening.room,
        OUTSIDE,
        0.15,
        plane(normal, at, span, WALL),
        opening.plane.area(),
    )
}

const fn partition(id: &'static str, index: usize, span: [f64; 2]) -> Face {
    let o = OPENINGS[index];
    let [depth, ..] = o.plane.axes();
    face(
        id,
        o.room,
        o.other,
        0.12,
        plane(o.plane.normal, o.plane.min[depth], span, WALL),
        o.plane.area(),
    )
}

const fn slab(id: &'static str, room: &'static str, normal: Normal, rect: [f64; 4]) -> Face {
    let (z, d, other) = match normal {
        Down => (2.148, 0.032, OUTSIDE),
        Up => (CEILING, 0.015, ATTIC),
        _ => panic!("floor or ceiling"),
    };
    let [x, y, u, v] = rect;
    face(id, room, other, d, plane(normal, z, [x, u], [y, v]), 0.0)
}

// Roof areas use developed widths, excluding the open decks and overhangs.
// Up is the reporting direction. Solar incidence uses each true slope.
const fn roof(id: &'static str, side: f64) -> Face {
    let length = 4.25 * 1.08587394905876; // sqrt(1 + SLOPE²)
    let span = if side < 0.0 {
        [-length, 0.0]
    } else {
        [0.0, length]
    };
    face(
        id,
        ATTIC,
        OUTSIDE,
        0.0006,
        plane(Up, RIDGE, span, [-5.5, 5.5]),
        0.0,
    )
}

#[rustfmt::skip]
pub const FACES: &[Face] = &[
    slab("kitchen-floor", KITCHEN, Down, KITCHEN_PLAN),
    slab("laundry-floor", LAUNDRY, Down, LAUNDRY_PLAN),
    slab("bedroom-floor", BEDROOM, Down, BEDROOM_PLAN),
    slab("passage-floor", PASSAGE, Down, PASSAGE_PLAN),
    slab("bath-floor", BATH, Down, BATH_PLAN),
    slab("work-floor", WORK, Down, WORK_PLAN),
    slab("living-floor", LIVING, Down, LIVING_PLAN),
    slab("kitchen-ceiling", KITCHEN, Up, KITCHEN_PLAN),
    slab("laundry-ceiling", LAUNDRY, Up, LAUNDRY_PLAN),
    slab("bedroom-ceiling", BEDROOM, Up, BEDROOM_PLAN),
    slab("passage-ceiling", PASSAGE, Up, PASSAGE_PLAN),
    slab("bath-ceiling", BATH, Up, BATH_PLAN),
    slab("work-ceiling", WORK, Up, WORK_PLAN),
    slab("living-ceiling", LIVING, Up, LIVING_PLAN),
    partition("kitchen-passage", 2, [-0.57, 0.67]),
    partition("kitchen-laundry", 3, [2.15, 5.35]),
    partition("passage-bedroom", 4, [-1.80, 2.03]),
    partition("passage-bath", 5, [0.16, 2.03]),
    partition("passage-work", 6, [-1.80, 0.04]),
    partition("passage-living", 7, [-0.57, 0.67]),
    face("kitchen-bedroom", KITCHEN, BEDROOM, 0.12, plane(South, 2.09, [-4.10, -0.69], WALL), 0.0),
    face("kitchen-bath", KITCHEN, BATH, 0.12, plane(South, 2.09, [0.79, 1.29], WALL), 0.0),
    face("laundry-bath", LAUNDRY, BATH, 0.12, plane(South, 2.09, [1.41, 4.10], WALL), 0.0),
    face("bath-work", BATH, WORK, 0.12, plane(South, 0.10, [0.79, 4.10], WALL), 0.0),
    face("bedroom-living", BEDROOM, LIVING, 0.12, plane(South, -1.86, [-4.10, -0.69], WALL), 0.0),
    face("work-living", WORK, LIVING, 0.12, plane(South, -1.86, [0.79, 4.10], WALL), 0.0),
    exterior("living-entry", 0, [-0.90, 1.00]),
    exterior("kitchen-exit", 1, [-0.70, 1.29]),
    exterior("living-veranda-west", 8, [-4.10, -0.90]),
    exterior("living-veranda-east", 9, [1.00, 4.10]),
    exterior("laundry-east", 10, [2.15, 5.35]),
    exterior("bath-east", 11, [0.16, 2.03]),
    exterior("work-east", 12, [-1.80, 0.04]),
    exterior("living-east", 13, [-5.35, -1.92]),
    exterior("kitchen-north", 14, [-4.10, -0.70]),
    exterior("laundry-north", 15, [1.41, 4.10]),
    exterior("kitchen-west", 16, [2.15, 5.35]),
    exterior("bedroom-west", 17, [-1.80, 2.03]),
    exterior("living-west", 18, [-5.35, -1.92]),
    roof("roof-west", -1.0),
    roof("roof-east", 1.0),
    face("gable-north", ATTIC, OUTSIDE, 0.020, plane(North, 5.5, [-4.25, 4.25], [5.095, 5.095 + VOID_HEIGHT]), 0.0),
    face("gable-south", ATTIC, OUTSIDE, 0.020, plane(South, -5.5, [-4.25, 4.25], [5.095, 5.095 + VOID_HEIGHT]), 0.0),
    face("attic-west", ATTIC, OUTSIDE, 0.020, plane(West, -4.25, [-5.5, 5.5], [5.095, KNEE]), 0.0),
    face("attic-east", ATTIC, OUTSIDE, 0.020, plane(East, 4.25, [-5.5, 5.5], [5.095, KNEE]), 0.0),
];

const fn post(x: f64, y: f64) -> Shade {
    shade([x - 0.07, y - 0.07, FLOOR], [x + 0.07, y + 0.07, 5.08])
}

// From beneath the roof the sky boundary follows the fascia and the
// bottom of the gable infill. Model the shadow volume between those
// edges. Both sloping roof receivers see unimpeded direct radiation.
#[rustfmt::skip]
pub const SHADES: &[Shade] = &[
    shade([-5.056, -8.065, 4.838], [-5.01, 7.365, 5.10]),
    shade([5.01, -8.065, 4.838], [5.056, 7.365, 5.10]),
    shade([-5.05, -7.58, 5.02], [5.05, 6.88, 7.20]),
    // The rake and lowest rafters reach beyond each gable.
    shade([-5.08, -8.10, 5.04], [-4.25, -7.58, 5.35]),
    shade([4.25, -8.10, 5.04], [5.08, -7.58, 5.35]),
    shade([-5.08, 6.88, 5.04], [-4.25, 7.4, 5.35]),
    shade([4.25, 6.88, 5.04], [5.08, 7.4, 5.35]),
    // Handrails. Add spindles below these caps for the affected receivers.
    shade([-4.11, -7.5475, 3.16], [-0.79, -7.4525, 3.24]),
    shade([0.89, -7.5475, 3.16], [4.11, -7.4525, 3.24]),
    shade([-4.11, 6.7525, 3.16], [-0.79, 6.8475, 3.24]),
    shade([0.89, 6.7525, 3.16], [4.11, 6.8475, 3.24]),
    shade([-4.1575, -7.50, 3.16], [-4.0625, -5.50, 3.24]),
    shade([4.0625, -7.50, 3.16], [4.1575, -5.50, 3.24]),
    shade([-4.1575, 5.50, 3.16], [-4.0625, 6.80, 3.24]),
    shade([4.0625, 5.50, 3.16], [4.1575, 6.80, 3.24]),
    post(-4.11, -7.5), post(-0.79, -7.5), post(0.89, -7.5), post(4.11, -7.5),
    post(-4.11, 6.8), post(-0.79, 6.8), post(0.89, 6.8), post(4.11, 6.8),
];

pub(super) const SURVEY: Survey = Survey {
    zones: ZONES,
    occupied: 7,
    openings: OPENINGS,
    faces: FACES,
    shades: SHADES,
};

pub(super) fn validate() -> Result<(), &'static str> {
    let rooms = [
        KITCHEN, LAUNDRY, BEDROOM, PASSAGE, BATH, WORK, LIVING, ATTIC,
    ];
    let openings = [
        "rv-d01", "rv-d02", "rv-d03", "rv-d04", "rv-d05", "rv-d06", "rv-d07", "rv-d08", "rv-w01",
        "rv-w02", "rv-w03", "rv-w04", "rv-w05", "rv-w06", "rv-w07", "rv-w08", "rv-w09", "rv-w10",
        "rv-w11",
    ];
    geometry::check_inventory(
        ZONES,
        FACES,
        OPENINGS,
        &rooms,
        &openings,
        6,
        SURVEY.occupied,
    )?;
    if FACES.len() != 45
        || FACES
            .iter()
            .any(|f| f.other != OUTSIDE && SURVEY.indoor(f.other).is_none())
    {
        return Err("River inventory");
    }
    for opening in OPENINGS {
        if FACES.iter().filter(|f| f.cutout(opening).is_some()).count() != 1 {
            return Err("missing opening host");
        }
    }
    geometry::check_shades(SHADES)
}

// Work in local façade coordinates. Include only the projections in front
// of this receiver. This keeps strips on the long elevations inexpensive.
pub(super) fn obstructions(plane: Plane) -> Vec<Shade> {
    let (depth, sign, width, along) = match plane.normal {
        North => (1, 1.0, 8.5, 0),
        South => (1, -1.0, 8.5, 0),
        East => (0, 1.0, 11.0, 1),
        West => (0, -1.0, 11.0, 1),
        _ => return Vec::new(),
    };
    let mut shades: Vec<_> = SHADES
        .iter()
        .copied()
        .filter(|s| {
            s.max[2] > plane.min[2]
                && if sign > 0.0 {
                    s.max[depth] > plane.min[depth]
                } else {
                    s.min[depth] < plane.min[depth]
                }
        })
        .collect();
    let facade = if depth == 0 { 4.25 } else { 5.5 };
    let mut trim = |lo: f64, hi: f64, z0: f64, z1: f64, projection: f64| {
        if z1 <= plane.min[2] {
            return;
        }
        let mut block = shade([0.0, 0.0, z0], [0.0, 0.0, z1]);
        block.min[along] = lo;
        block.max[along] = hi;
        block.min[depth] = sign * facade + (sign * projection).min(0.0);
        block.max[depth] = sign * facade + (sign * projection).max(0.0);
        shades.push(block);
    };
    let end = width / 2.0;
    trim(-end, -end + 0.088, FLOOR, CEILING, 0.024);
    trim(end - 0.088, end, FLOOR, CEILING, 0.024);
    trim(-end, end, 4.968, 5.075, 0.023);
    trim(-end, end, 2.185, 2.286, 0.018);
    for o in OPENINGS
        .iter()
        .filter(|o| o.other == OUTSIDE && o.plane.normal == plane.normal)
    {
        let a = o.plane.min[along];
        let b = o.plane.max[along];
        let sill = o.plane.min[2];
        let head = o.plane.max[2];
        trim(a - 0.052, a + 0.044, sill, head, 0.032);
        trim(b - 0.044, b + 0.052, sill, head, 0.032);
        trim(a - 0.078, b + 0.078, head, head + 0.068, 0.052);
        trim(a - 0.085, b + 0.085, head + 0.068, head + 0.083, 0.067);
        if sill > FLOOR {
            trim(a - 0.065, b + 0.065, sill - 0.056, sill, 0.092);
        }
    }
    if depth == 1 {
        let y = if sign > 0.0 { 6.80 } else { -7.50 };
        // Stepped approximation to the short diagonal knee braces.
        for x in [-4.11, -0.79, 0.89, 4.11] {
            for dx in [-1.0, 1.0] {
                if f64::abs(x + dx * 0.6) > 4.2 {
                    continue;
                }
                for i in 0..3 {
                    let u = x + dx * (0.10 + 0.20 * f64::from(i));
                    let z = 4.51 + 0.19 * f64::from(i);
                    shades.push(shade(
                        [u - 0.10, y - 0.042, z],
                        [u + 0.10, y + 0.042, z + 0.19],
                    ));
                }
            }
        }
        if plane.min[2] < 3.24 {
            for (x0, x1) in [(-4.11, -0.79), (0.89, 4.11)] {
                guard(&mut shades, [x0, y], [x1, y]);
            }
            for x in [-4.11, 4.11] {
                guard(&mut shades, [x, y], [x, sign * 5.5]);
            }
        }
    }
    shades
}

fn guard(shades: &mut Vec<Shade>, a: [f64; 2], b: [f64; 2]) {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let count = (dx.hypot(dy) / 0.125).ceil() as i32;
    shades.push(shade(
        [a[0].min(b[0]) - 0.035, a[1].min(b[1]) - 0.035, 2.27],
        [a[0].max(b[0]) + 0.035, a[1].max(b[1]) + 0.035, 2.34],
    ));
    for i in 1..count {
        let t = f64::from(i) / f64::from(count);
        let x = a[0] + t * dx;
        let y = a[1] + t * dy;
        shades.push(shade(
            [x - 0.0175, y - 0.0175, 2.325],
            [x + 0.0175, y + 0.0175, 3.175],
        ));
    }
}
