import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { date, label } from "../components";
export const base = "/clinical/v3";
export function useClinicalQuery<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: ["clinical", path],
    queryFn: ({ signal }) => api<T>(base + path, { signal }),
    enabled,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 10000,
  });
}
export function useClinicalStatus(enabled: boolean) {
  return useClinicalQuery<{
    available: boolean;
    mode: string;
    contract: string;
  }>("/status", enabled);
}
export const queueAge = (at: number) =>
  Math.max(0, Math.floor((Date.now() - at) / 60000)) + " min";
export const clinicalDate = (value: number) =>
  date(new Date(value).toISOString());
export const statusLabel = (value: string) =>
  label(value).replace(/^./, (x) => x.toUpperCase());
