export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>agy-local-subagents — Dashboard</title>
  <style>
    :root {
      --bg: #0b0f17;
      --panel: #121826;
      --panel-2: #182032;
      --border: #253047;
      --text: #e6edf7;
      --muted: #8b9bb4;
      --accent: #38bdf8;
      --green: #10b981;
      --red: #ef4444;
      --amber: #f59e0b;
      --purple: #a78bfa;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 14px;
      line-height: 1.5;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 24px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      position: sticky;
      top: 0;
      z-index: 10;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 16px;
      letter-spacing: -0.01em;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 8px var(--green);
    }
    .dot.offline { background: var(--red); box-shadow: 0 0 8px var(--red); }
    .header-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-family: var(--mono);
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .pill.green { color: #34d399; border-color: rgba(16,185,129,0.4); background: rgba(16,185,129,0.1); }
    .pill.red { color: #f87171; border-color: rgba(239,68,68,0.4); background: rgba(239,68,68,0.1); }
    .pill.amber { color: #fbbf24; border-color: rgba(245,158,11,0.4); background: rgba(245,158,11,0.1); }
    .pill.blue { color: #38bdf8; border-color: rgba(56,189,248,0.4); background: rgba(56,189,248,0.1); }
    nav {
      display: flex;
      gap: 4px;
      padding: 0 24px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
    }
    .tab {
      background: none;
      border: none;
      color: var(--muted);
      padding: 12px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border-bottom: 2px solid transparent;
    }
    .tab:hover { color: var(--text); }
    .tab.active { color: var(--accent); border-bottom-color: var(--accent); }
    main {
      max-width: 1360px;
      margin: 0 auto;
      padding: 20px 24px 48px;
    }
    .section { display: none; }
    .section.active { display: block; }
    .grid-2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
      gap: 16px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
      margin-bottom: 16px;
    }
    .card h2 {
      margin: 0 0 12px;
      font-size: 14px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    button {
      background: var(--panel-2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
    button.primary {
      background: #0284c7;
      border-color: #0ea5e9;
      color: #fff;
    }
    button.primary:hover { background: #0369a1; }
    button.danger {
      background: rgba(239,68,68,0.15);
      border-color: rgba(239,68,68,0.5);
      color: #f87171;
    }
    button.danger:hover { background: rgba(239,68,68,0.28); }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      text-align: left;
      padding: 9px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    th {
      color: var(--muted);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    tr:hover td { background: rgba(255,255,255,0.02); }
    .mono { font-family: var(--mono); font-size: 12px; }
    .muted { color: var(--muted); }
    .progress-bar {
      width: 100px;
      height: 6px;
      background: var(--panel-2);
      border-radius: 999px;
      overflow: hidden;
      display: inline-block;
      vertical-align: middle;
      margin-right: 6px;
    }
    .progress-fill {
      height: 100%;
      background: var(--accent);
      transition: width 0.3s ease;
    }
    .form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }
    label {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 12px;
      color: var(--muted);
      font-weight: 600;
    }
    input, select, textarea {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
      font-family: var(--mono);
      font-size: 12px;
    }
    textarea { font-family: var(--sans); resize: vertical; min-height: 70px; }
    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
    }
    pre {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      overflow: auto;
      font-family: var(--mono);
      font-size: 12px;
      max-height: 520px;
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .split {
      display: grid;
      grid-template-columns: 340px 1fr;
      gap: 16px;
    }
    @media (max-width: 900px) { .split { grid-template-columns: 1fr; } }
    .session-item {
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-bottom: 8px;
      cursor: pointer;
      background: var(--panel-2);
    }
    .session-item:hover, .session-item.selected {
      border-color: var(--accent);
    }
    .msg {
      padding: 10px 12px;
      border-radius: 8px;
      margin-bottom: 10px;
      border: 1px solid var(--border);
      background: var(--bg);
    }
    .msg-role {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      margin-bottom: 4px;
      font-family: var(--mono);
    }
    .msg-role.system { color: var(--purple); }
    .msg-role.user { color: var(--accent); }
    .msg-role.assistant { color: var(--green); }
    .msg-role.tool { color: var(--amber); }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }
    .kpi {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .kpi-value {
      font-size: 24px;
      font-weight: 700;
      font-family: var(--mono);
      color: var(--text);
    }
    .kpi-sub {
      font-size: 11px;
      color: var(--muted);
      font-family: var(--mono);
      margin-top: 4px;
    }
    .chart-wrap {
      width: 100%;
      overflow-x: auto;
    }
    .legend {
      display: flex;
      gap: 16px;
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
    .toast {
      position: fixed;
      bottom: 20px;
      right: 20px;
      background: var(--panel-2);
      border: 1px solid var(--accent);
      color: var(--text);
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 13px;
      display: none;
      z-index: 99;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span id="statusDot" class="dot"></span>
      <span>agy-local-subagents</span>
      <span id="versionPill" class="pill">v0.3.0</span>
    </div>
    <div class="header-meta">
      <span id="activeCountPill" class="pill blue">0 active</span>
      <span id="defaultModelPill" class="pill">loading...</span>
      <button id="refreshBtn" onclick="refreshAll()">Refresh</button>
    </div>
  </header>

  <nav>
    <button class="tab active" data-tab="tasks">Live Tasks</button>
    <button class="tab" data-tab="metrics">Usage &amp; Cache</button>
    <button class="tab" data-tab="models">Models &amp; Agents</button>
    <button class="tab" data-tab="sessions">Sessions</button>
    <button class="tab" data-tab="config">Config</button>
  </nav>

  <main>
    <!-- LIVE TASKS TAB -->
    <section id="tab-tasks" class="section active">
      <div class="card">
        <h2>
          <span>Active Subagents (live, 2s poll)</span>
          <span class="muted mono" id="lastPollTime"></span>
        </h2>
        <div id="slotsStrip" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;"></div>
        <div id="activeTasksContainer" class="muted">No active subagents running.</div>
      </div>

      <div class="card">
        <h2>Quick Delegate Test</h2>
        <div class="form-grid" style="margin-bottom: 10px;">
          <label>Agent
            <select id="runAgent"></select>
          </label>
          <label>Model Override (optional)
            <input id="runModel" placeholder="e.g. heteroclifford-o1/heteroclifford-27b-o1-fast" />
          </label>
          <label>Working Directory
            <input id="runDir" value="/home/jdella/.config/agy-local-subagents/scratch-test" />
          </label>
          <label>Max Steps
            <input id="runMaxSteps" type="number" value="8" min="1" max="50" />
          </label>
        </div>
        <label style="margin-bottom: 10px;">Prompt
          <textarea id="runPrompt" placeholder="Enter a subtask to delegate to the local subagent..."></textarea>
        </label>
        <button class="primary" onclick="launchQuickRun()">Launch Subagent</button>
      </div>

      <div class="card">
        <h2>Recent Tasks</h2>
        <div id="recentTasksContainer" class="muted">No recent tasks yet.</div>
      </div>
    </section>

    <!-- USAGE & CACHE METRICS TAB -->
    <section id="tab-metrics" class="section">
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">Total Tokens</div>
          <div class="kpi-value" id="kpiTotalTokens">0</div>
          <div class="kpi-sub" id="kpiSessionsCount">0 sessions · 0 tool calls</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Prompt / Completion</div>
          <div class="kpi-value" id="kpiPromptComp">0 / 0</div>
          <div class="kpi-sub">input vs generated tokens</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Cached Prompt Tokens</div>
          <div class="kpi-value" id="kpiCachedTokens" style="color:var(--green);">0</div>
          <div class="kpi-sub">KV prefix cache hits</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">KV Cache Hit Ratio</div>
          <div class="kpi-value" id="kpiCacheRatio" style="color:var(--accent);">0.0%</div>
          <div class="kpi-sub">cached / total prompt tokens</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">MCP Result Cache</div>
          <div class="kpi-value" id="kpiResultCacheHits" style="color:var(--green);">0 hits</div>
          <div class="kpi-sub" id="kpiResultCacheSub">0 tok saved · 0 entries</div>
        </div>
      </div>

      <div class="card">
        <h2>
          <span>Historical Token Usage &amp; Cache Hit Ratio (Recent Sessions)</span>
          <span>
            <button onclick="clearResultCache()" style="margin-right:6px;">Clear Result Cache</button>
            <button onclick="loadMetrics()">Refresh</button>
          </span>
        </h2>
        <div class="legend">
          <span><i class="swatch" style="background:#10b981;"></i>Cached Prompt</span>
          <span><i class="swatch" style="background:#38bdf8;"></i>Uncached Prompt</span>
          <span><i class="swatch" style="background:#a78bfa;"></i>Completion</span>
          <span><i class="swatch" style="background:#f59e0b;border-radius:50%;"></i>Cache Hit %</span>
        </div>
        <div id="metricsChart" class="chart-wrap muted">Loading historical metrics...</div>
      </div>

      <div class="card">
        <h2>Usage &amp; Cache Hit Ratio by Model</h2>
        <div id="metricsByModel" class="muted">Loading...</div>
      </div>
    </section>

    <!-- MODELS & AGENTS TAB -->
    <section id="tab-models" class="section">
      <div class="card">
        <h2>
          <span>Local Model Providers</span>
          <button onclick="loadModels()">Probe Providers</button>
        </h2>
        <div id="providersContainer" class="grid-2 muted">Click "Probe Providers" or wait for initial scan...</div>
      </div>
      <div class="card">
        <h2>Discovered Agents</h2>
        <div id="agentsContainer" class="muted">Loading agents...</div>
      </div>
    </section>

    <!-- SESSIONS TAB -->
    <section id="tab-sessions" class="section">
      <div class="split">
        <div class="card">
          <h2>
            <span>Saved Sessions</span>
            <button onclick="loadSessions()">Reload</button>
          </h2>
          <div id="sessionsList" class="muted">Loading sessions...</div>
        </div>
        <div class="card">
          <h2 id="sessionDetailTitle">Session Inspector</h2>
          <div id="sessionDetail" class="muted">Select a session on the left to inspect its messages and tool calls.</div>
        </div>
      </div>
    </section>

    <!-- CONFIG TAB -->
    <section id="tab-config" class="section">
      <div class="card">
        <h2>
          <span>Global Runtime Limits &amp; Compaction</span>
          <button class="primary" onclick="saveConfigForm()">Save to ~/.config/agy-local-subagents/config.json</button>
        </h2>
        <div class="form-grid">
          <label>Default Model
            <input id="cfgDefaultModel" />
          </label>
          <label>Max Temperature (ceiling)
            <input id="cfgMaxTemp" type="number" step="0.05" min="0" max="2" placeholder="unset" />
          </label>
          <label>Default Temperature
            <input id="cfgDefaultTemp" type="number" step="0.05" min="0" max="2" placeholder="from model" />
          </label>
          <label>Default Top-P
            <input id="cfgDefaultTopP" type="number" step="0.05" min="0" max="1" placeholder="from model" />
          </label>
          <label>Default Context Limit (tokens)
            <input id="cfgContextLimit" type="number" step="1024" min="4096" placeholder="from model" />
          </label>
          <label>Default Max Output Tokens
            <input id="cfgMaxOutput" type="number" step="512" min="64" placeholder="from model" />
          </label>
          <label>Default Max Steps
            <input id="cfgMaxSteps" type="number" min="1" max="100" />
          </label>
          <label>Default Reasoning Effort
            <select id="cfgReasoning">
              <option value="">(model default)</option>
              <option value="minimal">minimal</option>
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
              <option value="xhigh">xhigh</option>
            </select>
          </label>
          <label>Auto-Compaction
            <select id="cfgCompactionAuto">
              <option value="true">enabled</option>
              <option value="false">disabled</option>
            </select>
          </label>
          <label>Compaction Keep Tokens
            <input id="cfgCompactionKeep" type="number" step="1024" min="1024" />
          </label>
          <label>Compaction Buffer Tokens
            <input id="cfgCompactionBuffer" type="number" step="1024" min="1024" />
          </label>
          <label>Default Max Sessions / Model
            <input id="cfgDefaultPerModel" type="number" min="0" placeholder="unlimited" />
          </label>
          <label>Concurrency Queue Policy
            <select id="cfgQueuePolicy">
              <option value="queue">queue (FIFO wait)</option>
              <option value="reject">reject (fail fast)</option>
            </select>
          </label>
        </div>
        <label style="margin-top:12px;">Per-Model Max Concurrent Sessions (JSON map of model or wildcard -> max sessions)
          <textarea id="cfgPerModelJson" style="font-family:var(--mono);min-height:90px;"></textarea>
        </label>
      </div>

      <div class="card">
        <h2>Effective Merged Config (OpenCode + Global, keys redacted)</h2>
        <pre id="rawConfigPre">Loading...</pre>
      </div>
    </section>
  </main>

  <div id="toast" class="toast"></div>

  <script>
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    const fmtMs = (ms) => ms >= 1000 ? (ms / 1000).toFixed(1) + "s" : ms + "ms";

    function toast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.style.display = "block";
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => { el.style.display = "none"; }, 3000);
    }

    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".section").forEach((s) => s.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
        if (btn.dataset.tab === "metrics") loadMetrics();
        if (btn.dataset.tab === "models") { loadAgents(); loadModels(); }
        if (btn.dataset.tab === "sessions") loadSessions();
        if (btn.dataset.tab === "config") loadConfig();
      });
    });

    async function loadHealth() {
      try {
        const r = await fetch("/health");
        const d = await r.json();
        document.getElementById("statusDot").className = "dot";
        document.getElementById("versionPill").textContent = "v" + d.version;
        document.getElementById("activeCountPill").textContent = d.activeTasksCount + " active";
        document.getElementById("defaultModelPill").textContent = d.defaultModel || "";
      } catch {
        document.getElementById("statusDot").className = "dot offline";
      }
    }

    function renderTasksTable(tasks, isActive) {
      if (!tasks.length) return '<div class="muted">' + (isActive ? "No active subagents running." : "No recent tasks yet.") + '</div>';
      const rows = tasks.map((t) => {
        const pct = Math.min(100, Math.round((t.currentStep / Math.max(1, t.maxSteps)) * 100));
        const statusBadge = t.status === "running"
          ? '<span class="pill blue">running</span>'
          : t.status === "queued"
            ? '<span class="pill amber">queued</span>'
            : t.status === "completed"
              ? '<span class="pill green">completed</span>'
              : t.status === "cancelled"
                ? '<span class="pill amber">cancelled</span>'
                : '<span class="pill red">failed</span>';
        const doom = t.doomLoopDetected ? ' <span class="pill red">doom-loop</span>' : "";
        const actionBtn = isActive
          ? '<button class="danger" onclick="cancelTaskById(\\'' + esc(t.sessionId) + '\\')">Cancel</button>'
          : '<button onclick="openSession(\\'' + esc(t.sessionId) + '\\')">Inspect</button>';
        return '<tr>' +
          '<td class="mono">' + esc(t.sessionId) + '</td>' +
          '<td><strong>' + esc(t.agentName) + '</strong><br><span class="muted mono">' + esc(t.provider + "/" + t.model) + '</span></td>' +
          '<td>' + statusBadge + doom + '</td>' +
          '<td><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div><span class="mono">' + t.currentStep + '/' + t.maxSteps + '</span></td>' +
          '<td class="mono">' + esc(t.lastAction) + '</td>' +
          '<td class="mono">' + t.toolCallCount + ' tools / ' + (t.usage?.totalTokens || 0) + ' tok</td>' +
          '<td class="mono">' + fmtMs(t.elapsedMs) + '</td>' +
          '<td>' + actionBtn + '</td>' +
        '</tr>';
      }).join("");
      return '<table><thead><tr><th>Session</th><th>Agent / Model</th><th>Status</th><th>Step</th><th>Last Action</th><th>Usage</th><th>Elapsed</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>';
    }

    async function loadTasks() {
      try {
        const r = await fetch("/tasks");
        const d = await r.json();
        const slots = d.slots || [];
        document.getElementById("slotsStrip").innerHTML = slots.map((s) =>
          '<span class="pill ' + (s.active >= s.limit ? "amber" : "blue") + '">' +
            esc(s.key) + ": " + s.active + "/" + s.limit + (s.queued ? " (+" + s.queued + " queued)" : "") +
          '</span>'
        ).join("");
        document.getElementById("activeTasksContainer").innerHTML = renderTasksTable(d.active || [], true);
        document.getElementById("recentTasksContainer").innerHTML = renderTasksTable(d.recent || [], false);
        document.getElementById("activeCountPill").textContent = (d.active?.length || 0) + " active";
        document.getElementById("lastPollTime").textContent = new Date().toLocaleTimeString();
      } catch {}
    }

    async function cancelTaskById(sessionId) {
      const r = await fetch("/tasks/" + encodeURIComponent(sessionId) + "/cancel", { method: "POST" });
      const d = await r.json();
      toast(d.message || "Cancellation sent");
      loadTasks();
    }

    const fmtNum = (n) => Number(n || 0).toLocaleString();
    const fmtPct = (r) => (Number(r || 0) * 100).toFixed(1) + "%";

    async function loadMetrics() {
      const r = await fetch("/api/metrics?limit=40");
      const d = await r.json();
      const t = d.totals || {};
      document.getElementById("kpiTotalTokens").textContent = fmtNum(t.totalTokens);
      document.getElementById("kpiSessionsCount").textContent = fmtNum(t.sessions) + " sessions · " + fmtNum(t.toolCalls) + " tool calls";
      document.getElementById("kpiPromptComp").textContent = fmtNum(t.promptTokens) + " / " + fmtNum(t.completionTokens);
      document.getElementById("kpiCachedTokens").textContent = fmtNum(t.cachedTokens);
      document.getElementById("kpiCacheRatio").textContent = fmtPct(t.cacheHitRatio);
      const rc = d.resultCache || {};
      document.getElementById("kpiResultCacheHits").textContent = fmtNum(rc.hits) + " hits (" + fmtPct(rc.hitRatio) + ")";
      document.getElementById("kpiResultCacheSub").textContent = fmtNum(rc.tokensSaved) + " tok saved · " + fmtNum(rc.entries) + " entries";

      // Render inline SVG stacked bar chart + cache hit % polyline
      const hist = d.history || [];
      if (!hist.length) {
        document.getElementById("metricsChart").innerHTML = '<div class="muted">No historical session usage yet. Run a local subagent to populate charts.</div>';
      } else {
        const W = Math.max(640, hist.length * 36 + 80);
        const H = 220;
        const padL = 56, padR = 46, padT = 16, padB = 34;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;
        const maxTok = Math.max(100, ...hist.map((h) => h.totalTokens || 0));
        const stepX = plotW / hist.length;
        const barW = Math.max(10, Math.min(24, stepX - 8));

        let bars = "";
        const linePts = [];
        hist.forEach((h, i) => {
          const x = padL + i * stepX + (stepX - barW) / 2;
          const cached = Math.min(h.cachedTokens || 0, h.promptTokens || 0);
          const uncached = Math.max(0, (h.promptTokens || 0) - cached);
          const comp = h.completionTokens || 0;

          const hCached = (cached / maxTok) * plotH;
          const hUncached = (uncached / maxTok) * plotH;
          const hComp = (comp / maxTok) * plotH;

          let y = padT + plotH;
          const tip = esc(h.sessionId + " (" + h.model + ")\\nTotal: " + fmtNum(h.totalTokens) + " tok | Cached: " + fmtNum(cached) + " (" + fmtPct(h.cacheHitRatio) + ")");
          if (hCached > 0) {
            y -= hCached;
            bars += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hCached.toFixed(1) + '" fill="#10b981"><title>' + tip + '</title></rect>';
          }
          if (hUncached > 0) {
            y -= hUncached;
            bars += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hUncached.toFixed(1) + '" fill="#38bdf8"><title>' + tip + '</title></rect>';
          }
          if (hComp > 0) {
            y -= hComp;
            bars += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hComp.toFixed(1) + '" fill="#a78bfa"><title>' + tip + '</title></rect>';
          }

          const cx = x + barW / 2;
          const cy = padT + plotH - (h.cacheHitRatio || 0) * plotH;
          linePts.push(cx.toFixed(1) + "," + cy.toFixed(1));
          bars += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="3.5" fill="#f59e0b"><title>' + tip + '</title></circle>';

          const label = h.sessionId.slice(-6);
          bars += '<text x="' + cx.toFixed(1) + '" y="' + (H - 10) + '" fill="#8b9bb4" font-size="9" font-family="monospace" text-anchor="middle">' + esc(label) + '</text>';
        });

        const grid = [0, 0.5, 1].map((frac) => {
          const gy = padT + plotH - frac * plotH;
          const tokLbl = Math.round(frac * maxTok).toLocaleString();
          const pctLbl = Math.round(frac * 100) + "%";
          return '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" stroke="#253047" stroke-dasharray="3 3" />' +
            '<text x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" fill="#8b9bb4" font-size="10" font-family="monospace" text-anchor="end">' + tokLbl + '</text>' +
            '<text x="' + (W - padR + 6) + '" y="' + (gy + 3).toFixed(1) + '" fill="#f59e0b" font-size="10" font-family="monospace" text-anchor="start">' + pctLbl + '</text>';
        }).join("");

        const poly = linePts.length > 1
          ? '<polyline fill="none" stroke="#f59e0b" stroke-width="2" points="' + linePts.join(" ") + '" />'
          : "";

        document.getElementById("metricsChart").innerHTML =
          '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + grid + bars + poly + '</svg>';
      }

      // Per-model breakdown table
      const models = d.byModel || [];
      if (!models.length) {
        document.getElementById("metricsByModel").innerHTML = '<div class="muted">No model usage recorded yet.</div>';
      } else {
        const rows = models.map((m) => {
          const pct = Math.round((m.cacheHitRatio || 0) * 100);
          return '<tr>' +
            '<td class="mono"><strong>' + esc(m.model) + '</strong></td>' +
            '<td class="mono">' + m.sessions + '</td>' +
            '<td class="mono">' + fmtNum(m.promptTokens) + '</td>' +
            '<td class="mono">' + fmtNum(m.completionTokens) + '</td>' +
            '<td class="mono">' + fmtNum(m.totalTokens) + '</td>' +
            '<td class="mono" style="color:var(--green);">' + fmtNum(m.cachedTokens) + '</td>' +
            '<td><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%;background:#10b981;"></div></div><span class="mono">' + fmtPct(m.cacheHitRatio) + '</span></td>' +
          '</tr>';
        }).join("");
        document.getElementById("metricsByModel").innerHTML =
          '<table><thead><tr><th>Model</th><th>Sessions</th><th>Prompt</th><th>Completion</th><th>Total</th><th>Cached</th><th>Cache Hit %</th></tr></thead><tbody>' + rows + '</tbody></table>';
      }
    }

    async function clearResultCache() {
      const r = await fetch("/api/cache/clear", { method: "POST" });
      if (r.ok) {
        const d = await r.json();
        toast("Cleared " + (d.clearedEntries || 0) + " cached results");
        loadMetrics();
      }
    }

    async function loadAgents() {
      const r = await fetch("/api/agents");
      const d = await r.json();
      const select = document.getElementById("runAgent");
      const currentVal = select.value;
      select.innerHTML = d.agents.map((a) => '<option value="' + esc(a.name) + '">' + esc(a.name) + ' (' + esc(a.model) + ')</option>').join("");
      if (currentVal && d.agents.some((a) => a.name === currentVal)) select.value = currentVal;
      else if (d.agents.some((a) => a.name === "heteroclifford")) select.value = "heteroclifford";

      const rows = d.agents.map((a) =>
        '<tr>' +
          '<td class="mono"><strong>' + esc(a.name) + '</strong><br><span class="pill">' + esc(a.source) + '</span></td>' +
          '<td class="mono">' + esc(a.model) + '</td>' +
          '<td class="mono">' + a.maxSteps + '</td>' +
          '<td class="mono">' + a.tools.map((t) => '<span class="pill">' + esc(t) + '</span>').join(" ") + '</td>' +
          '<td class="muted">' + esc(a.description) + '</td>' +
        '</tr>'
      ).join("");
      document.getElementById("agentsContainer").innerHTML = '<table><thead><tr><th>Agent</th><th>Model</th><th>Steps</th><th>Tools</th><th>Description</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }

    async function loadModels() {
      document.getElementById("providersContainer").innerHTML = '<div class="muted">Probing local providers...</div>';
      const r = await fetch("/api/models");
      const list = await r.json();
      document.getElementById("providersContainer").innerHTML = list.map((p) => {
        const badge = p.reachable ? '<span class="pill green">ONLINE</span>' : '<span class="pill red">OFFLINE</span>';
        const modelsHtml = p.reachable
          ? (p.models.length ? p.models.map((m) => '<div class="mono" style="margin-top:4px;">• ' + esc(p.provider + "/" + m) + '</div>').join("") : '<div class="muted">No loaded models reported</div>')
          : '<div class="muted mono" style="margin-top:4px;">' + esc(p.error || "unreachable") + '</div>';
        return '<div class="card" style="margin:0;background:var(--panel-2);">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
            '<strong>' + esc(p.provider) + '</strong>' + badge +
          '</div>' +
          '<div class="muted mono">' + esc(p.baseURL) + '</div>' +
          modelsHtml +
        '</div>';
      }).join("");
    }

    async function loadSessions() {
      const r = await fetch("/api/sessions");
      const list = await r.json();
      if (!list.length) {
        document.getElementById("sessionsList").innerHTML = '<div class="muted">No saved sessions yet.</div>';
        return;
      }
      document.getElementById("sessionsList").innerHTML = list.map((s) =>
        '<div class="session-item" onclick="inspectSession(\\'' + esc(s.id) + '\\')">' +
          '<div style="display:flex;justify-content:space-between;">' +
            '<strong class="mono">' + esc(s.id) + '</strong>' +
            '<span class="muted mono">' + s.toolCallCount + ' tools</span>' +
          '</div>' +
          '<div class="muted mono" style="font-size:11px;margin-top:3px;">' + esc(s.model) + '</div>' +
          '<div class="muted" style="font-size:11px;margin-top:2px;">' + new Date(s.updatedAt).toLocaleString() + ' · ' + s.totalTokens + ' tok</div>' +
        '</div>'
      ).join("");
    }

    async function inspectSession(id) {
      const r = await fetch("/api/sessions/" + encodeURIComponent(id));
      const s = await r.json();
      document.getElementById("sessionDetailTitle").textContent = "Session: " + s.id + " (" + s.model + ")";
      const msgs = (s.messages || []).map((m) => {
        const tc = m.tool_calls ? "\\n[tool_calls] " + JSON.stringify(m.tool_calls, null, 2) : "";
        return '<div class="msg">' +
          '<div class="msg-role ' + esc(m.role) + '">' + esc(m.role) + (m.name ? " · " + esc(m.name) : "") + '</div>' +
          '<pre style="border:none;padding:0;max-height:300px;">' + esc((m.content || "") + tc) + '</pre>' +
        '</div>';
      }).join("");
      document.getElementById("sessionDetail").innerHTML = msgs || '<div class="muted">Empty session</div>';
    }

    function openSession(id) {
      document.querySelector('.tab[data-tab="sessions"]').click();
      setTimeout(() => inspectSession(id), 100);
    }

    async function loadConfig() {
      const r = await fetch("/api/config");
      const c = await r.json();
      document.getElementById("cfgDefaultModel").value = c.defaultModel || "";
      document.getElementById("cfgMaxTemp").value = c.maxTemperature ?? "";
      document.getElementById("cfgDefaultTemp").value = c.defaultTemperature ?? "";
      document.getElementById("cfgDefaultTopP").value = c.defaultTopP ?? "";
      document.getElementById("cfgContextLimit").value = c.defaultContextLimit ?? "";
      document.getElementById("cfgMaxOutput").value = c.defaultMaxOutputTokens ?? "";
      document.getElementById("cfgMaxSteps").value = c.defaultMaxSteps ?? 15;
      document.getElementById("cfgReasoning").value = c.defaultReasoningEffort || "";
      document.getElementById("cfgCompactionAuto").value = String(c.compaction?.auto !== false);
      document.getElementById("cfgCompactionKeep").value = c.compaction?.keep?.tokens ?? 25000;
      document.getElementById("cfgCompactionBuffer").value = c.compaction?.buffer ?? 30000;
      document.getElementById("cfgDefaultPerModel").value = c.concurrency?.defaultPerModel ?? "";
      document.getElementById("cfgQueuePolicy").value = c.concurrency?.queuePolicy || "queue";
      document.getElementById("cfgPerModelJson").value = JSON.stringify(c.concurrency?.perModel || {}, null, 2);
      document.getElementById("rawConfigPre").textContent = JSON.stringify(c, null, 2);
    }

    async function saveConfigForm() {
      const num = (id) => {
        const v = document.getElementById(id).value.trim();
        return v === "" ? undefined : Number(v);
      };
      let perModel;
      try {
        const raw = document.getElementById("cfgPerModelJson").value.trim();
        perModel = raw ? JSON.parse(raw) : {};
      } catch {
        return toast("Invalid JSON in Per-Model Max Concurrent Sessions");
      }
      const patch = {
        defaultModel: document.getElementById("cfgDefaultModel").value.trim() || undefined,
        maxTemperature: num("cfgMaxTemp"),
        defaultTemperature: num("cfgDefaultTemp"),
        defaultTopP: num("cfgDefaultTopP"),
        defaultContextLimit: num("cfgContextLimit"),
        defaultMaxOutputTokens: num("cfgMaxOutput"),
        defaultMaxSteps: num("cfgMaxSteps"),
        defaultReasoningEffort: document.getElementById("cfgReasoning").value || undefined,
        compaction: {
          auto: document.getElementById("cfgCompactionAuto").value === "true",
          keep: { tokens: num("cfgCompactionKeep") || 25000 },
          buffer: num("cfgCompactionBuffer") || 30000,
        },
        concurrency: {
          defaultPerModel: num("cfgDefaultPerModel"),
          queuePolicy: document.getElementById("cfgQueuePolicy").value,
          perModel,
        },
      };
      const r = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (r.ok) {
        toast("Saved configuration!");
        loadConfig();
        loadHealth();
      } else {
        toast("Failed to save config");
      }
    }

    async function launchQuickRun() {
      const prompt = document.getElementById("runPrompt").value.trim();
      if (!prompt) return toast("Enter a prompt first");
      const payload = {
        agent: document.getElementById("runAgent").value,
        model: document.getElementById("runModel").value.trim() || undefined,
        workingDir: document.getElementById("runDir").value.trim() || undefined,
        maxSteps: Number(document.getElementById("runMaxSteps").value) || 8,
        prompt,
      };
      const r = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (r.ok) {
        toast("Subagent launched! Watch Active Subagents above.");
        setTimeout(loadTasks, 300);
      } else {
        toast("Failed to launch subagent");
      }
    }

    function refreshAll() {
      loadHealth();
      loadTasks();
      loadAgents();
    }

    refreshAll();
    setInterval(loadTasks, 2000);
    setInterval(loadHealth, 5000);
  </script>
</body>
</html>`;
}
