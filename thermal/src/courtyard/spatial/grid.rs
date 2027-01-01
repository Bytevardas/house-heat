//! Orthogonal subdivisions of the measured clear plans, independent of visibility.
use super::AIR_J_PER_M3_K;
use crate::courtyard::geometry::{
    BEDROOM, HALL, KITCHEN, LANDING, LIVING, Normal, Opening, Plane, SHOWER, STAIR, UTILITY, WC,
    Zone,
};
use crate::courtyard::river;
use crate::room::{RoomError, require};
use Normal::{Down, East, North, Up, West};

/// A height-averaged column. Coordinates in metres east and north of the plot centre.
#[derive(Clone, Copy, Debug)]
pub struct Cell {
    /// Index into the house zone schedule. The stair occurs once.
    pub zone: usize,
    pub west: f64,
    pub south: f64,
    pub east: f64,
    pub north: f64,
    pub capacity_j_per_k: f64,
}

// Disjoint rectangles [west, south, east, north] from the finished-face survey.
// The outdoor deck is only used to clip the ceiling contacts beneath it.
type Rect = [f64; 4];

fn footprint(id: &str) -> &'static [Rect] {
    match id {
        HALL => &[
            [3.97, -2.51, 5.88, -2.055],
            [3.97, -2.055, 5.94, -0.58],
            [1.68, -0.58, 5.94, 0.76],
        ],
        KITCHEN => &[[1.68, 0.88, 5.94, 3.435], [1.68, 3.435, 5.86, 4.175]],
        LIVING => &[[-5.86, -0.6395, 1.4, 0.86], [-5.86, 0.86, -2.01, 4.175]],
        WC => &[
            [1.925, -2.51, 3.85, -1.69],
            [1.925, -1.69, 2.905, -0.7],
            [3.025, -1.69, 3.85, -0.7],
        ],
        UTILITY => &[[0.25, 0.98, 1.4, 4.175]],
        STAIR => &[[-1.89, 0.86, 0.13, 4.055]],
        BEDROOM => &[[-5.81, -0.3, -2.01, 2.5]],
        SHOWER => &[[-5.81, 2.62, -2.01, 4.055]],
        LANDING => &[
            [-1.89, -0.3, 1.46, 0.86],
            [1.46, 0.62, 1.8, 3.05],
            [0.13, 0.86, 1.46, 3.1475],
            [0.13, 3.1475, 1.007, 4.055],
        ],
        "cy-r10" => &[
            [2.093, -3.184, 6.0135, -1.51],
            [1.8, -1.51, 6.0135, 3.1475],
            [1.813, 3.1475, 6.0135, 4.2885],
        ],
        _ => river::footprint(id),
    }
}

fn divisions(rects: &[Rect], axis: usize, width: f64) -> Vec<f64> {
    let mut breaks: Vec<_> = rects.iter().flat_map(|r| [r[axis], r[axis + 2]]).collect();
    breaks.sort_by(f64::total_cmp);
    breaks.dedup();
    let mut edges = vec![breaks[0]];
    for pair in breaks.windows(2) {
        let span = pair[1] - pair[0];
        let count = (span / width).ceil() as usize;
        for i in 1..count {
            edges.push(pair[0] + span * i as f64 / count as f64);
        }
        edges.push(pair[1]);
    }
    edges
}

pub(super) fn columns(zone: usize, room: Zone, width: f64) -> Result<Vec<Cell>, RoomError> {
    let rects = footprint(room.id);
    require(!rects.is_empty(), "room footprint")?;
    let x = divisions(rects, 0, width);
    let y = divisions(rects, 1, width);
    let mut cells = Vec::new();
    let mut area = 0.0;
    for row in y.windows(2) {
        let (south, north) = (row[0], row[1]);
        for interval in x.windows(2) {
            let (west, east) = (interval[0], interval[1]);
            if !rects
                .iter()
                .any(|r| west >= r[0] && south >= r[1] && east <= r[2] && north <= r[3])
            {
                continue;
            }
            let size = (east - west) * (north - south);
            area += size;
            cells.push(Cell {
                zone,
                west,
                south,
                east,
                north,
                capacity_j_per_k: AIR_J_PER_M3_K * room.volume_m3 * size / room.floor_m2,
            });
        }
    }
    require((area - room.floor_m2).abs() < 1e-8, "surveyed floor area")?;
    Ok(cells)
}

// Only complete shared edges in the same room carry heat. A row can have
// gaps (the WC return), so adjacent indices need not be neighbours.
pub(super) fn edges(cells: &[Cell]) -> Vec<(usize, usize, f64)> {
    let mut edges = Vec::new();
    for (i, a) in cells.iter().enumerate() {
        for (j, b) in cells.iter().enumerate().skip(i + 1) {
            if b.south > a.north {
                break;
            }
            if a.south == b.south && a.east == b.west {
                edges.push((i, j, 2.0 * (a.north - a.south) / (b.east - a.west)));
            }
            if a.west == b.west && a.north == b.south {
                edges.push((i, j, 2.0 * (a.east - a.west) / (b.north - a.south)));
            }
        }
    }
    edges
}

// Projected horizontal extents of the surveyed free areas at full travel.
// The entrance pull partly obstructs its span. Preserve the actual free m².
fn free_span(opening: Opening) -> Result<[f64; 2], RoomError> {
    Ok(match opening.id {
        "cy-d01" => [4.62, 5.594],
        "cy-d08" => [-3.355667, -1.095333],
        "cy-d09" => [-3.226, -2.056],
        "cy-d10" => [1.897, 3.004],
        "cy-w03" => [3.033, 4.132],
        "cy-w04" => [2.635333, 3.393],
        "cy-w05" => [1.654666, 2.480333],
        "cy-w06" => [-4.135334, -3.139667],
        "cy-w09" => [0.412, 1.373],
        "cy-w11" => [-4.147, -3.178],
        "cy-w13" => [-1.848, -0.882],
        _ => river::free_span(opening).ok_or(RoomError::InvalidInput("free opening span"))?,
    })
}

pub(super) type Weights = Vec<(usize, f64)>;

fn weights(cells: &[Cell], area: impl Fn(&Cell) -> f64) -> Result<Weights, RoomError> {
    let mut result = Vec::new();
    let mut total = 0.0;
    for (i, cell) in cells.iter().enumerate() {
        let value = area(cell);
        require(value.is_finite() && value >= -1e-10, "projected contact")?;
        if value > 1e-10 {
            result.push((i, value));
            total += value;
        }
    }
    require(total > 0.0, "empty spatial contact")?;
    for (_, value) in &mut result {
        *value /= total;
    }
    Ok(result)
}

fn overlap(a: [f64; 2], b: [f64; 2]) -> f64 {
    (a[1].min(b[1]) - a[0].max(b[0])).max(0.0)
}

fn horizontal(cell: &Cell, plane: Plane, opposite: &[Rect]) -> f64 {
    let x = [cell.west.max(plane.min[0]), cell.east.min(plane.max[0])];
    let y = [cell.south.max(plane.min[1]), cell.north.min(plane.max[1])];
    if opposite.is_empty() {
        return (x[1] - x[0]).max(0.0) * (y[1] - y[0]).max(0.0);
    }
    opposite
        .iter()
        .map(|r| overlap(x, [r[0], r[2]]) * overlap(y, [r[1], r[3]]))
        .sum()
}

fn axis(normal: Normal) -> usize {
    usize::from(matches!(normal, East | West))
}

fn strip(plane: Plane) -> ([f64; 2], f64) {
    let i = axis(plane.normal);
    ([plane.min[i], plane.max[i]], plane.max[2] - plane.min[2])
}

// All scheduled vertical contacts face the outermost column of their row
// or file. This also handles the offset reveals and chimney returns.
fn wall(
    room: &str,
    cells: &[Cell],
    normal: Normal,
    reverse: bool,
    (span, height): ([f64; 2], f64),
    cuts: &[([f64; 2], f64)],
) -> Result<Weights, RoomError> {
    let along_x = axis(normal) == 0;
    let high = matches!(normal, East | North) != reverse;
    let limits = |c: &Cell| {
        if along_x {
            [c.west, c.east]
        } else {
            [c.south, c.north]
        }
    };
    let extent = |c: &Cell| match (along_x, high) {
        (true, true) => c.north,
        (true, false) => -c.south,
        (false, true) => c.east,
        (false, false) => -c.west,
    };
    weights(cells, |cell| {
        let interval = limits(cell);
        let width = overlap(interval, span);
        if width == 0.0
            || cells
                .iter()
                .any(|c| limits(c) == interval && extent(c) > extent(cell))
        {
            return 0.0;
        }
        // Exclude the end of the privacy screen from the hall-facing wall.
        if room == WC && along_x && high && cell.north < -0.7 {
            return 0.0;
        }
        width * height
            - cuts
                .iter()
                .map(|&(cut, h)| overlap(interval, cut) * h)
                .sum::<f64>()
    })
}

pub(super) fn inlet(
    room: &str,
    cells: &[Cell],
    opening: Opening,
    reverse: bool,
    exterior: bool,
) -> Result<Weights, RoomError> {
    let plane = opening.plane;
    let span = if exterior {
        free_span(opening)?
    } else {
        strip(plane).0
    };
    wall(room, cells, plane.normal, reverse, (span, 1.0), &[])
}

pub(super) fn contact(
    cells: &[Cell],
    patch: usize,
    reverse: bool,
    open: bool,
    house: &super::House,
) -> Result<Weights, RoomError> {
    let p = &house.patches()[patch];
    let plane = p.plane;
    let survey = house.design.survey();
    let room = survey.zones[cells[0].zone].id;
    let face = survey.faces.get(patch);
    let hole = face.and_then(|f| survey.openings.iter().find_map(|o| f.cutout(o)));
    if matches!(plane.normal, Up | Down) {
        let opposite = face.map_or(&[][..], |f| {
            footprint(if reverse { f.room } else { f.other })
        });
        return weights(cells, |cell| {
            horizontal(cell, plane, opposite) - hole.map_or(0.0, |cut| horizontal(cell, cut, &[]))
        });
    }
    let mut cuts: Vec<_> = hole.map(strip).into_iter().collect();
    // Entry soffit junction deducted from the net area in the face schedule.
    if face.is_some_and(|f| matches!(f.id, "entry-wc" | "hall-east" | "wc-west")) {
        cuts.push(([-2.51, -2.165], 0.06));
    }
    if open && let Some(index) = p.opening {
        let opening = survey.openings[index];
        if opening.open.free_m2 > 0.0 {
            let span = free_span(opening)?;
            cuts.push((span, opening.open.free_m2 / (span[1] - span[0])));
        }
    }
    wall(room, cells, plane.normal, reverse, strip(plane), &cuts)
}
