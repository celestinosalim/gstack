/**
 * Shared error-handling utilities for browse server and CLI.
 *
 * Each wrapper uses selective catches (checks err.code) to avoid masking
 * unexpected errors. Empty catches would be flagged by slop-scan.
 */

import * as fs from 'fs';

const IS_WINDOWS = process.platform === 'win32';

// ─── Filesystem ────────────────────────────────────────────────

/** Remove a file, ignoring ENOENT (already gone). Rethrows other errors. */
export function safeUnlink(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (err: any) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

/** Remove a file, ignoring ALL errors. Use only in best-effort cleanup (shutdown, emergency). */
export function safeUnlinkQuiet(filePath: string): void {
  try { fs.unlinkSync(filePath); } catch {}
}

// ─── Process ───────────────────────────────────────────────────

/** Send a signal to a process, ignoring ESRCH (already dead) and EPERM
 * (exists but unsignalable — another uid). Kill paths are best-effort
 * teardown: with isProcessAlive treating EPERM as alive, rethrowing EPERM
 * here would crash restart/connect/disconnect on a stale or foreign
 * state-file pid instead of skipping the unkillable process. */
export function safeKill(pid: number, signal: NodeJS.Signals | number): void {
  try {
    process.kill(pid, signal);
  } catch (err: any) {
    if (err?.code !== 'ESRCH' && err?.code !== 'EPERM') throw err;
  }
}

/** Check if a PID is alive. Pure boolean probe. EPERM means the process
 * exists but we lack permission to signal it — that is still "alive";
 * treating it as dead made ensureServer's headed-server guard skip live
 * daemons and silently replace them. */
export function isProcessAlive(pid: number): boolean {
  if (IS_WINDOWS) {
    try {
      const result = Bun.spawnSync(
        ['tasklist', '/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'],
        { stdout: 'pipe', stderr: 'pipe', timeout: 3000 }
      );
      return result.stdout.toString().includes(`"${pid}"`);
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';
  }
}

/** Ownership predicate on an already-parsed state record: true when it
 * records THIS process (or has no numeric pid). Callers that need the
 * record's other fields (e.g. xvfbPid) must decide ownership from the SAME
 * parsed object they extract from — a second file read can race a newer
 * daemon's write. */
export function ownsParsedState(state: unknown): boolean {
  const pid = (state as { pid?: unknown } | null)?.pid;
  return typeof pid !== 'number' || pid === process.pid;
}

/** True when the server state file still records THIS process (or is
 * missing/corrupt). A daemon that outlives its state file — SIGTERM during a
 * reconnect, late idle shutdown — must NOT delete a state file a newer daemon
 * has since written: that orphans the newer daemon and every subsequent CLI
 * call spawns yet another server. Missing/corrupt reads as "ours" so normal
 * cleanup still proceeds. */
export function ownsStateFile(stateFile: string): boolean {
  try {
    return ownsParsedState(JSON.parse(fs.readFileSync(stateFile, 'utf-8')));
  } catch {
    return true;
  }
}
