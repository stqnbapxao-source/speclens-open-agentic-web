import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "speclens-agentic-web",
		compatibilityDate: "2026-12-15",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		assets: {
			htmlHandling: "auto-trailing-slash",
			notFoundHandling: "none",
			runWorkerFirst: true,
		},
		observability: {
			enabled: true,
			logs: {
				enabled: true,
				headSamplingRate: 1,
			},
			traces: {
				enabled: true,
				headSamplingRate: 0.05,
			},
		},
		env: {
			BRAND_NAME: bindings.text("SpecLens"),
			ASSETS: bindings.assets(),
		},
	},
});
