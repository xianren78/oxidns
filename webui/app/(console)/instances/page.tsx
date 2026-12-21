/*
 * SPDX-FileCopyrightText: 2026 Sven Shi
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Server, Trash2, Pencil } from "lucide-react";
import {
  activeInstance,
  normalizeEndpoint,
  useAuthStore,
  type Instance,
} from "@/lib/auth-store";
import { changeAddress, probeInstance } from "@/lib/instances";
import { WEBUI } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/provider";
import { AppHeader } from "@/components/shell/app-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const labels = WEBUI.instances;
const blank: Instance = {
  name: "",
  rememberLogin: false,
  serverConfig: { url: "", requiresAuth: false, username: "", password: "" },
};

function TestConnection({ instance }: { instance: Instance }) {
  const { t } = useI18n();
  const [probe, setResult] = useState<{
    config: Instance["serverConfig"];
    ok: boolean;
    text: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const config = instance.serverConfig;
  const result = probe?.config === config ? probe : null;
  useEffect(() => () => request.current?.abort(), [config]);
  async function test() {
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setResult(null);
    try {
      const version = await probeInstance(instance, controller.signal);
      if (!controller.signal.aborted)
        setResult({
          config,
          ok: true,
          text: t(WEBUI.settings.connected) + " · " + version,
        });
    } catch (error) {
      if (!controller.signal.aborted)
        setResult({
          config,
          ok: false,
          text:
            error instanceof Error
              ? error.message
              : t(WEBUI.settings.disconnected),
        });
    } finally {
      if (request.current === controller) setPending(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending || !normalizeEndpoint(config.url)}
        onClick={test}
      >
        {t(pending ? labels.testing : labels.test)}
      </Button>
      <span
        role="status"
        className={
          result?.ok ? "text-sm text-primary" : "text-sm text-destructive"
        }
      >
        {result?.text}
      </span>
    </div>
  );
}

export default function Instances() {
  const { t } = useI18n();
  const auth = useAuthStore();
  const instances = [activeInstance(auth), ...auth.others];
  const [editor, setEditor] = useState<{
    index: number;
    draft: Instance;
  } | null>(null);
  const draft = editor?.draft;
  const url = normalizeEndpoint(draft?.serverConfig.url ?? "");
  const valid =
    url &&
    !instances.some(
      (item, index) =>
        index !== editor?.index &&
        normalizeEndpoint(item.serverConfig.url) === url,
    );
  function save(list: Instance[]) {
    auth.saveInstances(list[0], list.slice(1));
    setEditor(null);
  }
  function update(changes: Partial<Instance>) {
    if (editor)
      setEditor({ ...editor, draft: { ...editor.draft, ...changes } });
  }
  return (
    <>
      <AppHeader title={t(labels.title)} />
      <main className="flex-1 space-y-4 overflow-auto p-4 md:p-6">
        <div className="flex justify-end">
          <Button
            onClick={() => setEditor({ index: instances.length, draft: blank })}
          >
            <Plus />
            {t(labels.add)}
          </Button>
        </div>
        {instances.map((item, index) => (
          <Card key={item.serverConfig.url} className="gap-4 p-5">
            <div className="flex items-center gap-3">
              <Server className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <h2 className="break-all font-semibold">
                  {item.name || item.serverConfig.url}
                </h2>
                {item.name && (
                  <p className="break-all font-mono text-sm text-muted-foreground">
                    {item.serverConfig.url}
                  </p>
                )}
              </div>
              {index === 0 && (
                <Badge variant="secondary">
                  {t(labels.active)} ·{" "}
                  {t(
                    auth.isConnecting
                      ? WEBUI.settings.connecting
                      : auth.isConnected
                        ? WEBUI.settings.connected
                        : WEBUI.settings.disconnected,
                  )}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {index !== 0 && (
                <Button size="sm" onClick={() => auth.switchInstance(item)}>
                  {t(labels.use)}
                </Button>
              )}
              {index === 0 &&
                !auth.isConnected &&
                (auth.needsCredentials ? (
                  <Button size="sm" asChild>
                    <Link href="/">{t(WEBUI.shell.login)}</Link>
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={auth.isConnecting}
                    onClick={() => void auth.connect()}
                  >
                    {t(WEBUI.settings.reconnect)}
                  </Button>
                ))}
              <TestConnection instance={item} />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setEditor({ index, draft: item })}
              >
                <Pencil />
                {t(labels.edit)}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                disabled={instances.length === 1}
                onClick={() => {
                  if (window.confirm(t(labels.remove)))
                    save(instances.filter((i) => i !== item));
                }}
              >
                <Trash2 />
                {t(WEBUI.common.delete)}
              </Button>
            </div>
          </Card>
        ))}
      </main>
      {editor && draft && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setEditor(null);
          }}
        >
          <DialogContent className="max-h-[90svh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {t(
                  editor.index === instances.length ? labels.add : labels.edit,
                )}
              </DialogTitle>
            </DialogHeader>
            <form
              className="space-y-4 text-sm"
              onSubmit={(event) => {
                event.preventDefault();
                if (!valid) return;
                const next = [...instances];
                next[editor.index] = {
                  ...draft,
                  name: draft.name.trim(),
                  serverConfig: { ...draft.serverConfig, url },
                };
                save(next);
              }}
            >
              <label className="grid gap-2">
                {t(labels.name)}
                <Input
                  value={draft.name}
                  onChange={(e) => update({ name: e.target.value })}
                />
              </label>
              <label className="grid gap-2">
                {t(WEBUI.settings.serviceUrl)}
                <Input
                  value={draft.serverConfig.url}
                  placeholder="https://dns.example.com/api"
                  onChange={(e) => update(changeAddress(draft, e.target.value))}
                />
              </label>
              {!valid && draft.serverConfig.url && (
                <p className="text-destructive">{t(labels.invalid)}</p>
              )}
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={draft.serverConfig.requiresAuth}
                  onChange={(e) =>
                    update({
                      serverConfig: {
                        url: draft.serverConfig.url,
                        requiresAuth: e.target.checked,
                        username: "",
                        password: "",
                      },
                    })
                  }
                />
                {t(labels.auth)}
              </label>
              {draft.serverConfig.requiresAuth && (
                <>
                  <label className="grid gap-2">
                    {t(WEBUI.connection.username)}
                    <Input
                      autoComplete="username"
                      value={draft.serverConfig.username}
                      onChange={(e) =>
                        update({
                          serverConfig: {
                            ...draft.serverConfig,
                            username: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="grid gap-2">
                    {t(WEBUI.connection.password)}
                    <Input
                      type="password"
                      autoComplete="current-password"
                      value={draft.serverConfig.password}
                      onChange={(e) =>
                        update({
                          serverConfig: {
                            ...draft.serverConfig,
                            password: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="flex gap-2">
                    <input
                      type="checkbox"
                      checked={draft.rememberLogin}
                      onChange={(e) =>
                        update({ rememberLogin: e.target.checked })
                      }
                    />
                    {t(WEBUI.connection.rememberLogin)}
                  </label>
                </>
              )}
              <TestConnection key={draft.serverConfig.url} instance={draft} />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditor(null)}
                >
                  {t(WEBUI.common.cancel)}
                </Button>
                <Button disabled={!valid}>{t(WEBUI.configEditor.save)}</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
