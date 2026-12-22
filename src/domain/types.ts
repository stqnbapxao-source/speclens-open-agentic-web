/**
 * Shared Worker domain contracts for SpecLens edge delivery and read-only CORS diagnostics.
 */

export interface ProbeValidationResult {
	/** Whether the requested remote URL passes SSRF and public-HTTPS policy checks. */
	allowed: boolean;
	/** Normalized URL string when allowed. */
	normalizedUrl?: string;
	/** Human-readable denial reason when rejected. */
	reason?: string;
}

export interface RemoteProbeResult {
	/** Whether the remote HTTP fetch completed without transport error. */
	ok: boolean;
	/** Final target URL fetched. */
	url: string;
	/** Remote HTTP status code (0 on network/timeout failure). */
	status: number;
	/** Remote Content-Type header value. */
	contentType: string;
	/** Remote Access-Control-Allow-Origin header value, or null if absent. */
	corsAllowOrigin: string | null;
	/** Remote Access-Control-Allow-Methods header value, or null if absent. */
	corsAllowMethods: string | null;
	/** Whether the remote origin would allow cross-origin browser reads from our origin. */
	corsAllowsBrowser: boolean;
	/** Elapsed fetch duration in milliseconds. */
	latencyMs: number;
	/** UTF-8 body text capped at maximum safe payload size. */
	body: string;
	/** True if the remote response exceeded the diagnostic byte cap and was truncated. */
	truncated: boolean;
	/** Optional error description on failure. */
	error?: string;
}

export interface StaticAssetsBinding {
	/** Fetch a static asset from Cloudflare Workers Assets. */
	fetch(request: Request | string): Promise<Response>;
}

export interface EdgeRouterConfig {
	/** Public brand name used in health responses. */
	brandName: string;
	/** Static asset binding serving the Open Agentic Web public files. */
	assets: StaticAssetsBinding;
	/** Optional custom fetch implementation for unit testing. */
	fetcher?: typeof fetch;
}
