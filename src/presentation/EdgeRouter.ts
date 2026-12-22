import { RemoteProbeService } from "../application/RemoteProbeService.ts";
import { ProbePolicy } from "../domain/ProbePolicy.ts";
import type { EdgeRouterConfig } from "../domain/types.ts";

/**
 * Edge HTTP router for SpecLens.
 * Serves Open Agentic Web public static artifacts with spec-compliant CORS headers,
 * preserves cross-origin framing for `/bridge/*`, and exposes a zero-credential `/api/probe`
 * diagnostic fallback for inspecting third-party sites that omit CORS headers.
 */
export class EdgeRouter {
	private static readonly PUBLIC_CORS_HEADERS: Record<string, string> = {
		"Access-Control-Allow-Origin": "*",
		"Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Accept, Origin",
		"Access-Control-Max-Age": "86400",
	};

	private readonly config: EdgeRouterConfig;
	private readonly probeService: RemoteProbeService;

	/**
	 * Constructs the SpecLens EdgeRouter.
	 * @param config Router configuration and Cloudflare Assets binding.
	 */
	public constructor(config: EdgeRouterConfig) {
		this.config = config;
		this.probeService = new RemoteProbeService(new ProbePolicy(), config.fetcher ?? fetch);
	}

	/**
	 * Handles an incoming Worker HTTP request.
	 * @param request Incoming HTTP request.
	 * @returns HTTP response with Open Agentic Web headers applied.
	 */
	public async handle(request: Request): Promise<Response> {
		const url = new URL(request.url);

		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: EdgeRouter.PUBLIC_CORS_HEADERS,
			});
		}

		if (url.pathname === "/health") {
			return this.jsonResponse({
				ok: true,
				brand: this.config.brandName,
				specProfile: "worldwide-agentic-web-mvp-0.3",
				manifest: `${url.origin}/agent-manifest.json`,
			});
		}

		if (url.pathname === "/api/probe") {
			if (request.method !== "GET") {
				return this.jsonResponse({ ok: false, error: "Method not allowed." }, 405);
			}
			const target = url.searchParams.get("url");
			const callerOrigin = request.headers.get("origin") || url.origin;
			const result = await this.probeService.probe(target, callerOrigin);
			return this.jsonResponse(result, result.status === 400 ? 400 : 200);
		}

		if (request.method !== "GET" && request.method !== "HEAD") {
			return this.jsonResponse({ ok: false, error: "Static site accepts GET and HEAD only." }, 405);
		}

		return this.serveStaticAsset(request, url);
	}

	/**
	 * Serves a static public file via Cloudflare Assets and injects required Open Agentic Web headers.
	 * @param request Original HTTP request.
	 * @param url Parsed request URL.
	 * @returns Response with CORS and security headers.
	 */
	private async serveStaticAsset(request: Request, url: URL): Promise<Response> {
		let assetResponse = await this.config.assets.fetch(request);

		if (assetResponse.status === 404 && url.pathname === "/") {
			const indexReq = new Request(new URL("/index.html", url.origin), request);
			assetResponse = await this.config.assets.fetch(indexReq);
		}

		const headers = new Headers(assetResponse.headers);
		for (const [key, value] of Object.entries(EdgeRouter.PUBLIC_CORS_HEADERS)) {
			headers.set(key, value);
		}

		headers.set("X-Content-Type-Options", "nosniff");
		headers.set("Referrer-Policy", "strict-origin-when-cross-origin");

		// Allow partner sites to frame `/bridge/*` per Open Agentic Web cross-site action bridge spec.
		if (!url.pathname.startsWith("/bridge/")) {
			headers.set("X-Frame-Options", "SAMEORIGIN");
		} else {
			headers.delete("X-Frame-Options");
		}

		if (
			url.pathname.endsWith(".json") ||
			url.pathname === "/agent-manifest.json" ||
			url.pathname === "/links.json"
		) {
			headers.set("Content-Type", "application/json; charset=utf-8");
			headers.set("Cache-Control", "public, max-age=300");
		}

		return new Response(assetResponse.body, {
			status: assetResponse.status,
			statusText: assetResponse.statusText,
			headers,
		});
	}

	/**
	 * Creates a JSON response with public CORS headers.
	 * @param payload Serializable JSON body.
	 * @param status HTTP status code.
	 * @returns JSON HTTP response.
	 */
	private jsonResponse(payload: unknown, status = 200): Response {
		return new Response(JSON.stringify(payload, null, 2), {
			status,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
				...EdgeRouter.PUBLIC_CORS_HEADERS,
			},
		});
	}
}
