/**
 * Lightweight parser supporting standard JSON and practical Neuro SAN HOCON network files.
 * Preserves pure data semantics while detecting unresolved `include` directives and `${...}` substitutions.
 */
export class HoconParser {
  /**
   * Parses a JSON or HOCON text document into a plain JavaScript object.
   * @param {string} rawText Raw network file content.
   * @returns {{ ok: boolean, format: "json"|"hocon"|"invalid", value: object|null, error?: string, diagnostics: { hasInclude: boolean, substitutions: string[] } }} Parse outcome.
   */
  static parse(rawText) {
    const text = String(rawText ?? "").trim();
    const diagnostics = HoconParser.scanDirectives(text);

    if (!text) {
      return {
        ok: false,
        format: "invalid",
        value: null,
        error: "Network file is empty.",
        diagnostics,
      };
    }

    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ok: true, format: "json", value: parsed, diagnostics };
      }
      return {
        ok: false,
        format: "invalid",
        value: null,
        error: "Root network document must be a JSON object.",
        diagnostics,
      };
    } catch {
      // Fall through to subset HOCON normalization for external .hocon files.
    }

    try {
      const normalized = HoconParser.normalizeHoconToJson(text);
      const parsed = JSON.parse(normalized);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ok: true, format: "hocon", value: parsed, diagnostics };
      }
      return {
        ok: false,
        format: "invalid",
        value: null,
        error: "Parsed HOCON root is not an object.",
        diagnostics,
      };
    } catch (error) {
      return {
        ok: false,
        format: "invalid",
        value: null,
        error: error instanceof Error ? `Could not parse JSON/HOCON: ${error.message}` : "Invalid JSON/HOCON syntax.",
        diagnostics,
      };
    }
  }

  /**
   * Scans raw network text for build-time directives that violate resolved data-only rule N4.
   * @param {string} text Raw text.
   * @returns {{ hasInclude: boolean, substitutions: string[] }} Detected build-time directives.
   */
  static scanDirectives(text) {
    const hasInclude = /(^|\n)\s*include\s+["'(a-zA-Z]/m.test(text);
    const matches = text.match(/\$\{\??[^}\n]+\}/g) || [];
    return {
      hasInclude,
      substitutions: Array.from(new Set(matches)),
    };
  }

  /**
   * Converts common HOCON syntax (comments, triple-quoted strings, `=` separators,
   * unquoted keys, trailing commas) into strict JSON.
   * @param {string} input Raw HOCON source.
   * @returns {string} JSON-compatible string.
   */
  static normalizeHoconToJson(input) {
    let source = input.replace(/\r\n/g, "\n");

    // Convert triple-quoted HOCON blocks into escaped JSON strings.
    source = source.replace(/"""([\s\S]*?)"""/g, (_match, body) => JSON.stringify(body));

    // Strip line comments (# and //) and build-time include directives (already flagged in diagnostics).
    const lines = source
      .split("\n")
      .map((line) => HoconParser.stripCommentsOutsideStrings(line))
      .filter((line) => !/^\s*include\s+["'(a-zA-Z]/.test(line));
    source = lines.join("\n").trim();

    if (!source.startsWith("{")) {
      source = `{\n${source}\n}`;
    }

    // Quote unquoted keys followed by : or = at line starts or after { / ,
    source = source.replace(/([{,\n]\s*)([A-Za-z_][A-Za-z0-9_.-]*)(\s*[:=])/g, '$1"$2":');
    // Normalize remaining key = value assignments outside strings.
    source = source.replace(/("[^"]+"\s*)=/g, "$1:");
    // Insert missing commas between adjacent lines of properties/items.
    source = source.replace(/(["}\]\d]|true|false|null)\s*\n(\s*["{[])/g, "$1,\n$2");
    // Remove trailing commas before } or ].
    source = source.replace(/,\s*([}\]])/g, "$1");

    return source;
  }

  /**
   * Removes `#` and `//` comments without corrupting quoted strings or URLs inside quotes.
   * @param {string} line Single line of HOCON.
   * @returns {string} Line with trailing comments stripped.
   */
  static stripCommentsOutsideStrings(line) {
    let inString = false;
    let escaped = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "#") {
          return line.slice(0, i);
        }
        if (ch === "/" && line[i + 1] === "/") {
          return line.slice(0, i);
        }
      }
    }
    return line;
  }
}
