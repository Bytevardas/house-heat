//! Local civil days of ERA5 reanalysis. Source hours are in weather/README.md.
use super::samples::DAYS;
use crate::room::{RoomError, require};
use std::f64::consts::TAU;

#[derive(Debug)]
pub struct Day {
    pub(super) id: u32,
    pub(super) latitude: f64,
    pub(super) longitude: f64,
    pub(super) utc_offset_h: f64,
    pub(super) ordinal: u16,
    // Midnight through the following midnight, inclusive.
    pub(super) temperature_c: [f64; 25],
    // Mean W/m² for each local hour, starting with 00:00–01:00.
    pub(super) direct_horizontal: [f64; 24],
    pub(super) diffuse_horizontal: [f64; 24],
}

impl Day {
    pub fn selectable() -> &'static [Self] {
        DAYS
    }

    pub fn id(&self) -> u32 {
        self.id
    }

    pub fn find(id: u32) -> Option<&'static Self> {
        DAYS.iter().find(|day| day.id == id)
    }

    pub(super) fn outdoor_c(&self, hour: f64) -> f64 {
        let hour = hour.rem_euclid(24.0);
        let i = hour as usize;
        self.temperature_c[i] * (1.0 - hour.fract()) + self.temperature_c[i + 1] * hour.fract()
    }
}

#[derive(Clone, Copy)]
pub struct SunPath {
    latitude: f64,
    declination: f64,
    noon: f64,
}

impl SunPath {
    pub fn equinox() -> Self {
        Self {
            latitude: 38.72_f64.to_radians(),
            declination: 0.0,
            noon: 12.0,
        }
    }

    pub fn for_day(day: &Day) -> Self {
        // NOAA fractional-year approximation at local noon (non-leap years).
        let g = TAU * f64::from(day.ordinal - 1) / 365.0;
        let (s, c) = g.sin_cos();
        let (s2, c2) = (2.0 * g).sin_cos();
        let (s3, c3) = (3.0 * g).sin_cos();
        let equation_min =
            229.18 * (0.000075 + 0.001868 * c - 0.032077 * s - 0.014615 * c2 - 0.040849 * s2);
        let declination = 0.006918 - 0.399912 * c + 0.070257 * s - 0.006758 * c2 + 0.000907 * s2
            - 0.002697 * c3
            + 0.00148 * s3;
        Self {
            latitude: day.latitude.to_radians(),
            declination,
            noon: 12.0 + day.utc_offset_h - (4.0 * day.longitude + equation_min) / 60.0,
        }
    }

    /// East, north, up. Geometric sun centre without refraction.
    pub fn direction(self, hour: f64) -> [f64; 3] {
        let angle = TAU * (hour / 24.0 - self.noon / 24.0);
        let (sin_lat, cos_lat) = self.latitude.sin_cos();
        let (sin_dec, cos_dec) = self.declination.sin_cos();
        let along = cos_dec * angle.cos();
        [
            -cos_dec * angle.sin(),
            cos_lat * sin_dec - sin_lat * along,
            sin_lat * sin_dec + cos_lat * along,
        ]
    }

    pub fn daylight_hours(self) -> [f64; 2] {
        let half = (-self.latitude.tan() * self.declination.tan()).acos() * 24.0 / TAU;
        [self.noon - half, self.noon + half]
    }
}

#[derive(Clone, Copy, Default)]
pub(super) struct Radiation {
    pub direct_normal: f64,
    pub diffuse_horizontal: f64,
    pub global_horizontal: f64,
}

pub(super) struct Sunlight {
    pub day: &'static Day,
    pub path: SunPath,
    steps_per_hour: u64,
    mean_up: [f64; 24],
}

impl Sunlight {
    pub fn new(day: &'static Day, step_s: f64) -> Result<Self, RoomError> {
        let path = SunPath::for_day(day);
        let count = 3600.0 / step_s;
        require(
            count.fract() == 0.0 && (1.0..=3600.0).contains(&count),
            "weather step",
        )?;
        let mut mean_up = [0.0; 24];
        for (i, up) in mean_up.iter_mut().enumerate() {
            // Normalise over the same step endpoints the house integrates. Even
            // a partial sunrise hour retains both horizontal energy totals.
            for j in 1..=count as u32 {
                *up += path.direction(i as f64 + f64::from(j) / count)[2].max(0.0) / count;
            }
            require(
                *up > 0.0 || (day.direct_horizontal[i] == 0.0 && day.diffuse_horizontal[i] == 0.0),
                "radiation outside daylight",
            )?;
        }
        Ok(Self {
            day,
            path,
            steps_per_hour: count as u64,
            mean_up,
        })
    }

    pub fn second_at_step(&self, step: u64) -> f64 {
        // Divide last so fractional steps land exactly on hour boundaries.
        let within_day = step % (24 * self.steps_per_hour);
        (within_day * 3600) as f64 / self.steps_per_hour as f64
    }

    pub fn at(&self, hour: f64) -> Radiation {
        let up = self.path.direction(hour)[2];
        if up <= 0.0 {
            return Radiation::default();
        }
        // At an exact hour the completed interval belongs to the preceding bin.
        let i = hour.ceil() as usize - 1;
        let direct_normal = self.day.direct_horizontal[i] / self.mean_up[i];
        let diffuse_horizontal = self.day.diffuse_horizontal[i] * up / self.mean_up[i];
        Radiation {
            direct_normal,
            diffuse_horizontal,
            global_horizontal: direct_normal * up + diffuse_horizontal,
        }
    }
}
