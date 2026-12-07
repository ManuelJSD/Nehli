import type { MalCalendarEntry } from 'src/app/services/mal.service';

const japaneseWeekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const locale = 'es-ES';

interface Airing {
  anime: MalCalendarEntry;
  time: string;
  dateTime: string;
}

function broadcastDays(entries: MalCalendarEntry[], start: Date, count: number, now: Date) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric' });
  const localTime = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  const dates = Array.from({ length: count + 1 }, (_, index) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
  const days = dates.slice(0, -1).map(date => ({
    date,
    label: weekday.format(date),
    today: now.toDateString() === date.toDateString(),
    airings: [] as Airing[]
  }));
  const unscheduled: MalCalendarEntry[] = [];

  for (const anime of entries) {
    if (!anime.broadcast) {
      unscheduled.push(anime);
      continue;
    }

    const [hour, minute] = anime.broadcast.time.split(':').map(Number);
    // Include Japanese dates on both sides of the local date range.
    for (let offset = -1; offset <= count; offset++) {
      const japanDate = new Date(Date.UTC(start.getFullYear(), start.getMonth(), start.getDate() + offset));
      if (japaneseWeekdays[japanDate.getUTCDay()] !== anime.broadcast.day) continue;
      const instant = new Date(japanDate.getTime() + ((hour - 9) * 60 + minute) * 60_000);
      const index = days.findIndex((_, day) => instant >= dates[day] && instant < dates[day + 1]);
      if (index >= 0) days[index].airings.push({ anime, time: localTime.format(instant), dateTime: instant.toISOString() });
    }
  }

  for (const day of days) day.airings.sort((a, b) => a.dateTime.localeCompare(b.dateTime));
  return { days, unscheduled };
}

export function broadcastWeek(entries: MalCalendarEntry[], now = new Date()) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  const { days, unscheduled } = broadcastDays(entries, monday, 7, now);
  const weekRange = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' });
  return {
    range: weekRange.formatRange(days[0].date, days[6].date),
    days: days.filter(day => day.airings.length),
    unscheduled
  };
}

export function broadcastMonth(entries: MalCalendarEntry[], offset: number, now = new Date()) {
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const leading = (first.getDay() + 6) % 7;
  return {
    title: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(first),
    leading: Array.from({ length: leading }),
    trailing: Array.from({ length: (7 - (leading + count) % 7) % 7 }),
    ...broadcastDays(entries, first, count, now)
  };
}

export function upcomingBroadcasts(entries: MalCalendarEntry[], now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const { days } = broadcastDays(entries, start, 2, now);
  return days.map((day, index) => ({ ...day, label: index === 0 ? 'Hoy' : 'Mañana' }));
}
