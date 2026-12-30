use super::{RoomError, Solution, coefficient, nonnegative, positive, require, temperature};
use crate::ABSOLUTE_ZERO_C;
use std::mem;

/// Convection and linearized longwave radiation. Inside convection must be positive.
/// Zero outside coefficients and irradiance give an insulated back face.
#[derive(Clone, Copy, Debug)]
pub struct Film {
    pub convection_w_per_m2_k: f64,
    pub radiation_w_per_m2_k: f64,
}

#[derive(Clone, Copy, Debug)]
pub enum Construction {
    Opaque {
        thickness_m: f64,
        conductivity_w_per_m_k: f64,
        density_kg_per_m3: f64,
        specific_heat_j_per_kg_k: f64,
        cells: u16,
        initial_temperature_c: f64,
        /// Relative share of transmitted solar power, independent of area.
        solar_weight: f64,
    },
    /// Massless pane. Resistance excludes films. Transmission excludes absorption.
    Glazing {
        resistance_m2_k_per_w: f64,
        solar_transmittance: f64,
    },
}

#[derive(Clone, Copy, Debug)]
pub struct Surface {
    /// Net area after subtracting openings.
    pub area_m2: f64,
    pub outside: Film,
    pub inside: Film,
    /// Absorptance plus transmittance must not exceed one.
    pub solar_absorptance: f64,
    pub construction: Construction,
}

#[derive(Clone, Copy, Debug)]
pub struct SurfaceInput {
    pub outside_air_c: f64,
    pub outside_radiant_c: f64,
    /// Nonnegative shortwave irradiance on this plane after shading.
    pub irradiance_w_per_m2: f64,
}

/// End-of-step powers include area and are positive towards the room.
/// Solar terms give absorption at each face.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SurfaceStep {
    pub outside_c: f64,
    pub inside_c: f64,
    pub outside_conduction_w: f64,
    pub inside_conduction_w: f64,
    pub outside_convection_w: f64,
    pub inside_convection_w: f64,
    pub outside_radiation_w: f64,
    pub inside_radiation_w: f64,
    pub outside_solar_w: f64,
    pub inside_solar_w: f64,
    pub storage_change_j: f64,
}

impl SurfaceInput {
    pub(super) fn validate(self) -> Result<(), RoomError> {
        temperature(self.outside_air_c, "outside_air_c")?;
        temperature(self.outside_radiant_c, "outside_radiant_c")?;
        nonnegative(self.irradiance_w_per_m2, "irradiance_w_per_m2")
    }
}

impl SurfaceStep {
    pub(super) fn external_input_w(&self) -> f64 {
        self.outside_convection_w
            + self.outside_radiation_w
            + self.outside_solar_w
            + self.inside_solar_w
    }

    fn validate(&self) -> Result<(), RoomError> {
        let transfers = [
            self.outside_conduction_w,
            self.inside_conduction_w,
            self.outside_convection_w,
            self.inside_convection_w,
            self.outside_radiation_w,
            self.inside_radiation_w,
            self.outside_solar_w,
            self.inside_solar_w,
            self.storage_change_j,
        ];
        if self.outside_c < ABSOLUTE_ZERO_C
            || self.inside_c < ABSOLUTE_ZERO_C
            || !transfers.into_iter().all(f64::is_finite)
        {
            return Err(RoomError::NumericalRange);
        }
        Ok(())
    }
}

struct Grid {
    cells: usize,
    initial_c: f64,
    cell_capacity: f64,
    face_conductance: f64,
    solar_weight: f64,
    transmittance: f64,
}

fn check_ratio(ratio: f64) -> Result<(), RoomError> {
    let limit = f64::EPSILON.sqrt();
    if !(limit..=limit.recip()).contains(&ratio) {
        return Err(RoomError::NumericalRange);
    }
    Ok(())
}

impl Construction {
    fn grid(self, step_s: f64, solar_absorptance: f64) -> Result<Grid, RoomError> {
        match self {
            Self::Opaque {
                thickness_m,
                conductivity_w_per_m_k,
                density_kg_per_m3,
                specific_heat_j_per_kg_k,
                cells,
                initial_temperature_c,
                solar_weight,
            } => {
                positive(thickness_m, "thickness_m")?;
                positive(conductivity_w_per_m_k, "conductivity_w_per_m_k")?;
                positive(density_kg_per_m3, "density_kg_per_m3")?;
                positive(specific_heat_j_per_kg_k, "specific_heat_j_per_kg_k")?;
                require(cells > 0, "cells")?;
                temperature(initial_temperature_c, "initial_temperature_c")?;
                nonnegative(solar_weight, "solar_weight")?;
                let width = coefficient(thickness_m / f64::from(cells))?;
                let volumetric_capacity =
                    coefficient(density_kg_per_m3 * specific_heat_j_per_kg_k)?;
                let cell_capacity = coefficient(volumetric_capacity * width)?;
                let conductance = coefficient(conductivity_w_per_m_k / width)?;
                let storage_rate = coefficient(cell_capacity / step_s)?;
                check_ratio(conductance / storage_rate)?;
                Ok(Grid {
                    cells: usize::from(cells),
                    initial_c: initial_temperature_c,
                    cell_capacity,
                    face_conductance: coefficient(2.0 * conductance)?,
                    solar_weight,
                    transmittance: 0.0,
                })
            }
            Self::Glazing {
                resistance_m2_k_per_w,
                solar_transmittance,
            } => {
                positive(resistance_m2_k_per_w, "resistance_m2_k_per_w")?;
                nonnegative(solar_transmittance, "solar_transmittance")?;
                require(
                    solar_transmittance + solar_absorptance <= 1.0,
                    "glazing optical fractions",
                )?;
                Ok(Grid {
                    cells: 0,
                    initial_c: 0.0,
                    cell_capacity: 0.0,
                    face_conductance: coefficient(resistance_m2_k_per_w.recip())?,
                    solar_weight: 0.0,
                    transmittance: solar_transmittance,
                })
            }
        }
    }
}

impl Surface {
    fn validated_grid(self, step_s: f64) -> Result<Grid, RoomError> {
        let inside = self.inside;
        let outside = self.outside;
        positive(self.area_m2, "area_m2")?;
        positive(inside.convection_w_per_m2_k, "inside convection")?;
        nonnegative(inside.radiation_w_per_m2_k, "inside radiation")?;
        nonnegative(outside.convection_w_per_m2_k, "outside convection")?;
        nonnegative(outside.radiation_w_per_m2_k, "outside radiation")?;
        require(
            (0.0..=1.0).contains(&self.solar_absorptance),
            "solar_absorptance",
        )?;
        let grid = self.construction.grid(step_s, self.solar_absorptance)?;
        let exterior = outside.convection_w_per_m2_k + outside.radiation_w_per_m2_k;
        let interior = inside.convection_w_per_m2_k + inside.radiation_w_per_m2_k;
        // Extreme ratios can round the temperature drop to zero.
        if exterior > 0.0 {
            check_ratio(grid.face_conductance / exterior)?;
        }
        check_ratio(grid.face_conductance / interior)?;
        coefficient(self.area_m2 * grid.face_conductance)?;
        if grid.transmittance > 0.0 {
            coefficient(self.area_m2 * grid.transmittance)?;
        }
        Ok(grid)
    }
}

// T[i] = offset[i] + fraction[i] * T[i+1], relative to the old air temperature.
#[derive(Debug)]
struct Factor {
    inverse: f64,
    fraction: f64,
}

impl Factor {
    fn new(upstream: f64, edge: f64) -> Result<Self, RoomError> {
        let inverse = coefficient((upstream + edge).recip())?;
        let fraction = coefficient(edge * inverse)?;
        Ok(Self { inverse, fraction })
    }
}

/// Conductances after eliminating the layers and their faces.
#[derive(Debug, Default)]
pub(super) struct Coupling {
    pub air: f64,
    pub radiant: f64,
    pub between: f64,
}

#[derive(Debug)]
pub(super) struct Layer {
    area: f64,
    outside: Film,
    inside: Film,
    absorptance: f64,
    pub(super) transmitting_area: f64,
    pub(super) solar_share: f64,
    face_conductance: f64,
    cell_capacity: f64,
    storage_rate: f64,
    outside_factor: Factor,
    factors: Vec<Factor>,
    inside_inverse: f64,
    temperatures: Vec<f64>,
    scratch: Vec<f64>,
    outside_offset: f64,
    inside_offset: f64,
    next: SurfaceStep,
}

impl Layer {
    pub(super) fn new(
        surface: Surface,
        step_s: f64,
        coupling: &mut Coupling,
    ) -> Result<Self, RoomError> {
        let grid = surface.validated_grid(step_s)?;
        let area = surface.area_m2;
        let outside = surface.outside;
        let inside = surface.inside;
        let face_conductance = grid.face_conductance;
        let cells = grid.cells;
        let storage_rate = grid.cell_capacity / step_s;

        let mut upstream = outside.convection_w_per_m2_k + outside.radiation_w_per_m2_k;
        let outside_factor = Factor::new(upstream, face_conductance)?;
        upstream *= outside_factor.fraction;
        let mut factors = Vec::with_capacity(cells);
        for i in 0..cells {
            // The final cell centre is half a cell from the inside face.
            let edge = if i + 1 == cells {
                face_conductance
            } else {
                face_conductance * 0.5
            };
            upstream += storage_rate;
            let factor = Factor::new(upstream, edge)?;
            upstream = coefficient(upstream * factor.fraction)?;
            factors.push(factor);
        }

        let hc = inside.convection_w_per_m2_k;
        let hr = inside.radiation_w_per_m2_k;
        let inside_inverse = coefficient((upstream + hc + hr).recip())?;
        coupling.air += area * hc * (upstream * inside_inverse);
        coupling.radiant += area * hr * (upstream * inside_inverse);
        coupling.between += area * hc * (hr * inside_inverse);

        Ok(Self {
            area,
            outside,
            inside,
            absorptance: surface.solar_absorptance,
            transmitting_area: area * grid.transmittance,
            solar_share: grid.solar_weight,
            face_conductance,
            cell_capacity: grid.cell_capacity,
            storage_rate,
            outside_factor,
            factors,
            inside_inverse,
            temperatures: vec![grid.initial_c; cells],
            scratch: vec![0.0; cells],
            outside_offset: 0.0,
            inside_offset: 0.0,
            next: SurfaceStep::default(),
        })
    }

    pub(super) fn temperatures_c(&self) -> &[f64] {
        &self.temperatures
    }

    // Eliminate cells from outside in, leaving one load per room node.
    pub(super) fn prepare(
        &mut self,
        input: SurfaceInput,
        old_air: f64,
        transmitted_w: f64,
    ) -> (f64, f64) {
        let absorbed = self.absorptance * input.irradiance_w_per_m2;
        let (outside_solar, inside_solar) = if self.temperatures.is_empty() {
            (0.5 * absorbed, 0.5 * absorbed)
        } else {
            (absorbed, transmitted_w * self.solar_share / self.area)
        };
        self.next.outside_solar_w = self.area * outside_solar;
        self.next.inside_solar_w = self.area * inside_solar;

        let mut flux = self.outside.convection_w_per_m2_k * (input.outside_air_c - old_air)
            + self.outside.radiation_w_per_m2_k * (input.outside_radiant_c - old_air)
            + outside_solar;
        self.outside_offset = flux * self.outside_factor.inverse;
        flux *= self.outside_factor.fraction;
        for ((offset, &old), factor) in self
            .scratch
            .iter_mut()
            .zip(&self.temperatures)
            .zip(&self.factors)
        {
            flux += self.storage_rate * (old - old_air);
            *offset = flux * factor.inverse;
            flux *= factor.fraction;
        }
        self.inside_offset = (flux + inside_solar) * self.inside_inverse;
        let source = self.area * self.inside_offset;
        (
            source * self.inside.convection_w_per_m2_k,
            source * self.inside.radiation_w_per_m2_k,
        )
    }

    pub(super) fn finish(
        &mut self,
        input: SurfaceInput,
        old_air: f64,
        solution: &Solution,
    ) -> Result<&SurfaceStep, RoomError> {
        let hc = self.inside.convection_w_per_m2_k;
        let hr = self.inside.radiation_w_per_m2_k;
        let inside = self.inside_offset
            + (hc * solution.air_delta + hr * solution.radiant_delta) * self.inside_inverse;
        let mut relative = inside;
        let mut total_change_k = 0.0;
        for ((value, &old), factor) in self
            .scratch
            .iter_mut()
            .zip(&self.temperatures)
            .zip(&self.factors)
            .rev()
        {
            relative = *value + factor.fraction * relative;
            *value = old_air + relative;
            if *value < ABSOLUTE_ZERO_C {
                return Err(RoomError::NumericalRange);
            }
            total_change_k += *value - old;
        }
        let outside = self.outside_offset + self.outside_factor.fraction * relative;

        let step = &mut self.next;
        step.inside_c = old_air + inside;
        step.outside_c = old_air + outside;
        // For massless glass the opposite face replaces the adjacent cell.
        let inner = self.scratch.last().copied().unwrap_or(step.outside_c);
        let outer = self.scratch.first().copied().unwrap_or(step.inside_c);
        step.outside_conduction_w = self.area * self.face_conductance * (step.outside_c - outer);
        step.inside_conduction_w = self.area * self.face_conductance * (inner - step.inside_c);
        step.outside_convection_w =
            self.area * self.outside.convection_w_per_m2_k * (input.outside_air_c - step.outside_c);
        step.outside_radiation_w = self.area
            * self.outside.radiation_w_per_m2_k
            * (input.outside_radiant_c - step.outside_c);
        step.inside_convection_w = self.area * hc * (inside - solution.air_delta);
        step.inside_radiation_w = self.area * hr * (inside - solution.radiant_delta);
        step.storage_change_j = self.area * self.cell_capacity * total_change_k;
        step.validate()?;
        Ok(step)
    }

    pub(super) fn commit(&mut self) -> SurfaceStep {
        mem::swap(&mut self.temperatures, &mut self.scratch);
        self.next
    }
}
