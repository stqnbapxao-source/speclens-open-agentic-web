# SpecLens — Open Agentic Web Inspector & Trust Studio

**Live Open Agentic Web Site:** https://speclens-agentic-web.denkiz-aurora-web.workers.dev/  
**Published Manifest:** https://speclens-agentic-web.denkiz-aurora-web.workers.dev/agent-manifest.json  
**Published Agent Network:** https://speclens-agentic-web.denkiz-aurora-web.workers.dev/speclens_auditor.network.json  

SpecLens is an open-source, browser-first **Open Agentic Web Inspector & Trust Studio** built for the **Open Agentic Web Challenge**. It is both:

1. **A 100% conforming Open Agentic Web site** (MVP Profile 0.3) featuring a 4-agent portable network (`speclens_coordinator`, `manifest_compliance_auditor`, `topology_security_reviewer`, `attestation_steward`), 6 grounded browser site actions, explicit visitor confirmation dialogs for irreversible actions and peer calls, strict tab-scoped BYOK isolation, and cross-origin CORS headers.
2. **A reusable community developer tool** where anyone can paste any public Open Agentic Web URL (or draft JSON/HOCON) to run all 21 static MVP 0.3 conformance checks (`S1–S2`, `M1–M5`, `L1`, `N1–N12`, `F1`), inspect the interactive SVG multi-agent topology graph, compare sites side by side, and mint SHA-256 verifiable trust attestations.

## Official Stage 1 Conformance Results

Verified directly against Cognizant AI Lab's official `cognizant-ai-labs/agentic-web` conformance suite (`conformance/check_site.mjs` with Chrome):

- **All file checks (`S1–S2`, `M1–M5`, `L1`, `N1–N12`, `F1`, `R1`)**: **PASS**
- **Browser page checks (`P1`, `P3`, `P4`, `P5`, `P6`)**: **PASS (0 failures, 0 warnings)**
  - `P1`: Multi-agent hand-off (`speclens_coordinator` → `attestation_steward`) executed cleanly via `data-agent-check` controls
  - `P3`: Grounded browser site action (`website_get_studio_state`) called and returned live workspace state
  - `P4`: Irreversible action (`website_publish_trust_attestation`) blocked behind explicit visitor confirmation dialog
  - `P5`: External origin requests gated behind explicit visitor consent
  - `P6`: Visitor API key routed strictly to the chosen LLM provider router (never sent to host or peer origins)

## Key Capabilities

- **Zero-Key Live Conformance Scanner:** Audits `agent-manifest.json`, `.network.json` / `.hocon`, and `links.json` directly in the browser with concrete remediation advice for missing CORS headers, unresolved substitutions, missing tool references, wildcard private-context rules, or leaked API keys.
- **Interactive SVG Multi-Agent Topology Graph:** Maps front agents, sub-agents, grounded site actions, MCP servers, and peer networks with reachability, orphan-agent, and cycle diagnostics.
- **Multi-Site Comparison & SHA-256 Trust Ledger:** Compares audited sites side by side and lets visitors mint verifiable SHA-256 trust attestations (gated by irreversible action confirmation).
- **Direct Browser BYOK Runtime:** Supports Mozilla Otari (US/EU), OpenAI, OpenRouter, Anthropic, Google Gemini, Groq, and Hugging Face with automatic provider detection and tab-scoped storage.

## Local Development & Tests

```bash
npm install
npm test
npm run typecheck
npm run dev
```

## License

MIT License — see [LICENSE](./LICENSE).
