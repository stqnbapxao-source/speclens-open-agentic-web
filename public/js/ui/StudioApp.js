/**
 * Top-level Studio application controller wiring:
 * - Zero-key live URL & raw JSON conformance auditing
 * - Tabbed Observatory views (Checks, Topology Graph, Compare & Trust Ledger, Raw Artifacts)
 * - In-browser Open Agentic Web multi-agent runtime and SiteActions registration
 */
import { registerActions } from "../../site-actions.js";
import { ActionRegistry } from "../runtime/ActionRegistry.js";
import { AgentNetworkRuntime } from "../runtime/AgentNetworkRuntime.js";
import { ByokVault } from "../runtime/ByokVault.js";
import { StudioStore } from "../state/StudioStore.js";
import { AgentPanelController } from "./AgentPanelController.js";
import { AuditViewRenderer } from "./AuditViewRenderer.js";
import { TopologyRenderer } from "./TopologyRenderer.js";

export class StudioApp {
  constructor() {
    this.store = StudioStore.getShared();
    this.vault = new ByokVault();
    this.actions = new ActionRegistry();
    this.runtime = null;
    this.agentPanel = null;

    this.activeTab = "checks";
    this.checkFilter = "all";
    this.inputMode = "url";
  }

  /**
   * Boots the studio UI, loads SpecLens's own published manifest and network definition,
   * registers grounded site actions, and runs an automatic live self-audit.
   */
  async init() {
    this.cacheElements();
    this.bindUiEvents();

    this.store.subscribe(() => this.renderWorkspace());

    // Register grounded site actions from `/site-actions.js`
    registerActions(this.actions);

    // Mount the BYOK & chat panel immediately so controls are interactive from frame 1
    this.runtimeReady = this.loadRuntime();
    this.agentPanel = new AgentPanelController({
      getRuntime: () => this.runtimeReady,
      vault: this.vault,
    });
    this.agentPanel.mount();

    // Run automatic live self-audit of this deployed site so visitors see immediate grounded results
    const selfOrigin = window.location.origin;
    this.urlInput.value = selfOrigin;
    await Promise.allSettled([this.runtimeReady, this.runLiveAudit(selfOrigin)]);
  }

  /**
   * Loads the site's published manifest and resolved network JSON into an AgentNetworkRuntime.
   * @returns {Promise<AgentNetworkRuntime|null>} Initialized runtime.
   */
  async loadRuntime() {
    try {
      const manifestRes = await fetch("./agent-manifest.json");
      const manifest = await manifestRes.json();
      const primary = manifest.networks[0];
      const networkRes = await fetch(primary.hocon);
      const network = await networkRes.json();

      this.runtime = new AgentNetworkRuntime({
        manifest,
        network,
        actions: this.actions,
        onConsentRequest: (req) => this.agentPanel.requestVisitorConsent(req),
      });
      return this.runtime;
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : "Failed to boot agent runtime.", "fail");
      return null;
    }
  }

  cacheElements() {
    this.urlForm = document.getElementById("inspect-url-form");
    this.urlInput = document.getElementById("target-url-input");
    this.inspectBtn = document.getElementById("inspect-submit-btn");
    this.rawPanel = document.getElementById("raw-json-panel");
    this.rawManifestInput = document.getElementById("raw-manifest-input");
    this.rawNetworkInput = document.getElementById("raw-network-input");
    this.rawAuditBtn = document.getElementById("raw-audit-btn");
    this.summaryEl = document.getElementById("audit-summary");
    this.tabContentEl = document.getElementById("workspace-tab-content");
    this.toastEl = document.getElementById("studio-toast");
    this.exportBtn = document.getElementById("btn-export-report");
  }

  bindUiEvents() {
    this.urlForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      await this.runLiveAudit(this.urlInput.value.trim());
    });

    document.querySelectorAll("[data-preset-url]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const preset = btn.getAttribute("data-preset-url");
        const target = preset === "__SELF__" ? window.location.origin : preset;
        this.setInputMode("url");
        this.urlInput.value = target;
        await this.runLiveAudit(target);
      });
    });

    document.querySelectorAll("[data-input-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setInputMode(btn.getAttribute("data-input-mode") || "url");
      });
    });

    this.rawAuditBtn.addEventListener("click", () => {
      const mText = this.rawManifestInput.value.trim();
      const nText = this.rawNetworkInput.value.trim();
      if (!mText) {
        this.showToast("Paste an agent-manifest.json document to inspect offline.", "warn");
        return;
      }
      this.store.auditRawJson(mText, nText, "https://draft.local/custom-network");
      this.showToast("Offline draft audited cleanly.", "pass");
    });

    document.querySelectorAll("[data-workspace-tab]").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        this.activeTab = tabBtn.getAttribute("data-workspace-tab") || "checks";
        document.querySelectorAll("[data-workspace-tab]").forEach((b) => {
          const active = b.getAttribute("data-workspace-tab") === this.activeTab;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        this.renderWorkspace();
      });
    });

    this.exportBtn?.addEventListener("click", () => this.exportActiveReport());
  }

  setInputMode(mode) {
    this.inputMode = mode;
    const isRaw = mode === "raw";
    this.urlForm.hidden = isRaw;
    this.rawPanel.hidden = !isRaw;
    document.querySelectorAll("[data-input-mode]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.getAttribute("data-input-mode") === mode);
    });
    if (isRaw && !this.rawManifestInput.value.trim() && this.store.activeReport) {
      this.rawManifestInput.value = this.store.activeReport.rawArtifacts?.manifest || "";
      this.rawNetworkInput.value = this.store.activeReport.rawArtifacts?.network || "";
    }
  }

  async runLiveAudit(url) {
    if (!url) return;
    this.inspectBtn.disabled = true;
    this.inspectBtn.textContent = "Auditing…";
    try {
      const report = await this.store.auditLiveUrl(url);
      this.showToast(`Audited ${report.brand}: ${report.score}/100 (${report.grade})`, report.counts.failed === 0 ? "pass" : "warn");
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : "Audit failed.", "fail");
    } finally {
      this.inspectBtn.disabled = false;
      this.inspectBtn.textContent = "Inspect Site";
    }
  }

  renderWorkspace() {
    const report = this.store.activeReport;
    AuditViewRenderer.renderSummary(this.summaryEl, report);

    if (this.activeTab === "checks") {
      AuditViewRenderer.renderChecks(this.tabContentEl, report, this.checkFilter, (nextFilter) => {
        this.checkFilter = nextFilter;
        this.renderWorkspace();
      });
    } else if (this.activeTab === "topology") {
      TopologyRenderer.render(
        this.tabContentEl,
        report?.topology,
        this.store.selectedNodeId,
        (nodeId) => this.store.selectNode(nodeId),
      );
    } else if (this.activeTab === "compare") {
      AuditViewRenderer.renderCompareAndAttestations(this.tabContentEl, this.store, {
        onSelectSite: (siteUrl) => {
          this.store.selectFromHistory(siteUrl);
          this.activeTab = "checks";
          this.syncTabButtons();
          this.renderWorkspace();
        },
        onRequestPublish: async () => {
          const ok = await this.agentPanel.requestVisitorConsent({
            kind: "irreversible",
            actionName: "website_publish_trust_attestation",
            title: "Confirm irreversible action: publish trust attestation",
            summary: "Mint and permanently store a SHA-256 verifiable trust attestation for the currently audited site in this browser's Trust Ledger.",
            args: { siteUrl: this.store.activeReport?.siteUrl || "" },
          });
          if (!ok) {
            this.showToast("Attestation cancelled. Nothing changed.", "warn");
            return;
          }
          const result = await this.store.publishAttestation();
          if (result.ok) {
            this.showToast(`Published SHA-256 attestation ${result.attestation.id}.`, "pass");
          } else {
            this.showToast(result.reason || "Could not publish attestation.", "fail");
          }
        },
        onRequestClear: async () => {
          const ok = await this.agentPanel.requestVisitorConsent({
            kind: "irreversible",
            actionName: "website_clear_audit_workspace",
            title: "Confirm irreversible action: clear audit workspace",
            summary: "Permanently remove all saved comparisons and SHA-256 trust attestations from browser storage.",
            args: {},
          });
          if (!ok) {
            this.showToast("Clear ledger cancelled. Nothing changed.", "warn");
            return;
          }
          this.store.clearPersistedLedger();
          this.showToast("Trust ledger cleared.", "pass");
        },
        onCopyBadge: async (snippet) => {
          try {
            await navigator.clipboard.writeText(snippet);
            this.showToast("Embeddable verification snippet copied.", "pass");
          } catch {
            this.showToast("Select and copy the snippet directly.", "warn");
          }
        },
      });
    } else if (this.activeTab === "artifacts") {
      AuditViewRenderer.renderRawArtifacts(this.tabContentEl, report);
    }
  }

  syncTabButtons() {
    document.querySelectorAll("[data-workspace-tab]").forEach((b) => {
      const active = b.getAttribute("data-workspace-tab") === this.activeTab;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  exportActiveReport() {
    const report = this.store.activeReport;
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `speclens-audit-${report.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
    this.showToast("Exported structured JSON conformance report.", "pass");
  }

  showToast(message, tone = "pass") {
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.dataset.tone = tone;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.hidden = true;
    }, 3600);
  }
}
