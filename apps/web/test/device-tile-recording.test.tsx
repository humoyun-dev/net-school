// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { DeviceTile } from '../src/classroom/device-tile.tsx';
import { LocaleProvider } from '../src/i18n/i18n.tsx';

afterEach(cleanup);

function renderTile(recording?: { state: string; reason?: string }) {
  const capabilities = {
    protocolVersion: 1,
    os: 'windows',
    architecture: 'x64',
    desktopSession: 'windows',
    capabilities: recording ? { 'classroom.recording': recording } : {},
  };
  const device = { id: 'd1', hostname: 'pc-01', companion: { presence: 'online' }, agent: 'online', capabilities };
  render(
    <LocaleProvider initial="uz">
      <DeviceTile
        device={device as never}
        frameUrl={null}
        help={null}
        result={null}
        selected={false}
        canCommand={false}
        onToggle={() => {}}
        onClearHelp={() => {}}
      />
    </LocaleProvider>,
  );
}

describe('device tile recording badge', () => {
  test('a stopped recording is shown', () => {
    renderTile({ state: 'degraded', reason: 'capture_failed' });
    expect(screen.getByText("Yozuv to'xtadi")).toBeTruthy();
  });

  test('a working or unknown recording shows nothing', () => {
    renderTile({ state: 'available' });
    expect(screen.queryByText("Yozuv to'xtadi")).toBeNull();
    cleanup();
    renderTile();
    expect(screen.queryByText("Yozuv to'xtadi")).toBeNull();
  });
});
