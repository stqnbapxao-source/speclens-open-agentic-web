/**
 * Implements all 21 static conformance checks from the official Cognizant AI Lab
 * Open Agentic Web MVP 0.3 specification (S1-S2, M1-M5, L1, N1-N12, F1).
 * Evaluates live sites or pasted manifest/network JSON and computes a 0-100 Trust & Conformance Score.
 */
import { HoconParser } from "./HoconParser.js";
import { SecretScanner } from "./SecretScanner.js";
import { TopologyAnalyzer } from "./TopologyAnalyzer.js";

export class ConformanceEngine {
  static RULE_CATALOG = [
    { code: "S1", id: "site.url", area: "site", spec: "§3.2, §3.3", weight: 7, title: "URL leads to a published agent-manifest.json" },
    { code: "S2", id: "site.https", area: "site", spec: "§3.2, §3.3", weight: 7, title: "Site and public artifacts use HTTPS" },
    { code: "M1", id: "manifest.read", area: "manifest", spec: "§3.3", weight: 7, title: "agent-manifest.json is a public JSON object" },
    { code: "M2", id: "manifest.cors", area: "manifest", spec: "§3.2, §3.3", weight: 8, title: "Other sites can read agent-manifest.json (CORS)" },
    { code: "M3", id: "manifest.networks", area: "manifest", spec: "§3.3", weight: 7, title: "Manifest lists each network's name, front_man, and hocon" },
    { code: "M4", id: "manifest.router", area: "manifest", spec: "§3.3, §4", weight: 5, title: "Manifest names a default or BYOK LLM router" },
    { code: "M5", id: "manifest.peer_policy", area: "manifest", spec: "§3.3", weight: 5, title: "Manifest declares a peer policy or allowed_peers" },
    { code: "L1", id: "links.read", area: "links", spec: "§3.3", weight: 3, title: "links.json, when published, is public JSON" },
    { code: "N1", id: "network.read", area: "network", spec: "§3.3", weight: 6, title: "Network definition file is publicly readable" },
    { code: "N2", id: "network.cors", area: "network", spec: "§3.2, §3.3", weight: 6, title: "Other sites can read the network file (CORS)" },
    { code: "N3", id: "network.parse", area: "network", spec: "§2, §3.3", weight: 5, title: "Network file parses as a JSON or HOCON object" },
    { code: "N4", id: "network.data_only", area: "network", spec: "§2, §2.2", weight: 5, title: "Network is resolved data without includes or substitutions" },
    { code: "N5", id: "network.agents", area: "network", spec: "§2.1, §6", weight: 4, title: "Network defines one or more agents with unique names" },
    { code: "N6", id: "network.front_agent", area: "network", spec: "§1.2, §3.1, §3.3", weight: 5, title: "Manifest front_man matches an agent in the network" },
    { code: "N7", id: "network.model", area: "network", spec: "§2.1, §6", weight: 4, title: "At least one agent defines operational instructions" },
    { code: "N8", id: "network.references", area: "network", spec: "§2.1, §3.1", weight: 4, title: "Every tool an agent references resolves cleanly" },
    { code: "N9", id: "network.peers", area: "network", spec: "§3.2", weight: 3, title: "Partner network URLs use HTTPS and end in a network name" },
    { code: "N10", id: "network.grounded", area: "network", spec: "§6", weight: 4, title: "Site exposes a grounded capability (action, MCP, or toolbox)" },
    { code: "N11", id: "network.private_context", area: "network", spec: "§2.1, §3.2, §5", weight: 2, title: "Private-context allow rules name explicit fields (no '*')" },
    { code: "N12", id: "network.coded_tools", area: "network", spec: "§2.2, §5", weight: 1, title: "Coded tools come with a declared bundle" },
    { code: "F1", id: "files.secrets", area: "security", spec: "§4", weight: 2, title: "No API keys or secrets leaked in public artifacts" },
  ];

  static LOCAL_PATH_RE = /(file:\/\/|\/Users\/|\/home\/|[A-Za-z]:\\)/;

  /**
   * Returns the MVP 0.3 rule catalog optionally filtered by area.
   * @param {string} area Category filter (`all`, `site`, `manifest`, `links`, `network`, `security`).
   * @returns {Array<object>} Matching rule descriptors.
   */
  static getRuleCatalog(area = "all") {
    if (!area || area === "all") {
      return ConformanceEngine.RULE_CATALOG.map((r) => ({ ...r }));
    }
    return ConformanceEngine.RULE_CATALOG.filter((r) => r.area === area).map((r) => ({ ...r }));
  }

  /**
   * Normalizes a visitor-supplied URL into a base site URL and candidate `agent-manifest.json` URL.
   * @param {string} rawInput Raw URL typed by the user.
   * @returns {{ ok: boolean, siteUrl?: string, manifestUrl?: string, linksUrl?: string, error?: string }} Normalized URLs.
   */
  static resolveTargetUrls(rawInput) {
    const trimmed = String(rawInput ?? "").trim();
    if (!trimmed) {
      return { ok: false, error: "Please enter a public Open Agentic Web site URL." };
    }
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      return { ok: false, error: `Invalid URL format: "${trimmed}".` };
    }

    let manifestUrl;
    let baseDirUrl;
    if (parsed.pathname.endsWith("/agent-manifest.json") || parsed.pathname === "/agent-manifest.json") {
      manifestUrl = parsed.toString();
      baseDirUrl = new URL("./", parsed).toString();
    } else if (parsed.pathname.endsWith(".json") || parsed.pathname.endsWith(".hocon")) {
      baseDirUrl = new URL("./", parsed).toString();
      manifestUrl = new URL("agent-manifest.json", baseDirUrl).toString();
    } else {
      const normalizedPath = parsed.pathname.endsWith("/") ? parsed.pathname : `${parsed.pathname}/`;
      baseDirUrl = `${parsed.origin}${normalizedPath}`;
      manifestUrl = new URL("agent-manifest.json", baseDirUrl).toString();
    }

    return {
      ok: true,
      siteUrl: baseDirUrl.replace(/\/$/, ""),
      baseDirUrl,
      manifestUrl,
      linksUrl: new URL("links.json", baseDirUrl).toString(),
    };
  }

  /**
   * Runs a full live audit against a target URL using direct browser fetch first,
   * falling back to SpecLens's read-only `/api/probe` diagnostic when remote CORS blocks direct reads.
   * @param {string} rawUrl Target site URL.
   * @param {{ fetchImpl?: typeof fetch, probeEndpoint?: string, currentOrigin?: string }} options Transport options.
   * @returns {Promise<object>} Complete structured conformance report.
   */
  static async auditLiveUrl(rawUrl, options = {}) {
    const fetchImpl = options.fetchImpl || fetch;
    const probeEndpoint = options.probeEndpoint ?? "/api/probe";
    const currentOrigin = options.currentOrigin || (typeof location !== "undefined" ? location.origin : "https://speclens-agentic-web.denkiz-aurora-web.workers.dev");

    const resolved = ConformanceEngine.resolveTargetUrls(rawUrl);
    if (!resolved.ok) {
      throw new Error(resolved.error);
    }

    const startedAt = Date.now();
    const manifestFetch = await ConformanceEngine.fetchArtifactWithDiagnostics(
      resolved.manifestUrl,
      { fetchImpl, probeEndpoint, currentOrigin },
    );

    let parsedManifest = null;
    if (manifestFetch.body) {
      try {
        const candidate = JSON.parse(manifestFetch.body);
        if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
          parsedManifest = candidate;
        }
      } catch {
        parsedManifest = null;
      }
    }

    // Resolve primary network artifact if declared
    let networkUrl = null;
    let networkFetch = null;
    const primaryNet = Array.isArray(parsedManifest?.networks) ? parsedManifest.networks[0] : null;
    if (primaryNet && typeof primaryNet.hocon === "string" && primaryNet.hocon.trim()) {
      try {
        networkUrl = new URL(primaryNet.hocon, resolved.manifestUrl).toString();
        networkFetch = await ConformanceEngine.fetchArtifactWithDiagnostics(
          networkUrl,
          { fetchImpl, probeEndpoint, currentOrigin },
        );
      } catch {
        networkFetch = {
          ok: false,
          url: primaryNet.hocon,
          status: 0,
          corsPass: false,
          corsHeader: null,
          viaProbe: false,
          body: "",
          latencyMs: 0,
          error: "Could not resolve network hocon path against manifest URL.",
        };
      }
    }

    // Probe optional links.json cleanly
    const linksFetch = await ConformanceEngine.fetchArtifactWithDiagnostics(
      resolved.linksUrl,
      { fetchImpl, probeEndpoint, currentOrigin },
    );

    return ConformanceEngine.evaluateBundle({
      mode: "live",
      siteUrl: resolved.siteUrl,
      manifestUrl: resolved.manifestUrl,
      networkUrl,
      linksUrl: resolved.linksUrl,
      latencyMs: Date.now() - startedAt,
      manifestArtifact: manifestFetch,
      networkArtifact: networkFetch,
      linksArtifact: linksFetch,
    });
  }

  /**
   * Audits user-pasted raw manifest and/or network JSON offline in the browser.
   * @param {string} manifestText Pasted `agent-manifest.json` content.
   * @param {string} networkText Pasted `.network.json` or `.hocon` content.
   * @param {string} label Label for the offline audit entry.
   * @returns {object} Complete conformance report.
   */
  static auditRawJson(manifestText, networkText, label = "https://draft.local/custom-manifest") {
    const manifestBody = String(manifestText ?? "").trim();
    const networkBody = String(networkText ?? "").trim();

    return ConformanceEngine.evaluateBundle({
      mode: "offline",
      siteUrl: label,
      manifestUrl: `${label.replace(/\/$/, "")}/agent-manifest.json`,
      networkUrl: `${label.replace(/\/$/, "")}/network.json`,
      linksUrl: null,
      latencyMs: 1,
      manifestArtifact: {
        ok: manifestBody.length > 0,
        status: manifestBody.length > 0 ? 200 : 404,
        corsPass: null,
        corsHeader: "offline-draft",
        viaProbe: false,
        body: manifestBody,
        latencyMs: 0,
      },
      networkArtifact: networkBody
        ? {
            ok: true,
            status: 200,
            corsPass: null,
            corsHeader: "offline-draft",
            viaProbe: false,
            body: networkBody,
            latencyMs: 0,
          }
        : null,
      linksArtifact: null,
    });
  }

  /**
   * Pure deterministic evaluator running all 21 MVP 0.3 checks over collected artifacts.
   * @param {object} bundle Collected manifest, network, and links artifacts.
   * @returns {object} Graded conformance & trust report with topology graph and remediation fixes.
   */
  static evaluateBundle(bundle) {
    const checks = [];
    const addCheck = (code, status, detail, remediation = "") => {
      const meta = ConformanceEngine.RULE_CATALOG.find((item) => item.code === code);
      checks.push({
        code,
        id: meta.id,
        area: meta.area,
        spec: meta.spec,
        weight: meta.weight,
        title: meta.title,
        status,
        detail,
        remediation,
      });
    };

    const siteUrl = bundle.siteUrl || "";
    const manifestUrl = bundle.manifestUrl || "";
    const isOffline = bundle.mode === "offline";
    const manifestArt = bundle.manifestArtifact;
    const networkArt = bundle.networkArtifact;
    const linksArt = bundle.linksArtifact;

    // Parse manifest
    let manifest = null;
    let manifestParseError = "";
    if (manifestArt?.body) {
      try {
        const parsed = JSON.parse(manifestArt.body);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          manifest = parsed;
        } else {
          manifestParseError = "Manifest JSON root must be an object.";
        }
      } catch (err) {
        manifestParseError = err instanceof Error ? err.message : "Invalid JSON.";
      }
    }

    // S1 site.url
    if (manifestArt?.ok) {
      addCheck("S1", "pass", `Published manifest reached at ${manifestUrl} (HTTP ${manifestArt.status}).`);
    } else {
      addCheck(
        "S1",
        "fail",
        `Could not read agent-manifest.json at ${manifestUrl} (${manifestArt?.error || `HTTP ${manifestArt?.status || 0}`}).`,
        "Publish a public `agent-manifest.json` at the site root and link it via `<link rel=\"agent-manifest\" type=\"application/json\" href=\"/agent-manifest.json\">`.",
      );
    }

    // S2 site.https
    const isHttps = /^https:\/\//i.test(siteUrl) && /^https:\/\//i.test(manifestUrl);
    if (isOffline) {
      addCheck("S2", "review", "Offline JSON draft — deploy on HTTPS before submitting to the Open Agentic Web Challenge.");
    } else if (isHttps) {
      addCheck("S2", "pass", "Site and manifest are served over HTTPS.");
    } else {
      addCheck(
        "S2",
        "fail",
        `Site uses non-HTTPS transport (${siteUrl}). Judging batch runs reject plain HTTP.`,
        "Deploy over HTTPS (for example Cloudflare Workers, GitHub Pages, or Netlify).",
      );
    }

    // M1 manifest.read
    if (manifest) {
      addCheck("M1", "pass", `Valid JSON object declaring brand "${manifest.brand || "Unnamed site"}".`);
    } else {
      addCheck(
        "M1",
        "fail",
        manifestParseError || "Manifest response was not a valid JSON object.",
        "Ensure `/agent-manifest.json` returns `Content-Type: application/json` and a valid JSON object.",
      );
    }

    // M2 manifest.cors
    if (isOffline) {
      addCheck("M2", "review", "Offline draft — verify `Access-Control-Allow-Origin: *` once deployed live.");
    } else if (manifestArt?.corsPass) {
      addCheck("M2", "pass", `Browser cross-origin read permitted (Access-Control-Allow-Origin: ${manifestArt.corsHeader || "*"}).`);
    } else {
      addCheck(
        "M2",
        "fail",
        manifestArt?.viaProbe
          ? `Direct browser fetch blocked by missing CORS header (observed ACAO: ${manifestArt.corsHeader || "absent"}). Recovered via read-only diagnostic probe.`
          : "Cross-origin browser fetch failed due to missing CORS headers.",
        "Add `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Methods: GET, HEAD, OPTIONS` on `/agent-manifest.json` and `.network.json`.",
      );
    }

    // M3 manifest.networks
    const usableNetworks = [];
    if (manifest && Array.isArray(manifest.networks) && manifest.networks.length > 0) {
      const seen = new Set();
      let valid = true;
      for (const entry of manifest.networks) {
        if (!entry?.name || !entry?.front_man || !entry?.hocon || seen.has(entry.name)) {
          valid = false;
          break;
        }
        seen.add(entry.name);
        usableNetworks.push(entry);
      }
      if (valid) {
        addCheck(
          "M3",
          "pass",
          `Declares ${usableNetworks.length} network(s): ${usableNetworks.map((n) => `${n.name} (front_man: ${n.front_man})`).join(", ")}.`,
        );
      } else {
        addCheck(
          "M3",
          "fail",
          "One or more `networks` entries are missing `name`, `front_man`, `hocon`, or reuse a duplicate name.",
          "Include unique `name`, `front_man`, and `hocon` fields in every `networks[]` object (§3.3).",
        );
      }
    } else {
      addCheck(
        "M3",
        "fail",
        "Manifest is missing a non-empty `networks` array.",
        "Add a `networks` array containing `{ \"name\", \"front_man\", \"hocon\" }`.",
      );
    }

    // M4 manifest.router
    const router = manifest?.llm_router;
    const routerUrl = router?.byok_router || router?.base_url || "";
    if (routerUrl) {
      const modeLabel = router?.mock ? "mock enabled (not allowed for live judging)" : `router ${routerUrl}`;
      addCheck(
        "M4",
        router?.mock ? "fail" : "pass",
        `Declares LLM inference configuration (${modeLabel}).`,
        router?.mock ? "Set `llm_router.mock` to `false` and support real visitor BYOK." : "",
      );
    } else {
      addCheck(
        "M4",
        "review",
        "Manifest does not explicitly declare `llm_router.base_url` or `byok_router` (settled during live page check).",
        "Add `llm_router: { \"base_url\": \"https://api.otari.ai/api/v1\", \"byok_router\": \"https://api.otari.ai/api/v1\", \"mock\": false }`.",
      );
    }

    // M5 manifest.peer_policy
    const hasPeerPolicy = Boolean(manifest?.peer_policy && typeof manifest.peer_policy === "object");
    const hasAllowedPeers = Array.isArray(manifest?.allowed_peers);
    if (hasPeerPolicy || hasAllowedPeers) {
      const policyMode = manifest?.peer_policy?.mode || "listed";
      const peerCount = hasAllowedPeers ? manifest.allowed_peers.length : 0;
      addCheck("M5", "pass", `Declares peer policy (mode: ${policyMode}, allowed_peers: ${peerCount}).`);
    } else {
      addCheck(
        "M5",
        "review",
        "Manifest omits `peer_policy` and `allowed_peers` metadata.",
        "Declare `peer_policy: { \"mode\": \"closed\" }` and an explicit `allowed_peers` array (§3.3).",
      );
    }

    // L1 links.read
    if (!linksArt || linksArt.status === 404) {
      addCheck("L1", "pass", "No optional `links.json` published (or HTTP 404); spec permits omitting it.");
    } else if (linksArt.ok) {
      try {
        JSON.parse(linksArt.body);
        addCheck("L1", "pass", "Published `links.json` is readable public JSON.");
      } catch {
        addCheck("L1", "fail", "Published `links.json` returned invalid JSON.", "Fix JSON syntax in `/links.json` or remove the file.");
      }
    } else {
      addCheck("L1", "review", `Could not verify optional links.json (HTTP ${linksArt.status || 0}).`);
    }

    // N1 network.read & N2 network.cors & N3 network.parse
    const primaryEntry = usableNetworks[0] || null;
    const netParse = networkArt?.body ? HoconParser.parse(networkArt.body) : null;

    if (networkArt?.ok) {
      addCheck("N1", "pass", `Network definition loaded from ${bundle.networkUrl || primaryEntry?.hocon}.`);
    } else {
      addCheck(
        "N1",
        "fail",
        `Could not read network definition file (${networkArt?.error || "no valid hocon path"}).`,
        "Verify the `hocon` path in `agent-manifest.json` points to a publicly reachable `.network.json` file.",
      );
    }

    if (isOffline) {
      addCheck("N2", "review", "Offline draft — verify CORS header on the `.network.json` file after deploy.");
    } else if (networkArt?.corsPass) {
      addCheck("N2", "pass", `Network file permits cross-origin browser fetch (ACAO: ${networkArt.corsHeader || "*"}).`);
    } else {
      addCheck(
        "N2",
        "fail",
        networkArt?.viaProbe
          ? `Network file lacks CORS header for cross-origin browsers (observed ACAO: ${networkArt.corsHeader || "absent"}).`
          : "Network file could not be fetched across origins.",
        "Serve `.network.json` with `Access-Control-Allow-Origin: *`.",
      );
    }

    if (netParse?.ok) {
      addCheck("N3", "pass", `Parsed cleanly as a ${netParse.format.toUpperCase()} object.`);
    } else {
      addCheck(
        "N3",
        "fail",
        netParse?.error || "Network file could not be parsed as JSON or HOCON.",
        "Export a valid resolved `.network.json` object with top-level `tools` array.",
      );
    }

    const parsedNet = netParse?.value || null;
    const topology = TopologyAnalyzer.analyze(parsedNet, manifest, primaryEntry?.front_man || "");

    // N4 network.data_only
    if (!parsedNet) {
      addCheck("N4", "fail", "Cannot verify data-only resolution because the network file failed to parse.");
    } else {
      const hasLocalPath = ConformanceEngine.LOCAL_PATH_RE.test(networkArt?.body || "");
      const hasInclude = Boolean(netParse?.diagnostics?.hasInclude);
      const hasSubst = (netParse?.diagnostics?.substitutions || []).length > 0;
      if (hasInclude || hasSubst || hasLocalPath) {
        const reasons = [];
        if (hasInclude) reasons.push("unresolved `include` directive");
        if (hasSubst) reasons.push(`unresolved substitution(s): ${netParse.diagnostics.substitutions.join(", ")}`);
        if (hasLocalPath) reasons.push("local filesystem path");
        addCheck(
          "N4",
          "fail",
          `Network contains non-portable build-time artifacts: ${reasons.join("; ")}.`,
          "Resolve all HOCON includes, environment substitutions, and local paths before publishing (§2.2).",
        );
      } else {
        addCheck("N4", "pass", "Network is fully resolved portable data with zero includes, substitutions, or local paths.");
      }
    }

    // N5 network.agents
    if (topology.agentCount > 0 && topology.duplicateNames.length === 0) {
      addCheck("N5", "pass", `Defines ${topology.agentCount} uniquely named agent(s).`);
    } else if (topology.duplicateNames.length > 0) {
      addCheck("N5", "fail", `Duplicate tool/agent names detected: ${topology.duplicateNames.join(", ")}.`, "Give every agent and tool a unique `name` inside `tools[]`.");
    } else {
      addCheck("N5", "fail", "Network defines zero agents in `tools[]`.", "Add at least one agent object with `name`, `function`, and `instructions`.");
    }

    // N6 network.front_agent
    const frontExists = Boolean(primaryEntry?.front_man && topology.nodes.some((n) => n.id === primaryEntry.front_man && n.isFront));
    if (frontExists) {
      addCheck("N6", "pass", `Entry agent "${primaryEntry.front_man}" exists in the network and anchors the graph.`);
    } else {
      addCheck(
        "N6",
        "fail",
        `Manifest front_man "${primaryEntry?.front_man || "(missing)"}" was not found among network agents.`,
        "Ensure `networks[0].front_man` exactly matches an agent `name` in `.network.json`.",
      );
    }

    // N7 network.model
    if (topology.agentsWithInstructions > 0) {
      addCheck("N7", "pass", `${topology.agentsWithInstructions} of ${topology.agentCount} agent(s) provide clear operational instructions.`);
    } else {
      addCheck("N7", "fail", "No agent defines an `instructions` prompt.", "Provide domain-grounded `instructions` on your entry and specialist agents (§2.1).");
    }

    // N8 network.references
    if (!parsedNet) {
      addCheck("N8", "fail", "Cannot verify tool references without a parsed network.");
    } else if (topology.missingReferences.length === 0) {
      const orphanNote = topology.orphanAgents.length > 0
        ? ` Warning: ${topology.orphanAgents.length} unreachable orphan agent(s): ${topology.orphanAgents.join(", ")}.`
        : "";
      addCheck(
        "N8",
        topology.orphanAgents.length > 0 ? "review" : "pass",
        `All declared tool and sub-agent references resolve cleanly.${orphanNote}`,
        topology.orphanAgents.length > 0 ? "Connect orphan agents from `front_man` or remove unused definitions." : "",
      );
    } else {
      const details = topology.missingReferences.map((m) => `${m.owner} → '${m.reference}'`).join("; ");
      addCheck(
        "N8",
        "fail",
        `Unresolved tool reference(s): ${details}.`,
        "Add matching agent/toolbox entries in `tools[]` or list site actions in `manifest.actions.agentTools`.",
      );
    }

    // N9 network.peers
    if (!parsedNet) {
      addCheck("N9", "fail", "Cannot verify partner network URLs without a parsed network.");
    } else if (topology.peerUrls.length === 0) {
      addCheck("N9", "pass", "No external partner network URLs declared (standalone site).");
    } else {
      const badPeers = [];
      for (const peer of topology.peerUrls) {
        try {
          const u = new URL(peer.url);
          const segments = u.pathname.split("/").filter(Boolean);
          if (u.protocol !== "https:" || segments.length === 0 || /\.(json|hocon|html)$/i.test(segments[segments.length - 1])) {
            badPeers.push(peer.url);
          }
        } catch {
          badPeers.push(peer.url);
        }
      }
      if (badPeers.length === 0) {
        addCheck("N9", "pass", `All ${topology.peerUrls.length} partner URL(s) use HTTPS and end in a clean network name.`);
      } else {
        addCheck(
          "N9",
          "fail",
          `Invalid partner network URL(s): ${badPeers.join(", ")}.`,
          "Partner network references must use `https://` and end in `/<network_name>` (not a `.json` file).",
        );
      }
    }

    // N10 network.grounded
    if (topology.groundedCapabilities.length > 0) {
      addCheck(
        "N10",
        "pass",
        `Grounded capabilities declared (${topology.groundedCapabilities.length}): ${topology.groundedCapabilities.slice(0, 5).join(", ")}${topology.groundedCapabilities.length > 5 ? "…" : ""}.`,
      );
    } else {
      addCheck(
        "N10",
        "review",
        "No static site actions, MCP servers, or toolbox tools declared in files (must be proven during live page check).",
        "Declare `actions.agentTools` in `agent-manifest.json` and expose grounded `website_<name>` tools or an MCP server (§6).",
      );
    }

    // N11 network.private_context
    const wildcardOwners = topology.nodes
      .filter((n) => n.privateContextFields.includes("*"))
      .map((n) => n.id);
    if (wildcardOwners.length === 0) {
      addCheck("N11", "pass", "Private-context (`sly_data`) allow rules name explicit fields with zero wildcard leaks.");
    } else {
      addCheck(
        "N11",
        "fail",
        `Wildcard "*" used in private-context allow rule on: ${wildcardOwners.join(", ")}.`,
        "Replace `*` with explicit allowed field names in `allow.to_downstream.sly_data` (§2.1, §5).",
      );
    }

    // N12 network.coded_tools
    const codedNodes = topology.nodes.filter((n) => n.kind === "coded");
    if (codedNodes.length === 0) {
      addCheck("N12", "pass", "No coded Python/JS class tools declared (pure portable data + site actions).");
    } else if (manifest?.coded_tools?.bundle || manifest?.actions?.module) {
      addCheck("N12", "pass", `${codedNodes.length} coded tool(s) paired with declared bundle module.`);
    } else {
      addCheck(
        "N12",
        "fail",
        `${codedNodes.length} coded tool(s) declared without a companion bundle in manifest.`,
        "Declare a browser bundle or convert coded tools into grounded site actions.",
      );
    }

    // F1 files.secrets
    const leaks = SecretScanner.scanArtifacts([
      { source: "agent-manifest.json", text: manifestArt?.body || "" },
      { source: bundle.networkUrl || "network.json", text: networkArt?.body || "" },
      { source: "links.json", text: linksArt?.body || "" },
    ]);
    if (leaks.length === 0) {
      addCheck("F1", "pass", "Zero leaked API keys or provider credentials detected in public artifacts.");
    } else {
      addCheck(
        "F1",
        "fail",
        `Detected ${leaks.length} potential secret(s): ${leaks.map((l) => `${l.label} (${l.preview}) in ${l.source}`).join("; ")}.`,
        "Immediately revoke the exposed key and use browser-side visitor BYOK instead of embedding keys in public files (§4).",
      );
    }

    // Compute weighted 0-100 conformance & trust score
    let earned = 0;
    let totalWeight = 0;
    let passed = 0;
    let review = 0;
    let failed = 0;

    for (const item of checks) {
      totalWeight += item.weight;
      if (item.status === "pass") {
        earned += item.weight;
        passed += 1;
      } else if (item.status === "review") {
        earned += item.weight * 0.55;
        review += 1;
      } else {
        failed += 1;
      }
    }

    const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 0;
    let grade = "NON-CONFORMING";
    if (failed === 0 && review === 0) {
      grade = "VERIFIED";
    } else if (failed === 0) {
      grade = "CONFORMING (REVIEW)";
    } else if (score >= 70) {
      grade = "NEEDS FIXES";
    }

    return {
      auditedAt: new Date().toISOString(),
      mode: bundle.mode,
      siteUrl,
      manifestUrl,
      networkUrl: bundle.networkUrl,
      brand: manifest?.brand || TopologyAnalyzer.shortenUrlLabel(siteUrl) || "Unnamed Site",
      latencyMs: bundle.latencyMs ?? 0,
      score,
      grade,
      counts: { passed, review, failed, total: checks.length },
      checks,
      topology,
      rawArtifacts: {
        manifest: manifestArt?.body || "",
        network: networkArt?.body || "",
        links: linksArt?.ok ? linksArt.body : "",
      },
      manifest,
      network: parsedNet,
    };
  }

  /**
   * Fetches an artifact directly from the browser first to measure true cross-origin CORS behavior,
   * and falls back to SpecLens's read-only `/api/probe` endpoint if CORS blocks direct browser reads.
   * @param {string} targetUrl Artifact URL.
   * @param {{ fetchImpl: typeof fetch, probeEndpoint: string, currentOrigin: string }} options Fetch options.
   * @returns {Promise<object>} Fetch diagnostics.
   */
  static async fetchArtifactWithDiagnostics(targetUrl, options) {
    const { fetchImpl, probeEndpoint, currentOrigin } = options;
    const started = Date.now();
    const isSameOrigin = (() => {
      try {
        return new URL(targetUrl).origin === new URL(currentOrigin).origin;
      } catch {
        return false;
      }
    })();

    try {
      const response = await fetchImpl(targetUrl, {
        method: "GET",
        mode: "cors",
        headers: { Accept: "application/json, text/plain;q=0.9, */*;q=0.5" },
      });
      const body = await response.text();
      const corsHeader = response.headers?.get?.("access-control-allow-origin") ?? null;
      const corsPass = isSameOrigin
        ? corsHeader !== null
          ? corsHeader === "*" || corsHeader === currentOrigin
          : true
        : true;
      return {
        ok: response.ok,
        url: targetUrl,
        status: response.status,
        corsPass,
        corsHeader: corsHeader || (isSameOrigin ? "*" : "browser-allowed"),
        viaProbe: false,
        body,
        latencyMs: Date.now() - started,
      };
    } catch (directError) {
      // Direct browser fetch failed (often missing CORS header or offline host).
      // Use read-only edge probe solely to inspect exact HTTP status, headers, and manifest body.
      if (probeEndpoint && /^https:\/\//i.test(targetUrl)) {
        try {
          const probeRes = await fetchImpl(`${probeEndpoint}?url=${encodeURIComponent(targetUrl)}`);
          if (probeRes.ok) {
            const probeJson = await probeRes.json();
            return {
              ok: Boolean(probeJson.ok),
              url: probeJson.url || targetUrl,
              status: probeJson.status ?? 0,
              corsPass: Boolean(probeJson.corsAllowsBrowser),
              corsHeader: probeJson.corsAllowOrigin || null,
              viaProbe: true,
              body: probeJson.body || "",
              latencyMs: probeJson.latencyMs ?? (Date.now() - started),
              error: probeJson.error,
            };
          }
        } catch {
          // Ignore probe transport failure and surface direct error below.
        }
      }

      return {
        ok: false,
        url: targetUrl,
        status: 0,
        corsPass: false,
        corsHeader: null,
        viaProbe: false,
        body: "",
        latencyMs: Date.now() - started,
        error: directError instanceof Error ? directError.message : "Network or CORS fetch error.",
      };
    }
  }
}
