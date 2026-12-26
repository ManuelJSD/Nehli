export interface BroadcastTime {
  day: string;
  time: string;
}

const DAY_NAMES: Record<string, string> = {
  monday: 'lun', tuesday: 'mar', wednesday: 'mié', thursday: 'jue',
  friday: 'vie', saturday: 'sáb', sunday: 'dom'
};

export function broadcastLabel(broadcast?: BroadcastTime | null): string {
  if (!broadcast || !DAY_NAMES[broadcast.day] || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(broadcast.time)) return '';
  return DAY_NAMES[broadcast.day] + ' ' + broadcast.time + ' JST';
}
