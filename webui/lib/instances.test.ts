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

const serverConfig = {
  url: "/api/",
  requiresAuth: true,
  username: "a",
  password: "example",
};
const other = {
  name: "B",
  rememberLogin: false,
  serverConfig: { ...serverConfig, url: "https://dns.example/api" },
};

it("migrates old dashboard preferences once and restores each instance after switching", async () => {
  const pins = "oxidns:pinned-plugins",
    order = "oxidns:dashboard-order";
  const values = new Map([
    [pins, '["one"]'],
    [order, '["two","one"]'],
    [
      "oxidns-auth",
      JSON.stringify({
        state: { serverConfig, rememberLogin: true },
        version: 0,
      }),
    ],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const reload = vi.fn();
  vi.stubGlobal("window", { location: { reload }, localStorage });
  const a = await import("./auth-store");
  const state = a.useAuthStore.getState();
  expect(values.get(a.endpointKey(pins))).toBe('["one"]');
  expect(values.get(a.endpointKey(order))).toBe('["two","one"]');
  state.saveInstances(a.activeInstance(state), [other]);
  expect(reload).not.toHaveBeenCalled();
  expect(
    JSON.parse(values.get("oxidns-auth")!).state.others[0].serverConfig
      .password,
  ).toBe("");
  state.saveInstances(other, [a.activeInstance(state)]);
  expect(reload).toHaveBeenCalledOnce();
  expect(a.useAuthStore.getState().serverConfig).toEqual(serverConfig);
  vi.resetModules();
  const b = await import("./auth-store");
  const current = b.useAuthStore.getState();
  expect(current.name).toBe("B");
  expect(current.isConnected).toBe(false);
  expect(current.serverConfig.password).toBe("");
  expect(values.has(b.endpointKey(pins))).toBe(false);
  expect(values.has(b.endpointKey(order))).toBe(false);
  values.set(b.endpointKey(order), "[]");
  current.saveInstances(current.others[0], []);
  vi.resetModules();
  const restored = await import("./auth-store");
  expect(restored.useAuthStore.getState().others).toEqual([]);
  expect(values.get(restored.endpointKey(order))).toBe('["two","one"]');
});

it("validates endpoints and drops credentials on address changes", async () => {
  const { normalizeEndpoint } = await import("./auth-store");
  const { changeAddress } = await import("./instances");
  expect(normalizeEndpoint(" https://DNS.EXAMPLE:443/api/ ")).toBe(
    other.serverConfig.url,
  );
  for (const invalid of [
    "//host",
    "/\\host",
    "https://user:pass@host",
    "javascript:alert(1)",
    "/api?query",
  ])
    expect(normalizeEndpoint(invalid)).toBe("");
  expect(changeAddress(other, "/new").serverConfig).toEqual({
    url: "/new",
    requiresAuth: false,
    username: "",
    password: "",
  });
});

it("tests the requested instance without touching the current login", async () => {
  const { useAuthStore } = await import("./auth-store");
  const { probeInstance } = await import("./instances");
  const state = useAuthStore.getState();
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ version: "1.7", status: "ok" }));
  vi.stubGlobal("fetch", fetchMock);
  const signal = new AbortController().signal;
  await expect(probeInstance(other, signal)).rejects.toThrow("401");
  expect(fetchMock.mock.calls[0][0]).toBe("https://dns.example/api/health");
  expect(fetchMock.mock.calls[0][1].headers.get("Authorization")).toBe(
    "Basic " + btoa("a:example"),
  );
  expect(await probeInstance(other, signal)).toBe("1.7");
  expect(useAuthStore.getState()).toBe(state);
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
