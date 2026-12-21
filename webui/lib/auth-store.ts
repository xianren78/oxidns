/*
 * SPDX-FileCopyrightText: 2026 Sven Shi
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { WEBUI, tClient } from "./i18n";

export interface ServerConfig {
  url: string;
  requiresAuth: boolean;
  username: string;
  password: string;
}

export interface Instance {
  name: string;
  serverConfig: ServerConfig;
  rememberLogin: boolean;
}

export function normalizeEndpoint(input: string) {
  const value = input.trim();
  if (!/^(https?:\/\/|\/(?!\/))/i.test(value) || /[?#\\\s]/.test(value))
    return "";
  try {
    const url = new URL(value, "https://local.invalid");
    if (url.username || url.password || url.pathname.startsWith("//"))
      return "";
    return (
      (value.startsWith("/") ? url.pathname : url.href).replace(/\/+$/, "") ||
      "/"
    );
  } catch {
    return "";
  }
}

export function endpointKey(
  key: string,
  url = useAuthStore.getState().serverConfig.url,
) {
  return JSON.stringify(["oxidns", normalizeEndpoint(url) || url, key]);
}

function savedConfig({ serverConfig, rememberLogin }: Instance) {
  return rememberLogin ? serverConfig : { ...serverConfig, password: "" };
}

export function activeInstance({
  name,
  serverConfig,
  rememberLogin,
}: AuthState): Instance {
  return { name, serverConfig, rememberLogin };
}

export interface AuthState {
  name: string;
  others: Instance[];
  nextInstance: Instance | null;
  switchInstance: (instance: Instance) => void;
  saveInstances: (active: Instance, others: Instance[]) => void;
  serverConfig: ServerConfig;
  isAuthenticated: boolean;
  isConnected: boolean;
  isConnecting: boolean;
  isHydrated: boolean;
  /** Increments after every successful backend connection. */
  connectionEpoch: number;
  hasAttemptedAutoConnect: boolean;
  connectionError: string | null;
  needsCredentials: boolean;
  rememberLogin: boolean;

  setServerConfig: (config: ServerConfig) => void;
  connect: (config?: ServerConfig) => Promise<boolean>;
  attemptAutoConnect: () => Promise<void>;
  markHydrated: () => void;
  setRememberLogin: (remember: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      name: "",
      others: [],
      nextInstance: null,
      switchInstance: (instance) => {
        const state = get();
        state.saveInstances(instance, [
          activeInstance(state),
          ...state.others.filter((i) => i !== instance),
        ]);
      },
      saveInstances: (active, others) => {
        const current = get();
        if (isSameServerConfig(active.serverConfig, current.serverConfig)) {
          set({ ...active, others });
          return;
        }
        if (active.serverConfig.url === current.serverConfig.url) {
          set({
            name: active.name,
            rememberLogin: active.rememberLogin,
            others,
          });
          current.setServerConfig(active.serverConfig);
          void get().connect();
          return;
        }
        // Persist the next selection without exposing its credentials to
        // in-flight actions in this document. Boot a clean console session.
        set({ nextInstance: active, others });
        window.location.reload();
      },
      serverConfig: {
        url: "/api",
        requiresAuth: false,
        username: "",
        password: "",
      },
      isAuthenticated: false,
      isConnected: false,
      isConnecting: false,
      isHydrated: false,
      connectionEpoch: 0,
      hasAttemptedAutoConnect: false,
      connectionError: null,
      needsCredentials: false,
      rememberLogin: true,

      setServerConfig: (config) =>
        set((state) => ({
          serverConfig: config,
          ...(isSameServerConfig(state.serverConfig, config)
            ? {}
            : {
                isAuthenticated: false,
                isConnected: false,
                connectionError: null,
                needsCredentials: false,
              }),
        })),

      setRememberLogin: (remember) => set({ rememberLogin: remember }),

      logout: () =>
        set((state) => ({
          isConnected: false,
          isAuthenticated: false,
          needsCredentials: true,
          connectionError: null,
          serverConfig: {
            ...state.serverConfig,
            username: "",
            password: "",
          },
        })),

      connect: async (config?: ServerConfig) => {
        set({ isConnecting: true, connectionError: null });

        const serverConfig = config ?? get().serverConfig;

        try {
          const url = serverConfig.url.trim();
          if (!url) {
            throw new Error(tClient(WEBUI.storeErrors.serviceUrlRequired));
          }
          const headers: Record<string, string> = {
            Accept: "application/json",
          };
          if (serverConfig.requiresAuth) {
            if (!serverConfig.username || !serverConfig.password) {
              // Credentials known to be incomplete (e.g. rememberLogin=false cleared
              // the password). Skip the network round-trip and show the login form.
              set({
                isConnecting: false,
                needsCredentials: true,
                connectionError: null,
              });
              return false;
            }
            headers.Authorization = `Basic ${btoa(`${serverConfig.username}:${serverConfig.password}`)}`;
          }
          const response = await fetch(`${url.replace(/\/$/, "")}/health`, {
            signal: AbortSignal.timeout(10000),
            method: "GET",
            headers,
          });
          if (response.status === 401) {
            set({
              isConnected: false,
              isAuthenticated: false,
              isConnecting: false,
              needsCredentials: true,
              connectionError:
                serverConfig.requiresAuth &&
                serverConfig.username &&
                serverConfig.password
                  ? tClient(WEBUI.storeErrors.invalidCredentials)
                  : null,
              serverConfig: { ...serverConfig, requiresAuth: true },
            });
            return false;
          }
          if (!response.ok) {
            throw new Error(
              tClient(WEBUI.storeErrors.connectionHttpFailed, {
                status: response.status,
              }),
            );
          }
          set((state) => ({
            serverConfig,
            isConnected: true,
            isAuthenticated: true,
            isConnecting: false,
            needsCredentials: false,
            connectionEpoch: state.connectionEpoch + 1,
          }));
          return true;
        } catch (error) {
          set({
            isConnected: false,
            isAuthenticated: false,
            isConnecting: false,
            needsCredentials: false,
            connectionError:
              error instanceof Error
                ? error.message
                : tClient(WEBUI.storeErrors.connectionFailed),
          });
          return false;
        }
      },

      attemptAutoConnect: async () => {
        if (get().hasAttemptedAutoConnect) return;
        set({ hasAttemptedAutoConnect: true });
        if (get().isConnecting) return;
        await get().connect();
      },

      markHydrated: () => set({ isHydrated: true }),
    }),
    {
      name: "oxidns-auth",
      // Don't persist live connection flags: every page load should
      // re-verify the backend before assuming we're online.
      // When rememberLogin is false, strip the password so the next
      // visit forces the user to re-enter it (username is kept for pre-fill).
      partialize: (state) => {
        const active = state.nextInstance ?? state;
        return {
          name: active.name,
          rememberLogin: active.rememberLogin,
          serverConfig: savedConfig(active),
          others: state.others.map((instance) => ({
            ...instance,
            serverConfig: savedConfig(instance),
          })),
        };
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        // Assign pre-multi-instance preferences to the original backend only.
        try {
          for (const key of [
            "oxidns:pinned-plugins",
            "oxidns:dashboard-order",
            "oxidns:upgrade-config",
            "oxidns:update-check",
            "oxidns:log-display",
            "oxidns_qrf_positions",
            "oxidns_topo_positions_v2",
            ...Object.keys(localStorage).filter((key) =>
              key.startsWith("oxidns_seq_positions_"),
            ),
          ]) {
            const old = localStorage.getItem(key);
            if (old === null) continue;
            const scoped = endpointKey(key, state.serverConfig.url);
            if (localStorage.getItem(scoped) === null)
              localStorage.setItem(scoped, old);
            localStorage.removeItem(key);
          }
        } catch {
          /* Storage can be disabled. */
        }
        state.markHydrated();
      },
    },
  ),
);

function isSameServerConfig(left: ServerConfig, right: ServerConfig) {
  return (
    left.url === right.url &&
    left.requiresAuth === right.requiresAuth &&
    left.username === right.username &&
    left.password === right.password
  );
}
