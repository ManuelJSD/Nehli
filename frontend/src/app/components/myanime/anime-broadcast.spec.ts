import { broadcastLabel } from './anime-broadcast';

describe('broadcastLabel', () => {
  it('formatea el día y la hora semanal de MAL en JST', () => {
    expect(broadcastLabel({ day: 'monday', time: '23:00' })).toBe('lun 23:00 JST');
    expect(broadcastLabel({ day: 'sunday', time: '09:30' })).toBe('dom 09:30 JST');
  });

  it('ignora horarios ausentes o inválidos', () => {
    expect(broadcastLabel(null)).toBe('');
    expect(broadcastLabel(undefined)).toBe('');
    expect(broadcastLabel({ day: 'funday', time: '23:00' })).toBe('');
    expect(broadcastLabel({ day: 'monday', time: '25:00' })).toBe('');
    expect(broadcastLabel({ day: 'monday', time: '9:30' })).toBe('');
  });
});
