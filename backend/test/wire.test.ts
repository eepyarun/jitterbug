import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LineSplitter, WireParseError, parseCommand, parseTargetLine, startCommand } from '../src/collector/wire.js';
import { DEFAULT_CONFIG } from '../src/collector/options.js';
import { MOCK_DATA_PATH } from '../src/paths.js';

const mock = JSON.parse(readFileSync(MOCK_DATA_PATH, 'utf8'));

describe('wire protocol v1', () => {
  it('parses every target->host example in MOCK_DATA', () => {
    for (const s of mock.wire_protocol_examples.session) {
      if (s.dir !== 'target->host') continue;
      const m = parseTargetLine(JSON.stringify(s.line));
      expect(m.type).toBe(s.line.type);
    }
  });
  it('START command matches the MOCK_DATA example byte for byte', () => {
    const ex = mock.wire_protocol_examples.session.find((s: any) => s.dir === 'host->target' && s.line.startsWith('START')).line;
    expect(startCommand('run_a1f3c9d2', DEFAULT_CONFIG)).toBe(ex);
    expect(parseCommand(ex)).toMatchObject({ verb: 'START', args: { run: 'run_a1f3c9d2', runmask: 'none', measure: 'wake,rtt' } });
  });
  it('rejects malformed lines', () => {
    expect(() => parseTargetLine('{oops')).toThrow(WireParseError);
    expect(() => parseTargetLine('{"type":"batch","run":"x","metric":"cpu"}')).toThrow(WireParseError);
    expect(() => parseTargetLine('{"type":"nope"}')).toThrow(WireParseError);
  });
  it('splits partial lines across chunks', () => {
    const sp = new LineSplitter();
    expect(sp.push('{"a":1}\n{"b"')).toEqual(['{"a":1}']);
    expect(sp.push(':2}\r\n\n')).toEqual(['{"b":2}']);
  });
});
