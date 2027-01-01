//! One house per Wasm instance. All buffers are owned by Rust. Copy values
//! before the next export call and reacquire memory.buffer after allocations.

use super::spatial::{AirMap, Checkpoint};
use super::{Controls, Design, House, Inputs, Weather, history};
use crate::courtyard::geometry::{Kind, Normal};
use crate::network::{Balance, Network};
use crate::room::{Cooling, RoomError};
use std::cell::RefCell;
use std::fmt::Write;

const STEPS_PER_DAY: u32 = 8_640;
const STEP_S: f64 = 10.0;

thread_local! {
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

/// Only the current day is seekable. Leave the immutable daylight tables,
/// geometry and scratch inputs where they are when restoring its left endpoint.
struct Midnight {
    network: Network,
    inputs: Inputs,
    air: Checkpoint,
    interval: Option<(Controls, Balance)>,
}

struct Session {
    house: House,
    air: AirMap,
    weather: Weather,
    midnight: Midnight,
    interval: Option<(Controls, Balance)>,
    catalog: String,
    readings: Vec<f64>,
}

impl Session {
    fn new(weather: Weather, design: Design, versioned: bool) -> Result<Self, RoomError> {
        let (house, air) = history::start_design(design, weather)?;
        let catalog = catalog(&house, versioned)?;
        let midnight = Midnight {
            network: house.network.clone(),
            inputs: house.current.clone(),
            air: air.checkpoint(),
            interval: None,
        };
        Ok(Self {
            house,
            air,
            weather,
            midnight,
            interval: None,
            catalog,
            readings: Vec::new(),
        })
    }

    fn step(&self) -> f64 {
        self.house.network.elapsed_s() / STEP_S
    }

    fn advance(&mut self, count: u32, controls: Controls) -> Result<f64, RoomError> {
        for _ in 0..count {
            let balance = self.house.step(self.weather, controls)?;
            self.air.advance(&self.house)?;
            self.interval = Some((controls, balance));
            if self.step() % f64::from(STEPS_PER_DAY) == 0.0 {
                self.midnight = Midnight {
                    network: self.house.network.clone(),
                    inputs: self.house.current.clone(),
                    air: self.air.checkpoint(),
                    interval: self.interval,
                };
            }
        }
        Ok(self.step())
    }

    fn rewind(&mut self) -> f64 {
        self.house.network = self.midnight.network.clone();
        self.house.current = self.midnight.inputs.clone();
        self.air.restore(&self.midnight.air);
        self.interval = self.midnight.interval;
        self.step()
    }

    fn cells(&mut self) -> *const f64 {
        self.readings.clear();
        for cell in self.air.cells() {
            self.readings.extend([
                cell.zone as f64,
                cell.west,
                cell.south,
                cell.east,
                cell.north,
                cell.capacity_j_per_k,
            ]);
        }
        self.readings.as_ptr()
    }

    fn field(&mut self) -> *const f64 {
        self.readings.clear();
        self.readings.push(self.air.steps() as f64);
        self.readings.extend_from_slice(self.air.temperatures_c());
        self.readings.as_ptr()
    }

    fn conditions(&mut self) -> *const f64 {
        let hour = (self.house.network.elapsed_s() % 86400.0) / 3600.0;
        let path = self.house.sun_path();
        let [east, north, up] = path.direction(hour);
        let [rise, set] = path.daylight_hours();
        let id = match self.weather {
            Weather::Historical(day) => day.id,
            Weather::Equinox => 0,
            Weather::Warm => 1,
            Weather::Cool => 2,
            Weather::Diffuse => unreachable!("native reference only"),
        };
        let beam = self.house.sunlight.as_ref().map_or_else(
            || super::solar::equinox_beam(hour),
            |light| light.at(hour).direct_normal,
        );
        self.readings.clear();
        self.readings.extend([
            f64::from(id),
            self.weather.outdoor_c(hour),
            east,
            north,
            up,
            rise,
            set,
            beam,
        ]);
        self.readings.as_ptr()
    }

    fn snapshot(&mut self) -> *const f64 {
        let network = self.house.network();
        let data = &mut self.readings;
        data.clear();
        data.push(network.elapsed_s());
        let Some((controls, balance)) = self.interval else {
            data.extend((0..self.house.design.survey().zones.len()).map(|i| network.air_c(i)));
            return data.as_ptr();
        };
        data.extend([
            f64::from(controls.open),
            f64::from(controls.ac),
            balance.storage_change_j,
            balance.residual_j,
            balance.cooling_w,
            balance.cooling_demand_w,
            balance.total_cooling_j,
        ]);
        for (zone, input) in network.zone_steps().iter().zip(self.house.zones()) {
            data.extend([
                zone.air_c,
                zone.radiant_c,
                zone.ventilation_w,
                zone.mixing_w,
                zone.transmitted_solar_w,
                input.aperture_solar_w,
                zone.cooling_demand_w,
                zone.cooling_w,
                zone.total_cooling_j,
                zone.residual_j,
            ]);
        }
        for (patch, report) in self.house.patches().iter().zip(network.surface_steps()) {
            data.extend([
                patch.area_m2(controls.open),
                report.outside_c,
                report.inside_c,
            ]);
        }
        data.as_ptr()
    }
}

// Read the installed capacities even when switched off. These inputs are never stepped.
fn catalog(house: &House, versioned: bool) -> Result<String, RoomError> {
    let survey = house.design.survey();
    let mut rated = Inputs::new(survey, 0);
    rated.set_zone_inputs(survey, 25.0, 0.0, true, house.options.capacity_factor)?;
    let mut text = String::new();
    if versioned {
        text.push_str(match house.design {
            Design::Courtyard => "courtyard 1\n",
            Design::River => "river 1\n",
        });
    }
    for (zone, input) in survey.zones.iter().zip(rated.zones) {
        let capacity = match input.air.cooling {
            Cooling::Off => 0.0,
            Cooling::On { capacity_w, .. } => capacity_w,
        };
        writeln!(text, "{} {capacity}", zone.id).unwrap();
    }
    // The browser checks these names verbatim, independently of Rust enum names.
    for opening in survey.openings {
        let kind = match opening.kind {
            Kind::Fixed => "Fixed",
            Kind::Slider => "Slider",
            Kind::Hinge => "Hinge",
            Kind::Open => "Open",
            Kind::Pocket => "Pocket",
        };
        writeln!(
            text,
            "{} {} {} {kind}",
            opening.id, opening.room, opening.other
        )
        .unwrap();
    }
    for (i, patch) in house.patches().iter().enumerate() {
        let outside = match patch.opening {
            Some(j) => survey.openings[j].other,
            None => survey.faces[i].other,
        };
        let normal = match patch.plane.normal {
            Normal::North => "North",
            Normal::South => "South",
            Normal::East => "East",
            Normal::West => "West",
            Normal::Up => "Up",
            Normal::Down => "Down",
        };
        writeln!(
            text,
            "{} {} {outside} {normal}",
            patch.id, survey.zones[patch.boundary.zone].id
        )
        .unwrap();
    }
    Ok(text)
}

// SAFETY: the dayhouse_ prefix is reserved for these unique exports in this
// standalone module. No pointer or allocation is accepted from the host.
#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_start(weather: f64) -> *const u8 {
    start(weather, Design::Courtyard, false)
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_start_house(weather: f64, house: f64) -> *const u8 {
    let design = match house {
        0.0 => Design::Courtyard,
        1.0 => Design::River,
        _ => return std::ptr::null(),
    };
    start(weather, design, true)
}

fn start(weather: f64, design: Design, versioned: bool) -> *const u8 {
    let weather = match weather {
        0.0 => Weather::Equinox,
        1.0 => Weather::Warm,
        2.0 => Weather::Cool,
        id if id.fract() == 0.0 => {
            let Some(day) = super::weather::Day::find(id as u32) else {
                return std::ptr::null();
            };
            Weather::Historical(day)
        }
        _ => return std::ptr::null(),
    };
    let Ok(session) = Session::new(weather, design, versioned) else {
        return std::ptr::null();
    };
    let address = session.catalog.as_ptr();
    SESSION.set(Some(session));
    address
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_catalog_len() -> usize {
    SESSION.with_borrow(|slot| slot.as_ref().map_or(0, |s| s.catalog.len()))
}

// An i32 parameter would silently truncate fractional JS numbers and turn
// NaN into zero before Rust could reject a malformed batch.
#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_advance(count: f64, open: f64, ac: f64) -> f64 {
    if count.fract() != 0.0
        || !(1.0..=f64::from(STEPS_PER_DAY)).contains(&count)
        || !matches!(open, 0.0 | 1.0)
        || !matches!(ac, 0.0 | 1.0)
    {
        return -1.0;
    }
    let controls = Controls {
        open: open == 1.0,
        ac: ac == 1.0,
    };
    SESSION.with_borrow_mut(|slot| {
        let Some(s) = slot else { return -1.0 };
        let Ok(step) = s.advance(count as u32, controls) else {
            // A spatial failure can leave the house one step ahead. Never expose
            // a partial result. Retry starts a fresh session and replays inputs.
            *slot = None;
            return -1.0;
        };
        step
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_rewind() -> f64 {
    SESSION.with_borrow_mut(|slot| slot.as_mut().map_or(-1.0, Session::rewind))
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_snapshot() -> *const f64 {
    SESSION.with_borrow_mut(|slot| slot.as_mut().map_or(std::ptr::null(), Session::snapshot))
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_cells() -> *const f64 {
    SESSION.with_borrow_mut(|slot| slot.as_mut().map_or(std::ptr::null(), Session::cells))
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_field() -> *const f64 {
    SESSION.with_borrow_mut(|slot| slot.as_mut().map_or(std::ptr::null(), Session::field))
}

#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_conditions() -> *const f64 {
    SESSION.with_borrow_mut(|slot| slot.as_mut().map_or(std::ptr::null(), Session::conditions))
}

// All reports above reuse one buffer. Its length is in f64 values.
#[unsafe(no_mangle)]
pub extern "C" fn dayhouse_snapshot_len() -> usize {
    SESSION.with_borrow(|slot| slot.as_ref().map_or(0, |s| s.readings.len()))
}
