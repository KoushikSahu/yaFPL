"use client";

import type { IConfig, IConfiguration, ITelemetryItem } from "@microsoft/applicationinsights-web";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

// Minimal page-view-only configuration for DAU/MAU calculation.
// All automatic tracking of XHR/fetch dependencies, exceptions, performance,
// and page visit timings is explicitly disabled.
export function buildTelemetryConfig(connectionString: string): IConfiguration & IConfig {
  return {
    connectionString,
    disableAjaxTracking: true,
    disableFetchTracking: true,
    disableExceptionTracking: true,
    enableUnhandledPromiseRejectionTracking: false,
    enableAutoRouteTracking: false,
    autoTrackPageVisitTime: false,
    enableCorsCorrelation: false,
    enableRequestHeaderTracking: false,
    enableResponseHeaderTracking: false,
    disableDataLossAnalysis: true,
    enablePerfMgr: false,
    disablePageShowEvents: ["pageshow"],
    disablePageUnloadEvents: ["unload", "beforeunload", "pagehide"],
  };
}

// Keep only clean route paths (no query params or hashes) so user inputs
// such as FPL team IDs or search filters are never logged.
export function sanitizeTelemetryPath(raw: string): string {
  const withoutHash = raw.split("#")[0] ?? "/";
  const withoutQuery = withoutHash.split("?")[0] ?? "/";
  return withoutQuery || "/";
}

// Belt-and-suspenders telemetry initializer: drop anything other than page views
// and strip query strings/hashes from the recorded URI.
export function filterPageViewTelemetry(item: ITelemetryItem): boolean {
  if (item.baseType !== "PageviewData") {
    return false;
  }
  if (item.baseData && typeof item.baseData.uri === "string") {
    try {
      const parsed = new URL(item.baseData.uri, "https://yafpl.invalid");
      item.baseData.uri = parsed.pathname || "/";
    } catch {
      item.baseData.uri = sanitizeTelemetryPath(item.baseData.uri);
    }
  }
  return true;
}

type Tracker = {
  trackPageView: (pageView: { name: string; uri: string }) => void;
};

let trackerPromise: Promise<Tracker> | null = null;
let initializedFor: string | null = null;

function getTracker(connectionString: string): Promise<Tracker> {
  if (trackerPromise && initializedFor === connectionString) {
    return trackerPromise;
  }
  initializedFor = connectionString;
  trackerPromise = import("@microsoft/applicationinsights-web").then(({ ApplicationInsights }) => {
    const ai = new ApplicationInsights({
      config: buildTelemetryConfig(connectionString),
    });
    ai.loadAppInsights();
    ai.addTelemetryInitializer(filterPageViewTelemetry);
    return ai;
  });
  return trackerPromise;
}

export function Telemetry({ connectionString }: { connectionString?: string }) {
  const pathname = usePathname();
  const lastTrackedRef = useRef<string | null>(null);

  useEffect(() => {
    const conn = connectionString?.trim();
    if (!conn) return;

    const cleanPath = sanitizeTelemetryPath(pathname || "/");
    if (lastTrackedRef.current === cleanPath) return;
    lastTrackedRef.current = cleanPath;

    let cancelled = false;
    void getTracker(conn)
      .then((ai) => {
        if (!cancelled) {
          ai.trackPageView({ name: cleanPath, uri: cleanPath });
        }
      })
      .catch(() => {
        // Telemetry must never break page rendering.
      });

    return () => {
      cancelled = true;
    };
  }, [connectionString, pathname]);

  return null;
}
