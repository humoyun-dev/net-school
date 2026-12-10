import { expect, test } from 'vitest';
import { targets } from '../targets.mjs';

test('build script emits the six helper artefact names', () => {
  expect(targets().map((t) => t.name)).toEqual([
    'netschool-helper-windows-amd64.exe',
    'netschool-helper-windows-arm64.exe',
    'netschool-helper-linux-amd64',
    'netschool-helper-linux-arm64',
    'netschool-helper-darwin-amd64',
    'netschool-helper-darwin-arm64',
  ]);
});

test('release can restrict the build to windows amd64', () => {
  expect(targets(['windows'], ['amd64']).map((t) => t.name)).toEqual(['netschool-helper-windows-amd64.exe']);
});
