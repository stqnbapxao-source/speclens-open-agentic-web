/**
 * Renders an interactive, layered SVG multi-agent topology graph from a TopologyAnalyzer output.
 * Displays front agent, specialist sub-agents, grounded site actions, MCP servers, external peers,
 * orphan/missing diagnostics, and clickable node inspection details.
 */
export class TopologyRenderer {
  static KIND_META = {
    front_agent: { label: "Front Agent", fill: "#0b6e69", stroke: "#084c49", text: "#ffffff", badge: "ENTRY" },
    agent: { label: "Sub-Agent", fill: "#16181d", stroke: "#16181d", text: "#ffffff", badge: "AGENT" },
    toolbox: { label: "Grounded Action", fill: "#f4fbfa", stroke: "#0b6e69", text: "#0c4a46", badge: "ACTION" },
    action: { label: "Grounded Action", fill: "#f4fbfa", stroke: "#0b6e69", text: "#0c4a46", badge: "ACTION" },
    coded: { label: "Coded Tool", fill: "#fef8ec", stroke: "#b45309", text: "#78350f", badge: "CODED" },
    mcp: { label: "MCP Server", fill: "#eef2ff", stroke: "#3730a3", text: "#312e81", badge: "MCP" },
    peer: { label: "Peer Network", fill: "#eef2ff", stroke: "#3730a3", text: "#312e81", badge: "PEER" },
    missing: { label: "Missing Tool", fill: "#fef2f2", stroke: "#b91c1c", text: "#991b1b", badge: "MISSING" },
  };

  /**
   * Renders the SVG topology diagram and selected node detail drawer into a container element.
   * @param {HTMLElement} container Target DOM element.
   * @param {object} topology TopologyAnalyzer output.
   * @param {string|null} selectedNodeId Currently selected node ID.
   * @param {(nodeId: string) => void} onSelectNode Callback when a node is clicked.
   */
  static render(container, topology, selectedNodeId, onSelectNode) {
    if (!topology || !Array.isArray(topology.nodes) || topology.nodes.length === 0) {
      container.innerHTML = `
        <div class="empty-panel">
          <p class="empty-title">No agent network graph available</p>
          <p class="empty-copy">Audit a valid Open Agentic Web site or paste a resolved <code>.network.json</code> file to visualize its agents, grounded capabilities, and peer links.</p>
        </div>
      `;
      return;
    }

    const { positions, width, height } = TopologyRenderer.computeLayout(topology);
    const activeId = selectedNodeId && topology.nodes.some((n) => n.id === selectedNodeId)
      ? selectedNodeId
      : topology.frontMan || topology.nodes[0].id;

    const svgEdges = topology.edges
      .map((edge) => {
        const src = positions.get(edge.from);
        const dst = positions.get(edge.to);
        if (!src || !dst) return "";
        const x1 = src.x + src.w / 2;
        const y1 = src.y + src.h;
        const x2 = dst.x + dst.w / 2;
        const y2 = dst.y;
        const midY = y1 + (y2 - y1) * 0.52;
        const pathD = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
        const isPeer = edge.kind === "peer" || edge.kind === "mcp";
        const isMissing = edge.kind === "missing";
        const stroke = isMissing ? "#b91c1c" : isPeer ? "#3730a3" : edge.kind === "delegation" ? "#16181d" : "#0b6e69";
        const dash = isPeer ? 'stroke-dasharray="5 4"' : isMissing ? 'stroke-dasharray="3 3"' : "";
        const marker = isMissing ? "url(#arrow-missing)" : isPeer ? "url(#arrow-peer)" : "url(#arrow-std)";
        return `<path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="1.6" ${dash} marker-end="${marker}" opacity="0.72" />`;
      })
      .join("");

    const svgNodes = topology.nodes
      .map((node) => {
        const pos = positions.get(node.id);
        if (!pos) return "";
        const meta = TopologyRenderer.KIND_META[node.kind] || TopologyRenderer.KIND_META.agent;
        const isSelected = node.id === activeId;
        const isOrphan = (node.kind === "agent" || node.kind === "front_agent") && !node.reachable;
        const label = node.label.length > 24 ? `${node.label.slice(0, 22)}…` : node.label;
        const subText = isOrphan ? "UNREACHABLE ORPHAN" : meta.badge;
        const strokeWidth = isSelected ? 2.5 : 1.3;
        const ring = isSelected
          ? `<rect x="${pos.x - 4}" y="${pos.y - 4}" width="${pos.w + 8}" height="${pos.h + 8}" rx="12" fill="none" stroke="#0b6e69" stroke-width="2" opacity="0.4" />`
          : "";

        return `
          <g class="topo-node" data-node-id="${TopologyRenderer.escapeAttr(node.id)}" tabindex="0" role="button" aria-label="${TopologyRenderer.escapeAttr(`${meta.label}: ${node.label}`)}">
            ${ring}
            <rect x="${pos.x}" y="${pos.y}" width="${pos.w}" height="${pos.h}" rx="8"
              fill="${meta.fill}" stroke="${isOrphan ? "#b91c1c" : meta.stroke}" stroke-width="${strokeWidth}" />
            <text x="${pos.x + 12}" y="${pos.y + 19}" fill="${meta.text}" font-size="10" font-weight="600" letter-spacing="0.06em" opacity="0.78" font-family="JetBrains Mono, monospace">${TopologyRenderer.escapeXml(subText)}</text>
            <text x="${pos.x + 12}" y="${pos.y + 39}" fill="${meta.text}" font-size="13" font-weight="600" font-family="Plus Jakarta Sans, system-ui, sans-serif">${TopologyRenderer.escapeXml(label)}</text>
          </g>
        `;
      })
      .join("");

    const selectedNode = topology.nodes.find((n) => n.id === activeId) || topology.nodes[0];
    const outgoing = topology.edges.filter((e) => e.from === selectedNode.id);
    const incoming = topology.edges.filter((e) => e.to === selectedNode.id);

    const diagnosticsHtml = [];
    if (topology.orphanAgents.length > 0) {
      diagnosticsHtml.push(`<span class="diag-pill diag-warn">${topology.orphanAgents.length} orphan agent(s)</span>`);
    }
    if (topology.cycles.length > 0) {
      diagnosticsHtml.push(`<span class="diag-pill diag-warn">${topology.cycles.length} delegation cycle(s)</span>`);
    }
    if (topology.missingReferences.length > 0) {
      diagnosticsHtml.push(`<span class="diag-pill diag-fail">${topology.missingReferences.length} unresolved tool(s)</span>`);
    }
    if (diagnosticsHtml.length === 0) {
      diagnosticsHtml.push(`<span class="diag-pill diag-pass">All agents reachable · 0 orphans · 0 cycles</span>`);
    }

    container.innerHTML = `
      <div class="topo-toolbar">
        <div class="topo-legend" aria-label="Graph legend">
          <span class="legend-item"><i class="dot dot-front"></i>Front Agent</span>
          <span class="legend-item"><i class="dot dot-agent"></i>Sub-Agent</span>
          <span class="legend-item"><i class="dot dot-action"></i>Grounded Action</span>
          <span class="legend-item"><i class="dot dot-peer"></i>Peer / MCP</span>
        </div>
        <div class="topo-diags">${diagnosticsHtml.join("")}</div>
      </div>

      <div class="topo-canvas-wrap">
        <svg class="topo-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Multi-agent network topology graph">
          <defs>
            <marker id="arrow-std" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#475569" />
            </marker>
            <marker id="arrow-peer" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#3730a3" />
            </marker>
            <marker id="arrow-missing" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#b91c1c" />
            </marker>
          </defs>
          ${svgEdges}
          ${svgNodes}
        </svg>
      </div>

      <section class="node-inspector" aria-label="Selected node details">
        <div class="node-inspector-head">
          <div>
            <h3 class="node-title">${TopologyRenderer.escapeXml(selectedNode.label)}</h3>
            <p class="node-subtitle">${TopologyRenderer.escapeXml((TopologyRenderer.KIND_META[selectedNode.kind]?.label || selectedNode.kind))} · ${selectedNode.reachable ? `Reachable (depth ${selectedNode.depth})` : "Not reached from front_man"}</p>
          </div>
          <div class="node-edge-counts">
            <span>${incoming.length} inbound</span>
            <span>${outgoing.length} outbound</span>
          </div>
        </div>
        ${selectedNode.description ? `<p class="node-desc">${TopologyRenderer.escapeXml(selectedNode.description)}</p>` : ""}
        ${selectedNode.fullUrl ? `<p class="node-url"><code>${TopologyRenderer.escapeXml(selectedNode.fullUrl)}</code></p>` : ""}
        ${
          selectedNode.privateContextFields.length > 0
            ? `<div class="node-meta-row"><strong>Private context allowlist:</strong> ${selectedNode.privateContextFields.map((f) => `<code>${TopologyRenderer.escapeXml(f)}</code>`).join(" ")}</div>`
            : ""
        }
        ${
          selectedNode.instructions
            ? `<details class="node-instructions" open><summary>Agent instructions</summary><pre>${TopologyRenderer.escapeXml(selectedNode.instructions)}</pre></details>`
            : ""
        }
      </section>
    `;

    container.querySelectorAll(".topo-node").forEach((el) => {
      const nodeId = el.getAttribute("data-node-id");
      const trigger = () => {
        if (nodeId) onSelectNode(nodeId);
      };
      el.addEventListener("click", trigger);
      el.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          trigger();
        }
      });
    });
  }

  /**
   * Computes deterministic layered rows (Row 0: Front Agent, Row 1: Sub-Agents, Row 2: Grounded Capabilities & Peers).
   * @param {object} topology TopologyAnalyzer output.
   * @returns {{ positions: Map<string, {x:number,y:number,w:number,h:number}>, width: number, height: number }} Layout coordinates.
   */
  static computeLayout(topology) {
    const row0 = [];
    const row1 = [];
    const row2 = [];

    for (const node of topology.nodes) {
      if (node.kind === "front_agent") {
        row0.push(node);
      } else if (node.kind === "agent") {
        row1.push(node);
      } else {
        row2.push(node);
      }
    }

    const rows = [row0, row1, row2].filter((r) => r.length > 0);
    const nodeW = 192;
    const nodeH = 54;
    const gapX = 20;
    const gapY = 66;
    const padX = 28;
    const padY = 24;

    const maxPerRow = 4;
    const expandedRows = [];
    for (const row of rows) {
      for (let i = 0; i < row.length; i += maxPerRow) {
        expandedRows.push(row.slice(i, i + maxPerRow));
      }
    }

    const widestCount = Math.max(...expandedRows.map((r) => r.length), 1);
    const width = Math.max(660, padX * 2 + widestCount * nodeW + (widestCount - 1) * gapX);
    const height = padY * 2 + expandedRows.length * nodeH + Math.max(expandedRows.length - 1, 0) * gapY;
    const positions = new Map();

    expandedRows.forEach((row, rowIndex) => {
      const rowWidth = row.length * nodeW + (row.length - 1) * gapX;
      const startX = (width - rowWidth) / 2;
      const y = padY + rowIndex * (nodeH + gapY);
      row.forEach((node, colIndex) => {
        positions.set(node.id, {
          x: Math.round(startX + colIndex * (nodeW + gapX)),
          y: Math.round(y),
          w: nodeW,
          h: nodeH,
        });
      });
    });

    return { positions, width, height };
  }

  static escapeXml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  static escapeAttr(value) {
    return TopologyRenderer.escapeXml(value).replace(/'/g, "&#39;");
  }
}
