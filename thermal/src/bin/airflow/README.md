# Courtyard House wind field

The native `airflow` binary generates both steady wind states for a single
constructed case. It does not update the thermal model. Run from the project
root with the pinned pnpm toolchain, Rust and the wasm32-unknown-unknown target.

```sh
pnpm install --frozen-lockfile
pnpm build
```

Vite runs the binary in release mode, gzips stdout, writes the compressed
field and SHA-256 integrity string in `thermal/target/`, then bundles the
matching URL and digest. Serve `dist/` at an HTTP origin root. Serve the
`.flow` bytes unchanged, without a Content-Encoding header. The app inflates
those bytes once, on demand. To inspect the raw field independently, run

```sh
cargo run --manifest-path thermal/Cargo.toml --release --locked --offline --bin airflow > /tmp/courtyard.flow.bin
```

## Model

All positions use the architectural survey's east, north, up axes in metres.
The conforming boxes in `domain.rs` are finished air extents and explicit
solid subtractions, split at every edge with additional divisions to a
maximum pitch of 0.30 m. Room numbers correspond to the ordered `ZONES`
array. A doorway is split halfway between adjoining rooms. Every change of
room must be one of the eight allowed connections. The two stair flights
and half landing share a single void, including both open gallery edges.
Terrace and balcony are outside. Wind loading is applied at the full-travel
clear spans, with the entrance leaf and pull obstructing the room downstream.
Closed seals all exterior openings, restores the air formerly occupied by
the swung entrance leaf and retains the interior connections.

Wind is from ENE (67.5° clockwise from north), 2 m/s referenced to 6 m.
Exterior gauge pressure is ½ρU²Cp relative to free static air. The assumed
east, north, west and south Cp are 0.60, 0.05, −0.30 and −0.20, uniform over
each facade. Air density is 1.20430873 kg/m³. These are illustrative
inputs. There is no measured wind history or model of the surroundings.

For a face of area A with signed normal speed u from cell i to neighbour j,

    pᵢ − pⱼ = R d u + k u |u|      Pa
    Qᵢⱼ = A u                      m³/s
    Σⱼ Qᵢⱼ = 0

The distance d joins cell centres or ends at the prescribed exterior plane.
Bulk resistance R = 0.12 Pa s/m² is assumed. The orifice coefficient k is
ρ/(2 × 0.62²) once at each exterior span and each internal door, zero
elsewhere including the stair and gallery. Solid faces have zero flux.
The inverse relation gives both speed and pressure derivative. Damped
Newton steps use a preconditioned conjugate gradient pressure correction.
No post-hoc mass correction is applied. The sealed, source-free solution
is exactly still. Open solves 127,859 cells and 367,770 active faces.

This is an isothermal spatial pressure model. It omits leakage, buoyancy,
momentum transport, turbulent fluctuations, jets, AC outlets and heat
feedback. It resolves selected large built-ins and partitions. Smaller
furnishings, guards and fittings are simplified or omitted. Local peaks
near corners and weak-flow directions are particularly uncertain. Changing
the pressure or resistance assumptions can reverse a route. No actual
house speed or air change rate has been validated.

## DH07 layout

All numeric values are little-endian. The decoder uses typed array views
on little-endian browser platforms. The grid has 77 × 62 × 55 **nodes**,
with x fastest. Cell (i,j,k) is addressed by its lower node. Padding
and unused normals are zero.

1. Four ASCII bytes `DH07`, then three u32 node counts.
2. Increasing f64 edge positions for each axis.
3. Three node-sized i32 arrays of signed normal velocities in 10⁻⁸ m/s.
   An x value at (i,j,k) serves the right face of cell (i−1,j,k) and the
   left face of (i,j,k), likewise for the other axes.
4. One byte per node. The high nibble is the Open room number and the
   low nibble the Closed room number. Zero means no air in that pose.
5. For each of the 25 sorted opening IDs in the shared survey, two f64
   rates in L/s, inward then outward relative to the first room. Integrate
   each sign separately after quantisation. Both are zero when sealed.

The writer checks divergence below 10⁻⁴ s⁻¹ and room and house residuals
below 10⁻⁶ m³/s after quantisation. The version and app decoder must change
together if the grid, units, room order or opening identities change.

[Pressure networks](https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/airflownetwork-model.html)
and [zonal models](https://simulationresearch.lbl.gov/dirpubs/rio1.pdf)
motivate the closure. [Pollock's cell integration](https://www.usgs.gov/publications/semianalytical-computation-path-lines-finite-difference-models)
motivates the viewer's analytical tracing of the face-normal interpolation.
