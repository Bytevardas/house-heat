//! House selection binds the solver to one immutable physical inventory.
use super::{
    geometry::{self, FACES, Face, OPENINGS, Opening, SHADES, Shade, ZONES, Zone},
    river,
};

/// The attic follows the occupied rooms. It has heat balances but no air map.
pub struct Survey {
    pub zones: &'static [Zone],
    pub occupied: usize,
    pub openings: &'static [Opening],
    pub faces: &'static [Face],
    pub shades: &'static [Shade],
}

impl Survey {
    pub(super) fn indoor(&self, id: &str) -> Option<usize> {
        self.zones.iter().position(|z| z.id == id)
    }
}

const COURTYARD: Survey = Survey {
    zones: ZONES,
    occupied: ZONES.len(),
    openings: OPENINGS,
    faces: FACES,
    shades: SHADES,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Design {
    Courtyard,
    River,
}

impl Design {
    pub fn survey(self) -> &'static Survey {
        match self {
            Self::Courtyard => &COURTYARD,
            Self::River => &river::SURVEY,
        }
    }

    pub(super) fn validate(self) -> Result<(), &'static str> {
        match self {
            Self::Courtyard => geometry::validate(),
            Self::River => river::validate(),
        }
    }
}
