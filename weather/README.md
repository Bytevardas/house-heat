# Historical days for Dayhouse

The viewer bundles 15 January and 15 July 2023 for four cities. They
are individual weather samples. They cannot establish a typical climate,
summer design load or comfort level. Lisbon’s separate equinox demo uses
a constructed temperature curve and idealised sunlight.

## Credit and reuse

Weather data by [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Contains modified Copernicus Climate Change Service information (2023).
Source model [ERA5 hourly data on single levels, ECMWF / C3S](https://doi.org/10.24381/cds.adbb2d47).
The reanalysis assimilates observations into a model. These values represent
grid cells with Open-Meteo’s default land selection and elevation adjustment.
They are estimates, distinct from weather station measurements and from
the building simulation. No endorsement is implied. Neither the European
Commission nor ECMWF is responsible for use of this information.

CC BY permits redistribution and adaptation with credit, a licence link and
notice of modifications. Dayhouse subsets, shifts to civil hours, reformats
and resamples the data. Keep attribution with copies. The [API terms](https://open-meteo.com/en/terms)
separately restrict the free service to noncommercial access. The running
app makes no weather requests.

## Rebuild the samples

From the repository root with Python 3.9+, IANA time zone data, curl and
the project’s pnpm dependencies installed, run the following for a new
noncommercial extraction.

```sh
python3 weather/extract.py "$(mktemp -d)"
```

The argument is a directory for the original JSON responses. Use the same
directory to replay without requests. A fresh archive query may reflect
later revisions. File names combine the city digit, YYYYMMDD and number
of preceding days, for example `420230715-14.json`. One request per city
and season includes every local date from the 1st through the 15th and
the midnight ending the 15th. Only the 15th is selectable.
The script checks the grid, units, timestamps and numeric values before
generating both `thermal/src/courtyard/samples.rs` and `src/weather.json`.
The latter holds display metadata and hourly lows and highs for 00–23.
The 25th temperature is the shared endpoint with the next local date.

| Key | City | Latitude, longitude (° N, ° E) | IANA zone | UTC offset January / July |
| --- | --- | --- | --- | --- |
| 1 | Lisbon | 38.72, −9.14 | Europe/Lisbon | 0 / +1 |
| 2 | Dubai | 25.20, 55.27 | Asia/Dubai | +4 / +4 |
| 3 | London | 51.51, −0.13 | Europe/London | 0 / +1 |
| 4 | Stockholm | 59.33, 18.07 | Europe/Stockholm | +1 / +2 |

## How the house starts

Each historical scenario starts with **13 preceding days**, the 2nd
through the 14th inclusive. The Rust solver starts at 25 °C on the 2nd
and advances 112,320 ten-second intervals without interruption. It uses
each date’s weather, sun path and physical shading. All exterior openings
stay shut and AC stays off. Interior routes, scheduled gains, prescribed
air exchange, mixing and the 20 °C ground bath remain in effect.

This common passive history lets a comparison isolate what happens when
the user changes operation from midnight on the 15th. Occupant behaviour
is unknown. Sustained lack of heating, cooling or window opening can leave
the house very cold or very hot. Do not interpret these runs as observed
indoor conditions or as a normally conditioned home.

We compared uniform 10 and 40 °C seeds across all eight dates, with each
of the four switch combinations from midnight. The limits were 0.05 K in
room or local air, 0.10 K at any solid cell or active face and 0.10 kWh
in cumulative house cooling. Temperatures are displayed to 0.1 °C. The
energy limit is less than one minute at full capacity, including on days
with very little cooling. Worst absolute differences over the visible
day, sampled every step, were as follows.

| Preceding days | Room K | Column K | Solid K | Face K | Cooling kWh |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 4.6567 | 4.9244 | 8.4482 | 7.4474 | 38.3893 |
| 7 | 0.4016 | 0.4243 | 0.7931 | 0.6702 | 3.1576 |
| 12 | 0.0190 | 0.0201 | 0.0377 | 0.0318 | 0.1427 |
| 13 | 0.0103 | 0.0109 | 0.0204 | 0.0173 | 0.0770 |
| 14 | 0.0056 | 0.0059 | 0.0111 | 0.0093 | 0.0415 |

Thirteen was the shortest passing duration tested. Retain the 1st to
reproduce the 14-day comparison. Reassess this choice after changes to
the house, weather library or thermal assumptions.

### Rebuild the midnight states

Install Rust’s `wasm32-unknown-unknown` target once. Run `pnpm build`
or `pnpm dev` from the repository root. Cargo runs `thermal/build.rs` on
the host for Wasm targets. It uses the same Rust model and checked-in
weather as the native CLI. After a solver or weather change, Cargo
regenerates all eight states before compiling the worker. Unchanged
builds reuse Cargo’s output for the current target and profile.

Each state contains the weather ID and 3,838 binary64 temperatures in °C.
Cargo writes `midnights.rs` in its build output directory (`OUT_DIR`).
The worker embeds the states and selectable weather. No generated file
needs to be copied into the repository. A standalone build follows the
same path, including when using a custom target directory.

```sh
cargo build --manifest-path thermal/Cargo.toml --release --locked --offline --target wasm32-unknown-unknown
```

For example, run the same history and visible day natively with
`cargo run --manifest-path thermal/Cargo.toml --release --locked --offline --bin courtyard -- 420230715 closed off`.
The Stockholm bedroom (cy-r07) reaches 31.727 °C at 54,000 s.
The Lisbon equinox demo still starts uniformly at 25 °C without history.

## Clock and radiation

The archive returns UTC. Each chosen local day has 24 hours. Temperature
at 2 m is instantaneous dry-bulb °C, interpolated linearly to 10 s step
ends. During warm-up the last step uses the next date’s midnight.
The visible day repeats, so its last step uses its own first temperature.
An outdoor jump is possible. Materials, indoor air, controls and cumulative
sensible cooling carry over. Restart restores the selected midnight state,
closed and off, with zero visible cooling.

Direct and diffuse radiation are **horizontal** means in W/m² over the
preceding hour. For example, 14:00 UTC in July in Lisbon supplies the
15:00 local temperature and the 14:00–15:00 local radiation. Within each
hour we distribute each horizontal total in proportion to the positive
vertical component of the sun vector at the solver endpoints. Dividing
direct horizontal mean by the hour’s mean positive component gives a
constant daylight direct normal irradiance. Diffuse follows the same
daylight weighting. Both are zero below the horizon. Intrahour variability
is unknown. Beam strength can change at hour boundaries.

The [NOAA fractional-year equations](https://www.gml.noaa.gov/grad/solcalc/solareqns.PDF)
give the declination and equation of time at noon for the non-leap dates.
Use the city coordinates and local offset for solar noon and the geometric
sun centre. No refraction, terrain or neighbouring buildings. The house
interpolates projected beam exposure at 120 s spacing and adds isotropic
diffuse sky and ground reflection (albedo 0.2). No diffuse obstruction.
The renderer uses the same direction. Screen brightness is illustrative.

The 20 °C ground bath, exterior film coefficients, effective exterior
radiant temperature equal to outdoor air, occupancy gains on the same
clock schedule, prescribed exchange, mixing and AC capacities are model
assumptions. No humidity load or weather wind enters the heat balance.
AC delivers sensible cooling, reported separately from electricity use.
The optional airflow illustration has a fixed example wind.
