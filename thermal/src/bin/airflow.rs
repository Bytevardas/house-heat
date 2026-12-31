//! Offline Courtyard House wind case. Write a little-endian staggered field to stdout.
//! See airflow/README.md for the model assumptions, forcing and binary layout.
#[path = "airflow/domain.rs"]
mod domain;
#[path = "airflow/solver.rs"]
mod solver;

use dayhouse_thermal::courtyard::geometry::{OPENINGS, ZONES};
use std::io::{self, Write};

const PITCH_M: f64 = 0.30;
const SPEED_M_S: f64 = 2.0;
const VELOCITY_UNITS_PER_M_S: f64 = 1e8;

fn main() -> io::Result<()> {
    let open = domain::mesh(PITCH_M);
    let closed = domain::mesh_for(PITCH_M, false);
    assert_eq!(open.axes, closed.axes);
    // Constructed ENE load. West/east, south/north, bottom/top, relative
    // to free static pressure. The slab and roof have no open faces.
    let reference = 0.5 * solver::RHO * SPEED_M_S.powi(2);
    let pressure =
        [[-0.30, 0.60], [-0.20, 0.05], [0., 0.]].map(|pair| pair.map(|cp| cp * reference));
    let solution = solver::solve(&open, pressure, 0.12, 0.62);

    let [nx, ny, nz] = open.axes.each_ref().map(Vec::len);
    let count = nx * ny * nz;
    let flat = |[i, j, k]: [usize; 3]| i + nx * (j + ny * k);
    let mut rooms = vec![0_u8; count];
    for cell in &closed.cells {
        rooms[flat(cell.ijk)] = cell.room as u8;
    }
    for cell in &open.cells {
        rooms[flat(cell.ijk)] |= (cell.room as u8) << 4;
    }

    // One signed normal per shared face. Absent faces remain impermeable.
    // Quantise before checking conservation, including on the thinnest cells.
    let mut normals = vec![0_i32; 3 * count];
    let mut residual = vec![0.; open.cells.len()];
    let mut rates = [[0.; 2]; OPENINGS.len()];
    let mut balance = [0.; 10];
    for (face, q) in open.faces.iter().zip(solution.flow) {
        let mut ijk = open.cells[face.i].ijk;
        ijk[face.axis] += usize::from(face.sign > 0.);
        let scaled = (q * face.sign / face.area * VELOCITY_UNITS_PER_M_S).round();
        assert!(scaled.abs() <= f64::from(i32::MAX));
        normals[face.axis * count + flat(ijk)] = scaled as i32;
        let rate = scaled / VELOCITY_UNITS_PER_M_S * face.sign * face.area;
        if !face.opening.is_empty() {
            let slot = OPENINGS
                .binary_search_by_key(&face.opening, |o| o.id)
                .unwrap();
            let origin = ZONES[open.cells[face.i].room - 1].id;
            let outward = if OPENINGS[slot].room == origin {
                rate
            } else {
                assert_eq!(OPENINGS[slot].other, origin);
                -rate
            };
            rates[slot][usize::from(outward > 0.)] += 1000. * outward.abs();
        }
        residual[face.i] += rate;
        if let Some(j) = face.j {
            residual[j] -= rate;
        }
    }
    for (cell, net) in open.cells.iter().zip(residual) {
        assert!(net.abs() / cell.volume < 1e-4);
        balance[cell.room] += net;
    }
    assert!(balance.iter().all(|q| q.abs() < 1e-6) && balance.iter().sum::<f64>().abs() < 1e-6);

    let mut out = io::BufWriter::new(io::stdout().lock());
    out.write_all(b"DH07")?;
    for n in [nx, ny, nz] {
        out.write_all(&(n as u32).to_le_bytes())?;
    }
    for edge in open.axes.into_iter().flatten() {
        out.write_all(&edge.to_le_bytes())?;
    }
    for u in normals {
        out.write_all(&u.to_le_bytes())?;
    }
    out.write_all(&rooms)?;
    for rate in rates.into_iter().flatten() {
        out.write_all(&rate.to_le_bytes())?;
    }
    out.flush()
}
