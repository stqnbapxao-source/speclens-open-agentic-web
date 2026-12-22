/**
 * Direct browser-to-LLM-router HTTP transport.
 * Sends the visitor's BYOK key strictly to their selected inference router URL
 * (OpenAI-compatible `/chat/completions` or Anthropic `/messages`) and never to the hosting site.
 */
export class LlmTransport {
  /**
   * Creates an LlmTransport instance.
   * @param {typeof fetch} fetchImpl Fetch implementation (defaults to global fetch).
   */
  constructor(fetchImpl = null) {
    this.fetchImpl = fetchImpl
      ? (...args) => fetchImpl(...args)
      : (...args) => globalThis.fetch(...args);
  }

  /**
   * Sends a single chat completion request directly to the visitor's LLM router.
   * @param {{ apiKey: string, baseUrl: string, model: string, wire: "openai-chat"|"anthropic" }} config Active BYOK setup.
   * @param {Array<object>} messages Normalized chat history (`system`, `user`, `assistant`, `tool`).
   * @param {Array<object>} tools OpenAI-style function tool definitions.
   * @returns {Promise<{ content: string, toolCalls: Array<{ id: string, name: string, arguments: object }>, rawModel?: string }>} Parsed model reply.
   */
  async complete(config, messages, tools = []) {
    if (!config?.apiKey) {
      throw new Error("Configure your LLM API key (for example Mozilla Otari, OpenAI, or OpenRouter) to run the multi-agent network.");
    }
    if (config.wire === "anthropic") {
      return this.completeAnthropic(config, messages, tools);
    }
    return this.completeOpenAiCompat(config, messages, tools);
  }

  /**
   * Calls an OpenAI-compatible `/chat/completions` endpoint (Otari, OpenAI, OpenRouter, Gemini OpenAI, Groq, HF).
   * @param {object} config Active BYOK setup.
   * @param {Array<object>} messages Chat messages.
   * @param {Array<object>} tools Tool specs.
   * @returns {Promise<object>} Normalized model turn output.
   */
  async completeOpenAiCompat(config, messages, tools) {
    const endpoint = `${config.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const body = {
      model: config.model,
      messages,
      max_tokens: 1024,
      temperature: 0.2,
    };
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools;
      body.tool_choice = "auto";
    }

    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    const rawText = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const apiMsg = payload?.error?.message || payload?.message || rawText.slice(0, 240);
      throw new Error(`LLM provider returned HTTP ${response.status}: ${apiMsg}`);
    }

    const choice = payload?.choices?.[0];
    const message = choice?.message || {};
    const toolCalls = Array.isArray(message.tool_calls)
      ? message.tool_calls.map((tc, index) => ({
          id: tc.id || `call_${Date.now()}_${index}`,
          name: tc.function?.name || "",
          arguments: LlmTransport.safeParseJsonArgs(tc.function?.arguments),
        }))
      : [];

    return {
      content: typeof message.content === "string" ? message.content : "",
      toolCalls,
      rawModel: payload?.model || config.model,
    };
  }

  /**
   * Calls Anthropic's native `/messages` endpoint directly from the browser.
   * @param {object} config Active BYOK setup.
   * @param {Array<object>} messages Normalized chat messages.
   * @param {Array<object>} tools OpenAI-style tool specs converted to Anthropic format.
   * @returns {Promise<object>} Normalized model turn output.
   */
  async completeAnthropic(config, messages, tools) {
    const endpoint = `${config.baseUrl.replace(/\/$/, "")}/messages`;
    const systemParts = [];
    const anthropicMessages = [];

    for (const msg of messages) {
      if (msg.role === "system") {
        systemParts.push(String(msg.content || ""));
      } else if (msg.role === "user") {
        anthropicMessages.push({ role: "user", content: String(msg.content || "") });
      } else if (msg.role === "assistant") {
        const blocks = [];
        if (msg.content) {
          blocks.push({ type: "text", text: String(msg.content) });
        }
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            blocks.push({
              type: "tool_use",
              id: tc.id,
              name: tc.function?.name || tc.name,
              input: LlmTransport.safeParseJsonArgs(tc.function?.arguments ?? tc.arguments),
            });
          }
        }
        anthropicMessages.push({ role: "assistant", content: blocks.length ? blocks : [{ type: "text", text: "" }] });
      } else if (msg.role === "tool") {
        anthropicMessages.push({
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: msg.tool_call_id,
              content: String(msg.content || ""),
            },
          ],
        });
      }
    }

    const body = {
      model: config.model,
      max_tokens: 1024,
      system: systemParts.join("\n\n"),
      messages: anthropicMessages,
    };
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters || { type: "object", properties: {} },
      }));
    }

    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(body),
    });

    const rawText = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const apiMsg = payload?.error?.message || rawText.slice(0, 240);
      throw new Error(`Anthropic returned HTTP ${response.status}: ${apiMsg}`);
    }

    const textParts = [];
    const toolCalls = [];
    for (const block of payload?.content || []) {
      if (block.type === "text" && block.text) {
        textParts.push(block.text);
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id || `toolu_${Date.now()}`,
          name: block.name || "",
          arguments: block.input && typeof block.input === "object" ? block.input : {},
        });
      }
    }

    return {
      content: textParts.join("\n"),
      toolCalls,
      rawModel: payload?.model || config.model,
    };
  }

  /**
   * Parses JSON tool call arguments safely without throwing on malformed model output.
   * @param {string|object|undefined} raw Raw tool arguments.
   * @returns {object} Parsed argument object.
   */
  static safeParseJsonArgs(raw) {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return raw;
    }
    if (typeof raw !== "string" || !raw.trim()) {
      return {};
    }
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
}
