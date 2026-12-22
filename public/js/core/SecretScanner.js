/**
 * Scans public Open Agentic Web artifacts for accidentally published LLM API keys or secrets (Rule F1).
 */
export class SecretScanner {
  static PATTERNS = [
    { label: "Mozilla Otari API key", regex: /\botk_(?:v1_eu_)?[A-Za-z0-9_-]{16,}\b/g },
    { label: "OpenRouter API key", regex: /\bsk-or-v1-[A-Za-z0-9]{20,}\b/g },
    { label: "Anthropic API key", regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
    { label: "OpenAI API key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/g },
    { label: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
    { label: "Groq API key", regex: /\bgsk_[A-Za-z0-9]{24,}\b/g },
    { label: "Hugging Face token", regex: /\bhf_[A-Za-z0-9]{24,}\b/g },
    { label: "GitHub Personal Access Token", regex: /\bgh[pousr]_[A-Za-z0-9]{24,}\b/g },
  ];

  /**
   * Scans named public artifact texts and returns redacted leak findings.
   * @param {Array<{ source: string, text: string }>} artifacts Public files to inspect.
   * @returns {Array<{ source: string, label: string, preview: string }>} Detected secret leaks.
   */
  static scanArtifacts(artifacts) {
    const findings = [];
    for (const artifact of artifacts) {
      const content = String(artifact?.text || "");
      if (!content) {
        continue;
      }
      for (const pattern of SecretScanner.PATTERNS) {
        pattern.regex.lastIndex = 0;
        let match = pattern.regex.exec(content);
        while (match !== null) {
          const token = match[0];
          const preview = `${token.slice(0, 8)}…${token.slice(-4)}`;
          findings.push({
            source: artifact.source,
            label: pattern.label,
            preview,
          });
          match = pattern.regex.exec(content);
        }
      }
    }
    return findings;
  }
}
