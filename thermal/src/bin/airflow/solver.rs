//! Steady, constant-density finite volumes. All flows are signed i to j.
//! The caller supplies one connected, axis-ordered grid and gauge pressures.

use crate::domain::Mesh;

pub const RHO: f64 = 1.20430873;

pub struct Solution {
    pub pressure: Vec<f64>,
    pub flow: Vec<f64>,
    pub iterations: usize,
    pub linear_iterations: usize,
}

/// Exterior pressure in pascals is indexed by axis, then negative / positive normal.
/// The caller uses zero loads and removes exterior connections for a sealed case.
pub fn solve(mesh: &Mesh, pressures: [[f64; 2]; 3], resistance: f64, discharge: f64) -> Solution {
    assert!(resistance.is_finite() && resistance > 0.0);
    assert!(discharge > 0.0 && discharge <= 1.0);
    assert!(pressures.iter().flatten().all(|p| p.is_finite()));
    let n = mesh.cells.len();
    let mut result = Solution {
        pressure: vec![0.0; n],
        flow: vec![0.0; mesh.faces.len()],
        iterations: 0,
        linear_iterations: 0,
    };
    let mut rows = vec![Row::default(); n];
    let mut residual = vec![0.0; n];
    let mut trial = vec![0.0; n];
    let losses = RHO / (2.0 * discharge.powi(2));
    let evaluate = |pressure: &[f64], residual: &mut [f64], flow: &mut [f64], rows: &mut [Row]| {
        residual.fill(0.0);
        rows.fill(Row::default());
        for (face, rate) in mesh.faces.iter().zip(flow) {
            let other = match face.j {
                Some(j) => pressure[j],
                None => pressures[face.axis][usize::from(face.sign > 0.0)],
            };
            let drop = pressure[face.i] - other;
            let drag = resistance * face.distance;
            // Rationalise the quadratic root to avoid cancellation at low speed.
            let (speed, derivative) = if face.opening.starts_with("cy-d") || face.j.is_none() {
                let root = (drag * drag + 4.0 * losses * drop.abs()).sqrt();
                (2.0 * drop / (drag + root), 1.0 / root)
            } else {
                (drop / drag, 1.0 / drag)
            };
            *rate = speed * face.area;
            residual[face.i] += *rate;
            let weight = face.area * derivative;
            let row = &mut rows[face.i];
            row.diagonal += weight;
            if let Some(j) = face.j {
                assert!(face.i < j && face.sign == 1.0 && row.weights[face.axis] == 0.0);
                row.neighbours[face.axis] = j;
                row.weights[face.axis] = weight;
                rows[j].diagonal += weight;
                residual[j] -= *rate;
            }
        }
        dot(residual, residual)
    };

    let mut norm2 = evaluate(&result.pressure, &mut residual, &mut result.flow, &mut rows);
    while norm2 > 1e-22
        || residual
            .iter()
            .zip(&mesh.cells)
            .any(|(r, c)| r.abs() > c.volume * 1e-5)
    {
        assert!(
            result.iterations < 50,
            "pressure iteration failed, residual² {norm2:e}"
        );
        let (step, iterations) = correction(&mut rows, &mut residual, norm2);
        result.linear_iterations += iterations;
        result.iterations += 1;
        // A full Newton step on a square-root branch can alternate signs
        // while barely decreasing the residual. Demand sufficient decrease.
        let mut scale = 1.0;
        loop {
            for ((q, p), dp) in trial.iter_mut().zip(&result.pressure).zip(&step) {
                *q = p - scale * dp;
            }
            let candidate = evaluate(&trial, &mut residual, &mut result.flow, &mut rows);
            if candidate <= (1.0 - 0.4 * scale) * norm2 {
                norm2 = candidate;
                std::mem::swap(&mut result.pressure, &mut trial);
                break;
            }
            scale *= 0.5;
            assert!(scale > 1e-10, "backtracking failed, residual² {norm2:e}");
        }
    }
    assert!(norm2.is_finite());
    result
}

// The Jacobian has at most three strictly upper entries on an ordered brick grid.
// Off-diagonals equal minus the saved conductances. Missing edges have zero weight.
#[derive(Clone, Copy, Default)]
struct Row {
    neighbours: [usize; 3],
    weights: [f64; 3],
    diagonal: f64,
    inverse_pivot: f64,
}

fn factor(rows: &mut [Row]) {
    for row in rows.iter_mut() {
        row.inverse_pivot = row.diagonal;
    }
    for i in 0..rows.len() {
        let row = rows[i];
        let inverse = row.inverse_pivot.recip();
        assert!(
            inverse.is_finite() && inverse > 0.0,
            "unanchored pressure component"
        );
        rows[i].inverse_pivot = inverse;
        // Modified incomplete LDLᵀ. Approximate the row sums of dropped fill.
        // Partial compensation retains a positive pivot at weakly anchored ends.
        let sum = row.weights.iter().sum::<f64>();
        for (j, w) in row.neighbours.into_iter().zip(row.weights) {
            rows[j].inverse_pivot -= inverse * w * (w + 0.97 * (sum - w));
        }
    }
}

fn precondition(rows: &[Row], residual: &[f64], z: &mut [f64]) {
    z.copy_from_slice(residual);
    for (i, row) in rows.iter().enumerate() {
        z[i] *= row.inverse_pivot;
        for (j, w) in row.neighbours.into_iter().zip(row.weights) {
            z[j] += w * z[i];
        }
    }
    for (i, row) in rows.iter().enumerate().rev() {
        let mut sum = 0.0;
        for (j, w) in row.neighbours.into_iter().zip(row.weights) {
            sum += w * z[j];
        }
        z[i] += sum * row.inverse_pivot;
    }
}

fn dot(x: &[f64], y: &[f64]) -> f64 {
    x.iter().zip(y).map(|(a, b)| a * b).sum()
}

fn correction(rows: &mut [Row], residual: &mut [f64], norm2: f64) -> (Vec<f64>, usize) {
    factor(rows);
    let mut step = vec![0.0; rows.len()];
    let mut direction = vec![0.0; rows.len()];
    let mut work = vec![0.0; rows.len()];
    precondition(rows, residual, &mut direction);
    let mut previous = dot(residual, &direction);
    for iteration in 1..=5_000 {
        work.fill(0.0);
        for (i, row) in rows.iter().enumerate() {
            let mut value = row.diagonal * direction[i];
            for (j, w) in row.neighbours.into_iter().zip(row.weights) {
                value -= w * direction[j];
                work[j] -= w * direction[i];
            }
            work[i] += value;
        }
        let alpha = previous / dot(&direction, &work);
        assert!(alpha.is_finite() && alpha > 0.0);
        for (((p, r), d), a) in step
            .iter_mut()
            .zip(residual.iter_mut())
            .zip(&direction)
            .zip(&work)
        {
            *p += alpha * d;
            *r -= alpha * a;
        }
        if dot(residual, residual) < norm2 * 1e-6 {
            return (step, iteration);
        }
        precondition(rows, residual, &mut work);
        let next = dot(residual, &work);
        let beta = next / previous;
        for (d, z) in direction.iter_mut().zip(&work) {
            *d = z + beta * *d;
        }
        previous = next;
    }
    panic!("linear pressure correction failed")
}
