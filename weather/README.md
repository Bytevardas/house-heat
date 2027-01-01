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
later revisions. Each file is named by a city digit and YYYYMMDD.
The script checks the grid, units, timestamps and numeric values before
generating both `thermal/src/courtyard/samples.rs` and `src/weather.json`.
The latter holds display metadata and hourly lows and highs for 00–23.
The 25th temperature only provides a right endpoint for interpolation.

| Key | City | Latitude, longitude (° N, ° E) | IANA zone | UTC offset January / July |
| --- | --- | --- | --- | --- |
| 1 | Lisbon | 38.72, −9.14 | Europe/Lisbon | 0 / +1 |
| 2 | Dubai | 25.20, 55.27 | Asia/Dubai | +4 / +4 |
| 3 | London | 51.51, −0.13 | Europe/London | 0 / +1 |
| 4 | Stockholm | 59.33, 18.07 | Europe/Stockholm | +1 / +2 |

## Clock and radiation

The archive returns UTC. Each chosen local day has 24 hours. Temperature
at 2 m is instantaneous dry-bulb °C, interpolated linearly to 10 s step
ends. The last step at midnight uses the first sample of the repeated
day. An outdoor jump is possible. Materials, indoor air, controls and
accumulated cooling carry over. No warm-up precedes the common 25 °C start.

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
