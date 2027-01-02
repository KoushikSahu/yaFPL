import { describe, expect, it } from "bun:test";
import type { ITelemetryItem } from "@microsoft/applicationinsights-web";
import {
  buildTelemetryConfig,
  filterPageViewTelemetry,
  sanitizeTelemetryPath,
} from "@/components/Telemetry";

describe("Telemetry", () => {
  it("disables all non-pageview automatic tracking", () => {
    const cfg = buildTelemetryConfig("InstrumentationKey=test");
    expect(cfg.connectionString).toBe("InstrumentationKey=test");
    expect(cfg.disableAjaxTracking).toBe(true);
    expect(cfg.disableFetchTracking).toBe(true);
    expect(cfg.disableExceptionTracking).toBe(true);
    expect(cfg.enableUnhandledPromiseRejectionTracking).toBe(false);
    expect(cfg.enableAutoRouteTracking).toBe(false);
    expect(cfg.autoTrackPageVisitTime).toBe(false);
    expect(cfg.enableCorsCorrelation).toBe(false);
    expect(cfg.enableRequestHeaderTracking).toBe(false);
    expect(cfg.enableResponseHeaderTracking).toBe(false);
    expect(cfg.disableDataLossAnalysis).toBe(true);
    expect(cfg.enablePerfMgr).toBe(false);
    expect(cfg.disablePageShowEvents).toEqual(["pageshow"]);
    expect(cfg.disablePageUnloadEvents).toEqual(["unload", "beforeunload", "pagehide"]);
  });

  it("drops non-pageview telemetry items", () => {
    const dep: ITelemetryItem = { name: "dep", baseType: "RemoteDependencyData", baseData: {} };
    const exc: ITelemetryItem = { name: "exc", baseType: "ExceptionData", baseData: {} };
    const met: ITelemetryItem = { name: "met", baseType: "MetricData", baseData: {} };
    expect(filterPageViewTelemetry(dep)).toBe(false);
    expect(filterPageViewTelemetry(exc)).toBe(false);
    expect(filterPageViewTelemetry(met)).toBe(false);
  });

  it("keeps PageviewData and strips query params and hashes from uri", () => {
    const pv: ITelemetryItem = {
      name: "pv",
      baseType: "PageviewData",
      baseData: { uri: "https://yafpl.centralindia.cloudapp.azure.com/my-team?team=123456#section" },
    };
    expect(filterPageViewTelemetry(pv)).toBe(true);
    expect(pv.baseData?.uri).toBe("/my-team");
  });

  it("sanitizes relative paths", () => {
    expect(sanitizeTelemetryPath("/players?pos=MID#top")).toBe("/players");
    expect(sanitizeTelemetryPath("")).toBe("/");
  });
});
