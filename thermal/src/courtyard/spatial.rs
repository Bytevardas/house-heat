//! One-way horizontal air estimates under prescribed mixing. The house
//! supplies all powers and remains the sole authority on zone temperatures.
mod grid;
mod matrix;

use super::{DENSITY_KG_PER_M3, Design, House, SPECIFIC_HEAT_J_PER_KG_K, exchange_area};
use crate::room::{RoomError, positive, require};
pub use grid::Cell;
use grid::Weights;
use matrix::{Band, Factor};
use std::ops::Range;

const AIR_J_PER_M3_K: f64 = DENSITY_KG_PER_M3 * SPECIFIC_HEAT_J_PER_KG_K;
const BACKGROUND_PER_S: f64 = super::BACKGROUND_ACH / 3600.0;

struct Contact {
    patch: usize,
    reverse: bool,
    weights: Weights,
}

struct Inlet {
    from: Option<usize>,
    watts_per_k: f64,
    weights: Weights,
}

struct Pose {
    contacts: Vec<Contact>,
    inlets: Vec<Inlet>,
    factor: Factor,
    return_response: Vec<f64>,
    response_mean: f64,
}

fn mean(values: &[f64], fractions: &[f64]) -> f64 {
    values.iter().zip(fractions).map(|(x, f)| x * f).sum()
}

impl Pose {
    fn new(
        house: &House,
        open: bool,
        cells: &[Cell],
        fractions: &[f64],
        diffusivity: f64,
    ) -> Result<Self, RoomError> {
        let zone = cells[0].zone;
        let survey = house.design.survey();
        let room = survey.zones[zone];
        let mut contacts = Vec::new();
        for (i, p) in house.patches().iter().enumerate() {
            let reverse = p.boundary.other_zone == Some(zone);
            if (!reverse && p.boundary.zone != zone) || p.area_m2(open) == 0.0 {
                continue;
            }
            contacts.push(Contact {
                patch: i,
                reverse,
                weights: grid::contact(cells, i, reverse, open, house)?,
            });
        }
        let mut inlets = Vec::new();
        for &opening in survey.openings {
            let reverse = opening.other == room.id;
            if !reverse && opening.room != room.id {
                continue;
            }
            let from = survey.indoor(if reverse { opening.room } else { opening.other });
            let watts_per_k = if let Some(other) = from {
                let link = house
                    .mixing()
                    .iter()
                    .find(|m| (m.a == zone && m.b == other) || (m.b == zone && m.a == other))
                    .ok_or(RoomError::InvalidInput("indoor mixing link"))?;
                link.kg_per_s * SPECIFIC_HEAT_J_PER_KG_K
            } else {
                AIR_J_PER_M3_K
                    * house.options.replacement_m_per_s
                    * exchange_area(house.design, opening, open)
            };
            if watts_per_k == 0.0 {
                continue;
            }
            inlets.push(Inlet {
                from,
                watts_per_k,
                weights: grid::inlet(room.id, cells, opening, reverse, from.is_none())?,
            });
        }

        let edges = grid::edges(cells);
        let width = edges.iter().map(|(i, j, _)| j - i).max().unwrap_or(0);
        let mut matrix = Band::new(cells.len(), width);
        let conductance = AIR_J_PER_M3_K * diffusivity * room.volume_m3 / room.floor_m2;
        for (i, j, ratio) in edges {
            matrix.connect(i, j, conductance * ratio);
        }
        let total: f64 = inlets.iter().map(|a| a.watts_per_k).sum();
        for (i, c) in cells.iter().enumerate() {
            matrix.loss(
                i,
                c.capacity_j_per_k * (1.0 / house.options.step_s + BACKGROUND_PER_S)
                    + fractions[i] * total,
            );
        }
        for a in &inlets {
            for &(i, w) in &a.weights {
                matrix.loss(i, w * a.watts_per_k);
            }
        }
        let factor = matrix.factor().ok_or(RoomError::NumericalRange)?;
        let mut return_response = fractions.to_vec();
        factor.solve(&mut return_response);
        let response_mean = mean(&return_response, fractions);
        positive(response_mean, "air return response")?;
        Ok(Self {
            contacts,
            inlets,
            factor,
            return_response,
            response_mean,
        })
    }
}

struct RoomGrid {
    range: Range<usize>,
    fractions: Vec<f64>,
    poses: [Pose; 2],
}

impl RoomGrid {
    fn solve(
        &self,
        house: &House,
        cells: &[Cell],
        old: &[f64],
        next: &mut [f64],
    ) -> Result<(f64, f64), RoomError> {
        let grid = &self.poses[usize::from(house.current.open)];
        let zone = cells[0].zone;
        let input = house.zones()[zone].air;
        let report = house.network().zone_steps()[zone];
        let dt = house.options.step_s;
        let room_c = report.air_c;
        let ambient = input.outdoor_air_c - room_c;

        // Work in offsets from this interval's solved zone mean. Shortwave
        // has already been absorbed by surfaces and is never added here.
        for (i, cell) in cells.iter().enumerate() {
            next[i] = self.fractions[i] * (input.internal_gain_w - report.cooling_w)
                + cell.capacity_j_per_k * BACKGROUND_PER_S * ambient;
        }
        for face in &grid.contacts {
            let step = house.network().surface_steps()[face.patch];
            let flux = if face.reverse {
                -step.outside_convection_w
            } else {
                step.inside_convection_w
            };
            for &(i, weight) in &face.weights {
                next[i] += weight * flux;
            }
        }
        for a in &grid.inlets {
            let inlet = a
                .from
                .map_or(input.outdoor_air_c, |j| house.network().air_c(j));
            let power = a.watts_per_k * (inlet - room_c);
            for &(i, w) in &a.weights {
                next[i] += w * power;
            }
        }
        let residual = dt * next.iter().sum::<f64>() - report.air_storage_j;
        for (i, c) in cells.iter().enumerate() {
            next[i] += c.capacity_j_per_k * (old[i] - room_c) / dt;
        }
        grid.factor.solve(next);

        // Each inlet displaces air at its local temperature into the room
        // in volume shares f, with an equal mixed exhaust. The unknown load
        // therefore has direction f. Choose its magnitude for zero mean
        // offset and independently check it against the displaced enthalpy.
        let return_w = -mean(next, &self.fractions) / grid.response_mean;
        for (t, response) in next.iter_mut().zip(&grid.return_response) {
            *t += response * return_w;
        }
        let mut displaced_w = 0.0;
        for a in &grid.inlets {
            for &(i, w) in &a.weights {
                displaced_w += a.watts_per_k * w * next[i];
            }
        }
        let correction = dt * (return_w - displaced_w);
        if !(correction.abs() <= 1e-5 && residual.abs() <= 1e-5) {
            return Err(RoomError::NumericalRange);
        }
        for t in next {
            *t += room_c;
            if !t.is_finite() || *t < crate::ABSOLUTE_ZERO_C {
                return Err(RoomError::NumericalRange);
            }
        }
        Ok((residual, correction))
    }
}

#[derive(Clone)]
pub(super) struct Checkpoint {
    steps: u64,
    values: Vec<f64>,
    residuals: Vec<f64>,
    corrections: Vec<f64>,
}

/// Downstream air state. Construct at the common start and advance once
/// after every successful step of the same house, including during replay.
pub struct AirMap {
    design: Design,
    step_s: f64,
    cells: Vec<Cell>,
    rooms: Vec<RoomGrid>,
    state: Checkpoint,
    next: Checkpoint,
}

impl AirMap {
    pub fn new(house: &House) -> Result<Self, RoomError> {
        Self::with_resolution(house, 0.45, 0.010)
    }

    /// Alternative horizontal resolution and prescribed diffusivity for
    /// convergence and sensitivity studies. Bound grid storage at setup.
    pub fn with_resolution(
        house: &House,
        max_width_m: f64,
        diffusivity_m2_per_s: f64,
    ) -> Result<Self, RoomError> {
        require(house.network().elapsed_s() == 0.0, "air map start")?;
        require((0.1..=1.0).contains(&max_width_m), "air column width")?;
        positive(diffusivity_m2_per_s, "air diffusivity")?;
        let mut cells = Vec::new();
        let mut rooms = Vec::new();
        let survey = house.design.survey();
        for (zone, room) in survey.zones[..survey.occupied].iter().enumerate() {
            let start = cells.len();
            cells.extend(grid::columns(zone, *room, max_width_m)?);
            let columns = &cells[start..];
            let capacity = AIR_J_PER_M3_K * room.volume_m3;
            let fractions: Vec<_> = columns
                .iter()
                .map(|c| c.capacity_j_per_k / capacity)
                .collect();
            let pose = |open| Pose::new(house, open, columns, &fractions, diffusivity_m2_per_s);
            rooms.push(RoomGrid {
                range: start..cells.len(),
                poses: [pose(false)?, pose(true)?],
                fractions,
            });
        }
        let state = Checkpoint {
            steps: 0,
            values: vec![house.options.initial_c; cells.len()],
            residuals: vec![0.0; survey.occupied],
            corrections: vec![0.0; survey.occupied],
        };
        Ok(Self {
            design: house.design,
            step_s: house.options.step_s,
            cells,
            rooms,
            next: state.clone(),
            state,
        })
    }

    pub(super) fn initialise_temperatures(&mut self, values: &[f64]) -> Result<(), RoomError> {
        require(
            self.steps() == 0 && values.len() == self.cells.len(),
            "initial air field",
        )?;
        for &value in values {
            crate::room::temperature(value, "initial air column")?;
        }
        self.state.values.copy_from_slice(values);
        Ok(())
    }

    /// Number of completed house intervals represented by this field.
    pub fn steps(&self) -> u64 {
        self.state.steps
    }

    pub fn cells(&self) -> &[Cell] {
        &self.cells
    }

    /// Column means in the same order as [Self::cells].
    pub fn temperatures_c(&self) -> &[f64] {
        &self.state.values
    }

    /// Last interval's apportioned input minus zone air storage, in zone order.
    pub fn residuals_j(&self) -> &[f64] {
        &self.state.residuals
    }

    /// Return energy needed for mean closure minus physical displacement.
    pub fn corrections_j(&self) -> &[f64] {
        &self.state.corrections
    }

    /// A rejected step publishes no changes to any column.
    pub fn advance(&mut self, house: &House) -> Result<(), RoomError> {
        // The precomputed factors include each column's capacity divided by this step.
        require(house.design == self.design, "air map design")?;
        require(house.options.step_s == self.step_s, "air map time step")?;
        self.next.steps = self.state.steps + 1;
        require(
            house.network().elapsed_s() == self.next.steps as f64 * self.step_s,
            "air map interval",
        )?;
        for (i, room) in self.rooms.iter().enumerate() {
            let range = room.range.clone();
            (self.next.residuals[i], self.next.corrections[i]) = room.solve(
                house,
                &self.cells[range.clone()],
                &self.state.values[range.clone()],
                &mut self.next.values[range],
            )?;
        }
        std::mem::swap(&mut self.state, &mut self.next);
        Ok(())
    }

    #[cfg(target_arch = "wasm32")]
    pub(super) fn checkpoint(&self) -> Checkpoint {
        self.state.clone()
    }

    #[cfg(target_arch = "wasm32")]
    pub(super) fn restore(&mut self, saved: &Checkpoint) {
        self.state.clone_from(saved);
    }
}
