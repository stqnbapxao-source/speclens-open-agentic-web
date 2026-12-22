import { describe, expect, it } from "vitest";
import { ProbePolicy } from "../src/domain/ProbePolicy.ts";
import { EdgeRouter } from "../src/presentation/EdgeRouter.ts";

describe("ProbePolicy & EdgeRouter", () => {
	it("blocks HTTP, loopback, raw IPs, metadata endpoints, and private suffixes while allowing public HTTPS", () => {
		const policy = new ProbePolicy();

		expect(policy.validate("https://worldwideagenticweb.org/agent-manifest.json").allowed).toBe(true);
		expect(policy.validate("http://worldwideagenticweb.org/agent-manifest.json").allowed).toBe(false);
		expect(policy.validate("https://localhost/agent-manifest.json").allowed).toBe(false);
		expect(policy.validate("https://127.0.0.1/agent-manifest.json").allowed).toBe(false);
		expect(policy.validate("https://169.254.169.254/latest/meta-data").allowed).toBe(false);
		expect(policy.validate("https://metadata.google.internal/computeMetadata/v1/").allowed).toBe(false);
		expect(policy.validate("https://service.local/manifest.json").allowed).toBe(false);
		expect(policy.validate("https://user:pass@example.com/agent-manifest.json").allowed).toBe(false);
	});

	it("serves public artifacts with Access-Control-Allow-Origin: * and permits framing on /bridge/*", async () => {
		const fakeAssets = {
			fetch: async (req: Request | string) => {
				const url = typeof req === "string" ? req : req.url;
				if (url.includes("/bridge/action-bridge.html")) {
					return new Response("<html>bridge</html>", {
						status: 200,
						headers: { "content-type": "text/html" },
					});
				}
				return new Response('{"brand":"SpecLens"}', {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		};

		const router = new EdgeRouter({ brandName: "SpecLens", assets: fakeAssets });

		const manifestRes = await router.handle(new Request("https://speclens.example/agent-manifest.json"));
		expect(manifestRes.status).toBe(200);
		expect(manifestRes.headers.get("access-control-allow-origin")).toBe("*");
		expect(manifestRes.headers.get("content-type")).toContain("application/json");
		expect(manifestRes.headers.get("x-frame-options")).toBe("SAMEORIGIN");

		const bridgeRes = await router.handle(new Request("https://speclens.example/bridge/action-bridge.html"));
		expect(bridgeRes.status).toBe(200);
		expect(bridgeRes.headers.get("access-control-allow-origin")).toBe("*");
		expect(bridgeRes.headers.get("x-frame-options")).toBeNull();

		const preflight = await router.handle(
			new Request("https://speclens.example/agent-manifest.json", { method: "OPTIONS" }),
		);
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
	});
});
