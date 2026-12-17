// Ekran tanlash oynasining renderer'i: ekranlarni ko'rsatadi, tanlovni preload ko'prigi orqali yuboradi.
import type { PickerBridge } from './picker-preload.ts';

const bridge = (window as unknown as { netschoolPicker: PickerBridge }).netschoolPicker;
const list = document.getElementById('screens') as HTMLElement;

bridge.onScreens((screens) => {
  list.replaceChildren(
    ...screens.map((s) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'screen';
      const img = document.createElement('img');
      img.src = s.thumbnail;
      img.alt = '';
      const name = document.createElement('span');
      name.textContent = s.name;
      button.append(img, name);
      button.addEventListener('click', () => bridge.choose(s.id));
      return button;
    }),
  );
});
document.getElementById('cancel')?.addEventListener('click', () => bridge.choose(null));
