//! Physical house schedules in metres. Coordinates are east, north, up.
//! Each shared assembly occurs once. Normals point away from `room`.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Normal {
    North,
    South,
    East,
    West,
    Up,
    Down,
}

#[derive(Clone, Copy, Debug)]
pub struct Zone {
    pub id: &'static str,
    pub volume_m3: f64,
    pub floor_m2: f64,
}

/// Gross planar bounds used for incident radiation.
#[derive(Clone, Copy, Debug)]
pub struct Plane {
    pub normal: Normal,
    pub min: [f64; 3],
    pub max: [f64; 3],
}

#[derive(Clone, Copy, Debug)]
pub struct Face {
    pub id: &'static str,
    pub room: &'static str,
    pub other: &'static str,
    /// Net opaque area after deducting apertures and junctions.
    pub area_m2: f64,
    pub thickness_m: f64,
    pub plane: Plane,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Fixed,
    Slider,
    Hinge,
    Open,
    Pocket,
}

/// Mutually exclusive projected areas. Frames include the opaque entrance leaf.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Areas {
    pub glass_m2: f64,
    pub overlap_m2: f64,
    pub frame_m2: f64,
    pub free_m2: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Opening {
    pub id: &'static str,
    pub room: &'static str,
    pub other: &'static str,
    pub kind: Kind,
    pub plane: Plane,
    pub closed: Areas,
    pub open: Areas,
}

#[derive(Clone, Copy, Debug)]
pub struct Shade {
    pub min: [f64; 3],
    pub max: [f64; 3],
}

pub(super) const HALL: &str = "cy-r01";
pub(super) const KITCHEN: &str = "cy-r02";
pub(super) const LIVING: &str = "cy-r03";
pub(super) const WC: &str = "cy-r04";
pub(super) const UTILITY: &str = "cy-r05";
pub(super) const STAIR: &str = "cy-r06";
pub(super) const BEDROOM: &str = "cy-r07";
pub(super) const SHOWER: &str = "cy-r08";
pub(super) const LANDING: &str = "cy-r09";
const TERRACE: &str = "cy-r10";
const BALCONY: &str = "cy-r11";
pub(super) const OUTSIDE: &str = "outside";
pub(super) const GROUND: &str = "ground";

pub(super) const fn zone(id: &'static str, floor_m2: f64, volume_m3: f64) -> Zone {
    Zone {
        id,
        floor_m2,
        volume_m3,
    }
}

// Clear footprints and air volumes include deep reveals. The stair extends
// through the slab and excludes the solid flights, turn, newel and cupboard.
pub const ZONES: &[Zone] = &[
    zone(HALL, 9.4832, 25.470271),
    zone(KITCHEN, 13.9775, 38.904823),
    zone(LIVING, 23.64912, 66.305577),
    zone(WC, 3.36545, 9.013213),
    zone(UTILITY, 3.67425, 9.934586),
    zone(STAIR, 6.4539, 28.955752),
    zone(BEDROOM, 10.64, 31.890538),
    zone(SHOWER, 5.453, 15.548903),
    zone(LANDING, 8.5504525, 23.206046),
];

use Kind::{Fixed, Hinge, Open, Pocket, Slider};
use Normal::{Down, East, North, South, Up, West};

// Span is east–west on N/S and horizontal planes, north–south on E/W.
// Rise is vertical on walls and north–south on horizontal planes.
pub(super) const fn plane(normal: Normal, at: f64, span: [f64; 2], rise: [f64; 2]) -> Plane {
    let [a, b] = span;
    let [c, d] = rise;
    let (min, max) = match normal {
        North | South => ([a, at, c], [b, at, d]),
        East | West => ([at, a, c], [at, b, d]),
        Up | Down => ([a, c, at], [b, d, at]),
    };
    Plane { normal, min, max }
}

impl Plane {
    pub(super) const fn area(self) -> f64 {
        let [x, y, z] = self.min;
        let [x1, y1, z1] = self.max;
        match self.normal {
            North | South => (x1 - x) * (z1 - z),
            East | West => (y1 - y) * (z1 - z),
            Up | Down => (x1 - x) * (y1 - y),
        }
    }
}

pub(super) const fn passage(
    id: &'static str,
    room: &'static str,
    other: &'static str,
    kind: Kind,
    plane: Plane,
) -> Opening {
    let clear = Areas {
        glass_m2: 0.0,
        overlap_m2: 0.0,
        frame_m2: 0.0,
        free_m2: plane.area(),
    };
    Opening {
        id,
        room,
        other,
        kind,
        plane,
        closed: clear,
        open: clear,
    }
}

pub(super) const fn assembly(
    id: &'static str,
    room: &'static str,
    other: &'static str,
    kind: Kind,
    plane: Plane,
    glass_m2: f64,
    open_areas: [f64; 3],
) -> Opening {
    let closed = Areas {
        glass_m2,
        overlap_m2: 0.0,
        frame_m2: plane.area() - glass_m2,
        free_m2: 0.0,
    };
    let [single, overlap, free] = open_areas;
    let open = match kind {
        Fixed => closed,
        _ => Areas {
            glass_m2: single,
            overlap_m2: overlap,
            frame_m2: plane.area() - single - overlap - free,
            free_m2: free,
        },
    };
    Opening {
        id,
        room,
        other,
        kind,
        plane,
        closed,
        open,
    }
}

pub(super) const fn face(
    id: &'static str,
    room: &'static str,
    other: &'static str,
    thickness_m: f64,
    plane: Plane,
    excluded_m2: f64,
) -> Face {
    Face {
        id,
        room,
        other,
        thickness_m,
        plane,
        area_m2: plane.area() - excluded_m2,
    }
}

const LOWER: [f64; 2] = [0.46, 3.15];
const UPPER: [f64; 2] = [3.59, 6.313];
const SOFFIT: [f64; 2] = [0.46, 3.09];
const WC_RETURN: f64 = 0.12 * 0.99;
const CHIMNEY: f64 = 0.453 * 0.9075;

// Keep survey rows together so dimensions and assignments can be checked across columns.
#[rustfmt::skip]
mod survey {
    use super::*;

    // Internal passages are open in both poses. The two stair IDs identify
    // routes. The upper gallery is also open along both guards.
    //                             ID        room      other     kind    plane
    const A01: Opening = passage("cy-a01", LIVING,   STAIR,    Open,   plane(North, 0.86, [-1.89, -0.93], [0.46, 3.15]));
    const A02: Opening = passage("cy-a02", STAIR,    LANDING,  Open,   plane(South, 0.86, [-0.83, 0.13], [3.59, 6.313]));
    const D02: Opening = passage("cy-d02", HALL,     LIVING,   Open,   plane(West, 1.54, [-0.4, 0.7], [0.46, 2.77]));
    const D03: Opening = passage("cy-d03", HALL,     KITCHEN,  Open,   plane(North, 0.82, [2.55, 3.65], [0.46, 2.77]));
    const D04: Opening = passage("cy-d04", LIVING,   UTILITY,  Open,   plane(North, 0.92, [0.38, 1.28], [0.46, 2.67]));
    const D05: Opening = passage("cy-d05", HALL,     WC,       Pocket, plane(West, 3.91, [-2.42, -1.6], [0.46, 2.62]));
    const D06: Opening = passage("cy-d06", LANDING,  BEDROOM,  Pocket, plane(West, -1.95, [-0.2, 0.7], [3.59, 5.75]));
    const D07: Opening = passage("cy-d07", BEDROOM,  SHOWER,   Pocket, plane(North, 2.56, [-3.49, -2.65], [3.59, 5.75]));

    // Glazing areas exclude opaque stiles. Fixed assemblies retain the closed pose.
    //                              ID        room      other     kind    plane                                           single m²  open [single, stacked, free] m²
    const D01: Opening = assembly("cy-d01", HALL,     OUTSIDE,  Hinge,  plane(South, -2.65, [4.62, 5.64], [0.466, 3.02]),       0.0, [0.0, 0.0, 2.355519]);
    const D08: Opening = assembly("cy-d08", LIVING,   OUTSIDE,  Slider, plane(South, -0.717, [-5.86, 1.4], [0.46, 3.15]), 17.379119, [5.908727, 5.551452, 5.931116]);
    const D09: Opening = assembly("cy-d09", BEDROOM,  BALCONY,  Slider, plane(South, -0.385, [-5.81, -2.01], [3.59, 6.313]),   9.12708, [3.097378, 2.922007, 3.101669]);
    const D10: Opening = assembly("cy-d10", LANDING,  TERRACE,  Slider, plane(East, 1.872, [0.62, 3.05], [3.59, 6.22]),  5.571126, [0.072094, 2.66002, 2.831706]);
    const W01: Opening = assembly("cy-w01", LANDING,  BALCONY,  Fixed,  plane(South, -0.385, [-1.89, 1.46], [3.59, 6.313]),  7.944007, [0.0; 3]);
    const W02: Opening = assembly("cy-w02", HALL,     OUTSIDE,  Fixed,  plane(East, 6.032, [-2.055, 0.76], [0.46, 3.15]),  6.708711, [0.0; 3]);
    const W03: Opening = assembly("cy-w03", KITCHEN,  OUTSIDE,  Slider, plane(North, 4.536, [1.8, 5.43], [1.49, 2.73]),  3.731127, [1.3008, 1.182644, 1.257256]);
    const W04: Opening = assembly("cy-w04", KITCHEN,  OUTSIDE,  Slider, plane(East, 6.032, [0.88, 3.435], [0.46, 3.15]),  5.638187, [4.179968, 0.698232, 0.767517]);
    const W05: Opening = assembly("cy-w05", LIVING,   OUTSIDE,  Slider, plane(West, -6.292, [0.63, 3.44], [1.27, 2.52]),  2.868468, [1.013773, 0.894528, 0.95282]);
    const W06: Opening = assembly("cy-w06", LIVING,   OUTSIDE,  Slider, plane(North, 4.536, [-5.33, -2.01], [1.25, 2.73]),  4.146768, [1.451986, 1.307671, 1.378004]);
    const W07: Opening = assembly("cy-w07", STAIR,    OUTSIDE,  Fixed,  plane(North, 4.536, [-1.89, 0.13], [2.19, 2.73]),   0.72864, [0.0; 3]);
    const W08: Opening = assembly("cy-w08", UTILITY,  OUTSIDE,  Fixed,  plane(North, 4.39, [0.65, 1.32], [2.27, 2.73]),    0.1738, [0.0; 3]);
    const W09: Opening = assembly("cy-w09", BEDROOM,  OUTSIDE,  Slider, plane(West, -6.262, [0.37, 2.5], [4.55, 6.02]),  2.592522, [0.053874, 1.229904, 1.320414]);
    const W10: Opening = assembly("cy-w10", SHOWER,   OUTSIDE,  Fixed,  plane(West, -6.262, [2.62, 3.38], [5.52, 6.02]),   0.22784, [0.0; 3]);
    const W11: Opening = assembly("cy-w11", SHOWER,   OUTSIDE,  Slider, plane(North, 4.455, [-5.25, -2.01], [5.52, 6.04]),  1.110928, [0.38948, 0.349804, 0.410856]);
    const W12: Opening = assembly("cy-w12", BEDROOM,  OUTSIDE,  Fixed,  plane(Up, 7.0455, [-5.41, -2.41], [0.45, 1.25]),    2.3072, [0.0; 3]);
    const W13: Opening = assembly("cy-w13", STAIR,    OUTSIDE,  Slider, plane(North, 4.455, [-1.89, 0.25], [4.62, 6.04]),  2.506512, [0.051824, 1.189424, 1.278984]);

    pub const OPENINGS: &[Opening] = &[
        A01, A02, D01, D02, D03, D04, D05, D06, D07, D08, D09, D10,
        W01, W02, W03, W04, W05, W06, W07, W08, W09, W10, W11, W12, W13,
    ];

    pub const FACES: &[Face] = &[
        //   ID                    room      other     depth   plane                                            excluded m²

        // The ground floor follows the six clear footprints.
        face("hall-floor",         HALL,     GROUND,   0.22,  plane(Down, 0.24, [1.68, 5.94], [-2.51, 0.76]),  2.29 * 1.93 + 0.06 * 0.455),
        face("kitchen-floor",      KITCHEN,  GROUND,   0.22,  plane(Down, 0.24, [1.68, 5.94], [0.88, 4.175]),  0.08 * 0.74),
        face("living-floor",       LIVING,   GROUND,   0.22,  plane(Down, 0.24, [-5.86, 1.4], [-0.6395, 4.175]), 3.41 * 3.315),
        face("wc-floor",           WC,       GROUND,   0.22,  plane(Down, 0.24, [1.925, 3.85], [-2.51, -0.7]), WC_RETURN),
        face("utility-floor",      UTILITY,  GROUND,   0.22,  plane(Down, 0.24, [0.25, 1.4], [0.98, 4.175]),   0.0),
        face("stair-floor",        STAIR,    GROUND,   0.22,  plane(Down, 0.24, [-1.89, 0.13], [0.86, 4.055]), 0.0),

        // Shared slab patches use the overlap of the two clear plans.
        face("living-bedroom",     LIVING,   BEDROOM,  0.44,  plane(Up, 3.15, [-5.81, -2.01], [-0.3, 2.5]),    0.0),
        face("living-shower",      LIVING,   SHOWER,   0.44,  plane(Up, 3.15, [-5.81, -2.01], [2.62, 4.055]),  0.0),
        face("living-landing",     LIVING,   LANDING,  0.44,  plane(Up, 3.15, [-1.89, 1.4], [-0.3, 0.86]),     0.0),
        face("utility-landing",    UTILITY,  LANDING,  0.44,  plane(Up, 3.15, [0.25, 1.4], [0.98, 4.055]),     0.393 * 0.9075),
        face("hall-landing",       HALL,     LANDING,  0.44,  plane(Up, 3.15, [1.68, 1.8], [0.62, 0.76]),      0.0),
        face("kitchen-landing",    KITCHEN,  LANDING,  0.44,  plane(Up, 3.15, [1.68, 1.8], [0.88, 3.05]),      0.0),

        // Exposed portions of the intermediate deck. Wall bearings are omitted.
        face("living-balcony",     LIVING,   BALCONY,  0.44,  plane(Up, 3.59, [-5.81, 1.4], [-0.6395, -0.47]), 0.0),
        face("hall-terrace",       HALL,     TERRACE,  0.44,  plane(Up, 3.59, [1.8, 5.94], [-0.58, 0.76]),     0.0),
        face("entry-terrace",      HALL,     TERRACE,  0.44,  plane(Up, 3.59, [3.97, 5.94], [-2.51, -0.58]),   0.06 * 0.455),
        face("wc-terrace",         WC,       TERRACE,  0.44,  plane(Up, 3.59, [1.925, 3.85], [-2.51, -0.7]),   WC_RETURN + 0.168),
        face("kitchen-terrace",    KITCHEN,  TERRACE,  0.44,  plane(Up, 3.59, [1.8, 5.94], [0.88, 4.175]),     0.08 * 0.74 + 0.013 * 1.0275),
        face("stair-roof",         STAIR,    OUTSIDE,  0.459, plane(Up, 6.772, [-1.89, 0.13], [0.86, 4.055]),  0.0),
        face("bedroom-roof",       BEDROOM,  OUTSIDE,  0.459, plane(Up, 6.772, [-5.81, -2.01], [-0.3, 2.5]),   W12.plane.area()),
        face("shower-roof",        SHOWER,   OUTSIDE,  0.459, plane(Up, 6.772, [-5.81, -2.01], [2.62, 4.055]), 0.0),
        face("landing-roof",       LANDING,  OUTSIDE,  0.459, plane(Up, 6.772, [-1.89, 1.46], [-0.3, 4.055]),  2.02 * 3.195 + CHIMNEY),

        // Ground and upper partitions. The two sides of the WC meet the same hall.
        face("hall-living",        HALL,     LIVING,   0.28,  plane(West, 1.54, [-0.58, 0.76], LOWER),         D02.plane.area()),
        face("hall-kitchen",       HALL,     KITCHEN,  0.12,  plane(North, 0.82, [1.68, 5.94], LOWER),         D03.plane.area()),
        face("hall-wc",            HALL,     WC,       0.12,  plane(South, -0.64, [1.925, 3.85], LOWER),       0.0),
        face("entry-wc",           HALL,     WC,       0.12,  plane(West, 3.91, [-2.51, -0.7], LOWER),         D05.plane.area() + 0.345 * 0.06),
        face("kitchen-utility",    KITCHEN,  UTILITY,  0.28,  plane(West, 1.54, [0.98, 4.175], LOWER),         0.0),
        face("living-stair",       LIVING,   STAIR,    0.12,  plane(East, -1.95, [0.86, 4.055], LOWER),        0.0),
        face("living-cupboard",    LIVING,   STAIR,    0.12,  plane(North, 0.86, [-0.93, 0.13], LOWER),        0.0),
        face("living-utility",     LIVING,   UTILITY,  0.12,  plane(North, 0.92, [0.25, 1.4], LOWER),          D04.plane.area()),
        face("stair-utility",      STAIR,    UTILITY,  0.12,  plane(East, 0.19, [0.98, 4.055], LOWER),         0.0),
        face("landing-bedroom",    LANDING,  BEDROOM,  0.12,  plane(West, -1.95, [-0.3, 0.86], UPPER),         D06.plane.area()),
        face("stair-bedroom",      STAIR,    BEDROOM,  0.12,  plane(West, -1.95, [0.86, 2.5], UPPER),          0.0),
        face("stair-shower",       STAIR,    SHOWER,   0.12,  plane(West, -1.95, [2.62, 4.055], UPPER),        0.0),
        face("bedroom-shower",     BEDROOM,  SHOWER,   0.12,  plane(North, 2.56, [-5.81, -2.01], UPPER),       D07.plane.area()),

        // Exterior walls. Fully glazed fronts are represented solely by openings.
        face("hall-south",         HALL,     OUTSIDE,  0.26,  plane(South, -2.8975, [3.97, 5.88], SOFFIT),       D01.plane.area()),
        face("hall-east",          HALL,     OUTSIDE,  0.34,  plane(East, 6.22, [-2.51, -2.055], LOWER),       0.345 * 0.06),
        face("kitchen-north",      KITCHEN,  OUTSIDE,  0.29,  plane(North, 4.465, [1.68, 5.86], LOWER),        W03.plane.area()),
        face("kitchen-east",       KITCHEN,  OUTSIDE,  0.36,  plane(East, 6.22, [3.435, 4.175], LOWER),        0.0),
        face("living-north",       LIVING,   OUTSIDE,  0.29,  plane(North, 4.465, [-5.86, -2.01], LOWER),      W06.plane.area()),
        face("living-west",        LIVING,   OUTSIDE,  0.36,  plane(West, -6.22, [-0.6395, 4.175], LOWER),     W05.plane.area()),
        face("wc-south",           WC,       OUTSIDE,  0.26,  plane(South, -2.8975, [1.925, 3.85], SOFFIT),      0.0),
        face("wc-west",            WC,       OUTSIDE,  0.33,  plane(West, 1.595, [-2.51, -1.17], LOWER),       0.345 * 0.06),
        face("wc-return",          WC,       OUTSIDE,  0.525, plane(West, 1.4, [-1.17, -0.7], LOWER),          0.0),
        face("utility-north",      UTILITY,  OUTSIDE,  0.29,  plane(North, 4.465, [0.25, 1.4], LOWER),         W08.plane.area()),
        face("stair-lower-north",  STAIR,    OUTSIDE,  0.41,  plane(North, 4.465, [-1.89, 0.13], LOWER),       W07.plane.area()),
        face("stair-upper-north",  STAIR,    OUTSIDE,  0.33,  plane(North, 4.385, [-1.89, 0.25], UPPER),       W13.plane.area()),
        face("bedroom-west",       BEDROOM,  OUTSIDE,  0.38,  plane(West, -6.19, [-0.3, 2.5], UPPER),          W09.plane.area()),
        face("shower-west",        SHOWER,   OUTSIDE,  0.38,  plane(West, -6.19, [2.62, 4.055], UPPER),        W10.plane.area()),
        face("shower-north",       SHOWER,   OUTSIDE,  0.33,  plane(North, 4.385, [-5.81, -2.01], UPPER),      W11.plane.area()),
        face("landing-north",      LANDING,  OUTSIDE,  0.33,  plane(North, 4.385, [0.25, 1.007], UPPER),       0.0),
        face("landing-east",       LANDING,  TERRACE,  0.34,  plane(East, 1.8, [-0.3, 3.1475], UPPER),         D10.plane.area()),
        face("chimney-east",       LANDING,  TERRACE,  0.33,  plane(East, 1.813, [3.1475, 4.055], UPPER),      0.0),
        face("chimney-north",      LANDING,  OUTSIDE,  0.33,  plane(North, 4.385, [1.007, 1.46], UPPER),       0.0),
    ];
}

pub use survey::{FACES, OPENINGS};

pub(super) const fn shade(min: [f64; 3], max: [f64; 3]) -> Shade {
    Shade { min, max }
}

const fn louver(index: u8) -> Shade {
    let x = 2.082 + (index as f64) * 0.273;
    shade([x, 0.892, 6.106], [x + 0.14, 4.328, 6.239])
}

// Two stepped boxes per angled cedar fin, preserving projected width.
const fn cedar(half: u8) -> Shade {
    let x = -5.7674 + ((half / 2) as f64) * 0.178;
    if half.is_multiple_of(2) {
        shade([x, -1.3383, 3.59], [x + 0.125, -1.21, 6.336])
    } else {
        shade([x + 0.0238, -1.21, 3.59], [x + 0.1488, -1.0817, 6.336])
    }
}

#[rustfmt::skip]
pub const SHADES: &[Shade] = &[
    // Soffits, recessed fronts and the east wing.
    shade([-6.45, -1.755, 3.15], [1.84, 4.835, 3.59]),
    shade([1.84, -3.461, 3.15], [6.3, 4.829, 3.59]),
    shade([-6.22, -1.57, 0.46], [-5.86, -0.6395, 3.15]),
    shade([1.4, -1.17, 0.46], [1.68, -0.6395, 3.15]),
    shade([1.595, -2.97, 0.46], [1.925, -1.17, 3.15]),
    shade([1.925, -2.8975, 0.46], [4.25, -1.17, 3.09]),
    shade([4.25, -2.65, 0.46], [5.88, -1.17, 3.09]),
    shade([5.88, -2.965, 0.46], [6.22, -2.055, 3.15]),
    shade([5.86, 3.435, 0.46], [6.22, 4.465, 3.15]),
    shade([1.825, -3.055, 3.09], [6.275, -2.165, 3.15]),
    shade([-5.485, 4.4, 2.79], [0.565, 4.96, 2.93]),
    // Upper envelope, chimney, eaves, curb, parapets and balcony.
    shade([-6.19, -1.475, 3.59], [-5.81, 4.415, 6.313]),
    shade([-5.81, -0.385, 3.59], [1.46, 4.385, 6.313]),
    shade([1.46, -1.405, 3.59], [1.8, 4.425, 6.313]),
    shade([1.007, 3.1475, 3.59], [1.813, 4.2885, 7.366]),
    shade([-6.135, -1.4615, 6.313], [1.775, 4.5315, 6.39]),
    shade([-6.48, -1.715, 6.39], [2.04, 4.855, 6.733]),
    shade([-5.5595, 0.3265, 6.772], [-2.2605, 1.3735, 7.0455]),
    shade([6.0135, -3.386, 3.59], [6.2025, 4.722, 3.925]),
    shade([1.91, -3.386, 3.59], [6.0135, -3.184, 3.925]),
    shade([1.91, -3.184, 3.59], [2.093, -1.51, 3.925]),
    cedar(0), cedar(1), cedar(2), cedar(3), cedar(4), cedar(5), cedar(6),
    cedar(7), cedar(8), cedar(9), cedar(10), cedar(11), cedar(12), cedar(13),
    cedar(14), cedar(15), cedar(16), cedar(17), cedar(18), cedar(19), cedar(20),
    cedar(21), cedar(22), cedar(23), cedar(24), cedar(25), cedar(26), cedar(27),
    cedar(28), cedar(29),
    // Pergola posts, beams and louvers.
    shade([2.1265, 1.1105, 3.59], [2.2395, 1.2235, 6.01]),
    shade([2.1265, 3.9805, 3.59], [2.2395, 4.0935, 6.01]),
    shade([5.6145, 1.1105, 3.59], [5.7275, 1.2235, 6.01]),
    shade([5.6145, 3.9805, 3.59], [5.7275, 4.0935, 6.01]),
    shade([2.03, 1.0935, 5.956], [5.82, 1.2405, 6.11]),
    shade([2.03, 3.9635, 5.956], [5.82, 4.1105, 6.11]),
    louver(0), louver(1), louver(2), louver(3), louver(4), louver(5), louver(6),
    louver(7), louver(8), louver(9), louver(10), louver(11), louver(12), louver(13),
];

impl Plane {
    pub(super) const fn axes(self) -> [usize; 3] {
        match self.normal {
            East | West => [0, 1, 2],
            North | South => [1, 0, 2],
            Up | Down => [2, 0, 1],
        }
    }

    fn valid(self) -> bool {
        let [depth, width, height] = self.axes();
        self.min.into_iter().chain(self.max).all(f64::is_finite)
            && self.min[depth] == self.max[depth]
            && self.min[width] < self.max[width]
            && self.min[height] < self.max[height]
            && self.area().is_finite()
    }

    fn overlap(self, other: Self) -> f64 {
        let [_, width, height] = self.axes();
        let common =
            |i: usize| (self.max[i].min(other.max[i]) - self.min[i].max(other.min[i])).max(0.0);
        common(width) * common(height)
    }
}

impl Face {
    /// A window can project beyond the wall. Subtract its planar area at
    /// the wall depth when calculating the residual opaque surface's sun.
    pub(super) fn cutout(self, opening: &Opening) -> Option<Plane> {
        if self.room != opening.room
            || self.other != opening.other
            || self.plane.normal != opening.plane.normal
        {
            return None;
        }
        let [depth, width, height] = self.plane.axes();
        let mut cut = opening.plane;
        for axis in [width, height] {
            if cut.min[axis] < self.plane.min[axis] || cut.max[axis] > self.plane.max[axis] {
                return None;
            }
        }
        cut.min[depth] = self.plane.min[depth];
        cut.max[depth] = self.plane.max[depth];
        Some(cut)
    }

    fn accepts_cutouts(self, openings: &[Opening]) -> bool {
        let mut hole_m2 = 0.0;
        for opening in openings {
            if self.room != opening.room
                || self.other != opening.other
                || self.plane.normal != opening.plane.normal
                || self.plane.overlap(opening.plane) == 0.0
            {
                continue;
            }
            // Every host has at most one complete cut. Fully glazed fronts
            // have no opaque host and appear solely in the opening schedule.
            if hole_m2 > 0.0 || self.cutout(opening).is_none() {
                return false;
            }
            hole_m2 = opening.plane.area();
        }
        self.area_m2 + hole_m2 <= self.plane.area() + 1e-8
    }

    fn intersects(self, other: Self) -> bool {
        let [depth, ..] = self.plane.axes();
        if depth != other.plane.axes()[0] || self.plane.min[depth] != other.plane.min[depth] {
            return false;
        }
        // Ground and roof bounds include the missing corners of L-shaped
        // rooms. Their net areas are audited against the footprint polygons.
        if self.plane.normal == Down || (self.plane.normal == Up && self.other == OUTSIDE) {
            return self.plane.min == other.plane.min && self.plane.max == other.plane.max;
        }
        self.plane.overlap(other.plane) > 0.0
    }
}

impl Areas {
    fn valid(self, gross_m2: f64) -> bool {
        let parts = [self.glass_m2, self.overlap_m2, self.frame_m2, self.free_m2];
        parts.iter().all(|&a| a >= 0.0) && (parts.iter().sum::<f64>() - gross_m2).abs() <= 1e-8
    }
}

/// Check the fixed inventory and enclosure before allocating thermal state.
/// The detailed checks against the physical plans and asset IDs run offline.
pub fn validate() -> Result<(), &'static str> {
    validate_schedule(ZONES, FACES, OPENINGS)?;
    check_shades(SHADES)
}

pub(super) fn check_shades(shades: &[Shade]) -> Result<(), &'static str> {
    for shade in shades {
        if !(0..3).all(|i| {
            shade.min[i].is_finite() && shade.max[i].is_finite() && shade.max[i] > shade.min[i]
        }) {
            return Err("shade bounds");
        }
    }
    Ok(())
}

const OPENING_IDS: [&str; 25] = [
    "cy-a01", "cy-a02", "cy-d01", "cy-d02", "cy-d03", "cy-d04", "cy-d05", "cy-d06", "cy-d07",
    "cy-d08", "cy-d09", "cy-d10", "cy-w01", "cy-w02", "cy-w03", "cy-w04", "cy-w05", "cy-w06",
    "cy-w07", "cy-w08", "cy-w09", "cy-w10", "cy-w11", "cy-w12", "cy-w13",
];

pub(crate) fn validate_schedule(
    zones: &[Zone],
    faces: &[Face],
    openings: &[Opening],
) -> Result<(), &'static str> {
    if zones.len() != 9 || faces.len() != 53 || openings.len() != OPENING_IDS.len() {
        return Err("Courtyard inventory");
    }
    let expected = [
        HALL, KITCHEN, LIVING, WC, UTILITY, STAIR, BEDROOM, SHOWER, LANDING,
    ];
    check_inventory(
        zones,
        faces,
        openings,
        &expected,
        &OPENING_IDS,
        0,
        zones.len(),
    )
}

pub(super) fn check_inventory(
    zones: &[Zone],
    faces: &[Face],
    openings: &[Opening],
    expected: &[&str],
    opening_ids: &[&str],
    entrance: usize,
    occupied: usize,
) -> Result<(), &'static str> {
    if zones.len() != expected.len() || openings.len() != opening_ids.len() {
        return Err("survey inventory");
    }
    for (z, &id) in zones.iter().zip(expected) {
        if z.id != id
            || !(z.volume_m3 > 0.0
                && z.floor_m2 > 0.0
                && z.volume_m3.is_finite()
                && z.floor_m2.is_finite())
        {
            return Err("room geometry");
        }
    }
    let connected = |a, b| {
        expected.contains(&a)
            && a != b
            && (expected.contains(&b) || matches!(b, OUTSIDE | TERRACE | BALCONY))
    };
    for (i, o) in openings.iter().enumerate() {
        let gross = o.plane.area();
        if !opening_ids.contains(&o.id)
            || !connected(o.room, o.other)
            || !o.plane.valid()
            || !o.closed.valid(gross)
            || !o.open.valid(gross)
            || openings[..i].iter().any(|p| {
                p.id == o.id
                    || (p.room == o.room
                        && p.plane.normal == o.plane.normal
                        && p.plane.overlap(o.plane) > 0.0)
            })
        {
            return Err("opening geometry");
        }
        let internal = expected.contains(&o.other);
        let valid = match o.kind {
            Open | Pocket => internal && o.closed == o.open && o.closed.free_m2 == gross,
            Fixed => !internal && o.closed == o.open && o.closed.free_m2 == 0.0,
            Slider | Hinge => !internal && o.closed.free_m2 == 0.0 && o.open.free_m2 > 0.0,
        };
        if !valid {
            return Err(o.id);
        }
    }
    // Each pass reaches at least one more room along any unfinished route
    // from the entrance. A simple route crosses at most zones.len() - 1 openings.
    let mut reachable = vec![false; zones.len()];
    reachable[entrance] = true;
    for _ in 1..zones.len() {
        for o in openings {
            let Some(b) = expected.iter().position(|&id| id == o.other) else {
                continue;
            };
            let a = expected
                .iter()
                .position(|&id| id == o.room)
                .ok_or("internal route")?;
            let either_reachable = reachable[a] || reachable[b];
            reachable[a] = either_reachable;
            reachable[b] = either_reachable;
        }
    }
    if !reachable[..occupied].iter().all(|&v| v) {
        return Err("disconnected rooms");
    }

    for (i, f) in faces.iter().enumerate() {
        let valid_room = if f.other == GROUND {
            expected.contains(&f.room) && f.plane.normal == Down
        } else {
            connected(f.room, f.other)
        };
        if !valid_room
            || f.id.is_empty()
            || !f.plane.valid()
            || !f.area_m2.is_finite()
            || !f.thickness_m.is_finite()
            || f.area_m2 <= 0.0
            || f.thickness_m <= 0.0
            || faces[..i].iter().any(|p| p.id == f.id || p.intersects(*f))
        {
            return Err("opaque geometry");
        }
        if !f.accepts_cutouts(openings) {
            return Err("double-counted opening");
        }
    }
    Ok(())
}
