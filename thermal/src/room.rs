//! A well-mixed room with fixed steps and sensible heat exchange.
//! Temperatures must be finite and at least −273.15 °C.

pub(crate) mod surface;

use crate::ABSOLUTE_ZERO_C;
use std::fmt;
use surface::{Coupling, Layer};

pub use surface::{Construction, Film, Surface, SurfaceInput, SurfaceStep};

/// Volume, air properties and time step must be positive.
#[derive(Clone, Copy, Debug)]
pub struct RoomConfig {
    pub volume_m3: f64,
    pub air_density_kg_per_m3: f64,
    pub air_specific_heat_j_per_kg_k: f64,
    pub initial_air_c: f64,
    pub step_s: f64,
}

#[derive(Clone, Copy, Debug)]
pub enum Cooling {
    Off,
    On { setpoint_c: f64, capacity_w: f64 },
}

/// Air exchange and gains must be nonnegative. Cooling is independent.
#[derive(Clone, Copy, Debug)]
pub struct RoomInput {
    /// Inlet temperature for air exchange.
    pub outdoor_air_c: f64,
    /// Balanced exchange, including infiltration.
    pub air_changes_per_hour: f64,
    /// Sensible heat released directly to the air.
    pub internal_gain_w: f64,
    pub cooling: Cooling,
}

/// Powers are end-of-step values. Energies cover one step.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoomStep {
    pub air_c: f64,
    /// Positive when incoming air warms the room.
    pub ventilation_w: f64,
    /// Already included in the solar gain on opaque inside faces.
    pub transmitted_solar_w: f64,
    /// Uncapped power to reach the setpoint this step. Zero when off.
    pub cooling_demand_w: f64,
    /// Delivered cooling, positive for heat removed.
    pub cooling_w: f64,
    pub cooling_j: f64,
    /// Includes air and all opaque layers.
    pub storage_change_j: f64,
    /// Storage change minus net external input.
    pub residual_j: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoomError {
    InvalidInput(&'static str),
    NumericalRange,
}

impl fmt::Display for RoomError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(field) => write!(f, "invalid room input {field}"),
            Self::NumericalRange => f.write_str("room calculation outside numerical range"),
        }
    }
}

impl std::error::Error for RoomError {}

pub(crate) fn require(valid: bool, field: &'static str) -> Result<(), RoomError> {
    if !valid {
        return Err(RoomError::InvalidInput(field));
    }
    Ok(())
}

pub(crate) fn temperature(value: f64, field: &'static str) -> Result<(), RoomError> {
    require(value.is_finite() && value >= ABSOLUTE_ZERO_C, field)
}

pub(crate) fn positive(value: f64, field: &'static str) -> Result<(), RoomError> {
    require(value.is_normal() && value > 0.0, field)
}

pub(crate) fn nonnegative(value: f64, field: &'static str) -> Result<(), RoomError> {
    require(value == 0.0 || (value.is_normal() && value > 0.0), field)
}

pub(crate) fn coefficient(value: f64) -> Result<f64, RoomError> {
    if !value.is_normal() || value < 0.0 {
        return Err(RoomError::NumericalRange);
    }
    Ok(value)
}

impl Cooling {
    fn power(self, air_c: f64, load_w: f64, conductance: f64) -> Result<(f64, f64), RoomError> {
        let Self::On {
            setpoint_c,
            capacity_w,
        } = self
        else {
            return Ok((0.0, 0.0));
        };
        temperature(setpoint_c, "setpoint_c")?;
        positive(capacity_w, "capacity_w")?;
        let required = load_w - conductance * (setpoint_c - air_c);
        if !required.is_finite() {
            return Err(RoomError::NumericalRange);
        }
        // Cancellation can erase a small setpoint change under a large load.
        if required > 0.0 && required <= capacity_w {
            let change = (load_w - required) / conductance;
            if (air_c + change - setpoint_c).abs() > f64::EPSILON.sqrt() {
                return Err(RoomError::NumericalRange);
            }
        }
        let demand = required.max(0.0);
        Ok((demand, demand.min(capacity_w)))
    }
}

struct Solution {
    air_delta: f64,
    radiant_delta: f64,
    cooling_demand_w: f64,
    cooling_w: f64,
}

#[derive(Debug)]
pub struct Room {
    air_c: f64,
    air_capacity_j_per_k: f64,
    step_s: f64,
    steps: u64,
    layers: Vec<Layer>,
    coupling: Coupling,
    reports: Vec<SurfaceStep>,
}

impl Room {
    /// Each layer starts at a uniform temperature. Inputs and reports follow
    /// surface order. An empty slice models air alone.
    ///
    /// # Errors
    /// Rejects invalid inputs or poorly scaled coefficients. Transmitting glass
    /// requires an opaque receiver with positive solar weight.
    pub fn new(config: RoomConfig, surfaces: &[Surface]) -> Result<Self, RoomError> {
        positive(config.volume_m3, "volume_m3")?;
        positive(config.air_density_kg_per_m3, "air_density_kg_per_m3")?;
        positive(
            config.air_specific_heat_j_per_kg_k,
            "air_specific_heat_j_per_kg_k",
        )?;
        positive(config.step_s, "step_s")?;
        temperature(config.initial_air_c, "initial_air_c")?;
        let mass = coefficient(config.air_density_kg_per_m3 * config.volume_m3)?;
        let capacity = coefficient(mass * config.air_specific_heat_j_per_kg_k)?;
        let air_rate = coefficient(capacity / config.step_s)?;

        let mut coupling = Coupling::default();
        let mut layers = Vec::with_capacity(surfaces.len());
        for &surface in surfaces {
            let (layer, conductance) = Layer::new(surface, config.step_s)?;
            layers.push(layer);
            coupling.air += conductance.air;
            coupling.radiant += conductance.radiant;
            coupling.between += conductance.between;
        }
        let total_weight: f64 = layers.iter().map(|layer| layer.solar_share).sum();
        let total_conductance = air_rate + coupling.air + coupling.radiant + coupling.between;
        if !total_conductance.is_finite() || !total_weight.is_finite() {
            return Err(RoomError::NumericalRange);
        }

        if total_weight == 0.0 && layers.iter().any(|layer| layer.transmitting_area > 0.0) {
            return Err(RoomError::InvalidInput("solar_weight"));
        }
        for layer in layers.iter_mut().filter(|layer| layer.solar_share > 0.0) {
            layer.solar_share = coefficient(layer.solar_share / total_weight)?;
        }

        Ok(Self {
            air_c: config.initial_air_c,
            air_capacity_j_per_k: capacity,
            step_s: config.step_s,
            steps: 0,
            layers,
            coupling,
            reports: Vec::with_capacity(surfaces.len()),
        })
    }

    #[must_use]
    pub fn air_c(&self) -> f64 {
        self.air_c
    }

    #[must_use]
    pub fn elapsed_s(&self) -> f64 {
        self.steps as f64 * self.step_s
    }

    /// Opaque cell centres from outside to inside. Glazing has no cells.
    ///
    /// # Panics
    /// Panics if the surface index is out of bounds.
    #[must_use]
    pub fn temperatures_c(&self, index: usize) -> &[f64] {
        self.layers[index].temperatures_c()
    }

    /// Reports from the last successful step, initially empty.
    #[must_use]
    pub fn surface_steps(&self) -> &[SurfaceStep] {
        &self.reports
    }

    /// Advance one fixed step using conditions at its end.
    ///
    /// # Errors
    /// Invalid inputs or numerical range errors leave temperatures, reports
    /// and time unchanged.
    pub fn step(
        &mut self,
        input: RoomInput,
        surfaces: &[SurfaceInput],
    ) -> Result<RoomStep, RoomError> {
        temperature(input.outdoor_air_c, "outdoor_air_c")?;
        nonnegative(input.air_changes_per_hour, "air_changes_per_hour")?;
        nonnegative(input.internal_gain_w, "internal_gain_w")?;
        require(surfaces.len() == self.layers.len(), "surface count")?;
        let next_time_s = (self.steps + 1) as f64 * self.step_s;
        if !next_time_s.is_finite() || next_time_s <= self.elapsed_s() {
            return Err(RoomError::NumericalRange);
        }

        let mut transmitted_solar_w = 0.0;
        for (layer, &boundary) in self.layers.iter().zip(surfaces) {
            boundary.validate()?;
            transmitted_solar_w += layer.transmitting_area * boundary.irradiance_w_per_m2;
        }

        let step = self.solve(input, surfaces, transmitted_solar_w)?;
        self.reports.clear();
        for layer in &mut self.layers {
            self.reports.push(layer.commit());
        }
        self.air_c = step.air_c;
        self.steps += 1;
        Ok(step)
    }

    fn solve(
        &mut self,
        input: RoomInput,
        surfaces: &[SurfaceInput],
        transmitted_solar_w: f64,
    ) -> Result<RoomStep, RoomError> {
        let ventilation_w_per_k = self.air_capacity_j_per_k * input.air_changes_per_hour / 3600.0;
        if input.air_changes_per_hour > 0.0 && !ventilation_w_per_k.is_normal() {
            return Err(RoomError::NumericalRange);
        }
        let mut air_load_w =
            input.internal_gain_w + ventilation_w_per_k * (input.outdoor_air_c - self.air_c);
        let mut radiant_load_w = 0.0;
        for (layer, &boundary) in self.layers.iter_mut().zip(surfaces) {
            let (air, radiant) = layer.prepare(boundary, self.air_c, transmitted_solar_w, 0.0);
            air_load_w += air;
            radiant_load_w += radiant;
        }

        let solution = self.solve_air(
            air_load_w,
            radiant_load_w,
            ventilation_w_per_k,
            input.cooling,
        )?;
        let air_c = self.air_c + solution.air_delta;
        let ventilation_w = ventilation_w_per_k * (input.outdoor_air_c - air_c);
        let cooling_j = self.step_s * solution.cooling_w;
        let mut storage_change_j = self.air_capacity_j_per_k * (air_c - self.air_c);
        let mut net_w = input.internal_gain_w + ventilation_w - solution.cooling_w;
        for (layer, &boundary) in self.layers.iter_mut().zip(surfaces) {
            let surface = layer.finish(
                boundary,
                self.air_c,
                solution.air_delta,
                solution.radiant_delta,
            )?;
            storage_change_j += surface.storage_change_j;
            net_w += surface.external_input_w();
        }

        let residual_j = storage_change_j - self.step_s * net_w;
        // The absolute allowance covers roundoff near equilibrium.
        let tolerance_j = 1e-4 + f64::EPSILON.sqrt() * storage_change_j.abs();
        if air_c < ABSOLUTE_ZERO_C
            || !residual_j.is_finite()
            || !cooling_j.is_finite()
            || residual_j.abs() > tolerance_j
        {
            return Err(RoomError::NumericalRange);
        }

        Ok(RoomStep {
            air_c,
            ventilation_w,
            transmitted_solar_w,
            cooling_demand_w: solution.cooling_demand_w,
            cooling_w: solution.cooling_w,
            cooling_j,
            storage_change_j,
            residual_j,
        })
    }

    fn solve_air(
        &self,
        air_load_w: f64,
        radiant_load_w: f64,
        ventilation_w_per_k: f64,
        cooling: Cooling,
    ) -> Result<Solution, RoomError> {
        // Eliminate the radiant node, which has no heat capacity.
        let Coupling {
            air,
            radiant,
            between,
        } = self.coupling;
        let radiant_total = radiant + between;
        let fraction = if radiant_total > 0.0 {
            between / radiant_total
        } else {
            0.0
        };
        let load_w = air_load_w + fraction * radiant_load_w;
        let storage = self.air_capacity_j_per_k / self.step_s;
        let conductance = coefficient(storage + ventilation_w_per_k + air + fraction * radiant)?;
        if storage / conductance < f64::EPSILON.sqrt() {
            return Err(RoomError::NumericalRange);
        }
        let (cooling_demand_w, cooling_w) = cooling.power(self.air_c, load_w, conductance)?;
        let air_delta = (load_w - cooling_w) / conductance;
        let radiant_delta = if radiant_total > 0.0 {
            (radiant_load_w + between * air_delta) / radiant_total
        } else {
            0.0
        };
        Ok(Solution {
            air_delta,
            radiant_delta,
            cooling_demand_w,
            cooling_w,
        })
    }
}
