//! Courtyard House. Fixed geometry, repeating weather and
//! prescribed balanced exchange. Switches apply at the start of an interval.
#[cfg(target_arch = "wasm32")]
mod browser;
pub mod geometry;
pub mod history;
mod samples;
pub mod solar;
pub mod spatial;
pub mod weather;

use crate::network::{Balance, Boundary, Mixing, Network, Zone, ZoneInput};
use crate::room::{
    Construction, Cooling, Film, RoomError, RoomInput, Surface, SurfaceInput, nonnegative,
    positive, require,
};
use geometry::{FACES, Normal, OPENINGS, Plane, ZONES};
use solar::{DAY_S, Daylight};
use std::f64::consts::{PI, TAU};
use weather::{Day, SunPath, Sunlight};

/// Standard dry-air mass per m³, and sensible heat per kg dry air at 0.006 kg/kg.
pub const DENSITY_KG_PER_M3: f64 = 101325.0 / (287.0 * 293.15 * (1.0 + 1.6077687e-5));
pub const SPECIFIC_HEAT_J_PER_KG_K: f64 = 1004.84 + 1858.95 * 0.006;
const BACKGROUND_ACH: f64 = 0.30;
const GROUND_C: f64 = 20.0;
const ROOFLIGHT_ID: &str = "cy-w12";
const GLASS_ABSORPTANCE: f64 = 0.10508254247063453;
const INSIDE: Film = Film {
    convection_w_per_m2_k: 3.0,
    radiation_w_per_m2_k: 5.41027,
};
const OUTSIDE: Film = Film {
    convection_w_per_m2_k: 15.0,
    ..INSIDE
};
const GROUND: Film = Film {
    convection_w_per_m2_k: 4.0,
    radiation_w_per_m2_k: 0.0,
};

#[derive(Clone, Copy, Debug)]
pub enum Weather {
    Equinox,
    Historical(&'static Day),
    Warm,
    Cool,
    /// Controlled reference with diffuse shortwave on roofs and rooflight glass only.
    Diffuse,
}

impl Weather {
    pub fn outdoor_c(self, hour: f64) -> f64 {
        let (mean, swing) = match self {
            Self::Equinox | Self::Diffuse => (25.0, 6.0),
            Self::Historical(day) => return day.outdoor_c(hour),
            Self::Warm => (29.0, 6.0),
            Self::Cool => (19.0, 3.0),
        };
        mean + swing * (TAU * (hour - 15.0) / 24.0).cos()
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Controls {
    pub open: bool,
    pub ac: bool,
}

/// Resolution and scenario assumptions. Equivalent exchange velocities specify
/// one-way volume per second per m² of free opening, with an equal return flow.
#[derive(Clone, Copy, Debug)]
pub struct Options {
    pub step_s: f64,
    pub cell_width_m: f64,
    pub initial_c: f64,
    /// Zero strips turns off beam shading.
    pub shade_strips: usize,
    pub solar_interval_s: u32,
    pub replacement_m_per_s: f64,
    pub mixing_m_per_s: f64,
    pub capacity_factor: f64,
    pub conductivity_factor: f64,
    pub glass_transmittance: f64,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            step_s: 10.0,
            cell_width_m: 0.005,
            initial_c: 25.0,
            shade_strips: 64,
            solar_interval_s: 120,
            replacement_m_per_s: 0.018,
            mixing_m_per_s: 0.025,
            capacity_factor: 1.0,
            conductivity_factor: 1.0,
            glass_transmittance: 0.7495668116798127,
        }
    }
}

fn indoor(id: &str) -> Option<usize> {
    ZONES.iter().position(|z| z.id == id)
}

/// A net surface in network order. For massless elements `surface.area_m2`
/// is the larger endpoint area. Use [Patch::area_m2] for the actual area.
pub struct Patch {
    pub id: String,
    pub boundary: Boundary,
    pub plane: Plane,
    areas: [f64; 2],
    opening: Option<usize>,
    solar: Option<Daylight>,
    ground: bool,
    roof: bool,
}

impl Patch {
    pub fn area_m2(&self, open: bool) -> f64 {
        self.areas[usize::from(open)]
    }

    fn opaque(
        face: &geometry::Face,
        options: Options,
        path: Option<SunPath>,
    ) -> Result<Self, RoomError> {
        let zone = indoor(face.room).ok_or(RoomError::InvalidInput("room"))?;
        let other_zone = indoor(face.other);
        let horizontal = matches!(face.plane.normal, Normal::Up | Normal::Down);
        let (k, density, c) = if horizontal {
            (1.6, 2000.0, 1000.0)
        } else {
            (0.72, 1800.0, 840.0)
        };
        let ground = face.other == geometry::GROUND;
        let exposed = !ground && other_zone.is_none();
        let outside = if ground {
            GROUND
        } else if exposed {
            OUTSIDE
        } else {
            INSIDE
        };
        let cells = (face.thickness_m / options.cell_width_m).ceil();
        require((1.0..=f64::from(u16::MAX)).contains(&cells), "cell width")?;
        let area = face.area_m2;
        let surface = Surface {
            area_m2: area,
            inside: INSIDE,
            outside,
            solar_absorptance: if exposed { 0.55 } else { 0.0 },
            construction: Construction::Opaque {
                thickness_m: face.thickness_m,
                conductivity_w_per_m_k: k * options.conductivity_factor,
                density_kg_per_m3: density,
                specific_heat_j_per_kg_k: c,
                cells: cells as u16,
                initial_temperature_c: options.initial_c,
                solar_weight: area,
            },
        };
        Ok(Self {
            id: face.id.to_owned(),
            plane: face.plane,
            boundary: Boundary {
                zone,
                other_zone,
                surface,
                other_solar_weight: if other_zone.is_some() { area } else { 0.0 },
            },
            areas: [area; 2],
            opening: None,
            ground,
            roof: exposed && face.plane.normal == Normal::Up,
            solar: exposed.then(|| {
                Daylight::opaque(face, options.solar_interval_s, options.shade_strips, path)
            }),
        })
    }

    fn add_opening(patches: &mut Vec<Self>, index: usize, zone: usize, tau: f64) {
        let opening = OPENINGS[index];
        let closed = opening.closed;
        let open = opening.open;
        let parts = [
            (
                "glass",
                [closed.glass_m2, open.glass_m2],
                0.006,
                tau,
                GLASS_ABSORPTANCE,
            ),
            (
                "overlap",
                [closed.overlap_m2, open.overlap_m2],
                0.012,
                tau * tau,
                0.18,
            ),
            ("frame", [closed.frame_m2, open.frame_m2], 0.18, 0.0, 0.55),
        ];
        for (part, areas, resistance, transmission, absorptance) in parts {
            let area = areas[0].max(areas[1]);
            if area == 0.0 {
                continue;
            }
            let radiation = if part == "frame" {
                INSIDE.radiation_w_per_m2_k
            } else {
                5.04958
            };
            let surface = Surface {
                area_m2: area,
                inside: Film {
                    radiation_w_per_m2_k: radiation,
                    ..INSIDE
                },
                outside: Film {
                    radiation_w_per_m2_k: radiation,
                    ..OUTSIDE
                },
                solar_absorptance: absorptance,
                construction: Construction::Glazing {
                    resistance_m2_k_per_w: resistance,
                    solar_transmittance: transmission,
                },
            };
            patches.push(Self {
                id: format!("{}-{part}", opening.id),
                plane: opening.plane,
                boundary: Boundary {
                    zone,
                    other_zone: None,
                    surface,
                    other_solar_weight: 0.0,
                },
                areas,
                opening: Some(index),
                ground: false,
                solar: None,
                roof: opening.id == ROOFLIGHT_ID && part == "glass",
            });
        }
    }
}

struct Aperture {
    index: usize,
    zone: usize,
    daylight: Daylight,
}

#[derive(Clone)]
struct Inputs {
    open: bool,
    zones: Vec<ZoneInput>,
    surfaces: Vec<SurfaceInput>,
    apertures: Vec<f64>,
}

impl Inputs {
    fn set_zone_inputs(
        &mut self,
        outdoor: f64,
        wave: f64,
        ac: bool,
        capacity_factor: f64,
    ) -> Result<(), RoomError> {
        for (input, zone) in self.zones.iter_mut().zip(ZONES) {
            let (gain, capacity) = match zone.id {
                geometry::HALL | geometry::SHOWER => (10.0, 0.0),
                geometry::KITCHEN => (80.0 + 320.0 * wave, 2000.0),
                geometry::LIVING => (40.0 + 160.0 * wave, 3500.0),
                geometry::WC | geometry::LANDING => (5.0, 0.0),
                geometry::UTILITY => (40.0, 0.0),
                geometry::STAIR => (0.0, 0.0),
                geometry::BEDROOM => (140.0 * (1.0 - wave), 2000.0),
                _ => return Err(RoomError::InvalidInput("zone id")),
            };
            let cooling = if ac && capacity > 0.0 {
                Cooling::On {
                    setpoint_c: 25.0,
                    capacity_w: capacity * capacity_factor,
                }
            } else {
                Cooling::Off
            };
            input.air = RoomInput {
                outdoor_air_c: outdoor,
                air_changes_per_hour: BACKGROUND_ACH,
                internal_gain_w: gain,
                cooling,
            };
            input.aperture_solar_w = 0.0;
        }
        Ok(())
    }

    fn new(count: usize) -> Self {
        let zone = ZoneInput {
            air: RoomInput {
                outdoor_air_c: 0.0,
                air_changes_per_hour: 0.0,
                internal_gain_w: 0.0,
                cooling: Cooling::Off,
            },
            aperture_solar_w: 0.0,
        };
        let surface = SurfaceInput {
            outside_air_c: 0.0,
            outside_radiant_c: 0.0,
            irradiance_w_per_m2: 0.0,
        };
        Self {
            open: false,
            zones: vec![zone; ZONES.len()],
            surfaces: vec![surface; count],
            apertures: vec![0.0; OPENINGS.len()],
        }
    }
}

pub struct House {
    sunlight: Option<Sunlight>,
    options: Options,
    network: Network,
    patches: Vec<Patch>,
    mixing: Vec<Mixing>,
    apertures: Vec<Aperture>,
    current: Inputs,
    next: Inputs,
}

impl House {
    pub fn new(options: Options) -> Result<Self, RoomError> {
        Self::for_weather(options, Weather::Equinox)
    }

    /// Historical days bind a particular sun path to the shade tables.
    pub fn for_weather(options: Options, weather: Weather) -> Result<Self, RoomError> {
        geometry::validate().map_err(RoomError::InvalidInput)?;
        positive(options.step_s, "step_s")?;
        positive(options.cell_width_m, "cell_width_m")?;
        positive(options.capacity_factor * 3500.0, "capacity_factor")?;
        require(
            (0.0..=1.0 - GLASS_ABSORPTANCE).contains(&options.glass_transmittance),
            "glass_transmittance",
        )?;
        positive(options.conductivity_factor, "conductivity_factor")?;
        nonnegative(options.mixing_m_per_s, "mixing_m_per_s")?;
        nonnegative(options.replacement_m_per_s, "replacement_m_per_s")?;
        // Retain at least one interior sample in the equinox daylight window.
        require(
            (1..DAY_S / 2).contains(&options.solar_interval_s)
                && (DAY_S / 2).is_multiple_of(options.solar_interval_s)
                && options.shade_strips <= 4096,
            "solar resolution",
        )?;
        let sunlight = match weather {
            Weather::Historical(day) => Some(Sunlight::new(day, options.step_s)?),
            _ => None,
        };
        let path = sunlight.as_ref().map(|light| light.path);
        let zones = ZONES
            .iter()
            .map(|z| Zone {
                volume_m3: z.volume_m3,
                initial_air_c: options.initial_c,
            })
            .collect::<Vec<_>>();
        let mut patches = FACES
            .iter()
            .map(|face| Patch::opaque(face, options, path))
            .collect::<Result<Vec<_>, _>>()?;
        let mut mixing = Vec::new();
        let mut apertures = Vec::new();
        for (index, opening) in OPENINGS.iter().enumerate() {
            let zone = indoor(opening.room).ok_or(RoomError::InvalidInput("opening room"))?;
            if let Some(other) = indoor(opening.other) {
                let flow = options.mixing_m_per_s * opening.open.free_m2 * DENSITY_KG_PER_M3;
                nonnegative(flow * SPECIFIC_HEAT_J_PER_KG_K, "mixing conductance")?;
                mixing.push(Mixing {
                    a: zone,
                    b: other,
                    kg_per_s: flow,
                });
                continue;
            }
            nonnegative(
                3600.0 * options.replacement_m_per_s * opening.open.free_m2,
                "replacement flow",
            )?;
            Patch::add_opening(&mut patches, index, zone, options.glass_transmittance);
            apertures.push(Aperture {
                index,
                zone,
                daylight: Daylight::new(
                    opening.plane,
                    options.solar_interval_s,
                    options.shade_strips,
                    path,
                ),
            });
        }
        let boundaries = patches.iter().map(|p| p.boundary).collect::<Vec<_>>();
        let network = Network::new(
            options.step_s,
            DENSITY_KG_PER_M3,
            SPECIFIC_HEAT_J_PER_KG_K,
            &zones,
            &boundaries,
        )?;
        Ok(Self {
            options,
            sunlight,
            network,
            mixing,
            apertures,
            current: Inputs::new(patches.len()),
            next: Inputs::new(patches.len()),
            patches,
        })
    }

    pub fn network(&self) -> &Network {
        &self.network
    }

    /// Reports have the same indices. Ignore temperatures for zero-area entries.
    pub fn patches(&self) -> &[Patch] {
        &self.patches
    }

    pub fn mixing(&self) -> &[Mixing] {
        &self.mixing
    }

    /// Forcing from the last successful step, in geometry zone order.
    pub fn zones(&self) -> &[ZoneInput] {
        &self.current.zones[..self.network.zone_steps().len()]
    }

    pub fn surfaces(&self) -> &[SurfaceInput] {
        &self.current.surfaces[..self.network.surface_steps().len()]
    }

    /// Gross incident irradiance in OPENINGS order. Internal links receive zero.
    /// In the diffuse reference the rooflight value applies to glass alone.
    pub fn apertures_w_per_m2(&self) -> &[f64] {
        if self.network.zone_steps().is_empty() {
            return &[];
        }
        &self.current.apertures
    }

    pub fn sun_path(&self) -> SunPath {
        self.sunlight
            .as_ref()
            .map_or_else(SunPath::equinox, |light| light.path)
    }

    /// Repeat weather and internal gains every 24 hours. Each call consumes
    /// just the two target states. Restart with a new house and replay the inputs.
    pub fn step(&mut self, weather: Weather, controls: Controls) -> Result<Balance, RoomError> {
        self.step_interval(weather, controls, true)
    }

    fn step_interval(
        &mut self,
        weather: Weather,
        controls: Controls,
        repeat: bool,
    ) -> Result<Balance, RoomError> {
        let second = match (&self.sunlight, weather) {
            (Some(light), Weather::Historical(day)) if light.day.id == day.id => {
                light.second_at_step(self.network.steps() + 1)
            }
            (Some(_), _) | (None, Weather::Historical(_)) => {
                return Err(RoomError::InvalidInput(
                    "weather changed without rebuilding house",
                ));
            }
            (None, _) => (self.network.elapsed_s() + self.options.step_s) % 86400.0,
        };
        let hour = second / 3600.0;
        let radiation = self.sunlight.as_ref().map(|light| light.at(hour));
        // Only a visible repeat wraps to the same morning. Consecutive days
        // share their actual midnight sample at the last step endpoint.
        let outdoor = match weather {
            Weather::Historical(day) if !repeat && second == 0.0 => day.temperature_c[24],
            _ => weather.outdoor_c(hour),
        };
        let wave = (TAU * (hour - 12.0) / 24.0).cos().max(0.0);
        let next = &mut self.next;
        next.open = controls.open;
        next.set_zone_inputs(outdoor, wave, controls.ac, self.options.capacity_factor)?;
        let diffuse = matches!(weather, Weather::Diffuse);
        let pulse = if (7.0..17.0).contains(&hour) {
            240.0 * (PI * (hour - 7.0) / 10.0).sin().powi(2)
        } else {
            0.0
        };
        for a in &self.apertures {
            let opening = OPENINGS[a.index];
            let free = if controls.open {
                opening.open.free_m2
            } else {
                opening.closed.free_m2
            };
            let incident = match (diffuse, opening.id) {
                (true, ROOFLIGHT_ID) => pulse,
                (true, _) => 0.0,
                (false, _) => a.daylight.at(second, radiation),
            };
            next.apertures[a.index] = incident;
            let input = &mut next.zones[a.zone];
            input.aperture_solar_w += free * incident;
            input.air.air_changes_per_hour +=
                3600.0 * self.options.replacement_m_per_s * free / ZONES[a.zone].volume_m3;
        }
        for (index, p) in self.patches.iter().enumerate() {
            if p.opening.is_some() {
                self.network.set_area(index, p.area_m2(controls.open));
            }
            let ambient = if p.ground { GROUND_C } else { outdoor };
            let incident = if diffuse {
                if p.roof { pulse } else { 0.0 }
            } else if let Some(j) = p.opening {
                next.apertures[j]
            } else {
                p.solar
                    .as_ref()
                    .map_or(0.0, |solar| solar.at(second, radiation))
            };
            next.surfaces[index] = SurfaceInput {
                outside_air_c: ambient,
                outside_radiant_c: ambient,
                irradiance_w_per_m2: incident,
            };
        }
        let balance = self
            .network
            .step(&next.zones, &next.surfaces, &self.mixing)?;
        std::mem::swap(&mut self.current, &mut self.next);
        Ok(balance)
    }
}
