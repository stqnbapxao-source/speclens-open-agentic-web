import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ConformanceEngine } from "../public/js/core/ConformanceEngine.js";
import { HoconParser } from "../public/js/core/HoconParser.js";
import { SecretScanner } from "../public/js/core/SecretScanner.js";

const PUBLIC_DIR = resolve(process.cwd(), "public");

describe("ConformanceEngine — MVP 0.3 self-audit & violation detection", () => {
	it("passes all 21 MVP 0.3 checks (100/100 VERIFIED) on SpecLens's own published artifacts", () => {
		const manifestBody = readFileSync(resolve(PUBLIC_DIR, "agent-manifest.json"), "utf8");
		const networkBody = readFileSync(resolve(PUBLIC_DIR, "speclens_auditor.network.json"), "utf8");
		const linksBody = readFileSync(resolve(PUBLIC_DIR, "links.json"), "utf8");

		const report = ConformanceEngine.evaluateBundle({
			mode: "live",
			siteUrl: "https://speclens-agentic-web.denkiz-aurora-web.workers.dev",
			manifestUrl: "https://speclens-agentic-web.denkiz-aurora-web.workers.dev/agent-manifest.json",
			networkUrl: "https://speclens-agentic-web.denkiz-aurora-web.workers.dev/speclens_auditor.network.json",
			linksUrl: "https://speclens-agentic-web.denkiz-aurora-web.workers.dev/links.json",
			latencyMs: 18,
			manifestArtifact: { ok: true, status: 200, corsPass: true, corsHeader: "*", viaProbe: false, body: manifestBody },
			networkArtifact: { ok: true, status: 200, corsPass: true, corsHeader: "*", viaProbe: false, body: networkBody },
			linksArtifact: { ok: true, status: 200, corsPass: true, corsHeader: "*", viaProbe: false, body: linksBody },
		});

		expect(report.counts.failed).toBe(0);
		expect(report.counts.review).toBe(0);
		expect(report.counts.passed).toBe(21);
		expect(report.score).toBe(100);
		expect(report.grade).toBe("VERIFIED");
		expect(report.topology.agentCount).toBe(4);
		expect(report.topology.orphanAgents).toEqual([]);
		expect(report.topology.cycles).toEqual([]);
		expect(report.topology.missingReferences).toEqual([]);
	});

	it("catches missing CORS, unresolved HOCON substitutions, wildcard sly_data, bad peer URLs, and leaked API keys", () => {
		const brokenManifest = JSON.stringify({
			brand: "Broken Demo",
			networks: [
				{
					name: "broken_net",
					front_man: "missing_agent",
					hocon: "./broken.hocon",
				},
			],
			llm_router: { base_url: "https://api.otari.ai/api/v1", mock: true },
		});

		const brokenNetwork = `
			include "shared.hocon"
			{
				tools = [
					{
						name = "root_agent"
						instructions = "Secret key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456 and \${ENV_VAR}"
						allow = { to_downstream = { sly_data = ["*"] } }
						tools = ["nonexistent_tool", "http://insecure.example/net.json"]
					}
				]
			}
		`;

		const report = ConformanceEngine.evaluateBundle({
			mode: "live",
			siteUrl: "http://example.com",
			manifestUrl: "http://example.com/agent-manifest.json",
			networkUrl: "http://example.com/broken.hocon",
			linksUrl: null,
			latencyMs: 42,
			manifestArtifact: { ok: true, status: 200, corsPass: false, corsHeader: null, viaProbe: true, body: brokenManifest },
			networkArtifact: { ok: true, status: 200, corsPass: false, corsHeader: null, viaProbe: true, body: brokenNetwork },
			linksArtifact: null,
		});

		const statusOf = (code: string) => report.checks.find((c: { code: string }) => c.code === code)?.status;
		expect(statusOf("S2")).toBe("fail");
		expect(statusOf("M2")).toBe("fail");
		expect(statusOf("M4")).toBe("fail");
		expect(statusOf("N2")).toBe("fail");
		expect(statusOf("N4")).toBe("fail");
		expect(statusOf("N6")).toBe("fail");
		expect(statusOf("N8")).toBe("fail");
		expect(statusOf("N9")).toBe("fail");
		expect(statusOf("N11")).toBe("fail");
		expect(statusOf("F1")).toBe("fail");
		expect(report.grade).toBe("NON-CONFORMING");
	});

	it("parses valid HOCON subsets with comments and triple-quoted strings", () => {
		const sample = `
			# Network comment
			{
				max_steps = 6
				tools = [
					{
						name = "guide"
						instructions = """
						Line one
						Line two
						"""
					}
				]
			}
		`;
		const parsed = HoconParser.parse(sample);
		expect(parsed.ok).toBe(true);
		expect(parsed.format).toBe("hocon");
		expect((parsed.value as { max_steps: number }).max_steps).toBe(6);
	});

	it("redacts detected secrets cleanly in SecretScanner", () => {
		const fakeOtari = `otk_${"a1b2c3d4e5f6g7h8i9j0"}`;
		const leaks = SecretScanner.scanArtifacts([{ source: "agent-manifest.json", text: `{"key": "${fakeOtari}"}` }]);
		expect(leaks).toHaveLength(1);
		expect(leaks[0].label).toContain("Otari");
		expect(leaks[0].preview).not.toBe(fakeOtari);
	});
});
