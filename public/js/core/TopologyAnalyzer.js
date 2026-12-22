/**
 * Builds and analyzes the directed multi-agent graph from a parsed Open Agentic Web network definition.
 * Computes reachability from front_man, orphan agents, cycles, grounded capabilities, and peer links.
 */
export class TopologyAnalyzer {
  static URL_SCHEME = /^https?:\/\//i;
  static ACTION_PREFIXES = ["website_", "action:", "site_action:", "site_action_"];

  /**
   * Analyzes a parsed `.network.json` object alongside its manifest metadata.
   * @param {object|null} network Parsed network definition.
   * @param {object|null} manifest Parsed agent-manifest.json.
   * @param {string} frontMan Declared front_man agent name.
   * @returns {object} Structured topology graph and diagnostics.
   */
  static analyze(network, manifest, frontMan) {
    const rawTools = Array.isArray(network?.tools) ? network.tools : [];
    const manifestActionTools = new Set(
      Array.isArray(manifest?.actions?.agentTools) ? manifest.actions.agentTools.map(String) : [],
    );

    const nodes = [];
    const nodeMap = new Map();
    const duplicateNames = [];
    const agentNames = new Set();
    const toolboxNames = new Set();
    const codedToolNames = new Set();

    // Pass 1: Classify top-level declarations in network.tools
    for (const entry of rawTools) {
      if (!entry || typeof entry !== "object") {
        continue;
      }
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!name) {
        continue;
      }
      if (nodeMap.has(name)) {
        duplicateNames.push(name);
        continue;
      }

      const kind = TopologyAnalyzer.classifyToolEntry(entry);
      const isFront = name === frontMan;
      const privateContextFields = TopologyAnalyzer.extractPrivateContextFields(entry);

      const node = {
        id: name,
        label: name,
        kind: isFront ? "front_agent" : kind,
        isFront,
        description: entry.function?.description || "",
        instructions: typeof entry.instructions === "string" ? entry.instructions.trim() : "",
        parameters: entry.function?.parameters || null,
        rawTools: Array.isArray(entry.tools) ? entry.tools : [],
        toolbox: typeof entry.toolbox === "string" ? entry.toolbox : null,
        className: typeof entry.class === "string" ? entry.class : null,
        privateContextFields,
        reachable: false,
        depth: -1,
      };

      nodeMap.set(name, node);
      nodes.push(node);

      if (kind === "agent") {
        agentNames.add(name);
      } else if (kind === "toolbox") {
        toolboxNames.add(name);
      } else if (kind === "coded") {
        codedToolNames.add(name);
      }
    }

    // Pass 2: Build directed edges and external peer/MCP/missing-reference nodes
    const edges = [];
    const missingReferences = [];
    const peerUrls = [];
    const mcpUrls = [];
    const groundedCapabilities = new Set();

    for (const node of nodes) {
      if (node.kind === "toolbox") {
        const bare = node.id.replace(/^website_/, "");
        groundedCapabilities.add(node.id.startsWith("website_") ? `action:website_${bare}` : `toolbox:${node.id}`);
      } else if (node.kind === "coded") {
        groundedCapabilities.add(`coded:${node.id}`);
      }
    }

    for (const actionTool of manifestActionTools) {
      groundedCapabilities.add(`action:website_${actionTool}`);
    }

    for (const node of nodes) {
      if (node.kind !== "front_agent" && node.kind !== "agent") {
        continue;
      }
      for (const ref of node.rawTools) {
        if (typeof ref === "string") {
          const target = ref.trim();
          if (!target) {
            continue;
          }

          if (TopologyAnalyzer.URL_SCHEME.test(target)) {
            peerUrls.push({ owner: node.id, url: target });
            const peerId = `peer::${target}`;
            if (!nodeMap.has(peerId)) {
              const peerNode = {
                id: peerId,
                label: TopologyAnalyzer.shortenUrlLabel(target),
                fullUrl: target,
                kind: "peer",
                isFront: false,
                description: `External peer agent network (${target})`,
                instructions: "",
                parameters: null,
                rawTools: [],
                privateContextFields: [],
                reachable: false,
                depth: -1,
              };
              nodeMap.set(peerId, peerNode);
              nodes.push(peerNode);
            }
            edges.push({ from: node.id, to: peerId, kind: "peer" });
            continue;
          }

          if (nodeMap.has(target)) {
            const targetNode = nodeMap.get(target);
            const edgeKind = targetNode.kind === "agent" || targetNode.kind === "front_agent"
              ? "delegation"
              : "capability";
            edges.push({ from: node.id, to: target, kind: edgeKind });
            continue;
          }

          const actionMatch = TopologyAnalyzer.matchManifestAction(target, manifestActionTools);
          if (actionMatch) {
            const capId = `action::${actionMatch}`;
            groundedCapabilities.add(`action:${actionMatch}`);
            if (!nodeMap.has(capId)) {
              const capNode = {
                id: capId,
                label: actionMatch,
                kind: "action",
                isFront: false,
                description: `Grounded site action declared in manifest actions.agentTools`,
                instructions: "",
                parameters: null,
                rawTools: [],
                privateContextFields: [],
                reachable: false,
                depth: -1,
              };
              nodeMap.set(capId, capNode);
              nodes.push(capNode);
            }
            edges.push({ from: node.id, to: capId, kind: "capability" });
            continue;
          }

          // Missing / unresolved tool reference
          missingReferences.push({ owner: node.id, reference: target });
          const missingId = `missing::${target}`;
          if (!nodeMap.has(missingId)) {
            const missingNode = {
              id: missingId,
              label: target,
              kind: "missing",
              isFront: false,
              description: `Unresolved tool reference declared by ${node.id}`,
              instructions: "",
              parameters: null,
              rawTools: [],
              privateContextFields: [],
              reachable: false,
              depth: -1,
            };
            nodeMap.set(missingId, missingNode);
            nodes.push(missingNode);
          }
          edges.push({ from: node.id, to: missingId, kind: "missing" });
        } else if (ref && typeof ref === "object" && typeof ref.url === "string") {
          const mcpUrl = ref.url.trim();
          mcpUrls.push({ owner: node.id, url: mcpUrl });
          groundedCapabilities.add(`mcp:${mcpUrl}`);
          const mcpId = `mcp::${mcpUrl}`;
          if (!nodeMap.has(mcpId)) {
            const mcpNode = {
              id: mcpId,
              label: `MCP · ${TopologyAnalyzer.shortenUrlLabel(mcpUrl)}`,
              fullUrl: mcpUrl,
              kind: "mcp",
              isFront: false,
              description: `Model Context Protocol server (${mcpUrl})`,
              instructions: "",
              parameters: null,
              rawTools: [],
              privateContextFields: [],
              reachable: false,
              depth: -1,
            };
            nodeMap.set(mcpId, mcpNode);
            nodes.push(mcpNode);
          }
          edges.push({ from: node.id, to: mcpId, kind: "mcp" });
        }
      }
    }

    // Pass 3: BFS reachability & DFS cycle detection starting from front_man
    const adjacency = new Map();
    for (const node of nodes) {
      adjacency.set(node.id, []);
    }
    for (const edge of edges) {
      adjacency.get(edge.from)?.push(edge.to);
    }

    if (frontMan && nodeMap.has(frontMan)) {
      const queue = [{ id: frontMan, depth: 0 }];
      const visited = new Set([frontMan]);
      while (queue.length > 0) {
        const current = queue.shift();
        const node = nodeMap.get(current.id);
        if (node) {
          node.reachable = true;
          node.depth = current.depth;
        }
        for (const nextId of adjacency.get(current.id) || []) {
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push({ id: nextId, depth: current.depth + 1 });
          }
        }
      }
    }

    const cycles = TopologyAnalyzer.detectCycles(nodes, adjacency);
    const orphanAgents = nodes
      .filter((n) => (n.kind === "agent" || n.kind === "front_agent") && !n.reachable)
      .map((n) => n.id);

    return {
      frontMan: frontMan || null,
      nodes,
      edges,
      agentCount: agentNames.size,
      capabilityCount: groundedCapabilities.size,
      peerUrls,
      mcpUrls,
      duplicateNames,
      missingReferences,
      orphanAgents,
      cycles,
      groundedCapabilities: Array.from(groundedCapabilities),
      agentsWithInstructions: nodes.filter(
        (n) => (n.kind === "agent" || n.kind === "front_agent") && n.instructions.length > 0,
      ).length,
    };
  }

  /**
   * Classifies a single entry inside `network.tools`.
   * @param {object} entry Raw tool definition.
   * @returns {"agent"|"toolbox"|"coded"} Entry kind.
   */
  static classifyToolEntry(entry) {
    if (typeof entry.toolbox === "string" && entry.toolbox.trim().length > 0) {
      return "toolbox";
    }
    if (typeof entry.class === "string" && entry.class.trim().length > 0) {
      return "coded";
    }
    return "agent";
  }

  /**
   * Matches a string tool reference against manifest-declared `actions.agentTools`.
   * @param {string} reference Tool name referenced by an agent.
   * @param {Set<string>} manifestActionTools Action names declared in manifest.
   * @returns {string|null} Normalized `website_<name>` identifier or null.
   */
  static matchManifestAction(reference, manifestActionTools) {
    if (manifestActionTools.has(reference)) {
      return `website_${reference}`;
    }
    for (const prefix of TopologyAnalyzer.ACTION_PREFIXES) {
      if (reference.startsWith(prefix)) {
        const bare = reference.slice(prefix.length);
        if (manifestActionTools.has(bare) || manifestActionTools.size === 0) {
          return `website_${bare}`;
        }
      }
    }
    return null;
  }

  /**
   * Extracts private context (`sly_data`) field names configured under `allow`.
   * @param {object} entry Agent definition.
   * @returns {string[]} Declared field names (including wildcard `*` if misused).
   */
  static extractPrivateContextFields(entry) {
    const fields = [];
    const allow = entry?.allow;
    if (!allow || typeof allow !== "object") {
      return fields;
    }
    for (const direction of ["to_downstream", "to_upstream", "from_downstream"]) {
      const rule = allow[direction]?.sly_data;
      if (Array.isArray(rule)) {
        for (const item of rule) {
          fields.push(String(item));
        }
      } else if (rule && typeof rule === "object") {
        for (const key of Object.keys(rule)) {
          fields.push(key);
        }
      }
    }
    return fields;
  }

  /**
   * Runs three-color DFS to detect cycles among agent delegation paths.
   * @param {Array<object>} nodes Graph nodes.
   * @param {Map<string, string[]>} adjacency Adjacency list.
   * @returns {string[][]} List of detected cycles.
   */
  static detectCycles(nodes, adjacency) {
    const state = new Map();
    const stack = [];
    const cycles = [];

    const visit = (id) => {
      state.set(id, 1);
      stack.push(id);
      for (const next of adjacency.get(id) || []) {
        const nextState = state.get(next) || 0;
        if (nextState === 1) {
          const idx = stack.indexOf(next);
          if (idx >= 0) {
            cycles.push([...stack.slice(idx), next]);
          }
        } else if (nextState === 0) {
          visit(next);
        }
      }
      stack.pop();
      state.set(id, 2);
    };

    for (const node of nodes) {
      if ((node.kind === "front_agent" || node.kind === "agent") && !state.has(node.id)) {
        visit(node.id);
      }
    }
    return cycles;
  }

  /**
   * Formats a remote URL into a compact label for graph nodes.
   * @param {string} url Full URL.
   * @returns {string} Shortened host + last path segment.
   */
  static shortenUrlLabel(url) {
    try {
      const parsed = new URL(url);
      const parts = parsed.pathname.split("/").filter(Boolean);
      const tail = parts.length > 0 ? `/${parts[parts.length - 1]}` : "";
      return `${parsed.hostname}${tail}`;
    } catch {
      return url.slice(0, 32);
    }
  }
}
