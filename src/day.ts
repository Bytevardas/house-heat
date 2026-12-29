const minutesPerDay = 24 * 60;

export function advanceTime(minutes: number, elapsedSeconds: number, minutesPerSecond: number) {
  return (minutes + elapsedSeconds * minutesPerSecond) % minutesPerDay;
}

export function formatTime(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = Math.floor(minutes % 60);
  return [hours, remainder].map((part) => String(part).padStart(2, '0')).join(':');
}

// At the equinox the sun's declination is zero. Solar noon is due south in Lisbon.
export function equinoxSun(minutes: number, latitudeDegrees: number) {
  const latitude = (latitudeDegrees * Math.PI) / 180;
  const hourAngle = (minutes / minutesPerDay - 0.5) * 2 * Math.PI;
  return {
    east: -Math.sin(hourAngle),
    up: Math.cos(latitude) * Math.cos(hourAngle),
    south: Math.sin(latitude) * Math.cos(hourAngle),
  };
}
