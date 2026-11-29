"use client";

import { useConvex } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";

/**
 * A query's answer, fetched once and again when `version` changes, instead of a live subscription.
 * The dashboard reads thousands of cards; live, it would be read again on every stamp while it's open.
 * The previous answer stays while a refresh loads. Errors are thrown, as useQuery does.
 */
export function useSnapshot<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  version: number,
): FunctionReturnType<Query> | undefined {
  const convex = useConvex();
  const key = args === "skip" ? null : JSON.stringify(args);
  const [result, setResult] = useState<{ key: string; data?: FunctionReturnType<Query>; error?: unknown }>();

  useEffect(() => {
    if (key === null) return;
    let current = true;
    convex.query(query, JSON.parse(key) as FunctionArgs<Query>).then(
      (data) => { if (current) setResult({ key, data }); },
      (error: unknown) => { if (current) setResult({ key, error }); },
    );
    return () => { current = false; };
  }, [convex, query, key, version]);

  if (result?.key !== key) return undefined;
  if (result.error) throw result.error;
  return result.data;
}

const refreshEveryMs = 5 * 60_000;
// Coming back to the tab refreshes, unless the numbers are this fresh.
const freshForMs = 60_000;

/** When the dashboard's numbers are fetched again: every few minutes while visible, on return, or on request. */
export function useRefresh() {
  const [state, setState] = useState(() => ({ version: 0, at: Date.now() }));
  const refresh = () => setState((current) => ({ version: current.version + 1, at: Date.now() }));

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setState((current) => ({ version: current.version + 1, at: Date.now() }));
    }, refreshEveryMs);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setState((current) => Date.now() - current.at < freshForMs ? current : { version: current.version + 1, at: Date.now() });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return { version: state.version, at: state.at, refresh };
}
