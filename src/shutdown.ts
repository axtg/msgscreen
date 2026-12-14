// Graceful shutdown on SIGTERM/SIGINT (docker stop, Ctrl-C): stop accepting connections, let requests in flight
// finish, close what the app holds open, exit 0. A second signal exits at once (1). The whole shutdown races a
// deadline (8 s, inside compose's 15 s stop_grace_period and Docker's default 10 s): if the drain hangs, it logs,
// closes the app and exits 1.

export interface ClosableServer {
  close(cb?: (err?: Error) => void): unknown;
  closeIdleConnections?(): void;
  closeAllConnections?(): void;
}

export interface ShutdownDeps {
  server: ClosableServer;
  /** Closes the app's resources (the AppBundle's close), after the server has drained. */
  close: () => void;
  exit: (code: number) => void;
  log?: (msg: string) => void;
  /** After this long, connections still open (a slow client) are cut so the shutdown can finish. */
  drainMs?: number;
  /** Overall deadline for the drain; then the app is closed and exit(1). */
  deadlineMs?: number;
}

/** Returns the signal handler. The first call shuts down; any later call forces exit(1). */
export function createShutdown(deps: ShutdownDeps): (signal: string) => Promise<void> {
  const log = deps.log ?? ((m: string) => console.log(m));
  const drainMs = deps.drainMs ?? 5_000;
  const deadlineMs = deps.deadlineMs ?? 8_000;
  let started = false;
  return async (signal: string) => {
    if (started) {
      log(`msgscreen: ${signal} again, exiting now`);
      deps.exit(1);
      return;
    }
    started = true;
    log(`msgscreen: ${signal}: shutting down`);
    let code = 0;
    const graceful = (async () => {
      await new Promise<void>((ok) => {
        const timer = setTimeout(() => deps.server.closeAllConnections?.(), drainMs);
        timer.unref?.();
        deps.server.close(() => {
          clearTimeout(timer);
          ok();
        });
        // Keep-alive sockets with no request in flight would hold close() open.
        deps.server.closeIdleConnections?.();
      });
    })().catch((e: unknown) => {
      code = 1;
      console.error(`msgscreen: shutdown: ${e instanceof Error ? e.message : 'unknown error'}`);
    });
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((ok) => {
      deadline = setTimeout(() => ok('timeout'), deadlineMs);
    });
    const outcome = await Promise.race([graceful.then(() => 'done' as const), timedOut]);
    clearTimeout(deadline);
    if (outcome === 'timeout') {
      console.error(`msgscreen: shutdown did not finish within ${deadlineMs} ms; closing and exiting`);
      code = 1;
    }
    try {
      deps.close();
    } catch (e) {
      code = 1;
      console.error(`msgscreen: shutdown: closing failed: ${e instanceof Error ? e.message : 'unknown error'}`);
    }
    log('msgscreen: stopped');
    deps.exit(code);
  };
}
