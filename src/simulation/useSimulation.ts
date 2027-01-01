import type { HouseId } from '../plan.ts';
import { useLayoutEffect, useReducer, useRef } from 'react';
import {
  clockAt,
  initialTime,
  newWeatherDay,
  requestedStep,
  updateTime,
  type TimeAction,
  type Timeline,
} from './timeline.ts';
import { validateSnapshot, type AirCell, type Snapshot } from './solver.ts';
import type { Reply, Request } from './worker.ts';
import { demo, weatherDays, type WeatherDay } from '../weather.ts';

// Each new run has its own worker, even when reselecting a previous day.
interface Run {
  day: WeatherDay;
}

interface Session {
  run: Run;
  pending: { run: Run; time: Timeline } | null;
  rejected: WeatherDay | null;
  time: Timeline;
  snapshot: Snapshot | null;
  publishedSeek: number;
  status: 'loading' | 'ready' | 'error';
}

const initial: Session = {
  run: { day: weatherDays[0] ?? demo },
  pending: null,
  rejected: null,
  time: initialTime,
  snapshot: null,
  publishedSeek: 0,
  status: 'loading',
};

type Action =
  | TimeAction
  | { type: 'restart' | 'retry' | 'dismissRejection' }
  | { type: 'select'; day: WeatherDay }
  | { type: 'publish'; run: Run; seek: number; snapshot: Snapshot }
  | { type: 'failed'; run: Run };

function update(session: Session, action: Action): Session {
  const { time, run, pending } = session;
  if ('run' in action && action.run === pending?.run) {
    if (action.type === 'failed') return { ...session, pending: null, rejected: action.run.day };
    return {
      ...initial,
      run: action.run,
      time: pending.time,
      status: 'ready',
      snapshot: action.snapshot,
    };
  }
  if ('run' in action && (run !== action.run || session.status === 'error')) return session;
  switch (action.type) {
    case 'select': {
      if (action.day === run.day && session.status === 'ready')
        return { ...session, pending: null, rejected: null };
      return {
        ...session,
        time: { ...time, previousUs: null },
        rejected: null,
        pending: { run: { day: action.day }, time: newWeatherDay(time) },
      };
    }
    case 'publish':
      if (time.seek !== action.seek) return session;
      return { ...session, status: 'ready', snapshot: action.snapshot, publishedSeek: action.seek };
    case 'failed':
      return { ...session, status: 'error', time: { ...time, previousUs: null } };
    case 'dismissRejection':
      return { ...session, rejected: null };
    case 'retry':
      return { ...session, run: { day: run.day }, rejected: null, status: 'loading' };
    case 'restart':
      return { ...initial, run: { day: run.day }, time: { ...initialTime, elapsedUs: 0 } };
    default:
      if (pending) return session;
      return { ...session, time: updateTime(time, action) };
  }
}

interface Goal {
  step: number;
  seek: number;
  changes: Timeline['changes'];
}

function connect(
  houseId: HouseId,
  weatherId: number,
  publish: (snapshot: Snapshot, seek: number) => void,
  fail: (reason: string) => void,
) {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let cells: readonly AirCell[] | undefined;
  let latest: Goal;
  let sent: Goal | undefined;
  let id = 0;
  let busy = false;

  // Only one batch in flight. Frequent scrub or playback updates replace the
  // next destination, never the history needed to compute it.
  function send() {
    if (busy) return;
    busy = true;
    const revised = latest.changes !== sent?.changes;
    const request: Request = {
      id: ++id,
      houseId,
      weatherId,
      step: latest.step,
      changes: revised ? latest.changes : undefined,
      rewind: revised && latest.seek !== sent?.seek,
    };
    sent = latest;
    worker.postMessage(request);
  }

  worker.onerror = (error) => fail(error.message);
  worker.onmessageerror = () => fail('The simulation reply could not be decoded');
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (!busy || !sent) return;
    if (!data || !Number.isSafeInteger(data.id) || data.id > id) {
      return fail('Unexpected simulation reply');
    }
    if (data.id < id) return;
    busy = false;
    if ('error' in data) return fail(data.error);
    if (data.snapshot !== null) {
      // Cache even if a newer seek superseded the first completed step.
      if (cells && data.cells !== undefined) return fail('Unexpected change of air cells');
      cells ??= data.cells;
      if (!cells) return fail('Missing air cells');
      const snapshot = { ...data.snapshot, field: { ...data.snapshot?.field, cells } };
      try {
        validateSnapshot(snapshot, sent.step, weatherId, houseId);
      } catch (error) {
        return fail(String(error));
      }
      if (sent.seek === latest.seek) {
        publish(snapshot, sent.seek);
        if (sent.step === latest.step) return;
      }
    }
    send();
  };
  return {
    request(goal: Goal) {
      latest = goal;
      if (sent?.seek === goal.seek && sent.step === goal.step) return;
      send();
    },
    dispose() {
      busy = false;
      worker.terminate();
    },
  };
}

export function useSimulation(
  enabled: boolean,
  houseId: HouseId = 'courtyard',
  day: WeatherDay = initial.run.day,
  start: Timeline = initialTime,
) {
  const [session, dispatch] = useReducer(update, { ...initial, run: { day }, time: start });
  const { time, snapshot, run, pending, status } = session;
  const active = status === 'error' ? null : run;
  const candidate = pending?.run;
  const { changes, seek } = time;
  const step = requestedStep(time);
  const playing = time.previousUs !== null;
  const clients = useRef(new Map<Run, ReturnType<typeof connect>>());

  useLayoutEffect(() => {
    const workers = clients.current;
    return () => {
      for (const client of workers.values()) client.dispose();
      workers.clear();
    };
  }, []);

  // Retain the working session until its replacement publishes a complete
  // report. Failed or superseded selections never take its checkpoint.
  useLayoutEffect(() => {
    const workers = clients.current;
    for (const [key, client] of workers) {
      if (enabled && (key === active || key === candidate)) continue;
      client.dispose();
      workers.delete(key);
    }
    if (!enabled) return;
    for (const key of [active, candidate]) {
      if (!key || workers.has(key)) continue;
      const fail = (reason: string) => {
        console.error('Could not simulate', houseId, reason);
        dispatch({ type: 'failed', run: key });
      };
      try {
        workers.set(
          key,
          connect(
            houseId,
            key.day.id,
            (snapshot, seek) => dispatch({ type: 'publish', run: key, snapshot, seek }),
            fail,
          ),
        );
      } catch (error) {
        fail(String(error));
      }
    }
  }, [enabled, active, candidate, houseId]);

  useLayoutEffect(() => {
    clients.current.get(run)?.request({ step, seek, changes });
    if (pending)
      clients.current.get(pending.run)?.request({
        step: requestedStep(pending.time),
        seek: pending.time.seek,
        changes: pending.time.changes,
      });
  }, [enabled, run, pending, step, seek, changes]);

  useLayoutEffect(() => {
    if (!playing || !enabled) return;
    let frame: number;
    function tick() {
      dispatch({ type: 'tick', nowMs: performance.now() });
      frame = requestAnimationFrame(tick);
    }
    function pauseWhenHidden() {
      if (document.hidden) dispatch({ type: 'pause', nowMs: performance.now() });
    }

    frame = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
    };
  }, [playing, enabled]);

  const shown = snapshot?.step ?? step;
  // At 1× the clock advances 180 steps per second. Signal a backlog over 100 ms.
  const seeking =
    status === 'ready' &&
    (session.publishedSeek !== seek || (playing ? step - shown > 18 * time.speed : step !== shown));
  const restart = () => dispatch({ type: 'restart' });
  return {
    status: pending ? 'loading' : status,
    day: run.day,
    time,
    loadingDay: candidate?.day,
    rejected: session.rejected,
    dismissRejection: () => dispatch({ type: 'dismissRejection' }),
    selectDay: (day: WeatherDay) => dispatch({ type: 'select', day }),
    conditions: snapshot?.conditions,
    snapshot: status === 'ready' ? snapshot : null,
    open: time.open,
    ac: time.ac,
    toggleVentilation: () => dispatch({ type: 'open', nowMs: performance.now() }),
    toggleAc: () => dispatch({ type: 'ac', nowMs: performance.now() }),
    retry: () => dispatch({ type: 'retry' }),
    playback: {
      ...clockAt(shown),
      pending: seeking ? clockAt(step) : null,
      playing,
      speed: time.speed,
      disabled: !!pending || status !== 'ready',
      solar: run.day.id === 0,
      sunrise: snapshot?.conditions.sunrise ?? 6,
      sunset: snapshot?.conditions.sunset ?? 18,
      onSeek: (minute: number) => dispatch({ type: 'seek', minute }),
      onPlay: () => dispatch({ type: playing ? 'pause' : 'play', nowMs: performance.now() }),
      onSpeed: (speed: number) => dispatch({ type: 'speed', speed, nowMs: performance.now() }),
      onRestart: restart,
    },
  };
}
