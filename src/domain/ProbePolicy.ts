import type { ProbeValidationResult } from "./types.ts";

/**
 * Enforces strict SSRF and public-HTTPS policy on read-only remote manifest probes.
 * Only public HTTPS hostnames are permitted; loopback, private RFC1918/ULA ranges,
 * link-local metadata endpoints, and raw IP literals are rejected before any socket opens.
 */
export class ProbePolicy {
	private static readonly BLOCKED_HOSTNAMES = new Set<string>([
		"localhost",
		"localhost.localdomain",
		"ip6-localhost",
		"ip6-loopback",
		"metadata.google.internal",
		"metadata",
		"instance-data",
	]);

	private static readonly BLOCKED_SUFFIXES = [
		".local",
		".internal",
		".localhost",
		".lan",
		".home",
		".arpa",
		".corp",
	];

	private static readonly IPV4_LITERAL = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

	/**
	 * Validates that a candidate URL is safe for a read-only diagnostic fetch.
	 * @param rawUrl Candidate URL query parameter provided by the studio UI.
	 * @returns Validation outcome with normalized HTTPS URL or explicit denial reason.
	 */
	public validate(rawUrl: string | null | undefined): ProbeValidationResult {
		const trimmed = String(rawUrl ?? "").trim();
		if (!trimmed) {
			return { allowed: false, reason: "Missing required 'url' query parameter." };
		}
		if (trimmed.length > 2048) {
			return { allowed: false, reason: "Target URL exceeds 2048 character limit." };
		}

		let parsed: URL;
		try {
			parsed = new URL(trimmed);
		} catch {
			return { allowed: false, reason: "Target URL is not a valid URL." };
		}

		if (parsed.protocol !== "https:") {
			return { allowed: false, reason: "Only public HTTPS URLs can be probed." };
		}
		if (parsed.username || parsed.password) {
			return { allowed: false, reason: "URLs containing embedded credentials are rejected." };
		}

		const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
		if (!hostname || !hostname.includes(".")) {
			return { allowed: false, reason: "Target host must be a fully qualified public domain." };
		}
		if (hostname.includes(":") || hostname.startsWith("[")) {
			return { allowed: false, reason: "Raw IPv6 addresses are not permitted." };
		}
		if (ProbePolicy.IPV4_LITERAL.test(hostname)) {
			return { allowed: false, reason: "Raw IPv4 addresses are not permitted." };
		}
		if (ProbePolicy.BLOCKED_HOSTNAMES.has(hostname)) {
			return { allowed: false, reason: "Loopback and cloud metadata hostnames are blocked." };
		}
		for (const suffix of ProbePolicy.BLOCKED_SUFFIXES) {
			if (hostname.endsWith(suffix)) {
				return { allowed: false, reason: `Private network suffix '${suffix}' is blocked.` };
			}
		}
		if (parsed.port && parsed.port !== "443") {
			return { allowed: false, reason: "Only standard HTTPS port 443 is permitted." };
		}

		return {
			allowed: true,
			normalizedUrl: parsed.toString(),
		};
	}
}
