//! Conforming finite volumes for Courtyard House in east, north, up metres.
//! Coordinates are finished dimensions. Ventilation is an endpoint, never a phase.

pub struct Mesh {
    pub axes: [Vec<f64>; 3],
    pub cells: Vec<Cell>,
    pub faces: Vec<Face>,
}

pub struct Cell {
    pub ijk: [usize; 3],
    pub room: usize,
    pub volume: f64,
}

pub struct Face {
    pub i: usize,
    pub j: Option<usize>,
    pub axis: usize,
    pub sign: f64,
    pub area: f64,
    pub distance: f64,
    pub opening: &'static str,
}

// One room per air box. A zero room subtracts a solid. Exterior reveals
// terminate at the pressure plane, with the full-travel clear rectangle only.
struct Block {
    room: usize,
    bounds: [[f64; 2]; 3],
    outlet: Option<(&'static str, usize, usize)>,
}

fn blocks(open: bool) -> Vec<Block> {
    let mut list = Vec::new();
    let mut add = |room, x, y, z| {
        list.push(Block {
            room,
            bounds: [x, y, z],
            outlet: None,
        })
    };
    let lower = [0.46, 3.15];
    let upper = [3.59, 6.313];
    add(1, [3.97, 5.88], [-2.51, -2.055], [0.46, 3.09]);
    add(1, [3.97, 5.94], [-2.055, -0.58], lower);
    add(1, [1.68, 5.94], [-0.58, 0.76], lower);
    add(2, [1.68, 5.94], [0.88, 3.435], lower);
    add(2, [1.68, 5.86], [3.435, 4.175], lower);
    add(3, [-5.86, 1.4], [-0.6395, 0.86], lower);
    add(3, [-5.86, -2.01], [0.86, 4.175], lower);
    add(4, [1.925, 3.85], [-2.51, -0.7], lower);
    add(5, [0.25, 1.4], [0.98, 4.175], lower);

    // Air above both solid stair carriages, the half landing and newel.
    // The full south and east gallery edges above the slab are open.
    for step in 0..8 {
        let y = [0.86 + 0.27 * step as f64, 0.86 + 0.27 * (step + 1) as f64];
        let rise = (step + 1) as f64 * 3.13 / 18.0;
        add(6, [-1.89, -0.93], y, [0.46 + rise, 6.313]);
        add(6, [-0.83, 0.13], y, [3.59 - rise, 6.313]);
    }
    add(6, [-0.93, -0.83], [0.86, 3.02], upper);
    add(6, [-1.89, 0.13], [3.02, 4.055], [2.025, 6.313]);
    add(7, [-5.81, -2.01], [-0.3, 2.5], upper);
    add(8, [-5.81, -2.01], [2.62, 4.055], upper);
    add(9, [-1.89, 1.46], [-0.3, 0.86], upper);
    add(9, [1.46, 1.8], [0.62, 3.05], [3.59, 6.22]);
    add(9, [0.13, 1.46], [0.86, 3.1475], upper);
    add(9, [0.13, 1.007], [3.1475, 4.055], upper);

    // Assign each half of a door throat to its adjacent room.
    add(3, [1.4, 1.54], [-0.4, 0.7], [0.46, 2.77]);
    add(1, [1.54, 1.68], [-0.4, 0.7], [0.46, 2.77]);
    add(1, [2.55, 3.65], [0.76, 0.82], [0.46, 2.77]);
    add(2, [2.55, 3.65], [0.82, 0.88], [0.46, 2.77]);
    add(3, [0.38, 1.28], [0.86, 0.92], [0.46, 2.67]);
    add(5, [0.38, 1.28], [0.92, 0.98], [0.46, 2.67]);
    add(4, [3.85, 3.91], [-2.42, -1.6], [0.46, 2.62]);
    add(1, [3.91, 3.97], [-2.42, -1.6], [0.46, 2.62]);
    add(7, [-2.01, -1.95], [-0.2, 0.7], [3.59, 5.75]);
    add(9, [-1.95, -1.89], [-0.2, 0.7], [3.59, 5.75]);
    add(7, [-3.49, -2.65], [2.5, 2.56], [3.59, 5.75]);
    add(8, [-3.49, -2.65], [2.56, 2.62], [3.59, 5.75]);

    // WC return, shower fin, fridge, high cabinets and bedroom wardrobe.
    add(0, [2.905, 3.025], [-1.69, -0.7], lower);
    add(0, [-3.968, -3.86], [3.37, 4.055], [3.59, 5.49]);
    add(0, [1.68, 2.308], [0.88, 1.55], [0.46, 2.61]);
    add(0, [1.68, 2.026], [1.55, 3.463], [2.035, 2.61]);
    add(0, [-2.62, -2.01], [0.82, 2.42], [3.59, 5.9]);
    if !open {
        return list;
    }
    // The staves rotate inward with d01. A conservative envelope includes
    // the pull downstream of the jamb, without a second loss at the handle.
    add(0, [5.564, 5.66], [-2.51, -1.45], [0.46, 3.09]);
    add(0, [5.424, 5.564], [-1.576, -1.536], [1.12, 2.4]);

    let mut opening = |room, id, axis, side, x, y, z| {
        list.push(Block {
            room,
            bounds: [x, y, z],
            outlet: Some((id, axis, side)),
        });
    };
    opening(
        1,
        "cy-d01",
        1,
        0,
        [4.62, 5.564],
        [-2.65, -2.51],
        [0.466, 3.02],
    );
    opening(
        3,
        "cy-d08",
        1,
        0,
        [-3.355667, -1.095333],
        [-0.717, -0.6395],
        [0.466, 3.09],
    );
    opening(
        7,
        "cy-d09",
        1,
        0,
        [-3.226, -2.056],
        [-0.385, -0.3],
        [3.602, 6.253],
    );
    opening(
        9,
        "cy-d10",
        0,
        1,
        [1.8, 1.872],
        [1.897, 3.004],
        [3.602, 6.16],
    );
    opening(
        2,
        "cy-w03",
        1,
        1,
        [3.033, 4.132],
        [4.175, 4.536],
        [1.538, 2.682],
    );
    opening(
        2,
        "cy-w04",
        0,
        1,
        [5.94, 6.032],
        [2.635333, 3.393],
        [2.089, 3.102],
    );
    opening(
        3,
        "cy-w05",
        0,
        0,
        [-6.292, -5.86],
        [1.654666, 2.480333],
        [1.318, 2.472],
    );
    opening(
        3,
        "cy-w06",
        1,
        1,
        [-4.135334, -3.139667],
        [4.175, 4.536],
        [1.298, 2.682],
    );
    opening(
        7,
        "cy-w09",
        0,
        0,
        [-6.262, -5.81],
        [0.412, 1.373],
        [4.598, 5.972],
    );
    opening(
        8,
        "cy-w11",
        1,
        1,
        [-4.147, -3.178],
        [4.055, 4.455],
        [5.568, 5.992],
    );
    opening(
        6,
        "cy-w13",
        1,
        1,
        [-1.848, -0.882],
        [4.055, 4.455],
        [4.668, 5.992],
    );
    list
}

fn connection(a: usize, b: usize) -> &'static str {
    if a == b {
        return "";
    }
    match (a.min(b), a.max(b)) {
        (1, 3) => "cy-d02",
        (1, 2) => "cy-d03",
        (3, 5) => "cy-d04",
        (1, 4) => "cy-d05",
        (7, 9) => "cy-d06",
        (7, 8) => "cy-d07",
        (3, 6) => "cy-a01",
        (6, 9) => "cy-a02",
        pair => panic!("unplanned room adjacency {pair:?}"),
    }
}

fn divide(blocks: &[Block], axis: usize, pitch: f64) -> Vec<f64> {
    let mut cuts: Vec<_> = blocks.iter().flat_map(|b| b.bounds[axis]).collect();
    cuts.sort_by(f64::total_cmp);
    cuts.dedup_by(|a, b| (*a - *b).abs() < 1e-8);
    let mut values = vec![cuts[0]];
    for interval in cuts.windows(2) {
        let size = interval[1] - interval[0];
        let count = (size / pitch).ceil() as usize;
        for i in 1..count {
            values.push(interval[0] + size * i as f64 / count as f64);
        }
        values.push(interval[1]);
    }
    values
}

pub fn mesh(pitch: f64) -> Mesh {
    mesh_for(pitch, true)
}

pub fn mesh_for(pitch: f64, open: bool) -> Mesh {
    assert!(pitch.is_finite() && pitch >= 0.05);
    let mut pieces = blocks(true);
    let axes = std::array::from_fn(|a| divide(&pieces, a, pitch));
    if !open {
        pieces = blocks(false);
    }
    let [nx, ny, nz] = axes.each_ref().map(|v| v.len() - 1);
    let flat = |[i, j, k]: [usize; 3]| i + nx * (j + ny * k);
    let mut occupied = vec![None; nx * ny * nz];
    for block in &pieces {
        let [xs, ys, zs] = std::array::from_fn(|a| {
            let [lo, hi] = block.bounds[a].map(|t| axes[a].partition_point(|v| *v < t - 1e-8));
            lo..hi
        });
        for k in zs {
            for j in ys.clone() {
                for i in xs.clone() {
                    let slot = &mut occupied[flat([i, j, k])];
                    assert!(block.room == 0 || slot.is_none());
                    *slot = (block.room != 0).then_some(block);
                }
            }
        }
    }
    let mut indices = vec![None; occupied.len()];
    let mut cells = Vec::new();
    let widths = |ijk: [usize; 3]| -> [f64; 3] {
        std::array::from_fn(|a| axes[a][ijk[a] + 1] - axes[a][ijk[a]])
    };
    for (n, item) in occupied.iter().enumerate() {
        let Some(block) = item else { continue };
        indices[n] = Some(cells.len());
        let ijk = [n % nx, n / nx % ny, n / (nx * ny)];
        cells.push(Cell {
            ijk,
            room: block.room,
            volume: widths(ijk).iter().product(),
        });
    }
    let mut faces = Vec::new();
    for (i, cell) in cells.iter().enumerate() {
        let ijk = cell.ijk;
        let size = widths(ijk);
        for axis in 0..3 {
            let mut next = ijk;
            next[axis] += 1;
            if next[axis] >= axes[axis].len() - 1 {
                continue;
            }
            let Some(j) = indices[flat(next)] else {
                continue;
            };
            let opening = connection(cell.room, cells[j].room);
            faces.push(Face {
                i,
                j: Some(j),
                sign: 1.,
                axis,
                area: cell.volume / size[axis],
                distance: 0.5 * (size[axis] + widths(next)[axis]),
                opening,
            });
        }
        let block = occupied[flat(ijk)].unwrap();
        let Some((opening, axis, side)) = block.outlet else {
            continue;
        };
        if (axes[axis][ijk[axis] + side] - block.bounds[axis][side]).abs() < 1e-8 {
            faces.push(Face {
                i,
                j: None,
                axis,
                sign: if side == 1 { 1. } else { -1. },
                area: cell.volume / size[axis],
                distance: size[axis] * 0.5,
                opening,
            });
        }
    }
    Mesh { axes, cells, faces }
}
