// Elektron jadval `=`, `+`, `-`, `@` bilan boshlangan katakni formula deb bajaradi: xona nomi admin kiritgan matn.
const cell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export function enrollmentsCsv(rows: { token: string; room: string; expiresAt: string }[]): string {
  const lines = [['token', 'room', 'expiresAt'], ...rows.map((r) => [r.token, r.room, r.expiresAt])];
  return `${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`;
}
