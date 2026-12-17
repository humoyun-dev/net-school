// Tray menyusining toza modeli (Electron'siz — testlanadi). Ulashish paytida "to'xtatish" bandi birinchi turadi.
export type TrayState = { sharing: boolean; visible: boolean; hub: string | null };
export type TrayAction = 'toggle' | 'stop' | 'quit';
export type TrayMenu = {
  tooltip: string;
  items: Array<{ label: string; enabled: boolean; action: TrayAction | null }>;
};

export function trayMenuModel({ sharing, visible, hub }: TrayState): TrayMenu {
  const hubLabel = hub ?? 'Hub sozlanmagan';
  return {
    tooltip: sharing ? 'NetSchool — ekran ulashilmoqda' : `NetSchool: ${hubLabel}`,
    items: [
      ...(sharing ? [{ label: "Ulashishni to'xtatish", enabled: true, action: 'stop' as const }] : []),
      { label: visible ? 'Yashirish' : "Ko'rsatish", enabled: true, action: 'toggle' },
      { label: hubLabel, enabled: false, action: null },
      { label: 'Chiqish', enabled: true, action: 'quit' },
    ],
  };
}
