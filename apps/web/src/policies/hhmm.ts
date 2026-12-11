// Mahalliy vaqt "HH:MM" (til va 12/24 soat sozlamasidan qat'i nazar bir xil).
export function hhmm(iso: string | number): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
