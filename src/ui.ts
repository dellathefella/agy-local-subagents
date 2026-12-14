export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>agy-local-subagents — Control Plane</title>
  <style>
    :root {
      --bg: #060912;
      --bg-glow-1: rgba(56, 189, 248, 0.08);
      --bg-glow-2: rgba(167, 139, 250, 0.07);
      --sidebar: #0a0f1d;
      --panel: rgba(15, 22, 38, 0.86);
      --panel-solid: #0f1626;
      --panel-2: rgba(24, 34, 56, 0.72);
      --border: rgba(148, 163, 184, 0.14);
      --border-strong: rgba(148, 163, 184, 0.24);
      --text: #f1f5f9;
      --text-soft: #cbd5e1;
      --muted: #7c8da6;
      --accent: #38bdf8;
      --accent-2: #818cf8;
      --green: #10b981;
      --red: #f43f5e;
      --amber: #f59e0b;
      --purple: #a78bfa;
      --radius: 12px;
      --radius-sm: 8px;
      --shadow: 0 10px 30px -12px rgba(0, 0, 0, 0.65);
      --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }

    * { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: rgba(148, 163, 184, 0.28) transparent; }
    *::-webkit-scrollbar { width: 8px; height: 8px; }
    *::-webkit-scrollbar-track { background: transparent; }
    *::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.25); border-radius: 999px; }
    *::-webkit-scrollbar-thumb:hover { background: rgba(148, 163, 184, 0.42); }
    html, body { height: 100%; }
    body {
      margin: 0;
      background:
        radial-gradient(900px 500px at 15% -10%, var(--bg-glow-1), transparent 65%),
        radial-gradient(800px 500px at 90% 0%, var(--bg-glow-2), transparent 60%),
        var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 13.5px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    .app-shell {
      display: grid;
      grid-template-columns: 244px 1fr;
      min-height: 100vh;
    }
    @media (max-width: 960px) {
      .app-shell { grid-template-columns: 1fr; }
      aside.sidebar { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--border); }
    }

    /* Sidebar */
    aside.sidebar {
      position: sticky;
      top: 0;
      height: 100vh;
      background: linear-gradient(180deg, rgba(10, 15, 29, 0.96), rgba(7, 11, 22, 0.98));
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      padding: 18px 14px;
      gap: 18px;
      backdrop-filter: blur(16px);
    }

    .brand-box {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 6px 8px;
    }
    .brand-logo {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: linear-gradient(135deg, #0ea5e9, #6366f1);
      display: grid;
      place-items: center;
      box-shadow: 0 0 22px rgba(56, 189, 248, 0.35);
      flex-shrink: 0;
    }
    .brand-title {
      font-weight: 700;
      font-size: 14.5px;
      letter-spacing: -0.02em;
      color: #fff;
      line-height: 1.2;
    }
    .brand-sub {
      font-size: 11px;
      color: var(--muted);
      font-family: var(--mono);
    }

    .nav-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      flex: 1;
    }
    .tab {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      background: transparent;
      border: 1px solid transparent;
      color: var(--muted);
      padding: 9px 11px;
      border-radius: 9px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
      text-align: left;
    }
    .tab-left {
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }
    .tab svg { width: 16px; height: 16px; opacity: 0.78; flex-shrink: 0; }
    .tab:hover {
      background: rgba(148, 163, 184, 0.08);
      color: var(--text);
    }
    .tab.active {
      background: linear-gradient(90deg, rgba(56, 189, 248, 0.14), rgba(99, 102, 241, 0.08));
      border-color: rgba(56, 189, 248, 0.28);
      color: #fff;
      font-weight: 600;
    }
    .tab.active svg { opacity: 1; color: var(--accent); }
    .nav-badge {
      font-family: var(--mono);
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.12);
      color: var(--text-soft);
    }
    .nav-badge.live {
      background: rgba(56, 189, 248, 0.18);
      color: var(--accent);
    }

    .sidebar-footer {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 11px 12px;
      font-size: 11.5px;
    }
    .status-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 6px;
    }
    .status-indicator {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-weight: 600;
      color: var(--text);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 10px var(--green);
      animation: pulse 2.4s infinite;
    }
    .dot.offline { background: var(--red); box-shadow: 0 0 10px var(--red); animation: none; }
    @keyframes pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.6; transform: scale(0.92); }
    }
    .default-model-label {
      font-family: var(--mono);
      font-size: 10.5px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Main Content Area */
    .main-wrap {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 16px 28px;
      border-bottom: 1px solid var(--border);
      background: rgba(6, 9, 18, 0.65);
      backdrop-filter: blur(14px);
      position: sticky;
      top: 0;
      z-index: 10;
      gap: 12px;
      flex-wrap: wrap;
    }
    .page-title {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .page-subtitle {
      font-size: 12px;
      color: var(--muted);
    }
    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    main {
      padding: 22px 28px 56px;
      max-width: 1440px;
      width: 100%;
    }
    .section { display: none; animation: fadeIn 0.18s ease; }
    .section.active { display: block; }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }

    /* Cards & KPIs */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px;
      margin-bottom: 18px;
    }
    .kpi {
      position: relative;
      overflow: hidden;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px 18px;
      box-shadow: var(--shadow);
      backdrop-filter: blur(12px);
    }
    .kpi::before {
      content: "";
      position: absolute;
      inset: 0 0 auto 0;
      height: 2px;
      background: linear-gradient(90deg, var(--kpi-color, var(--accent)), transparent);
    }
    .kpi-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      margin-bottom: 8px;
    }
    .kpi-value {
      font-size: 24px;
      font-weight: 700;
      font-family: var(--mono);
      letter-spacing: -0.02em;
      color: #fff;
    }
    .kpi-sub {
      font-size: 11.5px;
      color: var(--muted);
      font-family: var(--mono);
      margin-top: 5px;
    }

    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 18px 20px;
      margin-bottom: 18px;
      box-shadow: var(--shadow);
      backdrop-filter: blur(12px);
    }
    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 14px;
      gap: 12px;
      flex-wrap: wrap;
    }
    .card h2 {
      margin: 0;
      font-size: 13px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-soft);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    /* Buttons & Pills */
    button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--panel-2);
      color: var(--text);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-sm);
      padding: 7px 13px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    button:hover { border-color: var(--accent); background: rgba(56, 189, 248, 0.12); }
    button.primary {
      background: linear-gradient(135deg, #0284c7, #4f46e5);
      border-color: rgba(125, 211, 252, 0.4);
      color: #fff;
      box-shadow: 0 4px 16px rgba(2, 132, 199, 0.3);
    }
    button.primary:hover { filter: brightness(1.1); }
    button.danger {
      background: rgba(244, 63, 94, 0.14);
      border-color: rgba(244, 63, 94, 0.45);
      color: #fda4af;
    }
    button.danger:hover { background: rgba(244, 63, 94, 0.25); border-color: #fb7185; }
    button.ghost { background: transparent; border-color: var(--border); color: var(--muted); }
    button.ghost:hover { color: var(--text); border-color: var(--border-strong); }

    .pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      font-family: var(--mono);
      background: rgba(148, 163, 184, 0.1);
      border: 1px solid var(--border);
      color: var(--text-soft);
    }
    .pill.green { color: #34d399; border-color: rgba(16,185,129,0.35); background: rgba(16,185,129,0.12); }
    .pill.red { color: #fda4af; border-color: rgba(244,63,94,0.35); background: rgba(244,63,94,0.12); }
    .pill.amber { color: #fcd34d; border-color: rgba(245,158,11,0.35); background: rgba(245,158,11,0.12); }
    .pill.blue { color: #7dd3fc; border-color: rgba(56,189,248,0.35); background: rgba(56,189,248,0.12); }
    .pill.purple { color: #c4b5fd; border-color: rgba(167,139,250,0.35); background: rgba(167,139,250,0.12); }

    /* Tables */
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td {
      text-align: left;
      padding: 11px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    th {
      color: var(--muted);
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      background: rgba(6, 9, 18, 0.35);
    }
    tbody tr { transition: background 0.12s ease; }
    tbody tr:hover td { background: rgba(56, 189, 248, 0.04); }
    tbody tr:last-child td { border-bottom: none; }

    .mono { font-family: var(--mono); font-size: 12px; }
    .muted { color: var(--muted); }

    .progress-bar {
      width: 96px;
      height: 6px;
      background: rgba(148, 163, 184, 0.14);
      border-radius: 999px;
      overflow: hidden;
      display: inline-block;
      vertical-align: middle;
      margin-right: 8px;
    }
    .progress-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #38bdf8, #818cf8);
      transition: width 0.3s ease;
    }

    /* Grids & Forms */
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
    .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    label {
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 11.5px;
      color: var(--muted);
      font-weight: 600;
    }
    input, select, textarea {
      background: rgba(6, 9, 18, 0.78);
      color: var(--text);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-sm);
      padding: 8px 11px;
      font-family: var(--mono);
      font-size: 12px;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    textarea { font-family: var(--sans); resize: vertical; min-height: 76px; }
    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.14);
    }

    /* Providers */
    .provider-card {
      background: rgba(10, 15, 28, 0.72);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
      transition: border-color 0.15s ease, transform 0.15s ease;
    }
    .provider-card:hover { border-color: var(--border-strong); transform: translateY(-1px); }
    .provider-card.online { border-color: rgba(16, 185, 129, 0.28); }
    .model-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 6px 6px 0 0;
      padding: 4px 9px;
      border-radius: 6px;
      font-family: var(--mono);
      font-size: 11px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.25);
      color: #bae6fd;
      cursor: pointer;
    }
    .model-chip:hover { background: rgba(56, 189, 248, 0.2); color: #fff; }

    /* Concurrency Slot Cards */
    .slots-grid {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 14px;
    }
    .slot-chip {
      background: rgba(10, 15, 28, 0.8);
      border: 1px solid var(--border-strong);
      border-radius: 9px;
      padding: 8px 12px;
      min-width: 220px;
    }
    .slot-chip-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-family: var(--mono);
      font-size: 11.5px;
      margin-bottom: 6px;
    }

    /* Sessions Split */
    .split {
      display: grid;
      grid-template-columns: 350px 1fr;
      gap: 16px;
      align-items: start;
    }
    @media (max-width: 980px) { .split { grid-template-columns: 1fr; } }
    .session-list-scroll { max-height: 68vh; overflow-y: auto; padding-right: 4px; }
    .session-item {
      padding: 11px 13px;
      border: 1px solid var(--border);
      border-radius: 9px;
      margin-bottom: 8px;
      cursor: pointer;
      background: rgba(10, 15, 28, 0.65);
      transition: all 0.14s ease;
    }
    .session-item:hover { border-color: var(--border-strong); background: rgba(24, 34, 56, 0.65); }
    .session-item.selected { border-color: var(--accent); background: rgba(56, 189, 248, 0.08); }

    .msg {
      padding: 14px 16px;
      border-radius: 11px;
      margin-bottom: 12px;
      border: 1px solid var(--border);
      background: rgba(10, 15, 28, 0.72);
      text-align: left;
    }
    .msg.role-user {
      background: linear-gradient(180deg, rgba(56, 189, 248, 0.08), rgba(10, 15, 28, 0.78));
      border-color: rgba(56, 189, 248, 0.24);
    }
    .msg.role-assistant {
      background: rgba(15, 22, 38, 0.82);
      border-color: rgba(148, 163, 184, 0.16);
    }
    .msg.role-tool {
      padding: 0;
      background: transparent;
      border: none;
      margin-bottom: 8px;
    }
    .msg-role {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 8px;
      font-family: var(--mono);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .msg-role.system { color: var(--purple); }
    .msg-role.user { color: var(--accent); }
    .msg-role.assistant { color: var(--green); }
    .msg-role.tool { color: var(--amber); }

    .md-body {
      font-family: var(--sans);
      font-size: 13.5px;
      line-height: 1.65;
      color: var(--text);
      word-break: break-word;
    }
    .md-body p { margin: 0 0 10px; }
    .md-body p:last-child { margin-bottom: 0; }
    .md-body h1, .md-body h2, .md-body h3 {
      margin: 12px 0 6px;
      font-size: 14px;
      color: #fff;
      text-transform: none;
      letter-spacing: 0;
    }
    .md-body ul { margin: 6px 0 10px 18px; padding: 0; }
    .md-body li { margin-bottom: 4px; }
    .md-body code {
      font-family: var(--mono);
      font-size: 12px;
      background: rgba(56, 189, 248, 0.1);
      color: #bae6fd;
      padding: 1px 5px;
      border-radius: 4px;
    }
    .md-body pre.code-block {
      margin: 8px 0;
      padding: 11px 13px;
      border-radius: 8px;
      background: rgba(4, 7, 15, 0.92);
      border: 1px solid var(--border);
      font-family: var(--mono);
      font-size: 12px;
      line-height: 1.5;
      color: #e2e8f0;
      overflow-x: auto;
      max-height: 360px;
    }

    details.sys-box {
      margin-bottom: 12px;
      border: 1px solid var(--border);
      border-radius: 9px;
      background: rgba(10, 15, 28, 0.55);
      overflow: hidden;
    }
    details.sys-box summary {
      cursor: pointer;
      padding: 8px 13px;
      font-size: 11.5px;
      font-weight: 600;
      font-family: var(--mono);
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
      user-select: none;
    }
    details.sys-box summary:hover { color: var(--text); background: rgba(148, 163, 184, 0.06); }
    details.sys-box pre {
      border: none;
      border-top: 1px solid var(--border);
      border-radius: 0;
      max-height: 260px;
      background: rgba(6, 9, 18, 0.7);
    }

    details.thinking-box {
      margin: 4px 0 12px;
      border: 1px solid rgba(167, 139, 250, 0.26);
      border-left: 3px solid #a78bfa;
      border-radius: 8px;
      background: rgba(139, 92, 246, 0.05);
      overflow: hidden;
    }
    details.thinking-box summary {
      cursor: pointer;
      padding: 8px 13px;
      font-size: 12px;
      font-weight: 600;
      color: #c4b5fd;
      display: flex;
      align-items: center;
      justify-content: space-between;
      user-select: none;
      list-style: none;
    }
    details.thinking-box summary::-webkit-details-marker { display: none; }
    details.thinking-box summary::before {
      content: "▸";
      margin-right: 8px;
      color: #a78bfa;
      transition: transform 0.15s ease;
      display: inline-block;
    }
    details.thinking-box[open] summary::before { transform: rotate(90deg); }
    details.thinking-box summary:hover { background: rgba(139, 92, 246, 0.1); }
    .thinking-content {
      padding: 12px 15px;
      border-top: 1px solid rgba(167, 139, 250, 0.16);
      background: rgba(6, 9, 18, 0.55);
      font-family: var(--sans);
      font-size: 13px;
      line-height: 1.7;
      color: #cbd5e1;
      max-height: 440px;
      overflow-y: auto;
    }
    .thinking-content p { margin: 0 0 10px; }
    .thinking-content p:last-child { margin-bottom: 0; }

    .tool-calls-wrap {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 10px;
    }
    details.tool-card {
      border: 1px solid rgba(245, 158, 11, 0.25);
      border-left: 3px solid var(--amber);
      border-radius: 8px;
      background: rgba(245, 158, 11, 0.04);
      overflow: hidden;
    }
    details.tool-card.tool-output {
      border-color: rgba(148, 163, 184, 0.18);
      border-left-color: #64748b;
      background: rgba(6, 9, 18, 0.48);
    }
    details.tool-card summary {
      cursor: pointer;
      padding: 7px 12px;
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--text-soft);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      user-select: none;
    }
    details.tool-card summary:hover { background: rgba(255, 255, 255, 0.03); }
    details.tool-card pre {
      border: none;
      border-top: 1px solid var(--border);
      border-radius: 0;
      max-height: 300px;
      background: rgba(4, 7, 15, 0.85);
    }

    pre {
      background: rgba(6, 9, 18, 0.85);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      overflow: auto;
      font-family: var(--mono);
      font-size: 11.5px;
      max-height: 460px;
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--text-soft);
      text-align: left;
    }

    .chart-wrap { width: 100%; overflow-x: auto; }
    .legend {
      display: flex;
      gap: 18px;
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 12px;
      flex-wrap: wrap;
    }
    .legend span { display: inline-flex; align-items: center; gap: 7px; }
    .swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }

    .empty-state {
      text-align: center;
      padding: 28px 16px;
      color: var(--muted);
      font-size: 13px;
      border: 1px dashed var(--border);
      border-radius: 10px;
      background: rgba(6, 9, 18, 0.3);
    }

    .toast {
      position: fixed;
      bottom: 22px;
      right: 24px;
      background: #0f172a;
      border: 1px solid rgba(56, 189, 248, 0.5);
      color: #fff;
      padding: 11px 16px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 500;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
      display: none;
      z-index: 99;
    }
  </style>
</head>
<body>
  <div class="app-shell">
    <!-- Sidebar -->
    <aside class="sidebar">
      <div class="brand-box">
        <div class="brand-logo">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5z"/>
            <path d="M2 17l10 5 10-5"/>
            <path d="M2 12l10 5 10-5"/>
          </svg>
        </div>
        <div>
          <div class="brand-title">agy-local-subagents</div>
          <div class="brand-sub" id="versionPill">v0.1.0 · Podman MCP</div>
        </div>
      </div>

      <div class="nav-list">
        <button class="tab active" data-tab="tasks" data-title="Live Tasks" data-sub="Monitor in-flight local subagents, concurrency slots, and launch test runs">
          <span class="tab-left">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            Live Tasks
          </span>
          <span class="nav-badge live" id="navActiveBadge">0</span>
        </button>

        <button class="tab" data-tab="metrics" data-title="Usage &amp; Cache" data-sub="Historical token consumption, KV prefix cache hit ratio, and MCP result cache savings">
          <span class="tab-left">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
            Usage &amp; Cache
          </span>
        </button>

        <button class="tab" data-tab="models" data-title="Models &amp; Agents" data-sub="Live local provider health from opencode.jsonc and discovered subagent definitions">
          <span class="tab-left">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/></svg>
            Models &amp; Agents
          </span>
          <span class="nav-badge" id="navAgentsBadge">0</span>
        </button>

        <button class="tab" data-tab="sessions" data-title="Sessions" data-sub="Inspect saved subagent transcripts, tool calls, and token usage">
          <span class="tab-left">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            Sessions
          </span>
        </button>

        <button class="tab" data-tab="config" data-title="Configuration" data-sub="Tune inference limits, OpenCode compaction, and per-model concurrency caps">
          <span class="tab-left">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            Config
          </span>
        </button>
      </div>

      <div class="sidebar-footer">
        <div class="status-row">
          <span class="status-indicator">
            <span id="statusDot" class="dot"></span>
            <span id="statusText">Online</span>
          </span>
          <span class="mono muted" id="lastPollTime">--:--</span>
        </div>
        <div class="default-model-label" id="defaultModelPill" title="Default model">loading...</div>
      </div>
    </aside>

    <!-- Main Workspace -->
    <div class="main-wrap">
      <div class="topbar">
        <div>
          <h1 class="page-title" id="pageTitle">Live Tasks</h1>
          <div class="page-subtitle" id="pageSub">Monitor in-flight local subagents, concurrency slots, and launch test runs</div>
        </div>
        <div class="topbar-actions">
          <span class="pill blue" id="activeCountPill">0 active</span>
          <button class="ghost" onclick="refreshAll()">↻ Refresh</button>
        </div>
      </div>

      <main>
        <!-- LIVE TASKS TAB -->
        <section id="tab-tasks" class="section active">
          <div class="kpi-grid">
            <div class="kpi" style="--kpi-color:#38bdf8;">
              <div class="kpi-label">Active / Queued</div>
              <div class="kpi-value" id="topActiveKpi">0 / 0</div>
              <div class="kpi-sub">across all AGY sessions</div>
            </div>
            <div class="kpi" style="--kpi-color:#22d3ee;">
              <div class="kpi-label">Live Throughput</div>
              <div class="kpi-value" id="topTpsKpi" style="color:#22d3ee;">0.0 tok/s</div>
              <div class="kpi-sub">aggregate decode speed</div>
            </div>
            <div class="kpi" style="--kpi-color:#a78bfa;">
              <div class="kpi-label">Total Tokens (All Time)</div>
              <div class="kpi-value" id="topTokensKpi">0</div>
              <div class="kpi-sub" id="topSessionsSub">0 saved sessions</div>
            </div>
            <div class="kpi" style="--kpi-color:#10b981;">
              <div class="kpi-label">KV Cache Hit Ratio</div>
              <div class="kpi-value" id="topKvCacheKpi" style="color:var(--green);">0.0%</div>
              <div class="kpi-sub">vLLM / mlx-serve prefix hits</div>
            </div>
            <div class="kpi" style="--kpi-color:#f59e0b;">
              <div class="kpi-label">MCP Result Cache</div>
              <div class="kpi-value" id="topResultCacheKpi">0 hits</div>
              <div class="kpi-sub" id="topResultCacheSub">0 tokens saved</div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Active Subagents &amp; Hardware Slots</h2>
              <span class="pill">auto-polling 2s</span>
            </div>
            <div id="slotsStrip" class="slots-grid"></div>
            <div id="activeTasksContainer"><div class="empty-state">No active subagents running right now.</div></div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Quick Delegate Launcher</h2>
              <span class="muted" style="font-size:12px;">Runs asynchronously — watch progress above</span>
            </div>
            <div class="form-grid" style="margin-bottom: 12px;">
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
                <input id="runMaxSteps" type="number" value="15" min="1" max="200" />
              </label>
            </div>
            <label style="margin-bottom: 12px;">Prompt
              <textarea id="runPrompt" placeholder="Enter a subtask to delegate to a local model..."></textarea>
            </label>
            <button class="primary" onclick="launchQuickRun()">▶ Launch Subagent</button>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Recent Tasks</h2>
            </div>
            <div id="recentTasksContainer"><div class="empty-state">No recent tasks in this container session yet.</div></div>
          </div>
        </section>

        <!-- USAGE & CACHE TAB -->
        <section id="tab-metrics" class="section">
          <div class="kpi-grid">
            <div class="kpi" style="--kpi-color:#38bdf8;">
              <div class="kpi-label">Total Tokens</div>
              <div class="kpi-value" id="kpiTotalTokens">0</div>
              <div class="kpi-sub" id="kpiSessionsCount">0 sessions · 0 tool calls</div>
            </div>
            <div class="kpi" style="--kpi-color:#a78bfa;">
              <div class="kpi-label">Prompt / Completion</div>
              <div class="kpi-value" id="kpiPromptComp">0 / 0</div>
              <div class="kpi-sub">input vs generated tokens</div>
            </div>
            <div class="kpi" style="--kpi-color:#10b981;">
              <div class="kpi-label">Cached Prompt Tokens</div>
              <div class="kpi-value" id="kpiCachedTokens" style="color:var(--green);">0</div>
              <div class="kpi-sub">KV prefix cache hits</div>
            </div>
            <div class="kpi" style="--kpi-color:#f59e0b;">
              <div class="kpi-label">KV Cache Hit Ratio</div>
              <div class="kpi-value" id="kpiCacheRatio" style="color:var(--amber);">0.0%</div>
              <div class="kpi-sub">cached / total prompt tokens</div>
            </div>
            <div class="kpi" style="--kpi-color:#34d399;">
              <div class="kpi-label">MCP Result Cache</div>
              <div class="kpi-value" id="kpiResultCacheHits" style="color:var(--green);">0 hits</div>
              <div class="kpi-sub" id="kpiResultCacheSub">0 tok saved · 0 entries</div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Historical Token Usage &amp; Cache Hit Ratio</h2>
              <div style="display:flex;gap:8px;">
                <button class="ghost" onclick="clearResultCache()">Clear Result Cache</button>
                <button onclick="loadMetrics()">↻ Refresh</button>
              </div>
            </div>
            <div class="legend">
              <span><i class="swatch" style="background:#10b981;"></i>Cached Prompt</span>
              <span><i class="swatch" style="background:#38bdf8;"></i>Uncached Prompt</span>
              <span><i class="swatch" style="background:#a78bfa;"></i>Completion</span>
              <span><i class="swatch" style="background:#f59e0b;border-radius:50%;"></i>KV Cache Hit %</span>
            </div>
            <div id="metricsChart" class="chart-wrap"></div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Live vLLM Engine Prefix-Cache &amp; GPU KV (/metrics)</h2>
            </div>
            <div id="vllmEnginesContainer" class="grid-2">
              <div class="empty-state">No reachable vLLM /metrics endpoints detected.</div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Breakdown by Model</h2>
            </div>
            <div id="metricsByModel" class="table-wrap"></div>
          </div>
        </section>

        <!-- MODELS & AGENTS TAB -->
        <section id="tab-models" class="section">
          <div class="card">
            <div class="card-header">
              <h2>Local Model Providers</h2>
              <button onclick="loadModels()">↻ Probe Live Servers</button>
            </div>
            <div id="providersContainer" class="grid-2"></div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Discovered Subagents</h2>
              <input id="agentFilter" placeholder="Filter agents..." oninput="renderFilteredAgents()" style="width:220px;" />
            </div>
            <div id="agentsContainer" class="table-wrap"></div>
          </div>
        </section>

        <!-- SESSIONS TAB -->
        <section id="tab-sessions" class="section">
          <div class="split">
            <div class="card">
              <div class="card-header">
                <h2>Saved Sessions</h2>
                <button class="ghost" onclick="loadSessions()">↻</button>
              </div>
              <div id="sessionsList" class="session-list-scroll"></div>
            </div>
            <div class="card">
              <div class="card-header">
                <h2 id="sessionDetailTitle">Session Inspector</h2>
                <div style="display:flex;gap:6px;">
                  <button id="toggleThinkingBtn" class="ghost" style="display:none;" onclick="toggleAllThinking()">Expand Thinking</button>
                  <button id="copySessionBtn" class="ghost" style="display:none;" onclick="copyActiveSessionId()">Copy Session ID</button>
                </div>
              </div>
              <div id="sessionDetail">
                <div class="empty-state">Select a session on the left to inspect its full prompt, tool calls, and token usage.</div>
              </div>
            </div>
          </div>
        </section>

        <!-- CONFIG TAB -->
        <section id="tab-config" class="section">
          <div class="card">
            <div class="card-header">
              <h2>Inference Limits &amp; Defaults</h2>
              <button class="primary" onclick="saveConfigForm()">Save Configuration</button>
            </div>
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
                <input id="cfgMaxSteps" type="number" min="1" max="200" />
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
            </div>
          </div>

          <div class="grid-2">
            <div class="card">
              <div class="card-header">
                <h2>OpenCode Compaction</h2>
              </div>
              <div class="form-grid">
                <label>Auto-Compaction
                  <select id="cfgCompactionAuto">
                    <option value="true">enabled</option>
                    <option value="false">disabled</option>
                  </select>
                </label>
                <label>Keep Recent Tokens
                  <input id="cfgCompactionKeep" type="number" step="1024" min="1024" />
                </label>
                <label>Compaction Buffer Tokens
                  <input id="cfgCompactionBuffer" type="number" step="1024" min="1024" />
                </label>
              </div>
            </div>

            <div class="card">
              <div class="card-header">
                <h2>Hardware Concurrency Caps</h2>
              </div>
              <div class="form-grid" style="margin-bottom:10px;">
                <label>Default Max Sessions / Model
                  <input id="cfgDefaultPerModel" type="number" min="0" placeholder="unlimited" />
                </label>
                <label>Queue Policy
                  <select id="cfgQueuePolicy">
                    <option value="queue">queue (FIFO wait)</option>
                    <option value="reject">reject (fail fast)</option>
                  </select>
                </label>
              </div>
              <label>Per-Model Limits (JSON map, supports * wildcards)
                <textarea id="cfgPerModelJson" style="font-family:var(--mono);min-height:92px;"></textarea>
              </label>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2>Effective Merged Config (OpenCode + Global, keys redacted)</h2>
            </div>
            <pre id="rawConfigPre">Loading...</pre>
          </div>
        </section>
      </main>
    </div>
  </div>

  <div id="toast" class="toast"></div>

  <script>
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    const fmtMs = (ms) => ms >= 1000 ? (ms / 1000).toFixed(1) + "s" : ms + "ms";
    const fmtNum = (n) => Number(n || 0).toLocaleString();
    const fmtPct = (r) => (r === null || r === undefined) ? "N/A" : (Number(r) * 100).toFixed(1) + "%";

    let cachedAgentsList = [];
    let selectedSessionId = null;

    function toast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.style.display = "block";
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => { el.style.display = "none"; }, 3200);
    }

    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".section").forEach((s) => s.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
        document.getElementById("pageTitle").innerHTML = btn.dataset.title;
        document.getElementById("pageSub").textContent = btn.dataset.sub;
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
        document.getElementById("statusText").textContent = "Online";
        document.getElementById("versionPill").textContent = "v" + d.version + " · Podman MCP";
        document.getElementById("defaultModelPill").textContent = d.defaultModel || "";
        document.getElementById("defaultModelPill").title = d.defaultModel || "";
        document.getElementById("navAgentsBadge").textContent = (d.agents || []).length;
      } catch {
        document.getElementById("statusDot").className = "dot offline";
        document.getElementById("statusText").textContent = "Offline";
      }
    }

    function renderTasksTable(tasks, isActive) {
      if (!tasks.length) {
        return '<div class="empty-state">' + (isActive ? "No active subagents running right now." : "No recent tasks in this container session yet.") + '</div>';
      }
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
          : '<button class="ghost" onclick="openSession(\\'' + esc(t.sessionId) + '\\')">Inspect</button>';
        const tps = t.lastTokensPerSec || t.avgTokensPerSec || 0;
        const tpsHtml = tps > 0 ? '<span class="pill blue">' + tps.toFixed(1) + ' tok/s</span>' : '<span class="muted mono">—</span>';
        return '<tr>' +
          '<td class="mono">' + esc(t.sessionId) + '</td>' +
          '<td><strong>' + esc(t.agentName) + '</strong><br><span class="muted mono" style="font-size:11px;">' + esc(t.provider + "/" + t.model) + '</span></td>' +
          '<td>' + statusBadge + doom + '</td>' +
          '<td><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div><span class="mono">' + t.currentStep + '/' + t.maxSteps + '</span></td>' +
          '<td class="mono" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;">' + esc(t.lastAction) + '</td>' +
          '<td class="mono">' + t.toolCallCount + ' tools · ' + fmtNum(t.usage?.totalTokens || 0) + ' tok</td>' +
          '<td>' + tpsHtml + '</td>' +
          '<td class="mono">' + fmtMs(t.elapsedMs) + '</td>' +
          '<td style="text-align:right;">' + actionBtn + '</td>' +
        '</tr>';
      }).join("");
      return '<div class="table-wrap"><table><thead><tr><th>Session</th><th>Agent / Model</th><th>Status</th><th>Step</th><th>Last Action</th><th>Usage</th><th>Speed</th><th>Elapsed</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }

    async function loadTasks() {
      try {
        const r = await fetch("/tasks");
        const d = await r.json();
        const active = d.active || [];
        const queuedCount = active.filter((a) => a.status === "queued").length;
        const runningCount = active.length - queuedCount;
        const slots = d.slots || [];

        document.getElementById("slotsStrip").innerHTML = slots.map((s) => {
          const pct = Math.min(100, Math.round((s.active / Math.max(1, s.limit)) * 100));
          const full = s.active >= s.limit;
          return '<div class="slot-chip">' +
            '<div class="slot-chip-top">' +
              '<span style="color:#fff;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(s.key) + '">' + esc(s.key) + '</span>' +
              '<span class="pill ' + (full ? "amber" : "blue") + '">' + s.active + '/' + s.limit + (s.queued ? ' +' + s.queued + 'q' : '') + '</span>' +
            '</div>' +
            '<div class="progress-bar" style="width:100%;margin:0;"><div class="progress-fill" style="width:' + pct + '%;background:' + (full ? '#f59e0b' : 'linear-gradient(90deg,#38bdf8,#818cf8)') + ';"></div></div>' +
          '</div>';
        }).join("");

        document.getElementById("activeTasksContainer").innerHTML = renderTasksTable(active, true);
        document.getElementById("recentTasksContainer").innerHTML = renderTasksTable(d.recent || [], false);
        document.getElementById("activeCountPill").textContent = active.length + " active";
        document.getElementById("navActiveBadge").textContent = active.length;
        document.getElementById("topActiveKpi").textContent = runningCount + " / " + queuedCount;
        document.getElementById("topTpsKpi").textContent = Number(d.aggregateTokensPerSec || 0).toFixed(1) + " tok/s";
        document.getElementById("lastPollTime").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      } catch {}
    }

    async function cancelTaskById(sessionId) {
      const r = await fetch("/tasks/" + encodeURIComponent(sessionId) + "/cancel", { method: "POST" });
      const d = await r.json();
      toast(d.message || "Cancellation sent");
      loadTasks();
    }

    async function loadMetrics() {
      try {
        const r = await fetch("/api/metrics?limit=40");
        const d = await r.json();
        const t = d.totals || {};
        const rc = d.resultCache || {};

        // Update both Live Tasks top strip and Metrics tab KPIs
        document.getElementById("topTokensKpi").textContent = fmtNum(t.totalTokens);
        document.getElementById("topSessionsSub").textContent = fmtNum(t.sessions) + " saved sessions · " + fmtNum(t.toolCalls) + " tools";
        document.getElementById("topKvCacheKpi").textContent = fmtPct(t.cacheHitRatio);
        document.getElementById("topResultCacheKpi").textContent = fmtNum(rc.hits) + " hits";
        document.getElementById("topResultCacheSub").textContent = fmtNum(rc.tokensSaved) + " tokens saved";

        document.getElementById("kpiTotalTokens").textContent = fmtNum(t.totalTokens);
        document.getElementById("kpiSessionsCount").textContent = fmtNum(t.sessions) + " sessions · " + fmtNum(t.toolCalls) + " tool calls";
        document.getElementById("kpiPromptComp").textContent = fmtNum(t.promptTokens) + " / " + fmtNum(t.completionTokens);
        document.getElementById("kpiCachedTokens").textContent = fmtNum(t.cachedTokens);
        document.getElementById("kpiCacheRatio").textContent = fmtPct(t.cacheHitRatio);
        document.getElementById("kpiResultCacheHits").textContent = fmtNum(rc.hits) + " hits (" + fmtPct(rc.hitRatio) + ")";
        document.getElementById("kpiResultCacheSub").textContent = fmtNum(rc.tokensSaved) + " tok saved · " + fmtNum(rc.entries) + " entries";

        const hist = d.history || [];
        if (!hist.length) {
          document.getElementById("metricsChart").innerHTML = '<div class="empty-state">No historical session usage yet. Run a local subagent to populate charts.</div>';
        } else {
          const W = Math.max(680, hist.length * 42 + 100);
          const H = 240;
          const padL = 60, padR = 48, padT = 18, padB = 36;
          const plotW = W - padL - padR;
          const plotH = H - padT - padB;
          const maxTok = Math.max(100, ...hist.map((h) => h.totalTokens || 0));
          const stepX = plotW / hist.length;
          const barW = Math.max(12, Math.min(28, stepX - 10));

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
              bars += '<rect rx="3" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hCached.toFixed(1) + '" fill="#10b981"><title>' + tip + '</title></rect>';
            }
            if (hUncached > 0) {
              y -= hUncached;
              bars += '<rect rx="3" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hUncached.toFixed(1) + '" fill="#38bdf8"><title>' + tip + '</title></rect>';
            }
            if (hComp > 0) {
              y -= hComp;
              bars += '<rect rx="3" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hComp.toFixed(1) + '" fill="#a78bfa"><title>' + tip + '</title></rect>';
            }

            const cx = x + barW / 2;
            if (h.cacheHitRatio !== null && h.cacheHitRatio !== undefined) {
              const cy = padT + plotH - h.cacheHitRatio * plotH;
              linePts.push(cx.toFixed(1) + "," + cy.toFixed(1));
              bars += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4" fill="#f59e0b" stroke="#060912" stroke-width="1.5"><title>' + tip + '</title></circle>';
            }

            const label = h.sessionId.slice(-6);
            bars += '<text x="' + cx.toFixed(1) + '" y="' + (H - 10) + '" fill="#7c8da6" font-size="10" font-family="monospace" text-anchor="middle">' + esc(label) + '</text>';
          });

          const grid = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const gy = padT + plotH - frac * plotH;
            const tokLbl = Math.round(frac * maxTok).toLocaleString();
            const pctLbl = Math.round(frac * 100) + "%";
            return '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" stroke="rgba(148,163,184,0.12)" stroke-dasharray="3 3" />' +
              '<text x="' + (padL - 8) + '" y="' + (gy + 3).toFixed(1) + '" fill="#7c8da6" font-size="10" font-family="monospace" text-anchor="end">' + tokLbl + '</text>' +
              '<text x="' + (W - padR + 8) + '" y="' + (gy + 3).toFixed(1) + '" fill="#f59e0b" font-size="10" font-family="monospace" text-anchor="start">' + pctLbl + '</text>';
          }).join("");

          const poly = linePts.length > 1
            ? '<polyline fill="none" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + linePts.join(" ") + '" />'
            : "";

          document.getElementById("metricsChart").innerHTML =
            '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + grid + bars + poly + '</svg>';
        }

        const engines = d.vllmEngines || [];
        if (!engines.length) {
          document.getElementById("vllmEnginesContainer").innerHTML = '<div class="empty-state">No reachable vLLM /metrics endpoints detected right now.</div>';
        } else {
          document.getElementById("vllmEnginesContainer").innerHTML = engines.map((e) => {
            const hitPct = e.prefixCacheHitRatio !== null ? Math.round(e.prefixCacheHitRatio * 100) : 0;
            const kvPct = e.kvCacheUsagePerc !== null ? (e.kvCacheUsagePerc * 100).toFixed(1) + "%" : "—";
            return '<div class="provider-card online">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                '<strong>' + esc(e.provider) + (e.modelName ? ' <span class="muted mono">(' + esc(e.modelName) + ')</span>' : '') + '</strong>' +
                '<span class="pill green">' + fmtPct(e.prefixCacheHitRatio) + ' prefix hit</span>' +
              '</div>' +
              '<div class="progress-bar" style="width:100%;margin:4px 0 8px;"><div class="progress-fill" style="width:' + hitPct + '%;background:#10b981;"></div></div>' +
              '<div class="muted mono" style="font-size:11.5px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
                '<span>hits/queries: ' + fmtNum(e.prefixCacheHits) + ' / ' + fmtNum(e.prefixCacheQueries) + '</span>' +
                '<span>KV used: ' + kvPct + '</span>' +
                '<span>req: ' + (e.requestsRunning ?? 0) + ' run / ' + (e.requestsWaiting ?? 0) + ' wait</span>' +
              '</div>' +
            '</div>';
          }).join("");
        }

        const models = d.byModel || [];
        if (!models.length) {
          document.getElementById("metricsByModel").innerHTML = '<div class="empty-state">No model usage recorded yet.</div>';
        } else {
          const rows = models.map((m) => {
            const hasCache = m.cacheHitRatio !== null && m.cacheHitRatio !== undefined;
            const pct = hasCache ? Math.round(m.cacheHitRatio * 100) : 0;
            const cacheCell = hasCache
              ? '<div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%;background:#10b981;"></div></div><span class="mono">' + fmtPct(m.cacheHitRatio) + '</span>'
              : '<span class="muted mono" title="Backend did not report prompt_tokens_details.cached_tokens">N/A</span>';
            return '<tr>' +
              '<td class="mono"><strong>' + esc(m.model) + '</strong></td>' +
              '<td class="mono">' + m.sessions + '</td>' +
              '<td class="mono">' + fmtNum(m.promptTokens) + '</td>' +
              '<td class="mono">' + fmtNum(m.completionTokens) + '</td>' +
              '<td class="mono"><strong>' + fmtNum(m.totalTokens) + '</strong></td>' +
              '<td class="mono" style="color:var(--green);">' + (hasCache ? fmtNum(m.cachedTokens) : '<span class="muted">—</span>') + '</td>' +
              '<td>' + cacheCell + '</td>' +
            '</tr>';
          }).join("");
          document.getElementById("metricsByModel").innerHTML =
            '<table><thead><tr><th>Model</th><th>Sessions</th><th>Prompt</th><th>Completion</th><th>Total</th><th>Cached</th><th>KV Cache Hit %</th></tr></thead><tbody>' + rows + '</tbody></table>';
        }
      } catch {}
    }

    async function clearResultCache() {
      const r = await fetch("/api/cache/clear", { method: "POST" });
      if (r.ok) {
        const d = await r.json();
        toast("Cleared " + (d.clearedEntries || 0) + " cached results");
        loadMetrics();
      }
    }

    function useModelInLauncher(modelSpec) {
      document.getElementById("runModel").value = modelSpec;
      document.querySelector('.tab[data-tab="tasks"]').click();
      toast("Selected " + modelSpec + " in Quick Delegate");
    }

    function renderFilteredAgents() {
      const q = (document.getElementById("agentFilter")?.value || "").toLowerCase().trim();
      const filtered = cachedAgentsList.filter((a) =>
        !q || a.name.toLowerCase().includes(q) || a.model.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)
      );
      if (!filtered.length) {
        document.getElementById("agentsContainer").innerHTML = '<div class="empty-state">No agents match your filter.</div>';
        return;
      }
      const rows = filtered.map((a) =>
        '<tr>' +
          '<td class="mono"><strong>' + esc(a.name) + '</strong><br><span class="pill purple" style="margin-top:4px;">' + esc(a.source) + '</span></td>' +
          '<td class="mono">' + esc(a.model) + '</td>' +
          '<td class="mono">' + a.maxSteps + '</td>' +
          '<td>' + a.tools.map((t) => '<span class="pill" style="margin:2px 3px 2px 0;">' + esc(t) + '</span>').join("") + '</td>' +
          '<td class="muted" style="max-width:380px;">' + esc(a.description) + '</td>' +
        '</tr>'
      ).join("");
      document.getElementById("agentsContainer").innerHTML =
        '<table><thead><tr><th>Agent</th><th>Model</th><th>Steps</th><th>Tools</th><th>Description</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }

    async function loadAgents() {
      const r = await fetch("/api/agents");
      const d = await r.json();
      cachedAgentsList = d.agents || [];
      document.getElementById("navAgentsBadge").textContent = cachedAgentsList.length;

      const select = document.getElementById("runAgent");
      const currentVal = select.value;
      select.innerHTML = cachedAgentsList.map((a) => '<option value="' + esc(a.name) + '">' + esc(a.name) + ' — ' + esc(a.model) + '</option>').join("");
      if (currentVal && cachedAgentsList.some((a) => a.name === currentVal)) select.value = currentVal;
      else if (cachedAgentsList.some((a) => a.name === "heteroclifford")) select.value = "heteroclifford";

      renderFilteredAgents();
    }

    async function loadModels() {
      document.getElementById("providersContainer").innerHTML = '<div class="empty-state">Probing configured local providers...</div>';
      const r = await fetch("/api/models");
      const list = await r.json();
      // Sort online providers first
      list.sort((a, b) => Number(b.reachable) - Number(a.reachable));
      document.getElementById("providersContainer").innerHTML = list.map((p) => {
        const badge = p.reachable ? '<span class="pill green">● ONLINE</span>' : '<span class="pill red">○ OFFLINE</span>';
        const modelsHtml = p.reachable
          ? (p.models.length
              ? '<div style="margin-top:8px;">' + p.models.map((m) =>
                  '<span class="model-chip" onclick="useModelInLauncher(\\'' + esc(p.provider + "/" + m) + '\\')" title="Click to use in Quick Delegate">' + esc(m) + '</span>'
                ).join("") + '</div>'
              : '<div class="muted" style="margin-top:6px;font-size:12px;">No loaded models reported</div>')
          : '<div class="muted mono" style="margin-top:6px;font-size:11px;">' + esc(p.error || "unreachable") + '</div>';
        return '<div class="provider-card ' + (p.reachable ? "online" : "") + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
            '<strong style="font-size:14px;">' + esc(p.provider) + '</strong>' + badge +
          '</div>' +
          '<div class="muted mono" style="font-size:11px;">' + esc(p.baseURL) + '</div>' +
          modelsHtml +
        '</div>';
      }).join("");
    }

    async function loadSessions() {
      const r = await fetch("/api/sessions");
      const list = await r.json();
      if (!list.length) {
        document.getElementById("sessionsList").innerHTML = '<div class="empty-state">No saved sessions yet.</div>';
        return;
      }
      document.getElementById("sessionsList").innerHTML = list.map((s) =>
        '<div class="session-item ' + (selectedSessionId === s.id ? "selected" : "") + '" onclick="inspectSession(\\'' + esc(s.id) + '\\')">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;">' +
            '<strong class="mono">' + esc(s.id) + '</strong>' +
            '<span class="pill">' + s.toolCallCount + ' tools</span>' +
          '</div>' +
          '<div class="muted mono" style="font-size:11px;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(s.model) + '</div>' +
          '<div class="muted" style="font-size:11px;margin-top:4px;display:flex;justify-content:space-between;">' +
            '<span>' + new Date(s.updatedAt).toLocaleString() + '</span>' +
            '<span class="mono">' + fmtNum(s.totalTokens) + ' tok</span>' +
          '</div>' +
        '</div>'
      ).join("");
    }

    function renderProse(text) {
      if (!text) return "";
      const fences = [];
      let safe = esc(text).replace(/\`\`\`([a-zA-Z0-9_-]*)\\n([\\s\\S]*?)\`\`\`/g, (_m, _lang, code) => {
        const idx = fences.length;
        fences.push('<pre class="code-block">' + code.trimEnd() + '</pre>');
        return "@@FENCE_" + idx + "@@";
      });

      const blocks = safe.split(/\\n\\s*\\n/).map((blk) => {
        const trimmed = blk.trim();
        if (!trimmed) return "";
        if (/^@@FENCE_\\d+@@$/.test(trimmed)) return trimmed;
        const lines = trimmed.split("\\n");
        if (lines.every((l) => /^\\s*[-*]\\s+/.test(l))) {
          return "<ul>" + lines.map((l) => "<li>" + formatInline(l.replace(/^\\s*[-*]\\s+/, "")) + "</li>").join("") + "</ul>";
        }
        if (/^#{1,3}\\s+/.test(trimmed) && lines.length === 1) {
          return "<h3>" + formatInline(trimmed.replace(/^#{1,3}\\s+/, "")) + "</h3>";
        }
        return "<p>" + lines.map(formatInline).join("<br>") + "</p>";
      }).join("");

      return blocks.replace(/@@FENCE_(\\d+)@@/g, (_m, i) => fences[Number(i)] || "");
    }

    function formatInline(line) {
      return line
        .replace(/\`([^\`]+)\`/g, "<code>$1</code>")
        .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
    }

    function summarizeToolArgs(rawArgs) {
      try {
        const obj = typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs;
        if (!obj || typeof obj !== "object") return "";
        const pick = obj.filePath || obj.command || obj.pattern || obj.path || "";
        return String(pick).slice(0, 72);
      } catch {
        return "";
      }
    }

    async function inspectSession(id) {
      selectedSessionId = id;
      loadSessions();
      const r = await fetch("/api/sessions/" + encodeURIComponent(id));
      const s = await r.json();
      document.getElementById("sessionDetailTitle").textContent = s.id + " · " + s.model;
      document.getElementById("copySessionBtn").style.display = "inline-flex";

      const hasThinking = (s.messages || []).some((m) => m.reasoning);
      const toggleBtn = document.getElementById("toggleThinkingBtn");
      toggleBtn.style.display = hasThinking ? "inline-flex" : "none";
      toggleBtn.textContent = "Expand Thinking";

      const cached = s.usage?.cachedTokens || 0;
      const cacheReported = Boolean(s.usage?.cacheReported) || cached > 0;
      const hitPct = cacheReported && s.usage?.promptTokens ? ((cached / s.usage.promptTokens) * 100).toFixed(1) + "%" : "N/A";
      const metaBar = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">' +
        '<span class="pill blue">' + fmtNum(s.usage?.totalTokens || 0) + ' total tok</span>' +
        '<span class="pill green">' + fmtNum(cached) + ' cached (' + hitPct + ')</span>' +
        '<span class="pill">' + (s.traces?.length || 0) + ' tool calls</span>' +
        (hasThinking ? '<span class="pill purple">✦ thinking traces</span>' : '') +
      '</div>';

      const msgs = (s.messages || []).map((m) => {
        if (m.role === "system") {
          const estTok = Math.ceil((m.content || "").length / 4);
          return '<details class="sys-box"><summary><span>SYSTEM PROMPT</span><span class="muted">~' + fmtNum(estTok) + ' tok (click to inspect)</span></summary><pre>' + esc(m.content || "") + '</pre></details>';
        }

        if (m.role === "tool") {
          const out = m.content || "";
          const lines = out.split("\\n").length;
          const preview = out.split("\\n")[0].slice(0, 80);
          return '<div class="msg role-tool"><details class="tool-card tool-output"><summary>' +
            '<span><span class="pill" style="margin-right:8px;">output</span><strong>' + esc(m.name || "tool") + '</strong> <span class="muted" style="margin-left:6px;">' + esc(preview) + '</span></span>' +
            '<span class="muted">' + lines + ' lines</span>' +
          '</summary><pre>' + esc(out) + '</pre></details></div>';
        }

        const thinkingHtml = m.reasoning
          ? '<details class="thinking-box"><summary><span>✦ Thinking Trace</span><span class="pill purple">~' + fmtNum(Math.ceil(m.reasoning.length / 4)) + ' tok</span></summary><div class="thinking-content">' + renderProse(m.reasoning) + '</div></details>'
          : "";

        const contentHtml = m.content
          ? '<div class="md-body">' + renderProse(m.content) + '</div>'
          : "";

        const toolCallsHtml = (m.tool_calls && m.tool_calls.length)
          ? '<div class="tool-calls-wrap">' + m.tool_calls.map((tc) => {
              let prettyArgs = tc.function?.arguments || "";
              try { prettyArgs = JSON.stringify(JSON.parse(prettyArgs), null, 2); } catch {}
              const summary = summarizeToolArgs(tc.function?.arguments);
              return '<details class="tool-card"><summary>' +
                '<span><span class="pill amber" style="margin-right:8px;">call</span><strong>' + esc(tc.function?.name || "tool") + '</strong>' + (summary ? ' <span class="muted" style="margin-left:6px;">' + esc(summary) + '</span>' : '') + '</span>' +
                '<span class="muted">args</span>' +
              '</summary><pre>' + esc(prettyArgs) + '</pre></details>';
            }).join("") + '</div>'
          : "";

        return '<div class="msg role-' + esc(m.role) + '">' +
          '<div class="msg-role ' + esc(m.role) + '"><span>' + (m.role === "assistant" ? "◆ assistant" : "● user") + '</span></div>' +
          thinkingHtml +
          contentHtml +
          toolCallsHtml +
        '</div>';
      }).join("");
      document.getElementById("sessionDetail").innerHTML = metaBar + (msgs || '<div class="empty-state">Empty session</div>');
    }

    function toggleAllThinking() {
      const boxes = document.querySelectorAll("#sessionDetail details.thinking-box");
      const anyClosed = Array.from(boxes).some((b) => !b.open);
      boxes.forEach((b) => { b.open = anyClosed; });
      document.getElementById("toggleThinkingBtn").textContent = anyClosed ? "Collapse Thinking" : "Expand Thinking";
    }

    function copyActiveSessionId() {
      if (!selectedSessionId) return;
      navigator.clipboard?.writeText(selectedSessionId);
      toast("Copied " + selectedSessionId);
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
        return toast("Invalid JSON in Per-Model Limits");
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
        toast("Configuration saved!");
        loadConfig();
        loadHealth();
      } else {
        toast("Failed to save configuration");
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
      loadMetrics();
      loadAgents();
    }

    refreshAll();
    setInterval(loadTasks, 2000);
    setInterval(loadHealth, 5000);
  </script>
</body>
</html>`;
}
