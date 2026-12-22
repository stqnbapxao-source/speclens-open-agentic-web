import { env } from "cloudflare:workers";
import { EdgeRouter } from "./presentation/EdgeRouter.ts";

/**
 * Composes the SpecLens Worker edge router from Cloudflare runtime bindings.
 * @param runtimeEnv Cloudflare Worker environment bindings.
 * @returns Configured {@link EdgeRouter} instance.
 */
export function createRouter(runtimeEnv: Env): EdgeRouter {
	return new EdgeRouter({
		brandName: runtimeEnv.BRAND_NAME || "SpecLens",
		assets: runtimeEnv.ASSETS,
	});
}

export default {
	/**
	 * Cloudflare Worker HTTP fetch entrypoint.
	 * @param request Incoming HTTP request.
	 * @returns SpecLens HTTP response.
	 */
	async fetch(request: Request): Promise<Response> {
		const router = createRouter(env);
		return router.handle(request);
	},
} satisfies ExportedHandler<Env>;
