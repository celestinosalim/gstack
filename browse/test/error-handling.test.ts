import { describe, test, expect } from 'bun:test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { safeUnlink, safeKill, isProcessAlive, ownsParsedState, ownsStateFile } from '../src/error-handling';

describe('safeUnlink', () => {
  test('removes an existing file', () => {
    const tmp = path.join(os.tmpdir(), `test-safeUnlink-${Date.now()}`);
    fs.writeFileSync(tmp, 'hello');
    safeUnlink(tmp);
    expect(fs.existsSync(tmp)).toBe(false);
  });

  test('ignores ENOENT (file does not exist)', () => {
    expect(() => safeUnlink('/tmp/nonexistent-file-' + Date.now())).not.toThrow();
  });

  test('rethrows non-ENOENT errors', () => {
    // Attempt to unlink a directory — throws EPERM/EISDIR
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-safeUnlink-'));
    expect(() => safeUnlink(dir)).toThrow();
    fs.rmdirSync(dir);
  });
});

describe('safeKill', () => {
  test('sends signal to a running process', () => {
    // signal 0 is a no-op existence check — safe to send to self
    expect(() => safeKill(process.pid, 0)).not.toThrow();
  });

  test('ignores ESRCH (process does not exist)', () => {
    // PID 99999999 is extremely unlikely to exist
    expect(() => safeKill(99999999, 0)).not.toThrow();
  });

  test('ignores EPERM (process exists but is unsignalable)', () => {
    // PID 1 is root-owned; signal 0 from an unprivileged process throws
    // EPERM. Kill paths must skip it, not crash — isProcessAlive reports
    // such a process as alive, so safeKill is now reachable with it.
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    expect(() => safeKill(1, 0)).not.toThrow();
  });
});

describe('isProcessAlive', () => {
  test('returns true for current process', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  test('returns false for non-existent process', () => {
    expect(isProcessAlive(99999999)).toBe(false);
  });

  test('returns true for a live process we cannot signal (EPERM)', () => {
    // PID 1 (launchd/init) is root-owned — kill(1, 0) from an unprivileged
    // process throws EPERM even though the process is alive. Treating EPERM
    // as "dead" made the CLI's headed-server guard skip live daemons.
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    expect(isProcessAlive(1)).toBe(true);
  });
});

describe('ownsStateFile', () => {
  const tmpState = () => path.join(os.tmpdir(), `test-ownsState-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  test('true when state file records this pid', () => {
    const f = tmpState();
    fs.writeFileSync(f, JSON.stringify({ pid: process.pid, port: 1234 }));
    expect(ownsStateFile(f)).toBe(true);
    fs.unlinkSync(f);
  });

  test('false when state file records another pid', () => {
    const f = tmpState();
    fs.writeFileSync(f, JSON.stringify({ pid: process.pid + 1, port: 1234 }));
    expect(ownsStateFile(f)).toBe(false);
    fs.unlinkSync(f);
  });

  test('true when state file is missing', () => {
    expect(ownsStateFile(tmpState())).toBe(true);
  });

  test('true when state file is corrupt', () => {
    const f = tmpState();
    fs.writeFileSync(f, 'not json');
    expect(ownsStateFile(f)).toBe(true);
    fs.unlinkSync(f);
  });

  test('true when state file is valid JSON without a numeric pid', () => {
    const f = tmpState();
    fs.writeFileSync(f, JSON.stringify({ port: 1234 }));
    expect(ownsStateFile(f)).toBe(true);
    fs.unlinkSync(f);
  });
});

describe('ownsParsedState', () => {
  test('true for own pid, null state, and pid-less record', () => {
    expect(ownsParsedState({ pid: process.pid })).toBe(true);
    expect(ownsParsedState(null)).toBe(true);
    expect(ownsParsedState({ port: 1234 })).toBe(true);
  });

  test('false for a foreign pid', () => {
    expect(ownsParsedState({ pid: process.pid + 1 })).toBe(false);
  });
});
