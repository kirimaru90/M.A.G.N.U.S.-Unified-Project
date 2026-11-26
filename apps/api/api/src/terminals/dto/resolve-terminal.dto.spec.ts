import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ResolveTerminalDto } from './resolve-terminal.dto';
import { MetaDto } from './terminal-content.dto';

const errors = (body: object) =>
  validateSync(plainToInstance(ResolveTerminalDto, body)).length;

describe('ResolveTerminalDto', () => {
  it('accepts exactly one key', () => {
    expect(errors({ hiddenId: 'vault-101' })).toBe(0);
    expect(errors({ terminalId: 'abc' })).toBe(0);
  });
  it('rejects none, both, empty and non-string', () => {
    expect(errors({})).toBeGreaterThan(0);
    expect(errors({ hiddenId: 'a', terminalId: 'b' })).toBeGreaterThan(0);
    expect(errors({ hiddenId: '' })).toBeGreaterThan(0);
    expect(errors({ hiddenId: 5 })).toBeGreaterThan(0);
  });
});

describe('MetaDto.shareable', () => {
  const metaErrors = (meta: object) =>
    validateSync(plainToInstance(MetaDto, { title: 'T', ...meta })).length;
  it('accepts absent and booleans', () => {
    expect(metaErrors({})).toBe(0);
    expect(metaErrors({ shareable: false })).toBe(0);
    expect(metaErrors({ shareable: true })).toBe(0);
  });
  it('rejects non-boolean', () => {
    expect(metaErrors({ shareable: 'yes' })).toBeGreaterThan(0);
  });
});
