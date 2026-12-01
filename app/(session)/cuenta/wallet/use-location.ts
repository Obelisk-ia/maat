"use client";

import { useConvexAuth, useMutation } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/convex/_generated/api";
import { distanceMeters, type Coordinates } from "@/lib/geo";

export type LocationState = "loading" | "unsupported" | "ask" | "on" | "off" | "blocked";

export type CustomerLocation = {
  state: LocationState;
  busy: boolean;
  error: string;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
};

const STORAGE_KEY_PREFIX = "maat:location:v1:";
// Each report writes the customer's account and checks every business they follow, so they're
// spaced out: never closer than a minute, then after moving MOVE_THRESHOLD_METERS or every 10 minutes.
const MIN_REPORT_INTERVAL_MS = 60_000;
const REPORT_INTERVAL_MS = 10 * 60_000;
const MOVE_THRESHOLD_METERS = 50;

function readPref(account: string): "on" | "off" | null {
  try {
    const value = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${account}`);
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

function writePref(account: string | undefined, value: "on" | "off") {
  if (!account) return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${account}`, value);
  } catch {
    // Private browsing or full storage.
  }
}

export function useLocation(account: string | undefined): CustomerLocation {
  const { isAuthenticated } = useConvexAuth();
  const report = useMutation(api.clients.notifications.reportLocation);
  const clear = useMutation(api.clients.notifications.clearLocation);

  const [state, setState] = useState<LocationState>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lastReported = useRef<{ coords: Coordinates; at: number } | null>(null);

  const sendPosition = useCallback(async (coords: Coordinates, force = false) => {
    if (!isAuthenticated) return;
    const now = Date.now();
    const prev = lastReported.current;
    if (!force && prev) {
      const elapsed = now - prev.at;
      // Walking or driving fires a position every few seconds; moving alone isn't enough.
      if (elapsed < MIN_REPORT_INTERVAL_MS) return;
      if (elapsed < REPORT_INTERVAL_MS && distanceMeters(prev.coords, coords) < MOVE_THRESHOLD_METERS) return;
    }
    lastReported.current = { coords, at: now };
    try {
      await report(coords);
    } catch {
      // Restore previous marker so the next position update or foreground open retries immediately.
      lastReported.current = prev;
    }
  }, [isAuthenticated, report]);

  // Detect browser geolocation support and existing permission state once the signed-in account is known.
  useEffect(() => {
    let cancelled = false;

    async function check() {
      if (typeof window === "undefined" || !("geolocation" in navigator)) {
        if (!cancelled) setState("unsupported");
        return;
      }
      if (!account) return;
      const pref = readPref(account);
      if ("permissions" in navigator && typeof navigator.permissions.query === "function") {
        try {
          const result = await navigator.permissions.query({ name: "geolocation" });
          if (cancelled) return;
          if (result.state === "denied") {
            setState("blocked");
            return;
          }
          if (result.state === "granted") {
            setState(pref === "on" ? "on" : pref === "off" ? "off" : "ask");
            return;
          }
          setState(pref === "off" ? "off" : "ask");
          return;
        } catch {
          // Safari/iOS may not support permissions.query for geolocation.
        }
      }
      if (!cancelled) {
        setState(pref === "on" ? "on" : pref === "off" ? "off" : "ask");
      }
    }

    void check();
    return () => { cancelled = true; };
  }, [account]);

  // While enabled, watch position and re-check when returning to the foreground.
  useEffect(() => {
    if (!isAuthenticated || state !== "on" || typeof navigator === "undefined" || !("geolocation" in navigator)) {
      return;
    }

    const onSuccess = (position: GeolocationPosition) => {
      void sendPosition({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      });
    };

    const onError = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setState("blocked");
        void clear({}).catch(() => {});
      }
    };

    const watchId = navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: false,
      maximumAge: 60_000,
      timeout: 15_000,
    });

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      navigator.geolocation.getCurrentPosition(onSuccess, onError, {
        enableHighAccuracy: false,
        maximumAge: 30_000,
        timeout: 12_000,
      });
    };

    document.addEventListener("visibilitychange", onVisible);
    return () => {
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isAuthenticated, state, sendPosition, clear]);

  const enable = useCallback(async () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setState("unsupported");
      return;
    }
    setBusy(true);
    setError("");
    await new Promise<void>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          writePref(account, "on");
          setState("on");
          await sendPosition(
            { lat: position.coords.latitude, lng: position.coords.longitude },
            true,
          );
          setBusy(false);
          resolve();
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setState("blocked");
            setError("No diste permiso de ubicación. Actívalo en los ajustes de tu navegador o teléfono.");
          } else {
            setError("No pudimos obtener tu ubicación. Intenta de nuevo.");
          }
          setBusy(false);
          resolve();
        },
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
      );
    });
  }, [account, sendPosition]);

  const disable = useCallback(async () => {
    setBusy(true);
    setError("");
    writePref(account, "off");
    lastReported.current = null;
    setState("off");
    try {
      await clear({});
    } catch {
      setError("No pudimos borrar tu ubicación guardada. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }, [account, clear]);

  return { state, busy, error, enable, disable };
}
