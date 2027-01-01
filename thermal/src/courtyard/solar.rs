//! Irradiance and shading on physical planes, independent of the renderer.
use super::geometry::{Face, Normal, Plane, SHADES, Shade};
use super::weather::{Radiation, SunPath};
use super::{Design, river};
use std::f64::consts::TAU;

pub(super) const DAY_S: u32 = 86400;

/// Constructed equinox reference, in local solar hours.
pub fn sun(hour: f64) -> [f64; 3] {
    SunPath::equinox().direction(hour)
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

pub(super) fn equinox_beam(hour: f64) -> f64 {
    600.0 * (TAU * (hour / 24.0 - 0.5)).cos().max(0.0)
}

/// Beam, isotropic sky and ground reflection in W/m². Only beam is obstructed.
pub fn irradiance(plane: Plane, hour: f64, strips: usize) -> f64 {
    Receiver::new(plane, SHADES).projected(hour, None, strips, &mut Vec::new())
}

// A reveal is local to its aperture. Only the four inner edges delimit
// rays from the opening plane to the projecting timber surround.
fn reveals(plane: Plane) -> [Shade; 4] {
    let (depth, sign, u, v) = axes(plane.normal);
    let outer = plane.min[depth] + sign * 0.075;
    let mut block = Shade {
        min: plane.min,
        max: plane.max,
    };
    block.min[depth] = outer.min(plane.min[depth]);
    block.max[depth] = outer.max(plane.min[depth]);
    for axis in [u, v] {
        block.min[axis] -= 10.0;
        block.max[axis] += 10.0;
    }
    let mut walls = [block; 4];
    for (index, axis) in [u, v].into_iter().enumerate() {
        walls[2 * index].max[axis] = plane.min[axis];
        walls[2 * index + 1].min[axis] = plane.max[axis];
    }
    walls
}

#[derive(Clone, Copy)]
struct Receiver<'a> {
    plane: Plane,
    shades: &'a [Shade],
    // Outward normal components for the two unobstructed pitched surfaces.
    pitch: Option<[f64; 2]>,
    reflectance: f64,
}

impl<'a> Receiver<'a> {
    fn new(plane: Plane, shades: &'a [Shade]) -> Self {
        Self {
            plane,
            shades,
            pitch: None,
            reflectance: 0.2,
        }
    }

    fn sky_fraction(self) -> f64 {
        if let Some([_, up]) = self.pitch {
            return (1.0 + up) / 2.0;
        }
        match self.plane.normal {
            Normal::Up => 1.0,
            Normal::Down => 0.0,
            _ => 0.5,
        }
    }

    fn projected(
        self,
        hour: f64,
        path: Option<SunPath>,
        strips: usize,
        shadows: &mut Vec<(f64, f64)>,
    ) -> f64 {
        let direction = path.map_or_else(|| sun(hour), |path| path.direction(hour));
        if direction[2] <= 1e-10 {
            return 0.0;
        }
        let plane = self.plane;
        let exposure = if let Some([east, up]) = self.pitch {
            (east * direction[0] + up * direction[2]).max(0.0)
        } else {
            let (axis, sign, ..) = axes(plane.normal);
            let incidence = (sign * direction[axis]).max(0.0);
            incidence * beam_fraction(plane, direction, self.shades, strips, shadows)
        };
        // Historical bins change discontinuously. Only interpolate geometry across
        // an hour boundary. Keep the original full irradiance table for the demo.
        if path.is_some() {
            return exposure;
        }
        let vertical = 2.0 * self.sky_fraction() - 1.0;
        let beam = equinox_beam(hour);
        let diffuse = 0.15 * beam;
        let horizontal = beam * direction[2] + diffuse;
        beam * exposure
            + diffuse * (1.0 + vertical) / 2.0
            + self.reflectance * horizontal * (1.0 - vertical) / 2.0
    }
}

pub(super) struct Daylight {
    start_s: f64,
    interval_s: f64,
    samples: Vec<f64>,
    sky: f64,
    reflectance: f64,
}

pub(super) struct OpeningLight {
    pub gross: Daylight,
    pub free: Option<Daylight>,
    pub panes: Option<[Daylight; 2]>,
}

#[derive(Clone, Copy, Default)]
pub(super) struct Irradiance {
    pub free: f64,
    pub glass: f64,
    pub frame: f64,
}

impl Irradiance {
    pub fn uniform(incident: f64) -> Self {
        Self {
            free: incident,
            glass: incident,
            frame: incident,
        }
    }
}

impl OpeningLight {
    pub fn new(
        design: Design,
        opening: super::Opening,
        interval_s: u32,
        strips: usize,
        path: Option<SunPath>,
    ) -> Self {
        let plane = opening.plane;
        if design == Design::Courtyard {
            return Self {
                gross: Daylight::new(Receiver::new(plane, SHADES), interval_s, strips, path),
                free: None,
                panes: None,
            };
        }
        let mut shades = river::obstructions(plane);
        shades.extend(reveals(plane));
        let sample = |part| Daylight::new(Receiver::new(part, &shades), interval_s, strips, path);
        let (free, panes) = river::receivers(opening);
        Self {
            gross: sample(plane),
            free: Some(sample(free)),
            panes: panes.map(|pair| pair.map(sample)),
        }
    }

    /// The free side, glass and residual timber partition the same incident
    /// power as the gross receiver, including when strip quadrature is coarse.
    pub fn partition(
        &self,
        gross: f64,
        areas: super::geometry::Areas,
        second: f64,
        radiation: Option<Radiation>,
    ) -> Irradiance {
        let Some(free) = &self.free else {
            return Irradiance::uniform(gross);
        };
        let free = free.at(second, radiation);
        let glass = self.panes.as_ref().map_or(0.0, |[moving, fixed]| {
            let fixed = fixed.at(second, radiation);
            if areas.overlap_m2 > 0.0 {
                return fixed;
            }
            0.5 * (fixed + moving.at(second, radiation))
        });
        let glazing = areas.glass_m2 + areas.overlap_m2;
        let total = gross * (glazing + areas.frame_m2 + areas.free_m2);
        let projected = glass * glazing + free * areas.free_m2;
        if projected > total {
            let scale = total / projected;
            return Irradiance {
                free: free * scale,
                glass: glass * scale,
                frame: 0.0,
            };
        }
        Irradiance {
            free,
            glass,
            frame: (total - projected) / areas.frame_m2,
        }
    }
}

impl Daylight {
    fn empty(receiver: Receiver, interval_s: u32, path: Option<SunPath>) -> Self {
        // The demo's sampling interval divides 12 hours, but may not divide 6.
        // Anchor both dark endpoints at 06:00 and 18:00. Historical days can
        // have sunlight outside that window.
        let (start, duration) = if path.is_some() {
            (0, DAY_S)
        } else {
            (DAY_S / 4, DAY_S / 2)
        };
        Self {
            start_s: f64::from(start),
            interval_s: f64::from(interval_s),
            samples: vec![0.0; (duration / interval_s + 1) as usize],
            sky: receiver.sky_fraction(),
            reflectance: receiver.reflectance,
        }
    }

    fn new(receiver: Receiver, interval_s: u32, strips: usize, path: Option<SunPath>) -> Self {
        let mut table = Self::empty(receiver, interval_s, path);
        let mut shadows = Vec::new();
        for (i, sample) in table.samples.iter_mut().enumerate() {
            let second = table.start_s + i as f64 * table.interval_s;
            *sample = receiver.projected(second / 3600.0, path, strips, &mut shadows);
        }
        table
    }

    /// Average the exposed strips around the actual hole. The glazing itself
    /// may be recessed or raised relative to this plane.
    pub fn opaque(
        design: Design,
        face: &Face,
        interval_s: u32,
        strips: usize,
        path: Option<SunPath>,
    ) -> Self {
        let mut plane = face.plane;
        let (_, _, u, v) = axes(plane.normal);
        let survey = design.survey();
        let local;
        let mut receiver = Receiver::new(plane, survey.shades);
        if design == Design::River {
            local = river::obstructions(plane);
            receiver.shades = &local;
            if plane.normal == Normal::Up {
                let up = 1.0 / river::SLOPE.hypot(1.0);
                let sign = if face.id == "roof-east" { 1.0 } else { -1.0 };
                receiver.pitch = Some([sign * river::SLOPE * up, up]);
            }
            if plane.normal == Normal::Down {
                // Shaded underside. Approximate 1/3 exposure of a 0.06
                // shortwave reflector. The ambient thermal bath stays outdoor.
                receiver.reflectance = 0.02;
            }
        }
        let Some(cut) = survey
            .openings
            .iter()
            .find_map(|opening| face.cutout(opening))
        else {
            return Self::new(receiver, interval_s, strips, path);
        };
        let net = plane.area() - cut.area();
        let mut table = Self::empty(receiver, interval_s, path);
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
                let daylight = Self::new(
                    Receiver {
                        plane: strip,
                        ..receiver
                    },
                    interval_s,
                    strips,
                    path,
                );
                for (sum, value) in table.samples.iter_mut().zip(daylight.samples) {
                    *sum += value * fraction;
                }
            }
            plane.min[axis] = cut.min[axis];
            plane.max[axis] = cut.max[axis];
        }
        table
    }

    pub fn at(&self, second: f64, radiation: Option<Radiation>) -> f64 {
        let offset = (second - self.start_s) / self.interval_s;
        if offset < 0.0 || offset >= (self.samples.len() - 1) as f64 {
            return 0.0;
        }
        let i = offset.floor() as usize;
        let sample =
            self.samples[i] * (1.0 - offset.fract()) + self.samples[i + 1] * offset.fract();
        let Some(r) = radiation else {
            return sample;
        };
        let sky = self.sky;
        r.direct_normal * sample
            + sky * r.diffuse_horizontal
            + (1.0 - sky) * self.reflectance * r.global_horizontal
    }
}
