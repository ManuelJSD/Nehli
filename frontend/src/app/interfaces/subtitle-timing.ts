export function shiftWebVtt(text: string, offset: number): string {
  if (!offset) return text;
  const timing = /^(\s*)((?:\d+:)?\d{2}:\d{2}\.\d{3})\s+-->\s+((?:\d+:)?\d{2}:\d{2}\.\d{3})(.*)$/;
  const millis = (value: string) => Math.round(value.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0) * 1000);
  const timestamp = (value: number) =>
    [Math.floor(value / 3600000), Math.floor(value / 60000) % 60, Math.floor(value / 1000) % 60]
      .map(part => String(part).padStart(2, '0')).join(':') + '.' + String(value % 1000).padStart(3, '0');
  return text.split(/\r?\n\r?\n/).flatMap(block => {
    if (/^(?:WEBVTT|NOTE(?:\s|$)|STYLE(?:\s|$)|REGION(?:\s|$))/.test(block)) return [block];
    const lines = block.split(/\r?\n/);
    const index = timing.test(lines[0]) ? 0 : 1;
    const match = timing.exec(lines[index] || '');
    if (!match) return [block];
    const start = Math.max(0, millis(match[2]) + offset);
    const end = millis(match[3]) + offset;
    if (end <= start) return [];
    lines[index] = timestamp(start) + ' --> ' + timestamp(end) + match[4];
    return [lines.join('\n')];
  }).join('\n\n');
}
