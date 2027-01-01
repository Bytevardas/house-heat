//! Compute passive midnight states with the host compiler before building Wasm.
//! Reuse the solver sources directly because a package cannot depend on itself.
#[path = "src/lib.rs"]
pub mod thermal;

use courtyard::{Design, Options, history::warm_up_design, weather::Day};
use std::{env, fmt::Write, fs, path::PathBuf, thread};
use thermal::{ABSOLUTE_ZERO_C, courtyard, network, room};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo::rerun-if-changed=src");
    if env::var("CARGO_CFG_TARGET_ARCH")? != "wasm32" {
        return Ok(());
    }

    generate(Design::Courtyard, "midnights.rs")?;
    generate(Design::River, "river.rs")
}

fn generate(design: Design, filename: &str) -> Result<(), Box<dyn std::error::Error>> {
    let runs: Vec<_> = Day::selectable()
        .iter()
        .map(|day| {
            thread::spawn(move || {
                warm_up_design(
                    design,
                    day,
                    design.history_days(),
                    Options::default().initial_c,
                )
            })
        })
        .collect();

    // Debug formatting round-trips binary64 temperatures. Keep catalog order
    // independent of the order in which the workers finish.
    let mut states = String::from("&[\n");
    for (day, run) in Day::selectable().iter().zip(runs) {
        let midnight = run.join().expect("weather simulation panicked")?;
        writeln!(states, "({}, &{:?}),", day.id(), midnight.temperatures_c())?;
    }
    states.push_str("]\n");
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo build directory"));
    fs::write(out.join(filename), states)?;
    Ok(())
}
