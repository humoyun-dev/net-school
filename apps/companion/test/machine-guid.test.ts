import { expect, test } from 'vitest';
import { parseMachineGuid } from '../src/core/machine-guid.ts';

test('the GUID is read from real reg query output', () => {
  const out =
    '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    4c4c4544-0042-4210-8038-b4c04f4d3332\r\n\r\n';
  expect(parseMachineGuid(out)).toBe('4c4c4544-0042-4210-8038-b4c04f4d3332');
});

test('empty, error and malformed output give null', () => {
  expect(parseMachineGuid('')).toBeNull();
  expect(parseMachineGuid('ERROR: The system was unable to find the specified registry key or value.')).toBeNull();
  expect(parseMachineGuid('    MachineGuid    REG_SZ    not-a-guid')).toBeNull();
  expect(parseMachineGuid('    MachineGuid    REG_DWORD    4c4c4544-0042-4210-8038-b4c04f4d3332')).toBeNull();
});
