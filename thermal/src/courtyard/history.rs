//! Only temperatures carry physical memory across the passive warm-up.
//! Restore them into a fresh solver so its clock, reports and cooling start clean.
use super::{Design, House, Options, Weather, spatial::AirMap, weather::Day};
use crate::room::{RoomError, require};

#[cfg(not(target_arch = "wasm32"))]
use super::{Controls, samples::HISTORIES};

#[cfg(not(target_arch = "wasm32"))]
pub const WARM_UP_DAYS: usize = 13;

#[cfg(not(target_arch = "wasm32"))]
impl Design {
    /// Shortest whole-day history passing the 10 °C versus 40 °C sensitivity study.
    pub fn history_days(self) -> usize {
        match self {
            Self::Courtyard => WARM_UP_DAYS,
            Self::River => 1,
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub struct Midnight {
    design: Design,
    day: &'static Day,
    temperatures: Vec<f64>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Midnight {
    pub fn temperatures_c(&self) -> &[f64] {
        &self.temperatures
    }

    pub fn start(&self) -> Result<(House, AirMap), RoomError> {
        from_midnight(self.design, self.day, &self.temperatures)
    }
}

/// Use a suffix of the city's consecutive history, oldest first. Each local
/// date needs new solar tables, while the network and air field continue.
#[cfg(not(target_arch = "wasm32"))]
pub fn warm_up(day: &'static Day, count: usize, initial_c: f64) -> Result<Midnight, RoomError> {
    warm_up_design(Design::Courtyard, day, count, initial_c)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn warm_up_design(
    design: Design,
    day: &'static Day,
    count: usize,
    initial_c: f64,
) -> Result<Midnight, RoomError> {
    let (_, history) = HISTORIES
        .iter()
        .find(|(id, _)| *id == day.id)
        .ok_or(RoomError::InvalidInput("missing weather history"))?;
    require(
        (1..=history.len()).contains(&count),
        "weather history length",
    )?;
    let days = &history[history.len() - count..];
    let options = Options {
        initial_c,
        ..Options::default()
    };
    let mut house = House::for_design(design, options, Weather::Historical(&days[0]))?;
    let mut air = AirMap::new(&house)?;
    for (index, date) in days.iter().enumerate() {
        let weather = Weather::Historical(date);
        if index > 0 {
            let network = house.network;
            house = House::for_design(design, options, weather)?;
            house.network = network;
        }
        for _ in 0..(86400.0 / options.step_s) as usize {
            house.step_interval(weather, Controls::default(), false)?;
            air.advance(&house)?;
        }
    }
    // One profile per physical construction, including shared slabs. Glazing
    // has no storage. Face powers and radiant nodes are algebraic outputs.
    let network = house.network();
    let mut values: Vec<_> = (0..design.survey().zones.len())
        .map(|i| network.air_c(i))
        .collect();
    for i in 0..house.patches().len() {
        values.extend_from_slice(network.temperatures_c(i));
    }
    values.extend_from_slice(air.temperatures_c());
    Ok(Midnight {
        design,
        day,
        temperatures: values,
    })
}

/// Initialise a selectable scenario. Constructed cases retain their uniform start.
pub fn start(weather: Weather) -> Result<(House, AirMap), RoomError> {
    start_design(Design::Courtyard, weather)
}

pub fn start_design(design: Design, weather: Weather) -> Result<(House, AirMap), RoomError> {
    let Weather::Historical(day) = weather else {
        let house = House::for_design(design, Options::default(), weather)?;
        let air = AirMap::new(&house)?;
        return Ok((house, air));
    };
    historical_start(design, day)
}

#[cfg(not(target_arch = "wasm32"))]
fn historical_start(design: Design, day: &'static Day) -> Result<(House, AirMap), RoomError> {
    warm_up_design(
        design,
        day,
        design.history_days(),
        Options::default().initial_c,
    )?
    .start()
}

#[cfg(target_arch = "wasm32")]
fn historical_start(design: Design, day: &'static Day) -> Result<(House, AirMap), RoomError> {
    static MIDNIGHTS: &[(u32, &[f64])] = include!(concat!(env!("OUT_DIR"), "/midnights.rs"));
    static RIVER: &[(u32, &[f64])] = include!(concat!(env!("OUT_DIR"), "/river.rs"));
    let states = match design {
        Design::Courtyard => MIDNIGHTS,
        Design::River => RIVER,
    };
    let (_, temperatures) = states
        .iter()
        .find(|(id, _)| *id == day.id)
        .ok_or(RoomError::InvalidInput("missing weather history"))?;
    from_midnight(design, day, temperatures)
}

fn from_midnight(
    design: Design,
    day: &'static Day,
    values: &[f64],
) -> Result<(House, AirMap), RoomError> {
    let mut house = House::for_design(design, Options::default(), Weather::Historical(day))?;
    let mut air = AirMap::new(&house)?;
    require(values.len() >= air.cells().len(), "midnight state")?;
    let (network, columns) = values.split_at(values.len() - air.cells().len());
    house.network.initialise_temperatures(network)?;
    air.initialise_temperatures(columns)?;
    Ok((house, air))
}
