/**
 * Reactive client-side state store shared between the SpecLens UI and grounded `site-actions.js` tools.
 * Holds the active conformance report, multi-site comparison history, and SHA-256 verifiable attestations.
 */
import { ConformanceEngine } from "../core/ConformanceEngine.js";

export class StudioStore {
  static ATTESTATIONS_KEY = "speclens_attestations_v1";
  static sharedInstance = null;

  /**
   * Returns the process-wide singleton StudioStore so UI actions and agent actions read/write identical state.
   * @returns {StudioStore} Shared store instance.
   */
  static getShared() {
    if (!StudioStore.sharedInstance) {
      StudioStore.sharedInstance = new StudioStore();
    }
    return StudioStore.sharedInstance;
  }

  /**
   * Creates a new StudioStore.
   * @param {{ storage?: Storage, fetchImpl?: typeof fetch }} options Optional adapters for tests.
   */
  constructor(options = {}) {
    this.storage = options.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    this.fetchImpl = options.fetchImpl
      ? (...args) => options.fetchImpl(...args)
      : (...args) => globalThis.fetch(...args);
    this.activeReport = null;
    this.selectedNodeId = null;
    this.history = [];
    this.attestations = this.loadAttestations();
    this.listeners = new Set();
  }

  /**
   * Subscribes a UI callback invoked whenever store state changes.
   * @param {Function} listener State change handler.
   * @returns {Function} Unsubscribe callback.
   */
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Broadcasts updated state to all listeners.
   */
  notify() {
    for (const listener of this.listeners) {
      try {
        listener(this);
      } catch {
        // Keep other listeners running.
      }
    }
  }

  /**
   * Runs a live audit against a public URL, stores it in session history, and selects it as active.
   * @param {string} url Target Open Agentic Web site URL.
   * @returns {Promise<object>} Complete conformance report.
   */
  async auditLiveUrl(url) {
    const report = await ConformanceEngine.auditLiveUrl(url, { fetchImpl: this.fetchImpl });
    this.recordReport(report);
    return report;
  }

  /**
   * Audits raw pasted manifest + network JSON, records it in history, and selects it as active.
   * @param {string} manifestText Manifest JSON string.
   * @param {string} networkText Network JSON/HOCON string.
   * @param {string} label Custom site label.
   * @returns {object} Complete conformance report.
   */
  auditRawJson(manifestText, networkText, label) {
    const report = ConformanceEngine.auditRawJson(manifestText, networkText, label);
    this.recordReport(report);
    return report;
  }

  /**
   * Inserts or updates a report in history and makes it the active report.
   * @param {object} report ConformanceEngine report object.
   */
  recordReport(report) {
    this.activeReport = report;
    this.selectedNodeId = report.topology?.frontMan || report.topology?.nodes?.[0]?.id || null;
    const filtered = this.history.filter((item) => item.siteUrl !== report.siteUrl);
    this.history = [report, ...filtered].slice(0, 12);
    this.notify();
  }

  /**
   * Selects a specific graph node inside the active report.
   * @param {string|null} nodeId Graph node ID.
   */
  selectNode(nodeId) {
    this.selectedNodeId = nodeId;
    this.notify();
  }

  /**
   * Selects a previously audited site from session history.
   * @param {string} siteUrl Audited site URL.
   */
  selectFromHistory(siteUrl) {
    const found = this.history.find((item) => item.siteUrl === siteUrl);
    if (found) {
      this.activeReport = found;
      this.selectedNodeId = found.topology?.frontMan || found.topology?.nodes?.[0]?.id || null;
      this.notify();
    }
  }

  /**
   * Mints and persists a SHA-256 verifiable trust attestation for an audited site.
   * @param {string} [siteUrl] Optional target site URL; defaults to active audit.
   * @param {string} [reviewerNote] Optional reviewer note.
   * @returns {Promise<object>} Result object with attestation record.
   */
  async publishAttestation(siteUrl, reviewerNote = "") {
    const target = siteUrl
      ? this.history.find((item) => item.siteUrl === siteUrl) || this.activeReport
      : this.activeReport;

    if (!target) {
      return { ok: false, reason: "No audited site is currently loaded. Run an inspection first." };
    }

    const issuedAt = new Date().toISOString();
    const canonicalPayload = JSON.stringify({
      specProfile: "worldwide-agentic-web-mvp-0.3",
      siteUrl: target.siteUrl,
      brand: target.brand,
      score: target.score,
      grade: target.grade,
      counts: target.counts,
      issuedAt,
      manifestDigestInput: target.rawArtifacts?.manifest || "",
    });

    const sha256 = await StudioStore.computeSha256Hex(canonicalPayload);
    const record = {
      id: `att_${sha256.slice(0, 12)}`,
      siteUrl: target.siteUrl,
      brand: target.brand,
      score: target.score,
      grade: target.grade,
      passed: target.counts.passed,
      total: target.counts.total,
      reviewerNote: String(reviewerNote || "").trim().slice(0, 240),
      issuedAt,
      sha256,
    };

    this.attestations = [record, ...this.attestations.filter((item) => item.id !== record.id)].slice(0, 25);
    this.saveAttestations();
    this.notify();
    return { ok: true, attestation: record };
  }

  /**
   * Permanently clears audited comparison history and persisted trust attestations.
   * @returns {{ ok: boolean, clearedHistory: number, clearedAttestations: number }} Summary of cleared items.
   */
  clearPersistedLedger() {
    const clearedHistory = this.history.length;
    const clearedAttestations = this.attestations.length;
    this.history = this.activeReport ? [this.activeReport] : [];
    this.attestations = [];
    if (this.storage) {
      try {
        this.storage.removeItem(StudioStore.ATTESTATIONS_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
    this.notify();
    return { ok: true, clearedHistory, clearedAttestations };
  }

  /**
   * Returns a concise grounded snapshot consumed by SpecLens agents via `website_get_studio_state`.
   * @returns {object} Plain JSON state summary.
   */
  getAgentSnapshot() {
    return {
      ok: true,
      activeAudit: this.activeReport ? StudioStore.summarizeReportForAgent(this.activeReport) : null,
      auditedSiteCount: this.history.length,
      auditedSites: this.history.map((h) => ({
        siteUrl: h.siteUrl,
        brand: h.brand,
        score: h.score,
        grade: h.grade,
      })),
      attestationCount: this.attestations.length,
      latestAttestations: this.attestations.slice(0, 5),
    };
  }

  /**
   * Returns a structured side-by-side comparison matrix across audited sites.
   * @returns {object} Comparison payload.
   */
  getComparisonMatrix() {
    return {
      ok: true,
      count: this.history.length,
      rows: this.history.map((r) => {
        const findStatus = (code) => r.checks.find((c) => c.code === code)?.status || "unknown";
        return {
          siteUrl: r.siteUrl,
          brand: r.brand,
          score: r.score,
          grade: r.grade,
          https: findStatus("S2"),
          manifestCors: findStatus("M2"),
          networkCors: findStatus("N2"),
          agents: r.topology.agentCount,
          groundedCapabilities: r.topology.capabilityCount,
          peers: r.topology.peerUrls.length,
          secretsClean: findStatus("F1"),
        };
      }),
    };
  }

  /**
   * Produces a compact token-efficient summary of a full report for agent reasoning.
   * @param {object} report Full ConformanceEngine report.
   * @returns {object} Compact summary.
   */
  static summarizeReportForAgent(report) {
    return {
      ok: true,
      siteUrl: report.siteUrl,
      brand: report.brand,
      score: report.score,
      grade: report.grade,
      counts: report.counts,
      latencyMs: report.latencyMs,
      agents: report.topology.nodes
        .filter((n) => n.kind === "front_agent" || n.kind === "agent")
        .map((n) => ({ name: n.id, isFront: n.isFront, reachable: n.reachable })),
      groundedCapabilities: report.topology.groundedCapabilities,
      peers: report.topology.peerUrls.map((p) => p.url),
      orphanAgents: report.topology.orphanAgents,
      cycles: report.topology.cycles,
      failedChecks: report.checks
        .filter((c) => c.status === "fail")
        .map((c) => ({ code: c.code, id: c.id, detail: c.detail, remediation: c.remediation })),
      reviewChecks: report.checks
        .filter((c) => c.status === "review")
        .map((c) => ({ code: c.code, id: c.id, detail: c.detail })),
    };
  }

  /**
   * Computes a SHA-256 hex digest using Web Crypto with deterministic fallback for non-secure test contexts.
   * @param {string} input UTF-8 payload.
   * @returns {Promise<string>} 64-character hex string.
   */
  static async computeSha256Hex(input) {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest("SHA-256", encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Deterministic FNV-1a fallback if subtle crypto is unavailable in a non-HTTPS test context.
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < input.length; i += 1) {
      const ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`.repeat(4);
  }

  /**
   * Loads saved trust attestations from browser localStorage.
   * @returns {Array<object>} Attestation records.
   */
  loadAttestations() {
    if (!this.storage) {
      return [];
    }
    try {
      const parsed = JSON.parse(this.storage.getItem(StudioStore.ATTESTATIONS_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Saves trust attestations to browser localStorage.
   */
  saveAttestations() {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(StudioStore.ATTESTATIONS_KEY, JSON.stringify(this.attestations));
    } catch {
      // Ignore storage quota errors.
    }
  }
}
