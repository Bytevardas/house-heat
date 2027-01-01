//! Transient heat conduction and sensible heat balances for walls, rooms and coupled zones.

pub mod courtyard;
pub mod network;
pub mod room;

use std::{fmt, mem};

pub(crate) const ABSOLUTE_ZERO_C: f64 = -273.15;

/// Temperatures must be finite and at least −273.15 °C.
/// All other inputs must be finite and positive.
#[derive(Clone, Copy, Debug)]
pub struct WallConfig {
    pub thickness_m: f64,
    pub conductivity_w_per_m_k: f64,
    pub density_kg_per_m3: f64,
    pub specific_heat_j_per_kg_k: f64,
    pub initial_temperature_c: f64,
    pub cells: u16,
    pub step_s: f64,
}

impl WallConfig {
    fn validate(&self) -> Result<(), WallError> {
        for (field, value) in [
            ("thickness_m", self.thickness_m),
            ("conductivity_w_per_m_k", self.conductivity_w_per_m_k),
            ("density_kg_per_m3", self.density_kg_per_m3),
            ("specific_heat_j_per_kg_k", self.specific_heat_j_per_kg_k),
            ("step_s", self.step_s),
        ] {
            if !value.is_finite() || value <= 0.0 {
                return Err(WallError::InvalidInput(field));
            }
        }
        if self.cells == 0 {
            return Err(WallError::InvalidInput("cells"));
        }
        validate_temperature(self.initial_temperature_c, "initial_temperature_c")
    }
}

/// End-of-step fluxes are positive from left to right.
/// A positive energy change means the wall gained heat.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Step {
    pub left_flux_w_per_m2: f64,
    pub right_flux_w_per_m2: f64,
    pub energy_change_j_per_m2: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WallError {
    InvalidInput(&'static str),
    NumericalRange,
}

impl fmt::Display for WallError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(field) => write!(f, "invalid wall input {field}"),
            Self::NumericalRange => f.write_str("wall calculation outside numerical range"),
        }
    }
}

impl std::error::Error for WallError {}

/// A wall with equal-width cells and a fixed time step.
#[derive(Debug)]
pub struct Wall {
    temperatures_c: Vec<f64>,
    scratch: Vec<f64>,
    factors: Vec<f64>,
    cell_capacity_j_per_m2_k: f64,
    surface_conductance_w_per_m2_k: f64,
    step_s: f64,
    steps: u64,
}

fn validate_temperature(value_c: f64, field: &'static str) -> Result<(), WallError> {
    if !value_c.is_finite() || value_c < ABSOLUTE_ZERO_C {
        return Err(WallError::InvalidInput(field));
    }
    Ok(())
}

fn checked_coefficient(value: f64) -> Result<f64, WallError> {
    if !value.is_normal() {
        return Err(WallError::NumericalRange);
    }
    Ok(value)
}

fn thomas_factors(cells: usize, fourier: f64) -> Result<Vec<f64>, WallError> {
    // Keep at least half the digits when adding storage and conduction.
    let limit = f64::EPSILON.sqrt();
    let allowed = limit..=limit.recip();
    let mut factors = Vec::with_capacity(cells);
    let mut previous_factor = 0.0;
    for i in 0..cells {
        // A surface is half a cell away, so it counts twice.
        let weight = 2.0 + f64::from(i == 0) + f64::from(i + 1 == cells);
        if !allowed.contains(&(fourier * weight)) {
            return Err(WallError::NumericalRange);
        }
        let pivot = 1.0 + fourier * (weight - previous_factor);
        previous_factor = fourier / pivot;
        factors.push(previous_factor);
    }
    Ok(factors)
}

impl Wall {
    /// Starts all cells at the same temperature.
    ///
    /// # Errors
    /// Rejects invalid [`WallConfig`] values or poorly scaled coefficients.
    pub fn new(config: WallConfig) -> Result<Self, WallError> {
        config.validate()?;
        let cells = usize::from(config.cells);
        let width_m = checked_coefficient(config.thickness_m / f64::from(config.cells))?;
        let volumetric_capacity =
            checked_coefficient(config.density_kg_per_m3 * config.specific_heat_j_per_kg_k)?;
        let cell_capacity = checked_coefficient(volumetric_capacity * width_m)?;
        let conductance = checked_coefficient(config.conductivity_w_per_m_k / width_m)?;
        let surface_conductance = checked_coefficient(2.0 * conductance)?;
        let fourier = checked_coefficient(conductance * config.step_s)? / cell_capacity;
        let factors = thomas_factors(cells, fourier)?;

        Ok(Self {
            temperatures_c: vec![config.initial_temperature_c; cells],
            scratch: vec![0.0; cells],
            factors,
            cell_capacity_j_per_m2_k: cell_capacity,
            surface_conductance_w_per_m2_k: surface_conductance,
            step_s: config.step_s,
            steps: 0,
        })
    }

    /// Cell centres run left to right at x = (i + ½) × cell width.
    #[must_use]
    pub fn temperatures_c(&self) -> &[f64] {
        &self.temperatures_c
    }

    #[must_use]
    pub fn elapsed_s(&self) -> f64 {
        self.steps as f64 * self.step_s
    }

    /// Takes one backward Euler step. Supply surface temperatures at the new time.
    ///
    /// # Errors
    /// Invalid temperatures or range errors leave the profile and time unchanged.
    pub fn step(&mut self, left_surface_c: f64, right_surface_c: f64) -> Result<Step, WallError> {
        validate_temperature(left_surface_c, "left_surface_c")?;
        validate_temperature(right_surface_c, "right_surface_c")?;
        let next_time_s = (self.steps + 1) as f64 * self.step_s;
        if !next_time_s.is_finite() || next_time_s <= self.elapsed_s() {
            return Err(WallError::NumericalRange);
        }

        // Solving for increments preserves uniform equilibrium exactly.
        let old = &self.temperatures_c;
        let last = old.len() - 1;
        let mut reduced_rhs = 0.0;
        for (i, &temperature) in old.iter().enumerate() {
            let left = if i == 0 {
                2.0 * (left_surface_c - temperature)
            } else {
                old[i - 1] - temperature
            };
            let right = if i == last {
                2.0 * (right_surface_c - temperature)
            } else {
                old[i + 1] - temperature
            };
            reduced_rhs = self.factors[i] * (left + right + reduced_rhs);
            self.scratch[i] = reduced_rhs;
        }

        let mut increment = 0.0;
        let mut total_change_k = 0.0;
        for i in (0..=last).rev() {
            increment = self.scratch[i] + self.factors[i] * increment;
            self.scratch[i] = old[i] + increment;
            // Rounding can make the stored change differ from the increment.
            total_change_k += self.scratch[i] - old[i];
        }

        let conductance = self.surface_conductance_w_per_m2_k;
        let left_flux = conductance * (left_surface_c - self.scratch[0]);
        let right_flux = conductance * (self.scratch[last] - right_surface_c);
        let energy_change = self.cell_capacity_j_per_m2_k * total_change_k;
        if !left_flux.is_finite() || !right_flux.is_finite() || !energy_change.is_finite() {
            return Err(WallError::NumericalRange);
        }

        mem::swap(&mut self.temperatures_c, &mut self.scratch);
        self.steps += 1;
        Ok(Step {
            left_flux_w_per_m2: left_flux,
            right_flux_w_per_m2: right_flux,
            energy_change_j_per_m2: energy_change,
        })
    }
}
