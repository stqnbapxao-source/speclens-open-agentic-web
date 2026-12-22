/**
 * Registry and JSON Schema argument validator for grounded Open Agentic Web site actions.
 * Enforces effect classification (`read`, `write`, `irreversible`) and exposes OpenAI tool schemas.
 */
export class ActionRegistry {
  constructor() {
    /** @type {Map<string, object>} */
    this.actions = new Map();
  }

  /**
   * Registers a single site action definition under its `website_<name>` tool identifier.
   * @param {{ name: string, description: string, effect?: string, inputSchema?: object, execute: Function }} definition Action metadata.
   */
  register(definition) {
    if (!definition || typeof definition.name !== "string" || typeof definition.execute !== "function") {
      throw new Error("Invalid site action definition: requires string 'name' and function 'execute'.");
    }
    const bareName = definition.name.replace(/^website_/, "").trim();
    const toolName = `website_${bareName}`;
    this.actions.set(toolName, {
      name: bareName,
      toolName,
      description: String(definition.description || ""),
      effect: definition.effect || "read",
      inputSchema: definition.inputSchema || { type: "object", properties: {}, additionalProperties: false },
      execute: definition.execute,
    });
  }

  /**
   * Looks up a registered site action by bare or `website_`-prefixed tool name.
   * @param {string} name Action name.
   * @returns {object|null} Action descriptor or null.
   */
  get(name) {
    const normalized = String(name || "").startsWith("website_") ? name : `website_${name}`;
    return this.actions.get(normalized) || null;
  }

  /**
   * Lists all registered site actions.
   * @returns {Array<object>} Action descriptors.
   */
  list() {
    return Array.from(this.actions.values());
  }

  /**
   * Validates tool call arguments against the action's declared inputSchema before execution.
   * @param {object} action Registered action descriptor.
   * @param {object} args Candidate arguments parsed from the model.
   * @returns {{ ok: boolean, error?: string }} Validation outcome.
   */
  validateArgs(action, args) {
    const schema = action.inputSchema || {};
    const payload = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const field of required) {
      if (payload[field] === undefined || payload[field] === null || payload[field] === "") {
        return { ok: false, error: `Missing required argument '${field}' for ${action.toolName}.` };
      }
    }
    const props = schema.properties || {};
    for (const [key, value] of Object.entries(payload)) {
      if (schema.additionalProperties === false && !(key in props)) {
        return { ok: false, error: `Unexpected argument '${key}' for ${action.toolName}.` };
      }
      const spec = props[key];
      if (spec?.enum && !spec.enum.includes(value)) {
        return { ok: false, error: `Argument '${key}' must be one of: ${spec.enum.join(", ")}.` };
      }
    }
    return { ok: true };
  }

  /**
   * Converts a registered action into an OpenAI-compatible function tool specification.
   * @param {string} toolName Registered `website_*` name.
   * @returns {object|null} Tool schema object.
   */
  toOpenAiTool(toolName) {
    const action = this.get(toolName);
    if (!action) {
      return null;
    }
    return {
      type: "function",
      function: {
        name: action.toolName,
        description: action.description,
        parameters: action.inputSchema,
      },
    };
  }
}
