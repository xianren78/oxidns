/*
 * SPDX-FileCopyrightText: 2026 Sven Shi
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { afterEach, expect, it, vi } from "vitest";
import { reconnectStream } from "./sse";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("backs off on SSE failures and EOF, resets on data and cancels pending retries", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce(async (received) => received());
  const disconnected = vi.fn();
  const done = reconnectStream(controller.signal, read, disconnected);
  await vi.advanceTimersByTimeAsync(1499);
  expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1501);
  expect(read).toHaveBeenCalledTimes(4);
  controller.abort();
  await done;
  expect(vi.getTimerCount()).toBe(0);
  expect(disconnected).toHaveBeenCalledTimes(4);
});
