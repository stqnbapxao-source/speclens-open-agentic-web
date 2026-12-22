import { describe, expect, it } from "vitest";
import { TopologyAnalyzer } from "../public/js/core/TopologyAnalyzer.js";

describe("TopologyAnalyzer", () => {
	it("computes reachability, orphan agents, cycles, MCP servers, and peer edges", () => {
		const manifest = {
			actions: {
				agentTools: ["search_catalog"],
			},
		};
		const network = {
			tools: [
				{
					name: "front",
					instructions: "Coordinate requests.",
					tools: [
						"worker_a",
						"website_search_catalog",
						"https://partner.example/partner_net",
						{ url: "https://mcp.example/sse" },
					],
				},
				{
					name: "worker_a",
					instructions: "Loop back to test cycle detection.",
					tools: ["front"],
				},
				{
					name: "orphan_agent",
					instructions: "Never referenced by front.",
					tools: [],
				},
				{
					name: "website_search_catalog",
					toolbox: "website_search_catalog",
				},
			],
		};

		const topo = TopologyAnalyzer.analyze(network, manifest, "front");
		expect(topo.agentCount).toBe(3);
		expect(topo.orphanAgents).toEqual(["orphan_agent"]);
		expect(topo.cycles.length).toBeGreaterThanOrEqual(1);
		expect(topo.peerUrls).toEqual([{ owner: "front", url: "https://partner.example/partner_net" }]);
		expect(topo.mcpUrls).toEqual([{ owner: "front", url: "https://mcp.example/sse" }]);
		expect(topo.missingReferences).toEqual([]);
		expect(topo.groundedCapabilities.some((c: string) => c.includes("website_search_catalog"))).toBe(true);
		expect(topo.groundedCapabilities.some((c: string) => c.startsWith("mcp:"))).toBe(true);
	});
});
