/**
 * Registers SpecLens grounded website actions with the Open Agentic Web browser runtime.
 * Both the Studio UI and the in-browser multi-agent network share the same underlying
 * StudioStore and ConformanceEngine operations.
 * Actions marked `effect: "irreversible"` always require explicit visitor confirmation
 * in the browser before execution.
 */
import { ConformanceEngine } from "./js/core/ConformanceEngine.js";
import { StudioStore } from "./js/state/StudioStore.js";

/**
 * Factory class producing SpecLens site action definitions conforming to Open Agentic Web actions v1.
 */
export class SpecLensSiteActions {
  /**
   * Registers all 6 grounded SpecLens site actions with a runtime ActionRegistry facade.
   * @param {{ register: (definition: object) => void }} actions Runtime action registry.
   */
  static registerActions(actions) {
    actions.register(SpecLensSiteActions.getStudioStateAction());
    actions.register(SpecLensSiteActions.inspectSiteUrlAction());
    actions.register(SpecLensSiteActions.listConformanceRulesAction());
    actions.register(SpecLensSiteActions.compareAuditedSitesAction());
    actions.register(SpecLensSiteActions.publishTrustAttestationAction());
    actions.register(SpecLensSiteActions.clearAuditWorkspaceAction());
  }

  /**
   * Read-only action returning the active audit summary, topology metrics, history count, and attestations.
   * @returns {object} Action definition.
   */
  static getStudioStateAction() {
    return {
      name: "get_studio_state",
      description: "Read the current SpecLens workspace state: active audited site URL, conformance score, grade, failed/review/passed check counts, parsed agent names, grounded capabilities, peer origins, audited site history, and published trust attestations.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => StudioStore.getShared().getAgentSnapshot(),
    };
  }

  /**
   * Read-only grounded inspection action that fetches and audits any public Open Agentic Web site URL.
   * @returns {object} Action definition.
   */
  static inspectSiteUrlAction() {
    return {
      name: "inspect_site_url",
      description: "Fetch a public Open Agentic Web site URL (its agent-manifest.json, resolved network file, and links.json), run all 21 MVP 0.3 static conformance rules (S1-S2, M1-M5, L1, N1-N12, F1), analyze the agent topology graph, update the active Studio view, and return the complete structured audit summary.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: {
          url: {
            type: "string",
            description: "Public HTTPS site URL or manifest URL to audit (for example, https://worldwideagenticweb.org or this studio's origin).",
          },
        },
      },
      execute: async (args) => {
        const store = StudioStore.getShared();
        const report = await store.auditLiveUrl(args.url);
        return StudioStore.summarizeReportForAgent(report);
      },
    };
  }

  /**
   * Read-only action listing official MVP 0.3 conformance criteria and remediation advice.
   * @returns {object} Action definition.
   */
  static listConformanceRulesAction() {
    return {
      name: "list_conformance_rules",
      description: "List the official Open Agentic Web MVP 0.3 conformance rules (S1-S2, M1-M5, L1, N1-N12, F1) with their spec section references and verification criteria, optionally filtered by area (site, manifest, links, network, security).",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          area: {
            type: "string",
            enum: ["all", "site", "manifest", "links", "network", "security"],
            description: "Optional rule category filter. Defaults to 'all'.",
          },
        },
      },
      execute: (args = {}) => {
        const area = args.area || "all";
        const rules = ConformanceEngine.getRuleCatalog(area);
        return { ok: true, area, count: rules.length, rules };
      },
    };
  }

  /**
   * Read-only comparison matrix across all sites audited during this session.
   * @returns {object} Action definition.
   */
  static compareAuditedSitesAction() {
    return {
      name: "compare_audited_sites",
      description: "Return a side-by-side conformance and security comparison table of all Open Agentic Web sites audited in the current SpecLens session.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => StudioStore.getShared().getComparisonMatrix(),
    };
  }

  /**
   * Irreversible action that mints and persists a SHA-256 verifiable trust attestation record
   * into the browser attestation ledger. Always prompts visitor confirmation first.
   * @returns {object} Action definition.
   */
  static publishTrustAttestationAction() {
    return {
      name: "publish_trust_attestation",
      description: "Mint and permanently record a SHA-256 verifiable trust attestation for the currently audited site (or specified audited URL) in the Studio Trust Ledger. This action is irreversible and requires explicit visitor confirmation.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          siteUrl: {
            type: "string",
            description: "Optional audited site URL. Defaults to the currently active audited site.",
          },
          reviewerNote: {
            type: "string",
            maxLength: 240,
            description: "Short reviewer note attached to the cryptographic attestation record.",
          },
        },
      },
      execute: async (args = {}) => {
        return StudioStore.getShared().publishAttestation(args.siteUrl, args.reviewerNote);
      },
    };
  }

  /**
   * Irreversible action that permanently wipes saved audit comparisons and attestations from browser storage.
   * Always prompts visitor confirmation first.
   * @returns {object} Action definition.
   */
  static clearAuditWorkspaceAction() {
    return {
      name: "clear_audit_workspace",
      description: "Permanently delete all saved site audit history and published trust attestations from this browser's SpecLens ledger. This action is irreversible and requires explicit visitor confirmation.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => StudioStore.getShared().clearPersistedLedger(),
    };
  }
}

/**
 * Standard Open Agentic Web module entrypoint invoked by the runtime.
 * @param {{ register: (definition: object) => void }} actions Runtime action registry.
 */
export function registerActions(actions) {
  SpecLensSiteActions.registerActions(actions);
}
