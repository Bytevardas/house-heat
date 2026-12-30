use super::{RoomError, ZoneInput, coefficient};
use crate::room::Cooling;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Idle,
    Holding,
    Limited,
}

/// Dense system for the small set of air and radiant nodes left after elimination.
/// First Z rows are air, last Z rows are enclosure longwave balances.
#[derive(Clone)]
pub(super) struct System {
    matrix: Vec<f64>,
    load: Vec<f64>,
    scratch: Vec<f64>,
    mode: Vec<Mode>,
    pub temperature: Vec<f64>,
    pub demand: Vec<f64>,
    pub delivered: Vec<f64>,
}

impl System {
    pub fn new(zones: usize) -> Self {
        let n = 2 * zones;
        Self {
            matrix: vec![0.0; n * n],
            load: vec![0.0; n],
            scratch: vec![0.0; n * n],
            mode: vec![Mode::Idle; zones],
            temperature: vec![0.0; n],
            demand: vec![0.0; zones],
            delivered: vec![0.0; zones],
        }
    }

    pub fn clear(&mut self) {
        self.matrix.fill(0.0);
        self.load.fill(0.0);
    }

    pub fn add(&mut self, i: usize, j: usize, value: f64) {
        self.matrix[i * self.load.len() + j] += value;
    }

    pub fn source(&mut self, i: usize, watts: f64) {
        self.load[i] += watts;
    }

    pub fn diagonal(&self, i: usize) -> f64 {
        self.matrix[i * self.load.len() + i]
    }

    fn constrained_solve(&mut self, zones: &[ZoneInput], origin: f64) -> Result<(), RoomError> {
        let n = self.load.len();
        self.scratch.copy_from_slice(&self.matrix);
        self.temperature.copy_from_slice(&self.load);
        for (i, zone) in zones.iter().enumerate() {
            let Cooling::On {
                setpoint_c,
                capacity_w,
            } = zone.air.cooling
            else {
                continue;
            };
            match self.mode[i] {
                Mode::Idle => (),
                Mode::Limited => self.temperature[i] -= capacity_w,
                Mode::Holding => {
                    let row = &mut self.scratch[i * n..(i + 1) * n];
                    row.fill(0.0);
                    row[i] = 1.0;
                    self.temperature[i] = setpoint_c - origin;
                }
            }
        }
        // Positive pivots follow from the passive conductances and air storage.
        let x = &mut self.temperature;
        for i in 0..n {
            let (top, below) = self.scratch.split_at_mut((i + 1) * n);
            let row = &top[i * n..];
            let pivot = coefficient(row[i])?;
            for (j, other) in below.chunks_exact_mut(n).enumerate() {
                if other[i] == 0.0 {
                    continue;
                }
                let factor = other[i] / pivot;
                for k in i + 1..n {
                    other[k] -= factor * row[k];
                }
                x[i + 1 + j] -= factor * x[i];
            }
        }
        for i in (0..n).rev() {
            let row = &self.scratch[i * n..(i + 1) * n];
            for j in i + 1..n {
                x[i] -= row[j] * x[j];
            }
            x[i] /= row[i];
            if !x[i].is_finite() {
                return Err(RoomError::NumericalRange);
            }
        }
        Ok(())
    }

    // Holding a setpoint replaces the air balance in scratch. The residual
    // of the original row gives the power needed to hold that temperature.
    fn holding_power_w(&self, zone: usize) -> Result<f64, RoomError> {
        let n = self.load.len();
        let row = &self.matrix[zone * n..(zone + 1) * n];
        let power = self.load[zone]
            - row
                .iter()
                .zip(&self.temperature)
                .map(|(h, t)| h * t)
                .sum::<f64>();
        if !power.is_finite() {
            return Err(RoomError::NumericalRange);
        }
        Ok(power)
    }

    pub fn solve(&mut self, zones: &[ZoneInput], origin: f64) -> Result<(), RoomError> {
        let n = self.load.len();
        for i in zones.len()..n {
            if self.diagonal(i) == 0.0 {
                // An enclosure with no radiant films has no radiant unknown.
                self.add(i, i, 1.0);
                self.add(i, i - zones.len(), -1.0);
            }
        }
        self.mode.fill(Mode::Idle);
        self.delivered.fill(0.0);
        let mut unlimited = true;
        loop {
            for (mode, zone) in self.mode.iter_mut().zip(zones) {
                if *mode != Mode::Limited && matches!(zone.air.cooling, Cooling::On { .. }) {
                    *mode = Mode::Holding;
                }
            }
            // Releasing a pin that needs heat can only cool the free nodes.
            loop {
                self.constrained_solve(zones, origin)?;
                let mut released = false;
                for (i, zone) in zones.iter().enumerate() {
                    let Cooling::On { capacity_w, .. } = zone.air.cooling else {
                        continue;
                    };
                    self.delivered[i] = match self.mode[i] {
                        Mode::Idle => 0.0,
                        Mode::Limited => capacity_w,
                        Mode::Holding => {
                            let power = self.holding_power_w(i)?;
                            if power < 0.0 {
                                self.mode[i] = Mode::Idle;
                                released = true;
                            }
                            power
                        }
                    };
                }
                if !released {
                    break;
                }
            }
            if unlimited {
                self.demand.copy_from_slice(&self.delivered);
                unlimited = false;
            }
            // Limiting a cooler can only warm neighbours. Retry even idle pins.
            let mut limited = false;
            for (i, zone) in zones.iter().enumerate() {
                if let Cooling::On { capacity_w, .. } = zone.air.cooling
                    && self.delivered[i] > capacity_w
                {
                    self.mode[i] = Mode::Limited;
                    limited = true;
                }
            }
            if !limited {
                return Ok(());
            }
        }
    }
}
