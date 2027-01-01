const minuteUs = 60_000_000;
const dayUs = 1440 * minuteUs;
const stepUs = 10_000_000;
export const stepsPerDay = dayUs / stepUs;

export function clockAt(step: number) {
  const withinDayUs = (step % stepsPerDay) * stepUs;
  return {
    day: Math.floor(step / stepsPerDay) + 1,
    minute: Math.floor(withinDayUs / minuteUs),
    second: (withinDayUs % minuteUs) / 1_000_000,
  };
}

export interface Change {
  atUs: number;
  open: boolean;
  ac: boolean;
}

export interface Timeline {
  elapsedUs: number;
  previousUs: number | null;
  speed: number;
  open: boolean;
  ac: boolean;
  changes: readonly Change[];
  seek: number;
}

export const initialTime: Timeline = {
  elapsedUs: 15 * 60 * minuteUs,
  previousUs: null,
  speed: 1,
  open: false,
  ac: false,
  changes: [],
  seek: 0,
};

// Keep the clock and targets, applying both from day-one midnight.
export function newWeatherDay({ elapsedUs, speed, open, ac }: Timeline): Timeline {
  return {
    ...initialTime,
    elapsedUs: elapsedUs % dayUs,
    speed,
    open,
    ac,
    changes: [{ atUs: 0, open, ac }],
  };
}

export type TimeAction =
  | { type: 'tick' | 'play' | 'pause' | 'open' | 'ac'; nowMs: number }
  | { type: 'speed'; nowMs: number; speed: number }
  | { type: 'seek'; minute: number };

export function requestedStep(time: Timeline) {
  return Math.floor(time.elapsedUs / stepUs);
}

// Scrubs preview the unedited history. Only a switch or Play commits a branch.
function branch(time: Timeline, action: 'open' | 'ac' | 'play') {
  const { elapsedUs, changes } = time;
  const open = action === 'open' ? !time.open : time.open;
  const ac = action === 'ac' ? !time.ac : time.ac;
  const history =
    (changes.at(-1)?.atUs ?? 0) > elapsedUs
      ? changes.filter((change) => change.atUs <= elapsedUs)
      : changes;
  const last = history.at(-1) ?? initialTime;
  const record = action !== 'play' || open !== last.open || ac !== last.ac;
  return {
    ...time,
    open,
    ac,
    changes: record ? [...history, { atUs: elapsedUs, open, ac }] : history,
  };
}

export function updateTime(time: Timeline, action: TimeAction): Timeline {
  if (action.type === 'seek') {
    const midnight = time.elapsedUs - (time.elapsedUs % dayUs);
    return {
      ...time,
      previousUs: null,
      elapsedUs: midnight + action.minute * minuteUs,
      seek: time.seek + 1,
    };
  }

  // Quantise the wall timestamp once, never a frame delta. Input between two
  // frames consumes the elapsed portion at the old rate before changing it.
  const nowUs = Math.max(time.previousUs ?? 0, Math.round(action.nowMs * 1000));
  if (time.previousUs !== null) {
    const elapsedUs = time.elapsedUs + (nowUs - time.previousUs) * 1800 * time.speed;
    time = { ...time, elapsedUs, previousUs: nowUs };
  }
  switch (action.type) {
    case 'tick':
      return time;
    case 'pause':
      return { ...time, previousUs: null };
    case 'play':
      return { ...branch(time, 'play'), previousUs: nowUs };
    case 'speed':
      return { ...time, speed: action.speed };
    case 'open':
    case 'ac':
      return branch(time, action.type);
  }
}

// A switch at 09:00:03 first affects [09:00:10, 09:00:20]. Changes on the
// same boundary replace one another in activation order, without a zero step.
export function runIntervals(
  changes: readonly Change[],
  fromStep: number,
  toStep: number,
  advance: (steps: number, open: boolean, ac: boolean) => void,
) {
  let index = changes.length;
  while (index && (changes[index - 1]?.atUs ?? 0) > fromStep * stepUs) index--;
  let controls = changes[index - 1] ?? initialTime;
  let start = fromStep;
  for (let change = changes[index]; change; change = changes[++index]) {
    const boundary = Math.ceil(change.atUs / stepUs);
    if (boundary >= toStep) break;
    if (boundary > start) advance(boundary - start, controls.open, controls.ac);
    start = boundary;
    controls = change;
  }
  if (start < toStep) advance(toStep - start, controls.open, controls.ac);
}
