//! One common-start day. Temperatures and powers are endpoint snapshots.
//! Cooling energy integrates every step from local midnight.
use dayhouse_thermal::courtyard::{Controls, Design, Weather, history, weather::Day};
use std::io::{BufWriter, Write, stdout};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let weather = match args.first().map(String::as_str) {
        Some("warm") => Weather::Warm,
        Some("cool") => Weather::Cool,
        Some("equinox") | None => Weather::Equinox,
        Some(id) => Weather::Historical(Day::find(id.parse()?).ok_or("unknown historical day")?),
    };
    let open = match args.get(1).map(String::as_str) {
        Some("open") => true,
        Some("closed") | None => false,
        _ => return Err("ventilation must be closed or open".into()),
    };
    let ac = match args.get(2).map(String::as_str) {
        Some("on") => true,
        Some("off") | None => false,
        _ => return Err("AC must be off or on".into()),
    };
    let design = match args.get(3).map(String::as_str) {
        Some("courtyard") | None => Design::Courtyard,
        Some("river") => Design::River,
        _ => return Err("unknown house".into()),
    };
    if args.len() > 4 {
        return Err(
            "usage: courtyard [equinox|warm|cool|day-id] [closed|open] [off|on] [courtyard|river]"
                .into(),
        );
    }
    let (mut house, _) = history::start_design(design, weather)?;
    let mut output = BufWriter::new(stdout().lock());
    writeln!(
        output,
        "end_s,id,air_C,radiant_C,ventilation_W,mixing_W,transmitted_W,free_solar_W,demand_W,cooling_W,unmet_K,cooling_kWh,house_cooling_W,house_cooling_kWh"
    )?;
    while house.network().elapsed_s() < 86400.0 {
        let total = house.step(weather, Controls { open, ac })?;
        let network = house.network();
        if network.elapsed_s() % 60.0 != 0.0 {
            continue;
        }
        for (i, r) in network.zone_steps().iter().enumerate() {
            writeln!(
                output,
                "{},{},{:.5},{:.5},{:.4},{:.4},{:.4},{:.4},{:.4},{:.4},{:.5},{:.7},{:.4},{:.7}",
                network.elapsed_s(),
                design.survey().zones[i].id,
                r.air_c,
                r.radiant_c,
                r.ventilation_w,
                r.mixing_w,
                r.transmitted_solar_w,
                house.zones()[i].aperture_solar_w,
                r.cooling_demand_w,
                r.cooling_w,
                r.unmet_k,
                r.total_cooling_j / 3.6e6,
                total.cooling_w,
                total.total_cooling_j / 3.6e6
            )?;
        }
    }
    output.flush()?;
    Ok(())
}
