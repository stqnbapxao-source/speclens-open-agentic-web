/**
 * Tab-scoped browser BYOK credential store.
 * Keeps the visitor's API key strictly in tab `sessionStorage` (or in-memory fallback)
 * so keys are never written to URLs, cookies, or sent to the hosting origin.
 */
import { ProviderDetector } from "./ProviderDetector.js";

export class ByokVault {
  static STORAGE_KEY = "speclens_byok_tab_v1";

  /**
   * Creates a vault backed by sessionStorage when available.
   * @param {Storage|null} storage Optional storage adapter for unit tests.
   */
  constructor(storage = null) {
    this.storage = storage || (typeof sessionStorage !== "undefined" ? sessionStorage : null);
    this.memoryCopy = null;
  }

  /**
   * Saves and returns the resolved BYOK configuration for the active browser tab.
   * @param {{ apiKey: string, providerId?: string, baseUrl?: string, model?: string }} input Form values.
   * @returns {object} Resolved BYOK setup.
   */
  save(input) {
    const resolved = ProviderDetector.resolveConfig(input);
    this.memoryCopy = resolved;
    if (this.storage) {
      try {
        this.storage.setItem(ByokVault.STORAGE_KEY, JSON.stringify(resolved));
      } catch {
        // Storage quota or restricted mode; in-memory copy remains active.
      }
    }
    return resolved;
  }

  /**
   * Loads the active tab's BYOK configuration if configured.
   * @returns {object|null} Active BYOK setup or null.
   */
  load() {
    if (this.memoryCopy && this.memoryCopy.apiKey) {
      return { ...this.memoryCopy };
    }
    if (this.storage) {
      try {
        const raw = this.storage.getItem(ByokVault.STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.apiKey === "string" && parsed.apiKey.trim()) {
            this.memoryCopy = ProviderDetector.resolveConfig(parsed);
            return { ...this.memoryCopy };
          }
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Removes the active tab's API key and configuration.
   */
  clear() {
    this.memoryCopy = null;
    if (this.storage) {
      try {
        this.storage.removeItem(ByokVault.STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
  }
}
