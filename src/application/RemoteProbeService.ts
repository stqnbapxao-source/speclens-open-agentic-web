import { ProbePolicy } from "../domain/ProbePolicy.ts";
import type { RemoteProbeResult } from "../domain/types.ts";

/**
 * Performs a zero-credential, read-only diagnostic fetch for public Open Agentic Web artifacts
 * when a target site fails direct browser CORS checks. Never forwards visitor cookies or API keys.
 */
export class RemoteProbeService {
	private static readonly MAX_BODY_BYTES = 512 * 1024;
	private static readonly TIMEOUT_MS = 8000;

	private readonly policy: ProbePolicy;
	private readonly fetcher: typeof fetch;

	/**
	 * Creates a new diagnostic probe service.
	 * @param policy SSRF validation policy.
	 * @param fetcher Fetch implementation (defaults to global fetch).
	 */
	public constructor(policy = new ProbePolicy(), fetcher: typeof fetch = fetch) {
		this.policy = policy;
		this.fetcher = fetcher;
	}

	/**
	 * Executes a read-only GET request with an explicit cross-origin header to inspect remote CORS policy.
	 * @param rawUrl Candidate public HTTPS artifact URL.
	 * @param callerOrigin Origin header representing the browser requesting the artifact.
	 * @returns Structured HTTP, CORS, and body diagnostics.
	 */
	public async probe(rawUrl: string | null, callerOrigin: string): Promise<RemoteProbeResult> {
		const check = this.policy.validate(rawUrl);
		if (!check.allowed || !check.normalizedUrl) {
			return {
				ok: false,
				url: String(rawUrl ?? ""),
				status: 400,
				contentType: "",
				corsAllowOrigin: null,
				corsAllowMethods: null,
				corsAllowsBrowser: false,
				latencyMs: 0,
				body: "",
				truncated: false,
				error: check.reason ?? "Rejected target URL.",
			};
		}

		const startedAt = Date.now();
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), RemoteProbeService.TIMEOUT_MS);

		try {
			const response = await this.fetcher(check.normalizedUrl, {
				method: "GET",
				redirect: "follow",
				signal: controller.signal,
				headers: {
					Accept: "application/json, text/plain, text/html;q=0.8, */*;q=0.5",
					Origin: callerOrigin,
					"User-Agent": "SpecLens-OAW-Inspector/1.0 (+https://worldwideagenticweb.org)",
				},
			});

			const finalUrl = response.url || check.normalizedUrl;
			const finalCheck = this.policy.validate(finalUrl);
			if (!finalCheck.allowed) {
				return {
					ok: false,
					url: finalUrl,
					status: 403,
					contentType: "",
					corsAllowOrigin: null,
					corsAllowMethods: null,
					corsAllowsBrowser: false,
					latencyMs: Date.now() - startedAt,
					body: "",
					truncated: false,
					error: `Redirect destination rejected: ${finalCheck.reason}`,
				};
			}

			const { text, truncated } = await this.readCappedText(response);
			const corsAllowOrigin = response.headers.get("access-control-allow-origin");
			const corsAllowMethods = response.headers.get("access-control-allow-methods");
			const corsAllowsBrowser = this.evaluateCorsOrigin(corsAllowOrigin, callerOrigin);

			return {
				ok: response.ok,
				url: finalUrl,
				status: response.status,
				contentType: response.headers.get("content-type") ?? "",
				corsAllowOrigin,
				corsAllowMethods,
				corsAllowsBrowser,
				latencyMs: Date.now() - startedAt,
				body: text,
				truncated,
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : "Network request failed.";
			return {
				ok: false,
				url: check.normalizedUrl,
				status: 0,
				contentType: "",
				corsAllowOrigin: null,
				corsAllowMethods: null,
				corsAllowsBrowser: false,
				latencyMs: Date.now() - startedAt,
				body: "",
				truncated: false,
				error: message.includes("abort") ? "Remote site timed out after 8 seconds." : message,
			};
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Checks whether an Access-Control-Allow-Origin header grants browser read access.
	 * @param allowOrigin Header value returned by the remote server.
	 * @param callerOrigin Origin of the inspecting browser.
	 * @returns True if wildcard or exact origin match.
	 */
	private evaluateCorsOrigin(allowOrigin: string | null, callerOrigin: string): boolean {
		if (!allowOrigin) {
			return false;
		}
		const trimmed = allowOrigin.trim();
		return trimmed === "*" || trimmed.toLowerCase() === callerOrigin.toLowerCase();
	}

	/**
	 * Reads response text while bounding memory consumption to MAX_BODY_BYTES.
	 * @param response Remote Fetch API response.
	 * @returns Decoded string and truncation flag.
	 */
	private async readCappedText(response: Response): Promise<{ text: string; truncated: boolean }> {
		if (!response.body) {
			return { text: "", truncated: false };
		}
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		let truncated = false;

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) {
					break;
				}
				if (!value) {
					continue;
				}
				if (total + value.byteLength > RemoteProbeService.MAX_BODY_BYTES) {
					const remaining = RemoteProbeService.MAX_BODY_BYTES - total;
					if (remaining > 0) {
						chunks.push(value.slice(0, remaining));
						total += remaining;
					}
					truncated = true;
					await reader.cancel();
					break;
				}
				chunks.push(value);
				total += value.byteLength;
			}
		} finally {
			reader.releaseLock();
		}

		const merged = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			merged.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return {
			text: new TextDecoder("utf-8").decode(merged),
			truncated,
		};
	}
}
