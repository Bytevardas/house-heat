//! Only temperatures carry physical memory across the passive warm-up.
//! Restore them into a fresh solver so its clock, reports and cooling start clean.
use super::{House, Options, Weather, spatial::AirMap, weather::Day};
use crate::room::{RoomError, require};

#[cfg(not(target_arch = "wasm32"))]
use super::{Controls, geometry::ZONES, samples::HISTORIES};

#[cfg(not(target_arch = "wasm32"))]
pub const WARM_UP_DAYS: usize = 13;

#[cfg(not(target_arch = "wasm32"))]
pub struct Midnight {
    day: &'static Day,
    temperatures: Vec<f64>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Midnight {
    pub fn temperatures_c(&self) -> &[f64] {
        &self.temperatures
    }

    pub fn start(&self) -> Result<(House, AirMap), RoomError> {
        from_midnight(self.day, &self.temperatures)
    }
}

/// Use a suffix of the city's consecutive history, oldest first. Each local
/// date needs new solar tables, while the network and air field continue.
#[cfg(not(target_arch = "wasm32"))]
pub fn warm_up(day: &'static Day, count: usize, initial_c: f64) -> Result<Midnight, RoomError> {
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
    let mut house = House::for_weather(options, Weather::Historical(&days[0]))?;
    let mut air = AirMap::new(&house)?;
    for (index, date) in days.iter().enumerate() {
        let weather = Weather::Historical(date);
        if index > 0 {
            let network = house.network;
            house = House::for_weather(options, weather)?;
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
    let mut values: Vec<_> = (0..ZONES.len()).map(|i| network.air_c(i)).collect();
    for i in 0..house.patches().len() {
        values.extend_from_slice(network.temperatures_c(i));
    }
    values.extend_from_slice(air.temperatures_c());
    Ok(Midnight {
        day,
        temperatures: values,
    })
}

/// Initialise a selectable scenario. Constructed cases retain their uniform start.
pub fn start(weather: Weather) -> Result<(House, AirMap), RoomError> {
    let Weather::Historical(day) = weather else {
        let house = House::for_weather(Options::default(), weather)?;
        let air = AirMap::new(&house)?;
        return Ok((house, air));
    };
    historical_start(day)
}

#[cfg(not(target_arch = "wasm32"))]
fn historical_start(day: &'static Day) -> Result<(House, AirMap), RoomError> {
    warm_up(day, WARM_UP_DAYS, Options::default().initial_c)?.start()
}

#[cfg(target_arch = "wasm32")]
fn historical_start(day: &'static Day) -> Result<(House, AirMap), RoomError> {
    static MIDNIGHTS: &[(u32, &[f64])] = include!(concat!(env!("OUT_DIR"), "/midnights.rs"));
    let (_, temperatures) = MIDNIGHTS
        .iter()
        .find(|(id, _)| *id == day.id)
        .ok_or(RoomError::InvalidInput("missing weather history"))?;
    from_midnight(day, temperatures)
}

fn from_midnight(day: &'static Day, values: &[f64]) -> Result<(House, AirMap), RoomError> {
    let mut house = House::for_weather(Options::default(), Weather::Historical(day))?;
    let mut air = AirMap::new(&house)?;
    require(values.len() >= air.cells().len(), "midnight state")?;
    let (network, columns) = values.split_at(values.len() - air.cells().len());
    house.network.initialise_temperatures(network)?;
    air.initialise_temperatures(columns)?;
    Ok((house, air))
}
