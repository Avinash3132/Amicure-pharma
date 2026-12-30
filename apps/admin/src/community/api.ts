import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CommunityStatus } from "@amicure/shared";
import { api, command } from "../api";
export function useCommunity<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: ["community", path],
    enabled: enabled && !!path,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15000,
    queryFn: ({ signal }) => api<T>("/v4/" + path, { signal }),
  });
}
export const useCommunityStatus = (enabled = true) =>
  useCommunity<CommunityStatus>("status", enabled);
export function useCommunityCommand() {
  const cache = useQueryClient(),
    keys = useRef(new Map<string, string>()),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function run(path: string, body: unknown) {
    const signature = JSON.stringify([path, body]),
      key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setMessage("");
    try {
      await command(
        "/v4/" + path,
        body,
        "POST",
        key as ReturnType<typeof crypto.randomUUID>,
      );
      keys.current.delete(signature);
      setMessage("Change recorded.");
      return true;
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : "Request failed. Retry after refreshing.",
      );
      return false;
    } finally {
      await cache.invalidateQueries({ queryKey: ["community"] });
      setBusy(false);
    }
  }
  return { run, busy, message, setMessage };
}
