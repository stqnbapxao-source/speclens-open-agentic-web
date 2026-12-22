/**
 * Manages the right-hand SpecLens Multi-Agent Runtime panel:
 * - Visitor BYOK setup (with explicit `data-agent-check` attributes and auto-detection)
 * - Interactive multi-agent conversation stream with live tool/delegation trace chips
 * - Accessible modal confirmation dialog for irreversible site actions (P4) and peer links (P5)
 */
import { ProviderDetector } from "../runtime/ProviderDetector.js";

export class AgentPanelController {
  /**
   * Initializes the AgentPanelController bound to DOM nodes.
   * @param {{ runtime: object, vault: object, root: Document|HTMLElement }} deps Panel dependencies.
   */
  constructor(deps) {
    this.getRuntime = deps.getRuntime || (async () => deps.runtime);
    this.vault = deps.vault;
    this.root = deps.root || document;
    this.isBusy = false;

    this.keyInput = this.root.getElementById("sl-key");
    this.keySaveBtn = this.root.getElementById("sl-apply");
    this.keyClearBtn = this.root.getElementById("sl-clear-key");
    this.providerSelect = this.root.getElementById("sl-provider");
    this.baseUrlInput = this.root.getElementById("sl-base-url");
    this.modelInput = this.root.getElementById("sl-model");
    this.statusBanner = this.root.getElementById("sl-byok-status");
    this.messagesEl = this.root.getElementById("sl-messages");
    this.inputEl = this.root.getElementById("sl-input");
    this.sendBtn = this.root.getElementById("sl-send");
    this.resetBtn = this.root.getElementById("sl-reset-chat");
    this.dialogOverlay = this.root.getElementById("consent-dialog");
    this.dialogTitle = this.root.getElementById("consent-title");
    this.dialogBody = this.root.getElementById("consent-body");
    this.dialogDetails = this.root.getElementById("consent-details");
    this.dialogAllowBtn = this.root.getElementById("consent-allow");
    this.dialogCancelBtn = this.root.getElementById("consent-cancel");
  }

  /**
   * Binds all DOM listeners and restores any tab-scoped BYOK setup.
   */
  mount() {
    const existing = this.vault.load();
    if (existing) {
      this.keyInput.value = existing.apiKey;
      this.providerSelect.value = existing.providerId || "auto";
      this.baseUrlInput.value = existing.baseUrl;
      this.modelInput.value = existing.model;
      this.updateByokStatus(existing);
    }

    this.keyInput.addEventListener("input", () => {
      const detected = ProviderDetector.detectFromKey(this.keyInput.value);
      if (this.providerSelect.value === "auto") {
        this.baseUrlInput.value = "";
        this.modelInput.value = "";
        this.baseUrlInput.placeholder = detected.baseUrl;
        this.modelInput.placeholder = detected.defaultModel;
      }
    });

    this.providerSelect.addEventListener("change", () => {
      const selected = ProviderDetector.PROVIDERS[this.providerSelect.value];
      if (selected) {
        this.baseUrlInput.value = selected.baseUrl;
        this.modelInput.value = selected.defaultModel;
      } else {
        this.baseUrlInput.value = "";
        this.modelInput.value = "";
      }
    });

    this.keySaveBtn.addEventListener("click", () => this.saveByokFromInputs());
    this.keyClearBtn?.addEventListener("click", () => {
      this.vault.clear();
      this.keyInput.value = "";
      this.baseUrlInput.value = "";
      this.modelInput.value = "";
      this.providerSelect.value = "auto";
      this.updateByokStatus(null);
    });

    this.sendBtn.addEventListener("click", () => this.handleSend());
    this.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        this.handleSend();
      }
    });

    this.resetBtn?.addEventListener("click", async () => {
      const runtime = await this.getRuntime();
      runtime?.resetConversation();
      this.renderWelcomeMessage();
    });

    this.root.querySelectorAll("[data-sample-prompt]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const prompt = chip.getAttribute("data-sample-prompt") || "";
        this.inputEl.value = prompt;
        this.handleSend();
      });
    });

    this.renderWelcomeMessage();
  }

  /**
   * Saves BYOK credentials into tab-scoped session storage without refreshing the page.
   * @returns {object|null} Saved configuration.
   */
  saveByokFromInputs() {
    const rawKey = this.keyInput.value.trim();
    if (!rawKey) {
      this.statusBanner.textContent = "Enter an API key from Mozilla Otari, OpenAI, OpenRouter, Anthropic, Gemini, or Groq.";
      this.statusBanner.dataset.state = "warn";
      return null;
    }

    const config = this.vault.save({
      apiKey: rawKey,
      providerId: this.providerSelect.value,
      baseUrl: this.baseUrlInput.value.trim(),
      model: this.modelInput.value.trim(),
    });
    this.baseUrlInput.value = config.baseUrl;
    this.modelInput.value = config.model;
    this.updateByokStatus(config);
    return config;
  }

  /**
   * Updates the visible BYOK provider status badge.
   * @param {object|null} config Active BYOK setup.
   */
  updateByokStatus(config) {
    if (!config) {
      this.statusBanner.textContent = "Ready for your BYOK key · Key stays strictly in this browser tab.";
      this.statusBanner.dataset.state = "idle";
      return;
    }
    this.statusBanner.textContent = `Connected: ${config.label} · ${config.model} (direct browser-to-router)`;
    this.statusBanner.dataset.state = "ready";
  }

  /**
   * Sends the visitor's message through the live multi-agent network runtime.
   */
  async handleSend() {
    if (this.isBusy) return;
    const text = this.inputEl.value.trim();
    if (!text) return;

    let config = this.vault.load();
    if (!config && this.keyInput.value.trim()) {
      config = this.saveByokFromInputs();
    }
    if (!config || !config.apiKey) {
      this.appendMessage(
        "system",
        "Add your own LLM API key above (Mozilla Otari, OpenAI, OpenRouter, Anthropic, Gemini, Groq, or Hugging Face) and click Save & apply to run the 4-agent SpecLens network. The live URL Inspector on the left works with zero keys.",
      );
      this.keyInput.focus();
      return;
    }

    this.isBusy = true;
    this.sendBtn.disabled = true;
    this.inputEl.value = "";
    this.appendMessage("user", text);

    const traceContainer = this.appendLiveTracePlaceholder();

    try {
      const runtime = await this.getRuntime();
      if (!runtime) {
        throw new Error("Agent network runtime is still initializing.");
      }
      const liveEvents = [];
      runtime.onTrace = (event) => {
        liveEvents.push(event);
        this.renderTraceChips(traceContainer, liveEvents);
        this.scrollMessagesToBottom();
      };

      const { reply, traces } = await runtime.sendMessage(text, config);
      this.renderTraceChips(traceContainer, traces);
      this.appendMessage("assistant", reply);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Agent request failed.";
      this.appendMessage("error", message);
    } finally {
      this.isBusy = false;
      this.sendBtn.disabled = false;
      this.scrollMessagesToBottom();
    }
  }

  /**
   * Opens an accessible confirmation dialog for irreversible site actions (P4) or peer network links (P5).
   * Pressing Escape or Cancel safely rejects the action.
   * @param {{ kind: "irreversible"|"peer", title: string, summary: string, actionName?: string, peerUrl?: string, requestPreview?: string, args?: object }} req Consent request.
   * @returns {Promise<boolean>} True if visitor clicks Allow, false otherwise.
   */
  requestVisitorConsent(req) {
    return new Promise((resolve) => {
      this.dialogTitle.textContent = req.title;
      this.dialogBody.textContent = req.summary;

      if (req.kind === "peer") {
        this.dialogDetails.innerHTML = `
          <div><strong>Partner Network:</strong> <code>${AgentPanelController.esc(req.peerUrl || "")}</code></div>
          <div><strong>Outgoing Public Query:</strong> <span>${AgentPanelController.esc(req.requestPreview || "")}</span></div>
          <div><strong>Privacy Guarantee:</strong> Your API key is never transmitted to this partner origin.</div>
        `;
      } else {
        const argPreview = req.args && Object.keys(req.args).length > 0 ? JSON.stringify(req.args, null, 2) : "{}";
        this.dialogDetails.innerHTML = `
          <div><strong>Action:</strong> <code>${AgentPanelController.esc(req.actionName || "")}</code></div>
          <div><strong>Effect:</strong> Irreversible — cannot be undone</div>
          <div><strong>Parameters:</strong> <pre>${AgentPanelController.esc(argPreview)}</pre></div>
        `;
      }

      this.dialogOverlay.hidden = false;
      this.dialogCancelBtn.focus();

      const cleanup = (decision) => {
        this.dialogOverlay.hidden = true;
        this.dialogAllowBtn.removeEventListener("click", onAllow);
        this.dialogCancelBtn.removeEventListener("click", onCancel);
        document.removeEventListener("keydown", onKey);
        resolve(decision);
      };

      const onAllow = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          cleanup(false);
        }
      };

      this.dialogAllowBtn.addEventListener("click", onAllow);
      this.dialogCancelBtn.addEventListener("click", onCancel);
      document.addEventListener("keydown", onKey);
    });
  }

  /**
   * Renders the initial welcome message inside the agent stream.
   */
  renderWelcomeMessage() {
    this.messagesEl.innerHTML = `
      <div class="chat-msg msg-assistant">
        <div class="msg-role">SpecLens Coordinator</div>
        <div class="msg-body">
          <p>I orchestrate four browser-side agents (<code>speclens_coordinator</code>, <code>manifest_compliance_auditor</code>, <code>topology_security_reviewer</code>, and <code>attestation_steward</code>) wired directly to this page's live conformance engine.</p>
          <p>Connect your Mozilla Otari, OpenAI, or OpenRouter key above to inspect any public site, verify rules, issue SHA-256 attestations, or query the official <code>worldwideagenticweb.org</code> peer guide with your approval.</p>
        </div>
      </div>
    `;
  }

  /**
   * Appends a single message bubble to the conversation stream.
   * @param {"user"|"assistant"|"system"|"error"} role Message author role.
   * @param {string} content Message text.
   */
  appendMessage(role, content) {
    const labelMap = {
      user: "You",
      assistant: "SpecLens Coordinator",
      system: "Runtime Notice",
      error: "Provider Error",
    };
    const article = document.createElement("article");
    article.className = `chat-msg msg-${role}`;
    article.innerHTML = `
      <div class="msg-role">${labelMap[role] || role}</div>
      <div class="msg-body">${AgentPanelController.formatSimpleMarkdown(content)}</div>
    `;
    this.messagesEl.appendChild(article);
    this.scrollMessagesToBottom();
  }

  /**
   * Creates a live execution trace bar rendered inline before the assistant's reply.
   * @returns {HTMLElement} Trace container element.
   */
  appendLiveTracePlaceholder() {
    const wrapper = document.createElement("div");
    wrapper.className = "trace-strip";
    wrapper.innerHTML = `<span class="trace-chip">Running speclens_coordinator…</span>`;
    this.messagesEl.appendChild(wrapper);
    this.scrollMessagesToBottom();
    return wrapper;
  }

  /**
   * Updates trace chips summarizing agent hops, grounded action calls, and consent checks.
   * @param {HTMLElement} el Trace container element.
   * @param {Array<object>} events Recorded runtime events.
   */
  renderTraceChips(el, events) {
    const labels = [];
    for (const ev of events) {
      if (ev.type === "delegate") {
        labels.push(`<span class="trace-chip trace-agent">${AgentPanelController.esc(ev.from)} → ${AgentPanelController.esc(ev.to)}</span>`);
      } else if (ev.type === "tool_call") {
        labels.push(`<span class="trace-chip trace-tool">${AgentPanelController.esc(ev.tool)}</span>`);
      } else if (ev.type === "consent_approved") {
        labels.push(`<span class="trace-chip trace-consent">Approved ${AgentPanelController.esc(ev.kind)}</span>`);
      } else if (ev.type === "consent_declined") {
        labels.push(`<span class="trace-chip trace-declined">Declined ${AgentPanelController.esc(ev.kind)}</span>`);
      } else if (ev.type === "peer_fetch") {
        labels.push(`<span class="trace-chip trace-peer">Peer link fetched</span>`);
      }
    }
    if (labels.length === 0) {
      el.innerHTML = `<span class="trace-chip">Direct response · speclens_coordinator</span>`;
    } else {
      el.innerHTML = labels.join("");
    }
  }

  scrollMessagesToBottom() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  /**
   * Safely formats basic Markdown (paragraphs, bold, inline code, links, lists) with full HTML escaping.
   * @param {string} raw Raw text from assistant.
   * @returns {string} Safe HTML string.
   */
  static formatSimpleMarkdown(raw) {
    const escaped = AgentPanelController.esc(raw);
    const withInline = escaped
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(https:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');

    return withInline
      .split(/\n{2,}/)
      .map((para) => `<p>${para.replace(/\n/g, "<br>")}</p>`)
      .join("");
  }

  static esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
