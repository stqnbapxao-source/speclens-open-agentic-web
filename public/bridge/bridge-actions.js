/**
 * Safe read-only cross-origin action bridge for calling partner Open Agentic Web sites.
 * Only exposes non-destructive conformance rule catalog queries via structured postMessage.
 */
import { ConformanceEngine } from "../js/core/ConformanceEngine.js";

/**
 * Handles cross-origin bridge inquiries from approved partner sites.
 */
export class SpecLensActionBridge {
  /**
   * Starts listening for read-only conformance rule requests.
   */
  static mount() {
    if (typeof window === "undefined") {
      return;
    }
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (!data || typeof data !== "object" || data.protocol !== "speclens-bridge/v1") {
        return;
      }
      if (data.action === "list_conformance_rules") {
        const area = typeof data.args?.area === "string" ? data.args.area : "all";
        const rules = ConformanceEngine.getRuleCatalog(area);
        event.source?.postMessage(
          {
            protocol: "speclens-bridge/v1",
            requestId: data.requestId || null,
            ok: true,
            result: { area, count: rules.length, rules },
          },
          event.origin || "*",
        );
      }
    });
  }
}

SpecLensActionBridge.mount();
