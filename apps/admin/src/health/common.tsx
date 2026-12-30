import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api, command } from "../api";
import { ErrorNotice, Field, Loading } from "../components";
export const root = "/healthcare/v3";
export function useHealth<T>(path: string) {
  return useQuery({
    queryKey: ["health", path],
    queryFn: ({ signal }) => api<T>(root + path, { signal }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 20000,
  });
}
export function useAction() {
  const [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const cache = useQueryClient();
  async function submit(path: string, body: unknown, success: string) {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await command(root + path, body);
      setNotice(success);
      await cache.invalidateQueries({ queryKey: ["health"] });
      return true;
    } catch (e) {
      setError(e);
      await cache.invalidateQueries({ queryKey: ["health"] });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    submit,
    busy,
    feedback: (
      <>
        <ErrorNotice error={error} />
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
      </>
    ),
  };
}
export function Resource<T>({
  path,
  children,
}: {
  path: string;
  children: (data: T) => ReactNode;
}) {
  const q = useHealth<T>(path);
  if (q.error)
    return <ErrorNotice error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <Loading />;
  return <>{children(q.data)}</>;
}
export function Input({
  label,
  name,
  required = true,
  type = "text",
  maxLength = 120,
}: {
  label: string;
  name: string;
  required?: boolean;
  type?: string;
  maxLength?: number;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        required={required}
        type={type}
        maxLength={maxLength}
      />
    </Field>
  );
}
export const entries = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form)) as Record<string, string>;
export function short(id: string) {
  return id.slice(-8).toUpperCase();
}
export const human = (s: string) => s.toLowerCase().replaceAll("_", " ");
