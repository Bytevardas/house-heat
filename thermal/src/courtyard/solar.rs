//! Constructed equinox irradiance. No dependence on renderer lighting or time.
use super::geometry::{Face, Normal, OPENINGS, Plane, SHADES, Shade};
use std::f64::consts::TAU;

const SUNRISE_HOUR: f64 = 6.0;
pub(super) const DAYLIGHT_S: u32 = 12 * 3600;

/// Sun vector in east, north, up at Lisbon, zero declination, local solar hours.
pub fn sun(hour: f64) -> [f64; 3] {
    let latitude = 38.72_f64.to_radians();
    let angle = TAU * (hour / 24.0 - 0.5);
    [
        -angle.sin(),
        -latitude.sin() * angle.cos(),
        latitude.cos() * angle.cos(),
    ]
}

// Outward axis, sign, strip index axis, exact integration axis. Integrate
// along X across narrow cedar fins on the south and louvers on the deck.
fn axes(normal: Normal) -> (usize, f64, usize, usize) {
    match normal {
        Normal::East => (0, 1.0, 1, 2),
        Normal::West => (0, -1.0, 1, 2),
        Normal::North => (1, 1.0, 0, 2),
        Normal::South => (1, -1.0, 2, 0),
        Normal::Up => (2, 1.0, 1, 0),
        Normal::Down => (2, -1.0, 0, 1),
    }
}

/// Fraction of a rectangular plane in beam sunlight. Integrate the union of
/// projected shadow intervals along evenly spaced strips. Zero strips skips shade.
pub fn sunlit(plane: Plane, sun: [f64; 3], shades: &[Shade], strips: usize) -> f64 {
    beam_fraction(plane, sun, shades, strips, &mut Vec::new())
}

fn beam_fraction(
    plane: Plane,
    sun: [f64; 3],
    shades: &[Shade],
    strips: usize,
    shadows: &mut Vec<(f64, f64)>,
) -> f64 {
    let (depth, sign, u, v) = axes(plane.normal);
    if sign * sun[depth] <= 1e-10 || sun[2] <= 1e-10 {
        return 0.0;
    }
    if strips == 0 {
        return 1.0;
    }
    let mut blocked = 0.0;
    for i in 0..strips {
        let x = plane.min[u] + (plane.max[u] - plane.min[u]) * (i as f64 + 0.5) / strips as f64;
        shadows.clear();
        for shade in shades {
            // Intersect the strip and depth intervals first. Project
            // the remaining box extent back onto the receiving strip.
            let a = (shade.min[depth] - plane.min[depth]) / sun[depth];
            let b = (shade.max[depth] - plane.min[depth]) / sun[depth];
            let mut start = a.min(b).max(0.0);
            let mut end = a.max(b);
            if end <= start + 1e-8 {
                continue;
            }
            if sun[u].abs() > 1e-10 {
                let left = (shade.min[u] - x) / sun[u];
                let right = (shade.max[u] - x) / sun[u];
                start = start.max(left.min(right));
                end = end.min(left.max(right));
            } else if x < shade.min[u] || x > shade.max[u] {
                continue;
            }
            if end <= start + 1e-8 {
                continue;
            }
            let low = (shade.min[v] - (sun[v] * start).max(sun[v] * end)).max(plane.min[v]);
            let high = (shade.max[v] - (sun[v] * start).min(sun[v] * end)).min(plane.max[v]);
            if high > low {
                shadows.push((low, high));
            }
        }
        shadows.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        let mut last = plane.min[v];
        for &(low, high) in shadows.iter() {
            blocked += (high - low.max(last)).max(0.0);
            last = last.max(high);
        }
    }
    (1.0 - blocked / ((plane.max[v] - plane.min[v]) * strips as f64)).clamp(0.0, 1.0)
}

/// Beam, isotropic sky and ground reflection in W/m². Only beam is obstructed.
pub fn irradiance(plane: Plane, hour: f64, strips: usize) -> f64 {
    projected(plane, hour, strips, &mut Vec::new())
}

fn projected(plane: Plane, hour: f64, strips: usize, shadows: &mut Vec<(f64, f64)>) -> f64 {
    let direction = sun(hour);
    if direction[2] <= 1e-10 {
        return 0.0;
    }
    let (axis, sign, ..) = axes(plane.normal);
    let incidence = (sign * direction[axis]).max(0.0);
    let vertical = if axis == 2 { sign } else { 0.0 };
    let wave = (TAU * (hour / 24.0 - 0.5)).cos();
    let beam = 600.0 * wave;
    let diffuse = 90.0 * wave;
    let horizontal = beam * direction[2] + diffuse;
    beam * incidence * beam_fraction(plane, direction, SHADES, strips, shadows)
        + diffuse * (1.0 + vertical) / 2.0
        + 0.2 * horizontal * (1.0 - vertical) / 2.0
}

/// Tabulate only daylight. Both endpoints are dark.
pub(super) struct Daylight {
    interval_s: f64,
    samples: Vec<f64>,
}

impl Daylight {
    pub fn new(plane: Plane, interval_s: u32, strips: usize) -> Self {
        let mut shadows = Vec::new();
        let samples = (0..=DAYLIGHT_S / interval_s)
            .map(|i| {
                projected(
                    plane,
                    SUNRISE_HOUR + f64::from(i * interval_s) / 3600.0,
                    strips,
                    &mut shadows,
                )
            })
            .collect();
        Self {
            interval_s: f64::from(interval_s),
            samples,
        }
    }

    /// Average the exposed strips around the actual hole. The glazing itself
    /// may be recessed or raised relative to this plane.
    pub fn opaque(face: &Face, interval_s: u32, strips: usize) -> Self {
        let mut plane = face.plane;
        let (_, _, u, v) = axes(plane.normal);
        let Some(cut) = OPENINGS.iter().find_map(|opening| face.cutout(opening)) else {
            return Self::new(plane, interval_s, strips);
        };
        let net = plane.area() - cut.area();
        let mut samples = vec![0.0; (DAYLIGHT_S / interval_s + 1) as usize];
        for axis in [u, v] {
            let mut lower = plane;
            lower.max[axis] = cut.min[axis];
            let mut upper = plane;
            upper.min[axis] = cut.max[axis];
            for strip in [lower, upper] {
                let fraction = strip.area() / net;
                if fraction <= 0.0 {
                    continue;
                }
                let daylight = Self::new(strip, interval_s, strips);
                for (sum, value) in samples.iter_mut().zip(daylight.samples) {
                    *sum += value * fraction;
                }
            }
            plane.min[axis] = cut.min[axis];
            plane.max[axis] = cut.max[axis];
        }
        Self {
            interval_s: f64::from(interval_s),
            samples,
        }
    }

    pub fn at(&self, second: f64) -> f64 {
        let sunrise_s = SUNRISE_HOUR * 3600.0;
        let sunset_s = sunrise_s + f64::from(DAYLIGHT_S);
        if !(sunrise_s..sunset_s).contains(&second) {
            return 0.0;
        }
        let offset = (second - sunrise_s) / self.interval_s;
        let i = offset.floor() as usize;
        self.samples[i] * (1.0 - offset.fract()) + self.samples[i + 1] * offset.fract()
    }
}
