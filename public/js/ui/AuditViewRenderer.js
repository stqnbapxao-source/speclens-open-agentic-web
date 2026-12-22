/**
 * Renders the Conformance Audit checklist, Comparison Matrix, Trust Attestations Ledger,
 * Embeddable Verification Badge, and Raw Artifact viewer inside the left SpecLens workspace.
 */
export class AuditViewRenderer {
  /**
   * Renders the compact summary strip above the workspace tabs.
   * @param {HTMLElement} el Summary container.
   * @param {object|null} report Active ConformanceEngine report.
   */
  static renderSummary(el, report) {
    if (!report) {
      el.innerHTML = `<div class="summary-loading">Running initial self-conformance audit…</div>`;
      return;
    }

    const tone =
      report.counts.failed > 0 ? "tone-fail" : report.counts.review > 0 ? "tone-review" : "tone-pass";
    const corsCheck = report.checks.find((c) => c.code === "M2");
    const httpsCheck = report.checks.find((c) => c.code === "S2");
    const transportLabel = `${httpsCheck?.status === "pass" ? "HTTPS" : "HTTP/Draft"} · ${corsCheck?.status === "pass" ? "CORS Open" : "CORS Check"}`;

    el.innerHTML = `
      <div class="summary-score-block ${tone}">
        <span class="score-value">${report.score}</span>
        <span class="score-denom">/100</span>
      </div>
      <div class="summary-identity">
        <div class="summary-title-row">
          <h2 class="summary-brand">${AuditViewRenderer.esc(report.brand)}</h2>
          <span class="grade-badge ${tone}">${AuditViewRenderer.esc(report.grade)}</span>
        </div>
        <p class="summary-url">
          <a href="${AuditViewRenderer.esc(report.manifestUrl)}" target="_blank" rel="noopener noreferrer">${AuditViewRenderer.esc(report.siteUrl)}</a>
          <span>· ${AuditViewRenderer.esc(transportLabel)} · ${report.latencyMs} ms</span>
        </p>
      </div>
      <div class="summary-metrics" aria-label="Audit counters">
        <div class="metric-cell"><strong class="num-pass">${report.counts.passed}</strong><span>Passed</span></div>
        <div class="metric-cell"><strong class="num-review">${report.counts.review}</strong><span>Review</span></div>
        <div class="metric-cell"><strong class="num-fail">${report.counts.failed}</strong><span>Failed</span></div>
        <div class="metric-cell"><strong>${report.topology.agentCount}</strong><span>Agents</span></div>
        <div class="metric-cell"><strong>${report.topology.capabilityCount}</strong><span>Actions</span></div>
      </div>
    `;
  }

  /**
   * Renders the 21-check conformance audit list with filter controls and expandable fixes.
   * @param {HTMLElement} el Container element.
   * @param {object|null} report Active report.
   * @param {string} activeFilter Current status filter (`all`, `fail`, `review`, `pass`).
   * @param {(filter: string) => void} onFilterChange Filter change callback.
   */
  static renderChecks(el, report, activeFilter, onFilterChange) {
    if (!report) {
      el.innerHTML = `<div class="empty-panel"><p class="empty-title">Enter any Open Agentic Web site URL to inspect.</p></div>`;
      return;
    }

    const filtered = activeFilter === "all"
      ? report.checks
      : report.checks.filter((c) => c.status === activeFilter);

    const groups = [
      { key: "site", title: "Site Discovery & Transport" },
      { key: "manifest", title: "Manifest Contract (agent-manifest.json)" },
      { key: "links", title: "Peer Link Catalog (links.json)" },
      { key: "network", title: "Portable Agent Network (.network.json / .hocon)" },
      { key: "security", title: "Security & Public Secret Hygiene" },
    ];

    const filterButtons = [
      { id: "all", label: `All (${report.counts.total})` },
      { id: "fail", label: `Failed (${report.counts.failed})` },
      { id: "review", label: `Review (${report.counts.review})` },
      { id: "pass", label: `Passed (${report.counts.passed})` },
    ]
      .map(
        (btn) =>
          `<button type="button" class="filter-chip ${activeFilter === btn.id ? "is-active" : ""}" data-filter="${btn.id}">${btn.label}</button>`,
      )
      .join("");

    const groupHtml = groups
      .map((group) => {
        const items = filtered.filter((c) => c.area === group.key);
        if (items.length === 0) return "";
        const rows = items
          .map((check) => {
            const statusClass = `status-${check.status}`;
            const statusLabel = check.status === "pass" ? "PASS" : check.status === "review" ? "REVIEW" : "FAIL";
            const fixBlock = check.remediation
              ? `<div class="check-fix"><strong>Remediation:</strong> ${AuditViewRenderer.esc(check.remediation)}</div>`
              : "";
            return `
              <li class="check-row ${statusClass}">
                <div class="check-code-col">
                  <span class="rule-code">${AuditViewRenderer.esc(check.code)}</span>
                  <span class="rule-spec">${AuditViewRenderer.esc(check.spec)}</span>
                </div>
                <div class="check-body-col">
                  <div class="check-head">
                    <span class="check-title">${AuditViewRenderer.esc(check.title)}</span>
                    <span class="status-pill ${statusClass}">${statusLabel}</span>
                  </div>
                  <p class="check-detail">${AuditViewRenderer.esc(check.detail)}</p>
                  ${fixBlock}
                </div>
              </li>
            `;
          })
          .join("");

        return `
          <section class="check-group">
            <h3 class="group-heading">${group.title}</h3>
            <ul class="check-list">${rows}</ul>
          </section>
        `;
      })
      .join("");

    el.innerHTML = `
      <div class="checks-toolbar">
        <div class="filter-bar" role="group" aria-label="Filter checks">${filterButtons}</div>
        <span class="checks-meta">Aligned with Open Agentic Web MVP 0.3 Stage 1 criteria</span>
      </div>
      ${groupHtml || `<div class="empty-panel"><p class="empty-title">No checks match the selected filter.</p></div>`}
    `;

    el.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => onFilterChange(btn.getAttribute("data-filter") || "all"));
    });
  }

  /**
   * Renders the Compare & Attestations view (multi-site matrix + SHA-256 Trust Ledger + Badge Snippet).
   * @param {HTMLElement} el Container element.
   * @param {object} store StudioStore instance.
   * @param {{ onSelectSite: Function, onRequestPublish: Function, onRequestClear: Function, onCopyBadge: Function }} handlers UI handlers.
   */
  static renderCompareAndAttestations(el, store, handlers) {
    const matrix = store.getComparisonMatrix();
    const active = store.activeReport;
    const badgeSnippet = active
      ? `<a href="${AuditViewRenderer.esc(active.manifestUrl)}" rel="agent-manifest">SpecLens MVP 0.3 Verified · ${active.score}/100 (${AuditViewRenderer.esc(active.grade)})</a>`
      : "";

    const compareRows = matrix.rows
      .map(
        (row) => `
          <tr>
            <td>
              <button type="button" class="link-btn" data-select-site="${AuditViewRenderer.esc(row.siteUrl)}">${AuditViewRenderer.esc(row.brand)}</button>
              <div class="table-sub">${AuditViewRenderer.esc(row.siteUrl)}</div>
            </td>
            <td class="num-col"><strong>${row.score}</strong>/100</td>
            <td><span class="mini-pill status-${row.https}">${row.https.toUpperCase()}</span></td>
            <td><span class="mini-pill status-${row.manifestCors}">${row.manifestCors.toUpperCase()}</span></td>
            <td class="num-col">${row.agents}</td>
            <td class="num-col">${row.groundedCapabilities}</td>
            <td class="num-col">${row.peers}</td>
          </tr>
        `,
      )
      .join("");

    const attestationRows = store.attestations.length
      ? store.attestations
          .map(
            (att) => `
              <li class="attestation-item">
                <div class="att-head">
                  <strong>${AuditViewRenderer.esc(att.brand)}</strong>
                  <span class="att-score">${att.score}/100 · ${AuditViewRenderer.esc(att.grade)}</span>
                </div>
                <div class="att-meta">${AuditViewRenderer.esc(att.siteUrl)} · ${new Date(att.issuedAt).toLocaleString()}</div>
                ${att.reviewerNote ? `<p class="att-note">${AuditViewRenderer.esc(att.reviewerNote)}</p>` : ""}
                <div class="att-hash">SHA-256: <code>${AuditViewRenderer.esc(att.sha256)}</code></div>
              </li>
            `,
          )
          .join("")
      : `<li class="empty-inline">No trust attestations published yet. Mint a SHA-256 record for the current audit below or ask the SpecLens agent to publish one.</li>`;

    el.innerHTML = `
      <section class="compare-section">
        <div class="section-bar">
          <h3 class="group-heading">Audited Sites Comparison (${matrix.count})</h3>
        </div>
        <div class="table-scroll">
          <table class="compare-table">
            <thead>
              <tr>
                <th>Site</th>
                <th class="num-col">Score</th>
                <th>HTTPS</th>
                <th>CORS</th>
                <th class="num-col">Agents</th>
                <th class="num-col">Actions</th>
                <th class="num-col">Peers</th>
              </tr>
            </thead>
            <tbody>${compareRows || `<tr><td colspan="7">No sites audited yet.</td></tr>`}</tbody>
          </table>
        </div>
      </section>

      <section class="attestation-section">
        <div class="section-bar">
          <h3 class="group-heading">SHA-256 Verifiable Trust Ledger</h3>
          <div class="section-actions">
            <button type="button" class="btn-secondary" id="btn-publish-attestation">Publish Attestation</button>
            <button type="button" class="btn-danger-ghost" id="btn-clear-ledger">Clear Ledger</button>
          </div>
        </div>
        <ul class="attestation-list">${attestationRows}</ul>
      </section>

      ${
        active
          ? `
        <section class="badge-section">
          <div class="section-bar">
            <h3 class="group-heading">Embeddable Conformance Snippet</h3>
            <button type="button" class="btn-secondary" id="btn-copy-badge">Copy Snippet</button>
          </div>
          <pre class="code-snippet">${AuditViewRenderer.esc(badgeSnippet)}</pre>
        </section>
      `
          : ""
      }
    `;

    el.querySelectorAll("[data-select-site]").forEach((btn) => {
      btn.addEventListener("click", () => handlers.onSelectSite(btn.getAttribute("data-select-site")));
    });
    el.querySelector("#btn-publish-attestation")?.addEventListener("click", () => handlers.onRequestPublish());
    el.querySelector("#btn-clear-ledger")?.addEventListener("click", () => handlers.onRequestClear());
    el.querySelector("#btn-copy-badge")?.addEventListener("click", () => handlers.onCopyBadge(badgeSnippet));
  }

  /**
   * Renders the raw fetched artifacts (`agent-manifest.json`, `.network.json`, `links.json`).
   * @param {HTMLElement} el Container element.
   * @param {object|null} report Active report.
   */
  static renderRawArtifacts(el, report) {
    if (!report) {
      el.innerHTML = `<div class="empty-panel"><p class="empty-title">No raw artifacts loaded yet.</p></div>`;
      return;
    }

    const pretty = (raw) => {
      if (!raw) return "// Not published or unavailable";
      try {
        return JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        return raw;
      }
    };

    el.innerHTML = `
      <div class="artifacts-stack">
        <details class="artifact-block" open>
          <summary><span>agent-manifest.json</span><code>${AuditViewRenderer.esc(report.manifestUrl || "")}</code></summary>
          <pre class="code-artifact">${AuditViewRenderer.esc(pretty(report.rawArtifacts?.manifest))}</pre>
        </details>
        <details class="artifact-block" open>
          <summary><span>Resolved network definition</span><code>${AuditViewRenderer.esc(report.networkUrl || "n/a")}</code></summary>
          <pre class="code-artifact">${AuditViewRenderer.esc(pretty(report.rawArtifacts?.network))}</pre>
        </details>
        <details class="artifact-block">
          <summary><span>links.json (optional)</span><code>${AuditViewRenderer.esc(report.rawArtifacts?.links ? "Published" : "Not published")}</code></summary>
          <pre class="code-artifact">${AuditViewRenderer.esc(pretty(report.rawArtifacts?.links))}</pre>
        </details>
      </div>
    `;
  }

  static esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
