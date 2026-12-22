/**
 * Detects LLM provider routing defaults and wire format from visitor API keys or manual selections.
 * Supports Mozilla Otari (US/EU), OpenAI, OpenRouter, Anthropic, Google Gemini, Groq, and Hugging Face.
 */
export class ProviderDetector {
  static PROVIDERS = {
    otari_us: {
      id: "otari_us",
      label: "Mozilla Otari (US)",
      baseUrl: "https://api.otari.ai/api/v1",
      defaultModel: "alibaba/qwen3.8-flash",
      wire: "openai-chat",
    },
    otari_eu: {
      id: "otari_eu",
      label: "Mozilla Otari (EU)",
      baseUrl: "https://eu.api.otari.ai/api/v1",
      defaultModel: "alibaba/qwen3.8-flash",
      wire: "openai-chat",
    },
    openai: {
      id: "openai",
      label: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      defaultModel: "gpt-4.1-mini",
      wire: "openai-chat",
    },
    openrouter: {
      id: "openrouter",
      label: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
      defaultModel: "openai/gpt-4.1-mini",
      wire: "openai-chat",
    },
    anthropic: {
      id: "anthropic",
      label: "Anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      defaultModel: "claude-3-5-haiku-latest",
      wire: "anthropic",
    },
    gemini: {
      id: "gemini",
      label: "Google Gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      defaultModel: "gemini-2.5-flash",
      wire: "openai-chat",
    },
    groq: {
      id: "groq",
      label: "Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      defaultModel: "llama-3.3-70b-versatile",
      wire: "openai-chat",
    },
    huggingface: {
      id: "huggingface",
      label: "Hugging Face",
      baseUrl: "https://router.huggingface.co/v1",
      defaultModel: "Qwen/Qwen2.5-72B-Instruct",
      wire: "openai-chat",
    },
  };

  /**
   * Infers provider configuration from an API key prefix.
   * @param {string} rawKey Visitor-supplied API key.
   * @returns {object} Matched provider preset (defaults to Mozilla Otari US).
   */
  static detectFromKey(rawKey) {
    const key = String(rawKey ?? "").trim();
    if (key.startsWith("otk_v1_eu_")) return ProviderDetector.PROVIDERS.otari_eu;
    if (key.startsWith("otk_")) return ProviderDetector.PROVIDERS.otari_us;
    if (key.startsWith("sk-or-")) return ProviderDetector.PROVIDERS.openrouter;
    if (key.startsWith("sk-ant-")) return ProviderDetector.PROVIDERS.anthropic;
    if (key.startsWith("sk-")) return ProviderDetector.PROVIDERS.openai;
    if (key.startsWith("AIza")) return ProviderDetector.PROVIDERS.gemini;
    if (key.startsWith("gsk_")) return ProviderDetector.PROVIDERS.groq;
    if (key.startsWith("hf_")) return ProviderDetector.PROVIDERS.huggingface;
    return ProviderDetector.PROVIDERS.otari_us;
  }

  /**
   * Resolves effective router settings combining key auto-detection with optional explicit overrides.
   * @param {{ apiKey: string, providerId?: string, baseUrl?: string, model?: string }} input Raw settings.
   * @returns {{ apiKey: string, providerId: string, label: string, baseUrl: string, model: string, wire: "openai-chat"|"anthropic" }} Resolved configuration.
   */
  static resolveConfig(input) {
    const apiKey = String(input?.apiKey ?? "").trim();
    const detected = ProviderDetector.detectFromKey(apiKey);
    const selectedPreset =
      input?.providerId && input.providerId !== "auto" && ProviderDetector.PROVIDERS[input.providerId]
        ? ProviderDetector.PROVIDERS[input.providerId]
        : detected;

    const baseUrl = String(input?.baseUrl ?? "").trim().replace(/\/$/, "") || selectedPreset.baseUrl;
    const model = String(input?.model ?? "").trim() || selectedPreset.defaultModel;
    const wire = /anthropic\.com/i.test(baseUrl) ? "anthropic" : selectedPreset.wire;

    return {
      apiKey,
      providerId: selectedPreset.id,
      label: selectedPreset.label,
      baseUrl,
      model,
      wire,
    };
  }
}
