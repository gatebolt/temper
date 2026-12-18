// Polls `check` (sync or async) until it is truthy; throws naming `what` when it never is.
export async function waitFor(check, what, { tries = 2400, everyMs = 25 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  throw new Error(`timed out waiting for ${what}`);
}
