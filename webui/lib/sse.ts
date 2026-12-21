/*
 * SPDX-FileCopyrightText: 2026 Sven Shi
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Retry both clean EOF and transport failures. Reset the backoff only after
// receiving data so an endpoint that immediately closes cannot spin.
export async function reconnectStream(
  signal: AbortSignal,
  read: (received: () => void) => Promise<void>,
  disconnected: (error: unknown) => void,
) {
  let delay = 1500;
  while (!signal.aborted) {
    let failure: unknown;
    try {
      await read(() => {
        delay = 1500;
      });
    } catch (error) {
      failure = error;
    }
    if (signal.aborted) return;
    disconnected(failure);
    if (signal.aborted) return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, delay);
      signal.addEventListener("abort", finish, { once: true });
    });
    delay = Math.min(delay * 2, 30000);
  }
}
