import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import AirProbe from './components/AirProbe.tsx';
import AirMarkers from './components/AirMarkers.tsx';
import CameraControls from './components/CameraControls.tsx';
import Compass from './components/Compass.tsx';
import HousePicker from './components/HousePicker.tsx';
import { houses, type House } from './plan.ts';
import { initialTime, newWeatherDay, type Timeline } from './simulation/timeline.ts';
import { weatherDays, demo, type WeatherDay } from './weather.ts';
import HouseSwitch from './components/HouseSwitch.tsx';
import Playback from './components/Playback.tsx';
import RoomDetails from './components/RoomDetails.tsx';
import Temperatures from './components/Temperatures.tsx';
import { SectionControl, ViewControls } from './components/ViewControls.tsx';
import WeatherPicker from './components/WeatherPicker.tsx';
import type { RoomId } from './rooms.ts';
import { useAirflow } from './simulation/useAirflow.ts';
import { useSimulation } from './simulation/useSimulation.ts';
import type { CameraState } from './viewer/camera.ts';
import { lightingAt } from './viewer/lighting.ts';
import { createView, type HouseView, type View } from './viewer/scene.ts';

type Viewer =
  { status: 'loading' } | { status: 'ready'; view: View } | { status: 'fallback'; message: string };

// A replacement owns its own worker, canvas and camera. Keep both mounted only
// until the selected time has been simulated and drawn, then retire the old one.
interface Launch {
  house: House;
  day: WeatherDay;
  time: Timeline;
  mode: HouseView;
  temperatures: boolean;
  allowStatic?: boolean;
}

interface Selection {
  active: Launch;
  pending?: Launch;
  failed?: Launch;
}

export default function App() {
  const [selection, setSelection] = useState<Selection>({
    active: {
      house: houses.courtyard,
      day: weatherDays[0] ?? demo,
      mode: 'exterior',
      time: initialTime,
      temperatures: true,
    },
  });
  const { active, pending, failed } = selection;

  const finish = useCallback((launch: Launch, success: boolean) => {
    setSelection((current) => {
      if (current.pending !== launch) return current;
      if (success) return { active: launch };
      return { active: current.active, failed: launch };
    });
  }, []);

  return (
    <>
      {[active, pending].map(
        (launch) =>
          launch && (
            <HouseSession
              key={launch.house.id}
              launch={launch}
              preparing={launch === pending}
              switching={launch === active && !!pending}
              onSelect={(next) => setSelection({ active, pending: next })}
              onFinish={finish}
            />
          ),
      )}
      {(pending || failed) && (
        <div
          role="status"
          className="fixed top-1/2 left-1/2 z-20 w-max max-w-[94vw] -translate-1/2 rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-panel"
        >
          {pending ? `Loading ${pending.house.name}…` : `Couldn’t load ${failed?.house.name}.`}
          <button
            type="button"
            className="min-h-11 px-2 underline"
            onClick={() => setSelection({ active })}
          >
            {pending ? 'Cancel' : 'Dismiss'}
          </button>
        </div>
      )}
    </>
  );
}

interface SessionProps {
  launch: Launch;
  preparing: boolean;
  switching: boolean;
  onSelect: (launch?: Launch) => void;
  onFinish: (launch: Launch, success: boolean) => void;
}

function HouseSession({ launch, preparing, switching, onSelect, onFinish }: SessionProps) {
  const { house } = launch;
  const root = useRef<HTMLElement>(null);
  const wasPreparing = useRef(preparing);
  const [viewer, setViewer] = useState<Viewer>({ status: 'loading' });
  const [camera, setCamera] = useState<CameraState>();
  const [mode, setMode] = useState<HouseView>(launch.mode);
  const [sectionX, setSectionX] = useState<number>(house.cut.initial);
  const [showTemperatures, setShowTemperatures] = useState(launch.temperatures);
  const [inspection, setInspection] = useState<RoomId | 'all' | null>(null);
  const view = viewer.status === 'ready' ? viewer.view : null;
  const simulation = useSimulation(
    !!view || (preparing && !launch.allowStatic && viewer.status === 'loading'),
    house.id,
    launch.day,
    launch.time,
  );
  const { status, playback, conditions } = simulation;
  const snapshot = view ? simulation.snapshot : null;
  const plan = mode === 'ground' || mode === 'upper';
  const effectiveOpen = snapshot?.interval?.open ?? false;
  const airflow = useAirflow(
    house.airflow && mode !== 'exterior' && !!snapshot,
    effectiveOpen,
    simulation.open,
    !!playback.pending,
  );
  const mountProbe = plan && (showTemperatures || airflow.visible) && !!snapshot;
  const field = plan && showTemperatures && snapshot ? snapshot.field : null;
  const ventilation = simulation.open ? 'open' : 'closed';
  const minute = playback.minute + playback.second / 60;
  const lighting = useMemo(() => lightingAt(minute, conditions), [minute, conditions]);
  // The sky passes through mid-grey at twilight. Use full contrast there.
  const textColor =
    lighting.day < 0.23 ? 'text-white' : lighting.day < 0.42 ? 'text-black' : 'text-ink';
  const skyStyle: CSSProperties & { '--sky': string } = { '--sky': lighting.sky };

  // Explicit room shortcuts must reveal the room even after a close-up.
  // Normal floor changes keep the shared camera position.
  function showFloor(floor: HouseView) {
    view?.resetPlan();
    setMode(floor);
  }

  const mountScene = useCallback(
    (canvas: HTMLCanvasElement) => {
      const controller = new AbortController();
      const { signal } = controller;
      let mounted: View | null = null;

      createView(canvas, setCamera, signal, house, launch.time.open).then(
        (result) => {
          if (signal.aborted) {
            result?.dispose();
            return;
          }
          mounted = result;
          setViewer(
            result
              ? { status: 'ready', view: result }
              : {
                  status: 'fallback',
                  message: 'Interactive views and playback need WebGL with stencil support.',
                },
          );
        },
        (error) => {
          if (signal.aborted) return;
          console.error('Could not load', house.name, error);
          setViewer({
            status: 'fallback',
            message: 'The 3D model could not load. Reload to try again.',
          });
        },
      );

      return () => {
        controller.abort();
        mounted?.dispose();
      };
    },
    [house, launch.time.open],
  );

  function openPicker() {
    onSelect();
    if (playback.playing) playback.onPlay();
    if (simulation.loadingDay) simulation.selectDay(simulation.day);
    simulation.dismissRejection();
  }

  function changeHouse(next: House) {
    if (next === house) return;
    onSelect({
      house: next,
      day: simulation.day,
      time: newWeatherDay(simulation.time),
      mode: mode === 'upper' && !next.upper ? 'ground' : mode,
      temperatures: showTemperatures,
      allowStatic: viewer.status === 'fallback',
    });
  }

  useLayoutEffect(() => {
    view?.setConditions(lighting, field);
  }, [view, lighting, field]);

  useLayoutEffect(() => {
    // Hiding airflow must also refresh pins when a seek already hid the field.
    view?.setFlow(airflow.field, effectiveOpen, playback.playing);
  }, [view, airflow.field, airflow.visible, effectiveOpen, playback.playing]);

  useLayoutEffect(() => {
    view?.setView(mode, sectionX);
  }, [view, mode, sectionX]);

  useLayoutEffect(() => {
    view?.setVentilation(ventilation);
  }, [view, ventilation]);

  useLayoutEffect(() => {
    if (!preparing) {
      document.title = 'Dayhouse · ' + house.name;
      if (wasPreparing.current) {
        wasPreparing.current = false;
        root.current?.querySelector<HTMLButtonElement>('h1 button')?.focus({ preventScroll: true });
      }
      return;
    }
    if (viewer.status === 'fallback' && launch.allowStatic) return;
    if (viewer.status === 'fallback' || status === 'error') {
      onFinish(launch, false);
      return;
    }
    if (!view || !snapshot) return;
    return view.afterDraw(() => onFinish(launch, true));
  }, [preparing, viewer.status, view, status, snapshot, launch, house, onFinish]);

  return (
    <main
      data-house={house.id}
      ref={root}
      inert={preparing}
      data-preparing={preparing || undefined}
      data-view={mode}
      className={`relative isolate flex h-dvh flex-col overflow-hidden bg-(--sky) ${textColor}`}
      style={skyStyle}
    >
      {!preparing && (
        <div className="house-heading pointer-events-none absolute inset-x-[3.6%] top-10 z-10 flex justify-between phone:inset-x-5 phone:top-6 short:top-4">
          <div>
            <HousePicker house={house} onOpen={openPicker} onSelect={changeHouse} />
            {view && (
              <WeatherPicker
                day={simulation.day}
                historyDays={house.historyDays}
                conditions={conditions}
                loading={simulation.loadingDay}
                rejected={simulation.rejected}
                onDismiss={simulation.dismissRejection}
                onSelect={simulation.selectDay}
                onOpen={openPicker}
              />
            )}
          </div>
          {camera && <Compass bearing={camera.bearing} sun={conditions} />}
        </div>
      )}

      <div className="contents" inert={switching}>
        {view && <ViewControls house={house} mode={mode} onSelect={setMode} />}
        {view && !snapshot && (
          <div
            role="status"
            className="temperatures z-10 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white px-2 text-center text-sm text-ink shadow-panel"
          >
            {status === 'loading' ? (
              'Calculating temperatures…'
            ) : (
              <>
                Simulation unavailable
                <button
                  type="button"
                  className="min-h-11 font-semibold underline"
                  onClick={simulation.retry}
                >
                  Retry
                </button>
              </>
            )}
          </div>
        )}
        {snapshot && (
          <Temperatures
            snapshot={snapshot}
            visible={showTemperatures}
            airflow={airflow}
            mode={mode}
            sectionX={sectionX}
            onToggle={() => setShowTemperatures((visible) => !visible)}
            onInspect={setInspection}
            onFloor={showFloor}
          />
        )}
        {snapshot && inspection && (
          <RoomDetails
            snapshot={snapshot}
            open={simulation.open}
            ac={simulation.ac}
            selection={inspection}
            airflow={airflow.field}
            onSelect={setInspection}
            onFloor={showFloor}
          />
        )}
        <div className="model relative mt-24 min-h-0 flex-1 drop-shadow-[0_18px_15px_#17281929] xl:mt-6 short:mt-12">
          {viewer.status === 'fallback' ? (
            <img
              className="size-full object-contain"
              src={`/${house.id}.webp`}
              alt={house.description}
              onLoad={() => {
                if (preparing && launch.allowStatic) onFinish(launch, true);
              }}
              onError={() => {
                if (preparing) onFinish(launch, false);
              }}
            />
          ) : (
            <canvas
              ref={mountScene}
              className="peer size-full cursor-grab active:cursor-grabbing"
              tabIndex={mode === 'exterior' ? undefined : 0}
              aria-label={
                mode === 'exterior'
                  ? house.description
                  : `${house.name}, ${mode} ${plan ? 'plan' : 'view'}. Zoom and use arrow keys to pan.`
              }
            />
          )}
          {!preparing && mountProbe && view && !inspection && (
            <AirProbe
              key={mode}
              view={view}
              airflowVisible={airflow.visible}
              onInspect={setInspection}
            />
          )}
          {showTemperatures && mode === 'section' && view && snapshot && (
            <AirMarkers view={view} rooms={snapshot.rooms} onInspect={setInspection} />
          )}
          <p
            role="status"
            className="pointer-events-none absolute inset-0 hidden place-items-center text-sm peer-aria-busy:grid"
          >
            Restoring house view…
          </p>
        </div>

        {view && mode === 'section' && (
          <SectionControl house={house} position={sectionX} onChange={setSectionX} />
        )}

        {viewer.status === 'fallback' && (
          <p className="m-auto mb-10 px-5 text-center text-sm text-balance">
            Static preview at 15:00. {viewer.message}
          </p>
        )}
        {viewer.status === 'loading' && (
          <p role="status" className="absolute inset-0 grid place-items-center text-sm">
            Loading {house.name}…
          </p>
        )}
        {view && (
          <div className="controls relative mx-[3.6%] mb-8 flex shrink-0 justify-center gap-4 phone:mb-4 short:mb-2 short:gap-3">
            <HouseSwitch
              label="Ventilation"
              enabled={simulation.open}
              disabled={switching || status === 'loading'}
              onToggle={simulation.toggleVentilation}
            />
            <HouseSwitch
              label="AC"
              enabled={simulation.ac}
              disabled={switching || status !== 'ready'}
              onToggle={simulation.toggleAc}
            />
            {camera && <CameraControls view={view} camera={camera} />}
            <Playback {...playback} disabled={switching || playback.disabled} />
          </div>
        )}
      </div>
    </main>
  );
}
