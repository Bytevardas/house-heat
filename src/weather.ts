import days from './weather.json';

export const demo = { id: 0, city: 'Lisbon', date: null, offset: null };
export const weatherDays = days;
export type WeatherDay = (typeof weatherDays)[number] | typeof demo;

const formatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function dayLabel(day: WeatherDay) {
  return day.date ? formatter.format(new Date(day.date)) : 'Equinox demo';
}
