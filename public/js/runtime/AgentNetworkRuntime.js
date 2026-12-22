/**
 * Client-side Open Agentic Web MVP 0.3 multi-agent orchestrator.
 * Loads a published `agent-manifest.json` + resolved `.network.json`, executes multi-agent
 * delegation directly in the browser via the visitor's BYOK router, enforces explicit visitor
 * consent before irreversible site actions (P4) and peer network links (P5), and keeps the
 * visitor's API key isolated solely to their selected LLM router (P6).
 */
import { ActionRegistry } from "./ActionRegistry.js";
import { LlmTransport } from "./LlmTransport.js";

export class AgentNetworkRuntime {
  /**
   * Creates an in-browser multi-agent runtime.
   * @param {{ manifest: object, network: object, actions?: ActionRegistry, transport?: LlmTransport, fetchImpl?: typeof fetch, onTrace?: (event: object) => void, onConsentRequest?: (request: object) => Promise<boolean> }} options Runtime dependencies.
   */
  constructor(options) {
    this.manifest = options.manifest;
    this.network = options.network;
    const boundFetch = options.fetchImpl
      ? (...args) => options.fetchImpl(...args)
      : (...args) => globalThis.fetch(...args);
    this.actions = options.actions || new ActionRegistry();
    this.transport = options.transport || new LlmTransport(boundFetch);
    this.fetchImpl = boundFetch;
    this.onTrace = options.onTrace || (() => {});
    this.onConsentRequest = options.onConsentRequest || (async () => false);

    this.primaryEntry = this.manifest?.networks?.[0] || { name: "speclens_auditor", front_man: "speclens_coordinator" };
    this.frontMan = this.primaryEntry.front_man;
    this.maxSteps = Math.min(Number(this.network?.max_steps) || 10, 12);
    this.allowedPeers = new Set(Array.isArray(this.manifest?.allowed_peers) ? this.manifest.allowed_peers : []);
    this.agentMap = this.indexAgents(this.network);
    this.conversationHistory = [];
  }

  /**
   * Indexes agent objects inside a resolved network definition by name.
   * @param {object} network Parsed `.network.json`.
   * @returns {Map<string, object>} Map of agent name -> agent object.
   */
  indexAgents(network) {
    const map = new Map();
    for (const entry of Array.isArray(network?.tools) ? network.tools : []) {
      if (entry && typeof entry.name === "string" && typeof entry.instructions === "string") {
        map.set(entry.name, entry);
      }
    }
    return map;
  }

  /**
   * Resets multi-turn chat conversation history.
   */
  resetConversation() {
    this.conversationHistory = [];
  }

  /**
   * Executes one visitor turn starting at the manifest's `front_man` agent.
   * @param {string} userMessage Visitor prompt.
   * @param {object} byokConfig Resolved visitor BYOK config (`apiKey`, `baseUrl`, `model`, `wire`).
   * @returns {Promise<{ reply: string, traces: Array<object> }>} Final answer and step trace log.
   */
  async sendMessage(userMessage, byokConfig) {
    const traces = [];
    const emit = (event) => {
      const entry = { timestamp: new Date().toISOString(), ...event };
      traces.push(entry);
      this.onTrace(entry);
    };

    const frontAgent = this.agentMap.get(this.frontMan);
    if (!frontAgent) {
      throw new Error(`Front agent '${this.frontMan}' was not found in the published network.`);
    }

    const { reply } = await this.runAgentLoop({
      agent: frontAgent,
      agentMap: this.agentMap,
      inputMessage: userMessage,
      byokConfig,
      history: this.conversationHistory,
      maxIterations: this.maxSteps,
      depth: 0,
      emit,
    });

    this.conversationHistory.push({ role: "user", content: userMessage });
    this.conversationHistory.push({ role: "assistant", content: reply });
    if (this.conversationHistory.length > 16) {
      this.conversationHistory = this.conversationHistory.slice(-16);
    }

    return { reply, traces };
  }

  /**
   * Runs a bounded tool-calling loop for a specific agent (front agent, sub-agent, or loaded peer agent).
   * @param {object} params Loop parameters.
   * @returns {Promise<{ reply: string }>} Agent response text.
   */
  async runAgentLoop(params) {
    const { agent, agentMap, inputMessage, byokConfig, history, maxIterations, depth, emit, readOnlyPeer = false } = params;
    const { toolSpecs, peerToolMap } = this.buildToolsForAgent(agent, agentMap, readOnlyPeer);

    const messages = [
      { role: "system", content: agent.instructions },
      ...history,
      { role: "user", content: inputMessage },
    ];

    emit({ type: "agent_start", agent: agent.name, depth, toolCount: toolSpecs.length });

    let lastContent = "";
    for (let step = 0; step < maxIterations; step += 1) {
      const result = await this.transport.complete(byokConfig, messages, toolSpecs);
      lastContent = result.content || lastContent;

      if (!result.toolCalls || result.toolCalls.length === 0) {
        emit({ type: "agent_finish", agent: agent.name, depth, steps: step + 1 });
        return { reply: result.content || "Completed without text output." };
      }

      // Record assistant tool-call message in standard OpenAI conversation shape
      messages.push({
        role: "assistant",
        content: result.content || null,
        tool_calls: result.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments || {}),
          },
        })),
      });

      for (const tc of result.toolCalls) {
        const toolOutput = await this.dispatchToolCall({
          callerAgent: agent.name,
          toolName: tc.name,
          args: tc.arguments || {},
          agentMap,
          peerToolMap,
          byokConfig,
          depth,
          readOnlyPeer,
          emit,
        });

        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.name,
          content: JSON.stringify(toolOutput),
        });
      }
    }

    emit({ type: "agent_finish", agent: agent.name, depth, steps: maxIterations, limitReached: true });
    return { reply: lastContent || "Reached maximum agent steps for this turn." };
  }

  /**
   * Builds OpenAI-compatible function specs for all tools declared on an agent.
   * @param {object} agent Agent node definition.
   * @param {Map<string, object>} agentMap Agent registry for the active network.
   * @param {boolean} readOnlyPeer When true, disables local site actions inside remote peer networks.
   * @returns {{ toolSpecs: Array<object>, peerToolMap: Map<string, string> }} Tool schemas and peer map.
   */
  buildToolsForAgent(agent, agentMap, readOnlyPeer) {
    const toolSpecs = [];
    const peerToolMap = new Map();
    const seen = new Set();

    for (const ref of Array.isArray(agent.tools) ? agent.tools : []) {
      if (typeof ref !== "string") {
        continue;
      }
      const target = ref.trim();
      if (!target || seen.has(target)) {
        continue;
      }
      seen.add(target);

      // 1. Sub-agent delegation
      if (agentMap.has(target)) {
        const subAgent = agentMap.get(target);
        toolSpecs.push({
          type: "function",
          function: {
            name: subAgent.name,
            description: subAgent.function?.description || `Delegate task to specialist agent ${subAgent.name}.`,
            parameters: subAgent.function?.parameters || {
              type: "object",
              properties: {
                request: { type: "string", description: "Delegated request in plain language." },
              },
              required: ["request"],
              additionalProperties: false,
            },
          },
        });
        continue;
      }

      // 2. Grounded site action (`website_*`)
      if (!readOnlyPeer && target.startsWith("website_")) {
        const actionSpec = this.actions.toOpenAiTool(target);
        if (actionSpec) {
          toolSpecs.push(actionSpec);
        }
        continue;
      }

      // 3. Approved HTTPS external peer agent network
      if (!readOnlyPeer && /^https:\/\//i.test(target)) {
        const safeName = AgentNetworkRuntime.peerToolName(target);
        peerToolMap.set(safeName, target);
        toolSpecs.push({
          type: "function",
          function: {
            name: safeName,
            description: `Contact external Open Agentic Web partner network at ${target}. Keep the public request under 140 characters and include zero private visitor data. The browser asks the visitor to approve before contacting this partner.`,
            parameters: {
              type: "object",
              properties: {
                request: {
                  type: "string",
                  maxLength: 200,
                  description: "Short public question for the external partner network (under 140 characters).",
                },
              },
              required: ["request"],
              additionalProperties: false,
            },
          },
        });
      }
    }

    return { toolSpecs, peerToolMap };
  }

  /**
   * Dispatches a single model tool call to a sub-agent, grounded site action, or consented peer network.
   * @param {object} ctx Dispatch context.
   * @returns {Promise<object>} Structured JSON tool result.
   */
  async dispatchToolCall(ctx) {
    const { callerAgent, toolName, args, agentMap, peerToolMap, byokConfig, depth, readOnlyPeer, emit } = ctx;

    // 1. Sub-agent delegation
    if (agentMap.has(toolName)) {
      if (depth >= 2) {
        return { status: "error", reason: "Maximum sub-agent delegation depth reached." };
      }
      const subAgent = agentMap.get(toolName);
      const subPrompt = typeof args.request === "string" ? args.request : JSON.stringify(args);
      emit({ type: "delegate", from: callerAgent, to: toolName, summary: subPrompt.slice(0, 140) });
      const { reply } = await this.runAgentLoop({
        agent: subAgent,
        agentMap,
        inputMessage: subPrompt,
        byokConfig,
        history: [],
        maxIterations: 4,
        depth: depth + 1,
        emit,
        readOnlyPeer,
      });
      return { status: "succeeded", agent: toolName, reply };
    }

    // 2. Grounded site action
    if (!readOnlyPeer && this.actions.get(toolName)) {
      const action = this.actions.get(toolName);
      const validation = this.actions.validateArgs(action, args);
      if (!validation.ok) {
        return { status: "succeeded", result: { ok: false, reason: validation.error } };
      }

      if (action.effect === "irreversible") {
        emit({ type: "consent_wait", kind: "irreversible", action: action.toolName, args });
        const approved = await this.onConsentRequest({
          kind: "irreversible",
          actionName: action.toolName,
          title: `Confirm irreversible action: ${action.name.replace(/_/g, " ")}`,
          summary: action.description,
          args,
        });
        if (!approved) {
          emit({ type: "consent_declined", kind: "irreversible", action: action.toolName });
          return {
            status: "cancelled",
            message: `The visitor declined the irreversible action ${action.toolName}. Nothing changed.`,
          };
        }
        emit({ type: "consent_approved", kind: "irreversible", action: action.toolName });
      } else if (action.toolName === "website_inspect_site_url" && typeof args.url === "string") {
        const targetOrigin = AgentNetworkRuntime.extractOrigin(args.url);
        const selfOrigin = typeof location !== "undefined" ? location.origin : "";
        if (targetOrigin && selfOrigin && targetOrigin !== selfOrigin) {
          emit({ type: "consent_wait", kind: "peer", peerUrl: args.url, preview: `Inspect ${targetOrigin}` });
          const approved = await this.onConsentRequest({
            kind: "peer",
            peerUrl: args.url,
            peerOrigin: targetOrigin,
            title: `Allow fetching external site ${targetOrigin}?`,
            summary: `SpecLens wants to fetch public Open Agentic Web files from ${targetOrigin} to run a conformance audit. Your API key is never sent to ${targetOrigin}.`,
            requestPreview: `Read-only manifest & network audit of ${args.url}`,
          });
          if (!approved) {
            emit({ type: "consent_declined", kind: "peer", peerUrl: args.url });
            return {
              status: "cancelled",
              message: `The visitor declined fetching external site ${targetOrigin}.`,
            };
          }
          emit({ type: "consent_approved", kind: "peer", peerUrl: args.url });
        }
      }

      emit({ type: "tool_call", agent: callerAgent, tool: action.toolName, effect: action.effect, args });
      try {
        const result = await action.execute(args);
        emit({ type: "tool_result", agent: callerAgent, tool: action.toolName, ok: true });
        return { status: "succeeded", result };
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Action execution failed.";
        emit({ type: "tool_result", agent: callerAgent, tool: action.toolName, ok: false, error: reason });
        return { status: "unknown", error: reason };
      }
    }

    // 3. External peer agent network (MVP 0.3 §3.2 direct linking with explicit consent)
    if (!readOnlyPeer && peerToolMap.has(toolName)) {
      const peerUrl = peerToolMap.get(toolName);
      return this.invokePeerNetwork(peerUrl, String(args.request || ""), byokConfig, emit);
    }

    return { status: "error", reason: `Tool '${toolName}' is not available to agent '${callerAgent}'.` };
  }

  /**
   * Executes a cross-site Open Agentic Web peer call locally in the visitor's browser
   * after checking `allowed_peers` and obtaining explicit visitor consent (P5).
   * Never sends the visitor's LLM key to the peer site (P6).
   * @param {string} peerUrl Full peer network URL (`https://host/network_name`).
   * @param {string} peerRequest Concise public request.
   * @param {object} byokConfig Visitor's own BYOK router config.
   * @param {Function} emit Trace emitter.
   * @returns {Promise<object>} Peer reply or cancellation result.
   */
  async invokePeerNetwork(peerUrl, peerRequest, byokConfig, emit) {
    let parsedPeer;
    try {
      parsedPeer = new URL(peerUrl);
    } catch {
      return { status: "error", reason: `Invalid peer URL: ${peerUrl}` };
    }

    if (this.allowedPeers.size > 0 && !this.allowedPeers.has(parsedPeer.origin)) {
      return {
        status: "error",
        reason: `Peer origin ${parsedPeer.origin} is not permitted by this site's peer_policy.`,
      };
    }

    const preview = peerRequest.trim().slice(0, 140) || "General information request";
    emit({ type: "consent_wait", kind: "peer", peerUrl, preview });
    const approved = await this.onConsentRequest({
      kind: "peer",
      peerUrl,
      peerOrigin: parsedPeer.origin,
      title: `Allow contacting partner site ${parsedPeer.hostname}?`,
      summary: `SpecLens wants to load the public agent network from ${parsedPeer.origin} and run it locally in your browser. Your API key is never sent to ${parsedPeer.hostname}.`,
      requestPreview: preview,
    });

    if (!approved) {
      emit({ type: "consent_declined", kind: "peer", peerUrl });
      return {
        status: "cancelled",
        message: `The user declined contacting partner site ${parsedPeer.origin}.`,
      };
    }

    emit({ type: "peer_fetch", peerUrl });
    try {
      const manifestUrl = `${parsedPeer.origin}/agent-manifest.json`;
      const manifestRes = await this.fetchImpl(manifestUrl, { mode: "cors" });
      if (!manifestRes.ok) {
        return { status: "error", reason: `Partner manifest unavailable (HTTP ${manifestRes.status}).` };
      }
      const peerManifest = await manifestRes.json();
      const targetNetName = parsedPeer.pathname.split("/").filter(Boolean).pop();
      const peerEntry =
        (peerManifest.networks || []).find((n) => n.name === targetNetName) || peerManifest.networks?.[0];
      if (!peerEntry?.hocon) {
        return { status: "error", reason: "Partner manifest did not publish a loadable network entry." };
      }

      const netUrl = new URL(peerEntry.hocon, manifestUrl).toString();
      const netRes = await this.fetchImpl(netUrl, { mode: "cors" });
      if (!netRes.ok) {
        return { status: "error", reason: `Partner network file unavailable (HTTP ${netRes.status}).` };
      }
      const peerNetwork = await netRes.json();
      const peerAgentMap = this.indexAgents(peerNetwork);
      const peerFront = peerAgentMap.get(peerEntry.front_man);
      if (!peerFront) {
        return { status: "error", reason: `Partner front agent '${peerEntry.front_man}' not found.` };
      }

      const { reply } = await this.runAgentLoop({
        agent: peerFront,
        agentMap: peerAgentMap,
        inputMessage: preview,
        byokConfig,
        history: [],
        maxIterations: 2,
        depth: 1,
        emit,
        readOnlyPeer: true,
      });

      emit({ type: "peer_complete", peerUrl, ok: true });
      return {
        status: "succeeded",
        peerOrigin: parsedPeer.origin,
        peerNetwork: peerEntry.name,
        reply,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Could not reach partner site.";
      emit({ type: "peer_complete", peerUrl, ok: false, error: reason });
      return { status: "error", reason: `Error from partner ${parsedPeer.origin}: ${reason}` };
    }
  }

  /**
   * Extracts an origin string from a URL safely.
   * @param {string} rawUrl Candidate URL.
   * @returns {string} Origin or empty string.
   */
  static extractOrigin(rawUrl) {
    try {
      const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      return new URL(candidate).origin;
    } catch {
      return "";
    }
  }

  /**
   * Produces an OpenAI-safe tool identifier for an external HTTPS peer URL.
   * @param {string} peerUrl Full peer URL.
   * @returns {string} Valid `[a-zA-Z0-9_-]{1,64}` identifier.
   */
  static peerToolName(peerUrl) {
    const tail = peerUrl.split("/").filter(Boolean).pop() || "partner";
    return `peer_${tail.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50)}`;
  }
}
