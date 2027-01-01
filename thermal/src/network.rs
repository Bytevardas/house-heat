//! Simultaneous fixed-step heat balances. A surface's inside faces `zone`.
//! Its outside faces another zone or a prescribed environment.
//! All indices refer to the order passed to [Network::new].
mod control;

use crate::ABSOLUTE_ZERO_C;
use crate::room::surface::Layer;
use crate::room::{
    Construction, Cooling, Film, RoomError, RoomInput, Surface, SurfaceInput, SurfaceStep,
    coefficient, nonnegative, positive, require, temperature,
};
use control::System;

#[derive(Clone, Copy, Debug)]
pub struct Zone {
    pub volume_m3: f64,
    pub initial_air_c: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Boundary {
    pub zone: usize,
    /// Only opaque layers can separate two rooms. List each partition once.
    pub other_zone: Option<usize>,
    pub surface: Surface,
    /// Relative share of the other room's admitted sunlight. Zero outdoors.
    pub other_solar_weight: f64,
}

/// One balanced pair. Equal mass flows in opposite directions, each in kg/s.
#[derive(Clone, Copy, Debug)]
pub struct Mixing {
    pub a: usize,
    pub b: usize,
    pub kg_per_s: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct ZoneInput {
    pub air: RoomInput,
    /// Shortwave entering through unglazed openings, in addition to pane transmission.
    pub aperture_solar_w: f64,
}

/// End-of-step powers. Positive mixing and ventilation heat the air.
/// Cooling is positive extraction. Only the total integrates from startup.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ZoneStep {
    pub air_c: f64,
    /// Film-weighted enclosure temperature. Uses local air if all radiant films are zero.
    pub radiant_c: f64,
    pub ventilation_w: f64,
    pub mixing_w: f64,
    pub transmitted_solar_w: f64,
    /// Simultaneous request with all enabled capacities unlimited this step.
    pub cooling_demand_w: f64,
    pub cooling_w: f64,
    pub cooling_j: f64,
    pub total_cooling_j: f64,
    pub unmet_k: f64,
    pub air_storage_j: f64,
    /// Air storage minus integrated net input to the air.
    pub residual_j: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Balance {
    /// Air and solids, counting each shared construction once.
    pub storage_change_j: f64,
    pub residual_j: f64,
    pub cooling_w: f64,
    pub cooling_demand_w: f64,
    pub cooling_j: f64,
    pub total_cooling_j: f64,
}

#[derive(Clone)]
struct Partition {
    boundary: Boundary,
    layer: Layer,
    inside_response: f64,
    outside_response: f64,
    cross_response: f64,
}

impl Partition {
    // Add the film equations H(Tnode − Tface) after eliminating the faces.
    fn couple(&self, system: &mut System, count: usize) {
        let Boundary {
            zone,
            other_zone,
            surface,
            ..
        } = self.boundary;
        let area = surface.area_m2;
        let nodes = |i: usize, film: Film| {
            [
                (i, film.convection_w_per_m2_k),
                (i + count, film.radiation_w_per_m2_k),
            ]
        };
        let inner = nodes(zone, surface.inside);
        for (i, h) in inner {
            system.add(i, i, area * h);
            for (j, g) in inner {
                system.add(i, j, -area * h * self.inside_response * g);
            }
        }
        let Some(other) = other_zone else { return };
        let outer = nodes(other, surface.outside);
        for (i, h) in outer {
            system.add(i, i, area * h);
            for (j, g) in outer {
                system.add(i, j, -area * h * self.outside_response * g);
            }
            for (j, g) in inner {
                let mutual = -area * h * self.cross_response * g;
                system.add(i, j, mutual);
                system.add(j, i, mutual);
            }
        }
    }

    fn forcing(&self, input: SurfaceInput, air: f64, radiant: f64) -> SurfaceInput {
        if self.boundary.other_zone.is_none() {
            return input;
        }
        SurfaceInput {
            outside_air_c: air,
            outside_radiant_c: radiant,
            irradiance_w_per_m2: 0.0,
        }
    }
}

#[derive(Clone)]
pub struct Network {
    step_s: f64,
    steps: u64,
    specific_heat: f64,
    capacity: Vec<f64>,
    air: Vec<f64>,
    partitions: Vec<Partition>,
    receivers: Vec<f64>,
    system: System,
    admitted: Vec<f64>,
    zones: Vec<ZoneStep>,
    next: Vec<ZoneStep>,
    reports: Vec<SurfaceStep>,
}

impl Network {
    /// Start 1–256 zones and all layers at their specified temperatures.
    /// The dense workspace is bounded. An empty surface list models air alone.
    pub fn new(
        step_s: f64,
        air_density_kg_per_m3: f64,
        air_specific_heat_j_per_kg_k: f64,
        zones: &[Zone],
        boundaries: &[Boundary],
    ) -> Result<Self, RoomError> {
        positive(step_s, "step_s")?;
        positive(air_density_kg_per_m3, "air_density_kg_per_m3")?;
        positive(air_specific_heat_j_per_kg_k, "air_specific_heat_j_per_kg_k")?;
        let n = zones.len();
        require((1..=256).contains(&n), "zone count (1–256)")?;
        let mut capacity = Vec::with_capacity(n);
        for zone in zones {
            temperature(zone.initial_air_c, "initial_air_c")?;
            positive(zone.volume_m3, "volume_m3")?;
            let mass = coefficient(zone.volume_m3 * air_density_kg_per_m3)?;
            let heat = coefficient(mass * air_specific_heat_j_per_kg_k)?;
            coefficient(heat / step_s)?;
            capacity.push(heat);
        }
        let mut partitions = Vec::with_capacity(boundaries.len());
        let mut receivers = vec![0.0; n];
        for &boundary in boundaries {
            let Boundary {
                zone,
                other_zone,
                surface,
                other_solar_weight,
            } = boundary;
            require(zone < n, "zone")?;
            nonnegative(other_solar_weight, "other_solar_weight")?;
            if let Some(other) = other_zone {
                require(other < n && zone != other, "other_zone")?;
                positive(surface.outside.convection_w_per_m2_k, "other convection")?;
                require(
                    matches!(surface.construction, Construction::Opaque { .. })
                        && surface.solar_absorptance == 0.0,
                    "shared construction",
                )?;
                receivers[other] += other_solar_weight;
            } else {
                require(other_solar_weight == 0.0, "other_solar_weight")?;
            }
            let (layer, _) = Layer::new(surface, step_s)?;
            receivers[zone] += layer.solar_share;
            let (inside_response, outside_response, cross_response) = layer.response();
            partitions.push(Partition {
                boundary,
                layer,
                inside_response,
                outside_response,
                cross_response,
            });
        }
        for area in &receivers {
            nonnegative(*area, "total solar weight")?;
        }
        for p in &mut partitions {
            let b = &mut p.boundary;
            if p.layer.solar_share > 0.0 {
                p.layer.solar_share = coefficient(p.layer.solar_share / receivers[b.zone])?;
            }
            if let Some(other) = b.other_zone
                && b.other_solar_weight > 0.0
            {
                b.other_solar_weight = coefficient(b.other_solar_weight / receivers[other])?;
            }
            require(
                p.layer.transmitting_area == 0.0 || receivers[b.zone] > 0.0,
                "solar_weight",
            )?;
        }
        Ok(Self {
            step_s,
            steps: 0,
            specific_heat: air_specific_heat_j_per_kg_k,
            capacity,
            air: zones.iter().map(|z| z.initial_air_c).collect(),
            partitions,
            receivers,
            system: System::new(n),
            admitted: vec![0.0; n],
            zones: Vec::with_capacity(n),
            next: vec![ZoneStep::default(); n],
            reports: Vec::with_capacity(boundaries.len()),
        })
    }

    pub fn elapsed_s(&self) -> f64 {
        self.steps as f64 * self.step_s
    }
    pub(crate) fn steps(&self) -> u64 {
        self.steps
    }
    pub fn air_c(&self, index: usize) -> f64 {
        self.air[index]
    }
    /// Cell centres, other zone or exterior first.
    pub fn temperatures_c(&self, index: usize) -> &[f64] {
        self.partitions[index].layer.temperatures_c()
    }
    /// Empty until the first successful step.
    pub fn zone_steps(&self) -> &[ZoneStep] {
        &self.zones
    }
    /// Both conduction powers point from the exterior or other zone toward the
    /// inside. A shared layer stores the difference times the step duration.
    pub fn surface_steps(&self) -> &[SurfaceStep] {
        &self.reports
    }

    /// Load stored temperatures into a fresh network. Reports, time and
    /// cooling integrals belong to the new run.
    pub(crate) fn initialise_temperatures(&mut self, values: &[f64]) -> Result<(), RoomError> {
        let count = self.air.len()
            + self
                .partitions
                .iter()
                .map(|p| p.layer.temperatures_c().len())
                .sum::<usize>();
        require(
            self.steps == 0 && values.len() == count,
            "network initial state",
        )?;
        for &value in values {
            temperature(value, "network initial temperature")?;
        }
        let (air, mut rest) = values.split_at(self.air.len());
        self.air.copy_from_slice(air);
        for partition in &mut self.partitions {
            let (profile, tail) = rest.split_at(partition.layer.temperatures_c().len());
            partition.layer.initialise_profile(profile);
            rest = tail;
        }
        Ok(())
    }

    // Only the preset's massless projected areas can change between poses.
    pub(crate) fn set_area(&mut self, index: usize, area: f64) {
        let p = &mut self.partitions[index];
        let Construction::Glazing {
            solar_transmittance,
            ..
        } = p.boundary.surface.construction
        else {
            unreachable!()
        };
        p.boundary.surface.area_m2 = area;
        p.layer.transmitting_area = area * solar_transmittance;
        p.layer.set_massless_area(area);
    }

    /// Supply zones and surfaces in construction order. Shared boundaries require
    /// zero irradiance and valid temperatures, which the solve replaces with
    /// the other zone's values. Failure leaves all published state, reports,
    /// cooling totals and elapsed time intact.
    pub fn step(
        &mut self,
        zones: &[ZoneInput],
        surfaces: &[SurfaceInput],
        mixing: &[Mixing],
    ) -> Result<Balance, RoomError> {
        require(
            zones.len() == self.air.len() && surfaces.len() == self.partitions.len(),
            "input count",
        )?;
        let next_time = (self.steps + 1) as f64 * self.step_s;
        if !next_time.is_finite() || next_time <= self.elapsed_s() {
            return Err(RoomError::NumericalRange);
        }
        // A common origin makes a uniform equilibrium exact, including shared layers.
        let origin = self.air[0];
        self.assemble(zones, surfaces, mixing, origin)?;
        self.system.solve(zones, origin)?;
        let result = self.recover(zones, surfaces, mixing, origin)?;
        self.reports.clear();
        for p in &mut self.partitions {
            self.reports.push(p.layer.commit());
        }
        for (air, next) in self.air.iter_mut().zip(&self.next) {
            *air = next.air_c;
        }
        self.zones.clone_from(&self.next);
        self.steps += 1;
        Ok(result)
    }

    fn assemble(
        &mut self,
        zones: &[ZoneInput],
        surfaces: &[SurfaceInput],
        mixing: &[Mixing],
        origin: f64,
    ) -> Result<(), RoomError> {
        let n = zones.len();
        let sys = &mut self.system;
        sys.clear();
        self.next.fill(ZoneStep::default());
        for (i, z) in zones.iter().enumerate() {
            let a = z.air;
            temperature(a.outdoor_air_c, "outdoor_air_c")?;
            nonnegative(a.internal_gain_w, "internal_gain_w")?;
            nonnegative(a.air_changes_per_hour, "air_changes_per_hour")?;
            nonnegative(z.aperture_solar_w, "aperture_solar_w")?;
            require(
                z.aperture_solar_w == 0.0 || self.receivers[i] > 0.0,
                "solar_weight",
            )?;
            if let Cooling::On {
                setpoint_c,
                capacity_w,
            } = a.cooling
            {
                temperature(setpoint_c, "setpoint_c")?;
                positive(capacity_w, "capacity_w")?;
            }
            let storage = self.capacity[i] / self.step_s;
            let inlet = self.capacity[i] * a.air_changes_per_hour / 3600.0;
            if a.air_changes_per_hour > 0.0 {
                coefficient(inlet)?;
            }
            sys.add(i, i, storage + inlet);
            sys.source(
                i,
                storage * (self.air[i] - origin)
                    + a.internal_gain_w
                    + inlet * (a.outdoor_air_c - origin),
            );
            self.admitted[i] = z.aperture_solar_w;
        }
        for (i, &Mixing { a, b, kg_per_s }) in mixing.iter().enumerate() {
            require(a < n && b < n && a != b, "mixing endpoints")?;
            require(
                !mixing[..i]
                    .iter()
                    .any(|m| (m.a == a && m.b == b) || (m.a == b && m.b == a)),
                "duplicate mixing",
            )?;
            nonnegative(kg_per_s, "kg_per_s")?;
            let h = kg_per_s * self.specific_heat;
            if kg_per_s > 0.0 {
                coefficient(h)?;
            }
            sys.add(a, a, h);
            sys.add(b, b, h);
            sys.add(a, b, -h);
            sys.add(b, a, -h);
        }
        for (p, &input) in self.partitions.iter().zip(surfaces) {
            input.validate()?;
            let b = p.boundary;
            require(
                b.other_zone.is_none() || input.irradiance_w_per_m2 == 0.0,
                "interior irradiance",
            )?;
            let transmitted = p.layer.transmitting_area * input.irradiance_w_per_m2;
            self.admitted[b.zone] += transmitted;
            self.next[b.zone].transmitted_solar_w += transmitted;
        }
        for (p, &input) in self.partitions.iter_mut().zip(surfaces) {
            let b = p.boundary;
            p.couple(sys, n);
            let solar = b
                .other_zone
                .map_or(0.0, |j| self.admitted[j] * b.other_solar_weight);
            let forcing = p.forcing(input, origin, origin);
            let (air, radiant) = p
                .layer
                .prepare(forcing, origin, self.admitted[b.zone], solar);
            sys.source(b.zone, air);
            sys.source(n + b.zone, radiant);
            if let Some(other) = b.other_zone {
                let source = p.layer.outside_offset() * b.surface.area_m2;
                sys.source(other, source * b.surface.outside.convection_w_per_m2_k);
                sys.source(n + other, source * b.surface.outside.radiation_w_per_m2_k);
            }
        }
        for i in 0..n {
            if self.capacity[i] / self.step_s / coefficient(sys.diagonal(i))? < f64::EPSILON.sqrt()
            {
                return Err(RoomError::NumericalRange);
            }
        }
        Ok(())
    }

    fn recover(
        &mut self,
        zones: &[ZoneInput],
        surfaces: &[SurfaceInput],
        mixing: &[Mixing],
        origin: f64,
    ) -> Result<Balance, RoomError> {
        let n = zones.len();
        let sys = &self.system;
        let dt = self.step_s;
        let mut balance = Balance::default();
        let mut external = 0.0;
        for (i, (r, z)) in self.next.iter_mut().zip(zones).enumerate() {
            r.air_c = origin + sys.temperature[i];
            r.radiant_c = origin + sys.temperature[i + n];
            r.air_storage_j = self.capacity[i] * (r.air_c - self.air[i]);
            r.cooling_w = sys.delivered[i];
            r.cooling_demand_w = sys.demand[i];
            r.cooling_j = r.cooling_w * dt;
            r.total_cooling_j =
                self.zones.get(i).map_or(0.0, |old| old.total_cooling_j) + r.cooling_j;
            if let Cooling::On {
                setpoint_c,
                capacity_w,
            } = z.air.cooling
            {
                let difference = r.air_c - setpoint_c;
                r.unmet_k = difference.max(0.0);
                if (r.cooling_w > 0.0 && difference < -1e-8)
                    || (r.cooling_w < capacity_w && difference > 1e-8)
                {
                    return Err(RoomError::NumericalRange);
                }
            }
            if r.air_c < ABSOLUTE_ZERO_C
                || r.radiant_c < ABSOLUTE_ZERO_C
                || !r.total_cooling_j.is_finite()
            {
                return Err(RoomError::NumericalRange);
            }
            r.ventilation_w = self.capacity[i] * z.air.air_changes_per_hour / 3600.0
                * (z.air.outdoor_air_c - r.air_c);
            let input = r.ventilation_w + z.air.internal_gain_w - r.cooling_w;
            r.residual_j = r.air_storage_j - input * dt;
            external += input + self.admitted[i];
            balance.storage_change_j += r.air_storage_j;
            balance.cooling_demand_w += r.cooling_demand_w;
            balance.cooling_w += r.cooling_w;
            balance.cooling_j += r.cooling_j;
            balance.total_cooling_j += r.total_cooling_j;
        }
        for &Mixing { a, b, kg_per_s } in mixing {
            let flow = kg_per_s * self.specific_heat * (self.next[b].air_c - self.next[a].air_c);
            self.next[a].mixing_w += flow;
            self.next[b].mixing_w -= flow;
        }
        for (p, &input) in self.partitions.iter_mut().zip(surfaces) {
            let b = p.boundary;
            let mut forcing = input;
            if let Some(other) = b.other_zone {
                // Reuse the one-room sweep with the newly solved second reservoir.
                let second = self.next[other];
                forcing = p.forcing(input, second.air_c, second.radiant_c);
                let solar = self.admitted[other] * b.other_solar_weight;
                p.layer
                    .prepare(forcing, origin, self.admitted[b.zone], solar);
            }
            let s = p.layer.finish(
                forcing,
                origin,
                sys.temperature[b.zone],
                sys.temperature[b.zone + n],
            )?;
            self.next[b.zone].residual_j -= dt * s.inside_convection_w;
            if let Some(other) = b.other_zone {
                self.next[other].residual_j += dt * s.outside_convection_w;
            } else {
                external += s.outside_convection_w
                    + s.outside_radiation_w
                    + b.surface.area_m2 * b.surface.solar_absorptance * input.irradiance_w_per_m2;
            }
            balance.storage_change_j += s.storage_change_j;
            check_balance(
                s.storage_change_j - dt * (s.outside_conduction_w - s.inside_conduction_w),
                s.storage_change_j,
            )?;
        }
        for r in &mut self.next {
            r.residual_j -= r.mixing_w * dt;
            check_balance(r.residual_j, r.air_storage_j)?;
        }
        balance.residual_j = balance.storage_change_j - dt * external;
        check_balance(balance.residual_j, balance.storage_change_j)?;
        if !balance.cooling_demand_w.is_finite() || !balance.total_cooling_j.is_finite() {
            return Err(RoomError::NumericalRange);
        }
        Ok(balance)
    }
}

fn check_balance(residual: f64, storage: f64) -> Result<(), RoomError> {
    if !residual.is_finite() || residual.abs() > 1e-4 + f64::EPSILON.sqrt() * storage.abs() {
        return Err(RoomError::NumericalRange);
    }
    Ok(())
}
