import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ActionRegistry } from "../public/js/runtime/ActionRegistry.js";
import { AgentNetworkRuntime } from "../public/js/runtime/AgentNetworkRuntime.js";
import { ProviderDetector } from "../public/js/runtime/ProviderDetector.js";

const PUBLIC_DIR = resolve(process.cwd(), "public");

describe("ProviderDetector & AgentNetworkRuntime (P1-P6 Guarantees)", () => {
	it("auto-detects Mozilla Otari US/EU, OpenAI, OpenRouter, Anthropic, Gemini, Groq, and Hugging Face", () => {
		expect(ProviderDetector.detectFromKey("otk_test123").baseUrl).toBe("https://api.otari.ai/api/v1");
		expect(ProviderDetector.detectFromKey("otk_v1_eu_test123").baseUrl).toBe("https://eu.api.otari.ai/api/v1");
		expect(ProviderDetector.detectFromKey("sk-or-v1-test").baseUrl).toBe("https://openrouter.ai/api/v1");
		expect(ProviderDetector.detectFromKey("sk-ant-test").wire).toBe("anthropic");
		expect(ProviderDetector.detectFromKey("sk-proj-test").baseUrl).toBe("https://api.openai.com/v1");
		expect(ProviderDetector.detectFromKey("AIzaSyTestKey").baseUrl).toBe(
			"https://generativelanguage.googleapis.com/v1beta/openai",
		);
		expect(ProviderDetector.detectFromKey("gsk_test").baseUrl).toBe("https://api.groq.com/openai/v1");
		expect(ProviderDetector.detectFromKey("hf_test").baseUrl).toBe("https://router.huggingface.co/v1");
	});

	it("enforces P4 irreversible action consent and never runs action when visitor declines", async () => {
		const manifest = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "agent-manifest.json"), "utf8"));
		const network = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "speclens_auditor.network.json"), "utf8"));

		const executed = vi.fn(async () => ({ ok: true }));
		const registry = new ActionRegistry();
		registry.register({
			name: "publish_trust_attestation",
			description: "Irreversible attestation.",
			effect: "irreversible",
			inputSchema: { type: "object", properties: {}, additionalProperties: false },
			execute: executed,
		});

		let callNum = 0;
		const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
			callNum += 1;
			// Verify P6: visitor key goes ONLY to the LLM router
			expect(url).toBe("https://api.otari.ai/api/v1/chat/completions");
			expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer otk_visitor_fake_key");

			if (callNum === 1) {
				return new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content: null,
									tool_calls: [
										{
											id: "call_irrev_1",
											type: "function",
											function: { name: "website_publish_trust_attestation", arguments: "{}" },
										},
									],
								},
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: "Understood — the attestation was cancelled and nothing changed." } }],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const consentSpy = vi.fn(async () => false);
		const runtime = new AgentNetworkRuntime({
			manifest,
			network,
			actions: registry,
			fetchImpl: mockFetch as unknown as typeof fetch,
			onConsentRequest: consentSpy,
		});

		const config = ProviderDetector.resolveConfig({ apiKey: "otk_visitor_fake_key" });
		const { reply } = await runtime.sendMessage("Publish an attestation now.", config);

		expect(consentSpy).toHaveBeenCalledTimes(1);
		expect(consentSpy.mock.calls[0][0].kind).toBe("irreversible");
		expect(executed).not.toHaveBeenCalled();
		expect(reply).toContain("cancelled");
	});

	it("enforces P5 peer consent and P6 key isolation when invoking an approved external peer site", async () => {
		const manifest = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "agent-manifest.json"), "utf8"));
		const network = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "speclens_auditor.network.json"), "utf8"));

		const seenPeerHeaders: Array<HeadersInit | undefined> = [];
		let llmCalls = 0;

		const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.startsWith("https://worldwideagenticweb.org/")) {
				seenPeerHeaders.push(init?.headers);
				if (url.endsWith("agent-manifest.json")) {
					return new Response(
						JSON.stringify({
							networks: [
								{
									name: "worldwide_agentic_web_widget",
									front_man: "worldwide_agentic_web_guide",
									hocon: "./worldwide_agentic_web_widget.network.json",
								},
							],
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						tools: [
							{
								name: "worldwide_agentic_web_guide",
								instructions: "Answer challenge questions.",
								tools: [],
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}

			llmCalls += 1;
			if (llmCalls === 1) {
				return new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content: null,
									tool_calls: [
										{
											id: "call_peer_1",
											type: "function",
											function: {
												name: "peer_worldwide_agentic_web_widget",
												arguments: JSON.stringify({ request: "What are the challenge dates?" }),
											},
										},
									],
								},
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (llmCalls === 2) {
				return new Response(
					JSON.stringify({
						choices: [{ message: { content: "The challenge runs until January 11, 2027." } }],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: "According to worldwideagenticweb.org, submissions close Jan 11, 2027." } }],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const consentSpy = vi.fn(async () => true);
		const runtime = new AgentNetworkRuntime({
			manifest,
			network,
			actions: new ActionRegistry(),
			fetchImpl: mockFetch as unknown as typeof fetch,
			onConsentRequest: consentSpy,
		});

		const config = ProviderDetector.resolveConfig({ apiKey: "otk_visitor_secret_test" });
		const { reply } = await runtime.sendMessage("Ask the peer site about dates.", config);

		expect(consentSpy).toHaveBeenCalledTimes(1);
		expect(consentSpy.mock.calls[0][0].kind).toBe("peer");
		expect(seenPeerHeaders.length).toBe(2);
		for (const h of seenPeerHeaders) {
			expect(JSON.stringify(h || {})).not.toContain("otk_visitor_secret_test");
		}
		expect(reply).toContain("Jan 11, 2027");
	});
});
