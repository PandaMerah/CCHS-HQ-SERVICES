// Interactive HQ Project & IT Device Request Tracker + Gantt Chart + ExcelJS Export
// Synced with Google Firebase Realtime Database via cloud-store.js

import { saveProjectTracker } from "../shared/cloud-store.js";

export const TRACKER_TABS = [
  { key: "hqProjects", label: "HQ Projects", sheetName: "HQ PROJECT TASK TRACKER", kind: "hq", headerRow: 7 },
  { key: "cpuRequests", label: "CPU Requests", sheetName: "CPU REQUEST LIST TRACKER", kind: "request", staffHeader: "STAFF NAME/PC NAME", headerRow: 6 },
  { key: "laptopRequests", label: "Laptop Requests", sheetName: "LAPTOP REQUEST LIST TRACKER", kind: "request", staffHeader: "STAFF NAME", headerRow: 7 },
  { key: "phoneRequests", label: "Phone Requests", sheetName: "PHONE REQUEST LIST TRACKER", kind: "request", staffHeader: "STAFF NAME", headerRow: 6 },
  { key: "tabRequests", label: "Tab Requests", sheetName: "TAB REQUEST LIST TRACKER", kind: "request", staffHeader: "STAFF NAME", headerRow: 6 },
  { key: "printerRequests", label: "Printer Requests", sheetName: "PRINTER REQUEST LIST TRACKER", kind: "request", staffHeader: "STAFF NAME", headerRow: 6 }
];

const HQ_STAGES = [
  { field: "comparisonStart", label: "1. Model & Features Comparison", durationDays: 7, color: "#38bdf8" },
  { field: "compatibilityStart", label: "2. Check Compatibility", durationDays: 7, color: "#818cf8" },
  { field: "finaliseStart", label: "3. Finalise Brand & Model", durationDays: 7, color: "#a78bfa" },
  { field: "quotationCompareStart", label: "4. 3-Vendor Quotation Compare", durationDays: 7, color: "#f472b6" },
  { field: "quotationApprovalStart", label: "5. Quotation Approval", durationDays: 7, color: "#fb923c" },
  { field: "purchaseOrderStart", label: "6. Purchase Order (PO)", durationDays: 7, color: "#facc15" },
  { field: "deliveryOrderStart", label: "7. Delivery Order (DO)", durationDays: 14, color: "#34d399" },
  { field: "setupTestingStart", label: "8. Setup, Install & Testing", durationDays: 14, color: "#10b981" }
];

let trackerState = null;
let activeTabKey = "hqProjects";
let viewMode = "split"; // 'split' | 'gantt' | 'table'
let filterSearch = "";
let filterAssignee = "";
let filterStatus = "";
let editingItemId = null;

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Convert ISO "2027-01-04" -> "04.01.2027" for Excel & display
export function formatDotDate(isoStr) {
  if (!isoStr) return "";
  const s = String(isoStr).trim();
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
  }
  return s;
}

// Parse either "2027-01-04" or "4.01.2027" into UTC Date ms
function parseDateMs(str) {
  if (!str) return null;
  const s = String(str).trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }
  const dot = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dot) {
    return Date.UTC(Number(dot[3]), Number(dot[2]) - 1, Number(dot[1]));
  }
  return null;
}

function toIsoDate(str) {
  const ms = parseDateMs(str);
  if (ms === null) return "";
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatShortDate(ms) {
  const d = new Date(ms);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

function normalizeStatus(rawStatus, item) {
  const s = String(rawStatus || "").trim().toUpperCase();
  if (s === "DONE" || s === "COMPLETED") return "DONE";
  if (s === "ON HOLD" || s === "HOLD") return "On Hold";
  if (s === "IN PROGRESS" || s === "IN-PROGRESS") return "In Progress";
  if (s === "PENDING") return "Pending";
  if (item && (item.deliveryDate || item.approvalStatus === "Approve")) return "In Progress";
  return "Pending";
}

function getStatusBadgeClass(status) {
  const s = String(status || "").toUpperCase();
  if (s === "DONE") return "pt-badge-done";
  if (s === "IN PROGRESS") return "pt-badge-progress";
  if (s === "ON HOLD") return "pt-badge-hold";
  return "pt-badge-pending";
}

function getTabConfig(tabKey = activeTabKey) {
  return TRACKER_TABS.find(t => t.key === tabKey) || TRACKER_TABS[0];
}

function getActiveList(tabKey = activeTabKey) {
  if (!trackerState) return [];
  return Array.isArray(trackerState[tabKey]) ? trackerState[tabKey] : [];
}

function getFilteredList(tabKey = activeTabKey) {
  const list = getActiveList(tabKey);
  const q = filterSearch.trim().toLowerCase();
  return list.filter(item => {
    const assignee = (item.assignProject || item.taskAssign || "").trim();
    if (filterAssignee && assignee !== filterAssignee) return false;
    const st = normalizeStatus(item.status, item);
    if (filterStatus && st !== filterStatus) return false;
    if (q) {
      const hay = Object.values(item).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function showToast(msg, isError = false) {
  const el = document.getElementById("ptToast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  el.style.background = isError ? "rgba(244, 63, 94, 0.2)" : "rgba(16, 185, 129, 0.2)";
  el.style.borderColor = isError ? "rgba(244, 63, 94, 0.5)" : "rgba(16, 185, 129, 0.5)";
  el.style.color = isError ? "#fda4af" : "#6ee7b7";
  clearTimeout(el._timer);
  el._timer = setTimeout(() => {
    el.style.display = "none";
  }, 3200);
}

function computeSummaryStats() {
  if (!trackerState) return { total: 0, done: 0, inProgress: 0, pending: 0, units: 0 };
  let total = 0;
  let done = 0;
  let inProgress = 0;
  let pending = 0;
  let units = 0;
  for (const tab of TRACKER_TABS) {
    const items = Array.isArray(trackerState[tab.key]) ? trackerState[tab.key] : [];
    for (const item of items) {
      total++;
      const st = normalizeStatus(item.status, item);
      if (st === "DONE") done++;
      else if (st === "In Progress") inProgress++;
      else pending++;
      units += tab.kind === "hq" ? 1 : (Number(item.quantity) || 1);
    }
  }
  return { total, done, inProgress, pending, units };
}

function renderTabs() {
  const container = document.getElementById("ptTabsBar");
  if (!container || !trackerState) return;
  container.innerHTML = TRACKER_TABS.map(tab => {
    const count = Array.isArray(trackerState[tab.key]) ? trackerState[tab.key].length : 0;
    const active = tab.key === activeTabKey ? "active" : "";
    return `
      <button type="button" class="pt-tab-btn ${active}" data-tab="${tab.key}">
        <span>${esc(tab.label)}</span>
        <span class="pt-tab-count">${count}</span>
      </button>
    `;
  }).join("");

  container.querySelectorAll(".pt-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      activeTabKey = btn.dataset.tab;
      filterAssignee = "";
      const sel = document.getElementById("ptFilterAssignee");
      if (sel) sel.value = "";
      renderAll();
    });
  });
}

function renderSummaryKpis() {
  const el = document.getElementById("ptKpiGrid");
  if (!el) return;
  const stats = computeSummaryStats();
  const pct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
  el.innerHTML = `
    <div class="pt-kpi-card">
      <div class="pt-kpi-label">Total Tracked Items</div>
      <div class="pt-kpi-value">${stats.total}</div>
      <div class="pt-kpi-sub">${stats.units} total units / projects</div>
    </div>
    <div class="pt-kpi-card pt-kpi-emerald">
      <div class="pt-kpi-label">Completed (Done)</div>
      <div class="pt-kpi-value">${stats.done}</div>
      <div class="pt-kpi-sub">${pct}% overall completion</div>
    </div>
    <div class="pt-kpi-card pt-kpi-blue">
      <div class="pt-kpi-label">In Progress</div>
      <div class="pt-kpi-value">${stats.inProgress}</div>
      <div class="pt-kpi-sub">Active procurement / setup</div>
    </div>
    <div class="pt-kpi-card pt-kpi-amber">
      <div class="pt-kpi-label">Pending / On Hold</div>
      <div class="pt-kpi-value">${stats.pending}</div>
      <div class="pt-kpi-sub">Awaiting approval or start</div>
    </div>
  `;
}

function renderAssigneeOptions() {
  const sel = document.getElementById("ptFilterAssignee");
  if (!sel) return;
  const list = getActiveList();
  const names = Array.from(new Set(
    list.map(i => (i.assignProject || i.taskAssign || "").trim()).filter(Boolean)
  )).sort();
  const current = filterAssignee;
  sel.innerHTML = `<option value="">All Assignees</option>` +
    names.map(n => `<option value="${esc(n)}" ${n === current ? "selected" : ""}>${esc(n)}</option>`).join("");
}

function renderGantt() {
  const container = document.getElementById("ptGanttContainer");
  if (!container) return;
  if (viewMode === "table") {
    container.style.display = "none";
    return;
  }
  container.style.display = "block";

  const tab = getTabConfig();
  const items = getFilteredList();

  if (items.length === 0) {
    container.innerHTML = `
      <div class="pt-gantt-empty">
        No tasks match the current filter in <strong>${esc(tab.label)}</strong>. Click <strong>+ Add Task</strong> to create one.
      </div>
    `;
    return;
  }

  // Collect all date bounds
  const DAY_MS = 86400000;
  let minMs = Infinity;
  let maxMs = -Infinity;

  const rowSegments = items.map(item => {
    const segments = [];
    if (tab.kind === "hq") {
      for (let idx = 0; idx < HQ_STAGES.length; idx++) {
        const stg = HQ_STAGES[idx];
        const sMs = parseDateMs(item[stg.field]);
        if (sMs !== null) {
          let eMs = null;
          // End at next stage's start date if available, else durationDays
          for (let j = idx + 1; j < HQ_STAGES.length; j++) {
            const nextMs = parseDateMs(item[HQ_STAGES[j].field]);
            if (nextMs !== null && nextMs > sMs) {
              eMs = nextMs;
              break;
            }
          }
          if (eMs === null) {
            const dlMs = parseDateMs(item.completionDeadline);
            eMs = (idx === HQ_STAGES.length - 1 && dlMs && dlMs > sMs)
              ? dlMs
              : sMs + stg.durationDays * DAY_MS;
          }
          segments.push({ label: stg.label, startMs: sMs, endMs: eMs, color: stg.color });
          if (sMs < minMs) minMs = sMs;
          if (eMs > maxMs) maxMs = eMs;
        }
      }
      if (segments.length === 0) {
        const sMs = parseDateMs(item.startDate);
        const eMs = parseDateMs(item.completionDeadline) || (sMs ? sMs + 14 * DAY_MS : null);
        if (sMs) {
          segments.push({ label: "Project Timeline", startMs: sMs, endMs: eMs, color: "#38bdf8" });
          if (sMs < minMs) minMs = sMs;
          if (eMs > maxMs) maxMs = eMs;
        }
      }
    } else {
      // Request tracker 4-stage timeline
      const reqMs = parseDateMs(item.requestOrderDate);
      const appMs = parseDateMs(item.approvalDate);
      const ordMs = parseDateMs(item.itemOrderPrepareDate);
      const recMs = parseDateMs(item.itemReceiveSetupDate);
      const delMs = parseDateMs(item.deliveryDate);

      if (reqMs !== null) {
        const appEnd = appMs && appMs >= reqMs ? Math.max(appMs, reqMs + DAY_MS) : reqMs + 2 * DAY_MS;
        segments.push({ label: "Request & Approval", startMs: reqMs, endMs: appEnd, color: "#f59e0b" });
        if (reqMs < minMs) minMs = reqMs;
        if (appEnd > maxMs) maxMs = appEnd;
      }
      if (ordMs !== null) {
        const ordEnd = recMs && recMs > ordMs ? recMs : ordMs + 5 * DAY_MS;
        segments.push({ label: "Order / Prepare", startMs: ordMs, endMs: ordEnd, color: "#3b82f6" });
        if (ordMs < minMs) minMs = ordMs;
        if (ordEnd > maxMs) maxMs = ordEnd;
      }
      if (recMs !== null) {
        const recEnd = delMs && delMs > recMs ? delMs : recMs + 3 * DAY_MS;
        segments.push({ label: "Receive & Setup", startMs: recMs, endMs: recEnd, color: "#8b5cf6" });
        if (recMs < minMs) minMs = recMs;
        if (recEnd > maxMs) maxMs = recEnd;
      }
      if (delMs !== null) {
        const delEnd = delMs + DAY_MS;
        segments.push({ label: "Delivery", startMs: delMs, endMs: delEnd, color: "#10b981" });
        if (delMs < minMs) minMs = delMs;
        if (delEnd > maxMs) maxMs = delEnd;
      }
    }
    return { item, segments };
  });

  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) {
    const now = Date.now();
    minMs = now - 7 * DAY_MS;
    maxMs = now + 21 * DAY_MS;
  } else {
    minMs -= 2 * DAY_MS;
    maxMs += 3 * DAY_MS;
  }

  const totalSpan = Math.max(maxMs - minMs, 7 * DAY_MS);
  const tickCount = 6;
  const ticks = [];
  for (let i = 0; i <= tickCount; i++) {
    const tMs = minMs + (totalSpan * i) / tickCount;
    ticks.push({ pct: (i / tickCount) * 100, label: formatShortDate(tMs) });
  }

  const nowUtc = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  const todayPct = ((nowUtc - minMs) / totalSpan) * 100;
  const showToday = todayPct >= 0 && todayPct <= 100;

  const legendHtml = tab.kind === "hq"
    ? HQ_STAGES.map(s => `<span class="pt-legend-item"><span class="pt-legend-dot" style="background:${s.color};"></span>${esc(s.label.replace(/^\d+\.\s*/, ""))}</span>`).join("")
    : `
      <span class="pt-legend-item"><span class="pt-legend-dot" style="background:#f59e0b;"></span>Request & Approval</span>
      <span class="pt-legend-item"><span class="pt-legend-dot" style="background:#3b82f6;"></span>Order / Prepare</span>
      <span class="pt-legend-item"><span class="pt-legend-dot" style="background:#8b5cf6;"></span>Receive & Setup</span>
      <span class="pt-legend-item"><span class="pt-legend-dot" style="background:#10b981;"></span>Delivery</span>
    `;

  const rowsHtml = rowSegments.map(({ item, segments }) => {
    const title = tab.kind === "hq"
      ? `${item.hq || ""} — ${item.itemList || ""}`
      : `${item.hqClinic || ""} — ${item.itemList || ""}`;
    const sub = tab.kind === "hq"
      ? `${item.assignProject || "Unassigned"} • ${item.requestReplace || ""}`
      : `${item.staffName || ""} • Qty ${item.quantity || 1} • ${item.taskAssign || "Unassigned"}`;
    const st = normalizeStatus(item.status, item);

    const barsHtml = segments.map(seg => {
      const left = Math.max(0, ((seg.startMs - minMs) / totalSpan) * 100);
      const width = Math.max(1.2, ((seg.endMs - seg.startMs) / totalSpan) * 100);
      const tip = `${seg.label}: ${formatShortDate(seg.startMs)} → ${formatShortDate(seg.endMs)}`;
      return `<div class="pt-gantt-seg" style="left:${left.toFixed(2)}%; width:${width.toFixed(2)}%; background:${seg.color};" title="${esc(tip)}"></div>`;
    }).join("");

    return `
      <div class="pt-gantt-row" data-id="${esc(item.id)}">
        <div class="pt-gantt-label" title="Click to edit ${esc(title)}">
          <div class="pt-gantt-title">${esc(title)}</div>
          <div class="pt-gantt-sub">
            <span>${esc(sub)}</span>
            <span class="pt-badge ${getStatusBadgeClass(st)}">${esc(st)}</span>
          </div>
        </div>
        <div class="pt-gantt-track">
          ${showToday ? `<div class="pt-gantt-today" style="left:${todayPct.toFixed(2)}%;"></div>` : ""}
          ${barsHtml || `<span class="pt-gantt-nodate">No dates set</span>`}
        </div>
      </div>
    `;
  }).join("");

  container.innerHTML = `
    <div class="pt-gantt-header">
      <div style="font-weight:800; font-size:0.86rem; color:var(--cc-sky);">📊 Interactive Gantt Timeline — ${esc(tab.label)}</div>
      <div class="pt-legend">${legendHtml}</div>
    </div>
    <div class="pt-gantt-ruler">
      <div class="pt-gantt-label-head">Task / Location</div>
      <div class="pt-gantt-ticks">
        ${ticks.map((t, idx) => `<span class="pt-tick" style="left:${t.pct}%; transform:translateX(${idx === ticks.length - 1 ? "-100%" : idx === 0 ? "0%" : "-50%"});">${esc(t.label)}</span>`).join("")}
        ${showToday ? `<span class="pt-today-pill" style="left:${todayPct.toFixed(2)}%;">Today</span>` : ""}
      </div>
    </div>
    <div class="pt-gantt-body">
      ${rowsHtml}
    </div>
  `;

  container.querySelectorAll(".pt-gantt-row").forEach(row => {
    row.addEventListener("click", () => openEditModal(row.dataset.id));
  });
}

function renderTable() {
  const container = document.getElementById("ptTableContainer");
  if (!container) return;
  if (viewMode === "gantt") {
    container.style.display = "none";
    return;
  }
  container.style.display = "block";

  const tab = getTabConfig();
  const items = getFilteredList();

  if (items.length === 0) {
    container.innerHTML = `
      <div class="pt-gantt-empty">
        No records found in <strong>${esc(tab.label)}</strong>.
      </div>
    `;
    return;
  }

  if (tab.kind === "hq") {
    container.innerHTML = `
      <div class="pt-table-wrap">
        <table class="pt-table">
          <thead>
            <tr>
              <th>No</th>
              <th>HQ</th>
              <th>Item List</th>
              <th>Type</th>
              <th>Start Date</th>
              <th>Milestone Progress</th>
              <th>Completion Deadline</th>
              <th>Assignee</th>
              <th>Status</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((item, idx) => {
              const st = normalizeStatus(item.status, item);
              const filledStages = HQ_STAGES.filter(s => Boolean(item[s.field])).length;
              return `
                <tr>
                  <td>${item.no || idx + 1}</td>
                  <td><strong>${esc(item.hq)}</strong></td>
                  <td>${esc(item.itemList)}</td>
                  <td><span class="pt-type-pill">${esc(item.requestReplace)}</span></td>
                  <td>${esc(formatDotDate(item.startDate))}</td>
                  <td>
                    <div class="pt-progress-mini">
                      <div class="pt-progress-bar"><span style="width:${Math.round((filledStages / HQ_STAGES.length) * 100)}%;"></span></div>
                      <small>${filledStages}/${HQ_STAGES.length} stages</small>
                    </div>
                  </td>
                  <td>${esc(formatDotDate(item.completionDeadline))}</td>
                  <td><strong>${esc(item.assignProject || "—")}</strong></td>
                  <td>
                    <select class="pt-status-select ${getStatusBadgeClass(st)}" data-id="${esc(item.id)}">
                      <option value="Pending" ${st === "Pending" ? "selected" : ""}>Pending</option>
                      <option value="In Progress" ${st === "In Progress" ? "selected" : ""}>In Progress</option>
                      <option value="DONE" ${st === "DONE" ? "selected" : ""}>DONE</option>
                      <option value="On Hold" ${st === "On Hold" ? "selected" : ""}>On Hold</option>
                    </select>
                  </td>
                  <td style="text-align:right; white-space:nowrap;">
                    <button type="button" class="pt-btn-sm" data-edit="${esc(item.id)}">Edit</button>
                    <button type="button" class="pt-btn-sm pt-btn-del" data-del="${esc(item.id)}">Del</button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="pt-table-wrap">
        <table class="pt-table">
          <thead>
            <tr>
              <th>No</th>
              <th>${esc(tab.staffHeader)}</th>
              <th>HQ / Clinic</th>
              <th>Item List</th>
              <th>Qty</th>
              <th>Type</th>
              <th>Order Date</th>
              <th>Approval</th>
              <th>Stock</th>
              <th>Delivery Date</th>
              <th>Assignee</th>
              <th>Status</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((item, idx) => {
              const st = normalizeStatus(item.status, item);
              return `
                <tr>
                  <td>${item.no || idx + 1}</td>
                  <td><strong>${esc(item.staffName)}</strong></td>
                  <td>${esc(item.hqClinic)}</td>
                  <td>${esc(item.itemList)}</td>
                  <td>${esc(item.quantity || 1)}</td>
                  <td><span class="pt-type-pill">${esc(item.requestReplace)}</span></td>
                  <td>${esc(formatDotDate(item.requestOrderDate))}</td>
                  <td>${esc(item.approvalStatus || "—")}${item.approvalDate ? `<br><small style="color:var(--cc-muted);">${esc(formatDotDate(item.approvalDate))}</small>` : ""}</td>
                  <td>${esc(item.itemStock || "—")}</td>
                  <td>${esc(formatDotDate(item.deliveryDate) || "—")}</td>
                  <td><strong>${esc(item.taskAssign || "—")}</strong></td>
                  <td>
                    <select class="pt-status-select ${getStatusBadgeClass(st)}" data-id="${esc(item.id)}">
                      <option value="Pending" ${st === "Pending" ? "selected" : ""}>Pending</option>
                      <option value="In Progress" ${st === "In Progress" ? "selected" : ""}>In Progress</option>
                      <option value="DONE" ${st === "DONE" ? "selected" : ""}>DONE</option>
                      <option value="On Hold" ${st === "On Hold" ? "selected" : ""}>On Hold</option>
                    </select>
                  </td>
                  <td style="text-align:right; white-space:nowrap;">
                    <button type="button" class="pt-btn-sm" data-edit="${esc(item.id)}">Edit</button>
                    <button type="button" class="pt-btn-sm pt-btn-del" data-del="${esc(item.id)}">Del</button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  container.querySelectorAll(".pt-status-select").forEach(sel => {
    sel.addEventListener("change", async () => {
      await updateItemStatus(sel.dataset.id, sel.value);
    });
  });
  container.querySelectorAll("[data-edit]").forEach(btn => {
    btn.addEventListener("click", () => openEditModal(btn.dataset.edit));
  });
  container.querySelectorAll("[data-del]").forEach(btn => {
    btn.addEventListener("click", () => deleteItem(btn.dataset.del));
  });
}

function renderAll() {
  renderTabs();
  renderSummaryKpis();
  renderAssigneeOptions();
  renderGantt();
  renderTable();
}

async function persistTracker(nextTracker, toastMsg) {
  trackerState = nextTracker;
  renderAll();
  try {
    await saveProjectTracker(nextTracker);
    if (toastMsg) showToast(toastMsg);
  } catch (err) {
    showToast("Saved locally (Firebase sync pending)", true);
  }
}

async function updateItemStatus(itemId, newStatus) {
  if (!trackerState) return;
  const list = [...getActiveList()];
  const idx = list.findIndex(i => i.id === itemId);
  if (idx === -1) return;
  list[idx] = { ...list[idx], status: newStatus };
  const next = { ...trackerState, [activeTabKey]: list };
  await persistTracker(next, `Status updated to "${newStatus}" & synced to Firebase.`);
}

async function deleteItem(itemId) {
  if (!trackerState) return;
  const list = getActiveList().filter(i => i.id !== itemId).map((item, idx) => ({ ...item, no: idx + 1 }));
  const next = { ...trackerState, [activeTabKey]: list };
  await persistTracker(next, "Task removed & synced to Firebase.");
}

function openAddModal() {
  editingItemId = null;
  openTaskModal(null);
}

function openEditModal(itemId) {
  const item = getActiveList().find(i => i.id === itemId);
  if (!item) return;
  editingItemId = itemId;
  openTaskModal(item);
}

function openTaskModal(item) {
  const modal = document.getElementById("ptTaskModal");
  const titleEl = document.getElementById("ptModalTitle");
  const bodyEl = document.getElementById("ptModalFields");
  if (!modal || !titleEl || !bodyEl) return;

  const tab = getTabConfig();
  const isEdit = Boolean(item);
  titleEl.textContent = `${isEdit ? "✎ Edit" : "➕ Add"} — ${tab.label}`;

  if (tab.kind === "hq") {
    const d = item || {
      hq: "", itemList: "", requestReplace: "REPLACE", startDate: "",
      comparisonStart: "", compatibilityStart: "", finaliseStart: "",
      quotationCompareStart: "", quotationApprovalStart: "", purchaseOrderStart: "",
      deliveryOrderStart: "", setupTestingStart: "", completionDeadline: "",
      assignProject: "", status: "Pending"
    };
    bodyEl.innerHTML = `
      <div class="form-grid">
        <div class="form-field"><label>HQ / Category *</label><input type="text" id="ptF_hq" value="${esc(d.hq)}" placeholder="e.g. NETWORKING" required /></div>
        <div class="form-field"><label>Item List *</label><input type="text" id="ptF_itemList" value="${esc(d.itemList)}" placeholder="e.g. FIREWALL" required /></div>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>Request / Replace</label>
          <select id="ptF_requestReplace">
            <option value="REPLACE" ${d.requestReplace === "REPLACE" ? "selected" : ""}>REPLACE</option>
            <option value="REQUEST" ${d.requestReplace === "REQUEST" ? "selected" : ""}>REQUEST</option>
          </select>
        </div>
        <div class="form-field"><label>Assign Project</label><input type="text" id="ptF_assignProject" value="${esc(d.assignProject)}" placeholder="e.g. WYNN / RIZAN" /></div>
      </div>
      <div class="form-grid">
        <div class="form-field"><label>Start Date</label><input type="date" id="ptF_startDate" value="${esc(toIsoDate(d.startDate))}" /></div>
        <div class="form-field"><label>Completion Deadline</label><input type="date" id="ptF_completionDeadline" value="${esc(toIsoDate(d.completionDeadline))}" /></div>
      </div>
      <div class="form-field">
        <label>Project Status</label>
        <select id="ptF_status">
          <option value="Pending" ${normalizeStatus(d.status, d) === "Pending" ? "selected" : ""}>Pending</option>
          <option value="In Progress" ${normalizeStatus(d.status, d) === "In Progress" ? "selected" : ""}>In Progress</option>
          <option value="DONE" ${normalizeStatus(d.status, d) === "DONE" ? "selected" : ""}>DONE</option>
          <option value="On Hold" ${normalizeStatus(d.status, d) === "On Hold" ? "selected" : ""}>On Hold</option>
        </select>
      </div>
      <div style="font-size:0.78rem; font-weight:800; color:var(--cc-sky); text-transform:uppercase; margin:12px 0 8px;">Timeline Process Stage Start Dates</div>
      <div class="form-grid">
        ${HQ_STAGES.map(s => `
          <div class="form-field">
            <label>${esc(s.label)}</label>
            <input type="date" id="ptF_${s.field}" value="${esc(toIsoDate(d[s.field]))}" />
          </div>
        `).join("")}
      </div>
    `;
  } else {
    const d = item || {
      staffName: "", hqClinic: "", itemList: "", quantity: 1, requestReplace: "REQUEST",
      requestOrderDate: "", approvalStatus: "", approvalDate: "", itemStock: "",
      itemOrderPrepareDate: "", itemReceiveSetupDate: "", deliveryDate: "",
      status: "Pending", taskAssign: ""
    };
    bodyEl.innerHTML = `
      <div class="form-grid">
        <div class="form-field"><label>${esc(tab.staffHeader)} *</label><input type="text" id="ptF_staffName" value="${esc(d.staffName)}" placeholder="e.g. Admin / Staff Name" required /></div>
        <div class="form-field"><label>HQ / Clinic *</label><input type="text" id="ptF_hqClinic" value="${esc(d.hqClinic)}" placeholder="e.g. TRX / PMC SILIBIN" required /></div>
      </div>
      <div class="form-grid">
        <div class="form-field"><label>Item List *</label><input type="text" id="ptF_itemList" value="${esc(d.itemList)}" placeholder="e.g. CPU / Laptop" required /></div>
        <div class="form-field"><label>Quantity</label><input type="number" id="ptF_quantity" min="1" value="${esc(d.quantity || 1)}" /></div>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>Request / Replace</label>
          <select id="ptF_requestReplace">
            <option value="REQUEST" ${String(d.requestReplace).toUpperCase() === "REQUEST" ? "selected" : ""}>REQUEST</option>
            <option value="REPLACE" ${String(d.requestReplace).toUpperCase() === "REPLACE" ? "selected" : ""}>REPLACE</option>
          </select>
        </div>
        <div class="form-field"><label>Task Assign</label><input type="text" id="ptF_taskAssign" value="${esc(d.taskAssign)}" placeholder="e.g. RIZAN / IZZUDDIN" /></div>
      </div>
      <div class="form-grid">
        <div class="form-field"><label>Request Order Date</label><input type="date" id="ptF_requestOrderDate" value="${esc(toIsoDate(d.requestOrderDate))}" /></div>
        <div class="form-field">
          <label>Approval Status</label>
          <select id="ptF_approvalStatus">
            <option value="" ${!d.approvalStatus ? "selected" : ""}>— Pending —</option>
            <option value="Approve" ${d.approvalStatus === "Approve" ? "selected" : ""}>Approve</option>
            <option value="Reject" ${d.approvalStatus === "Reject" ? "selected" : ""}>Reject</option>
          </select>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-field"><label>Approval Date (2-day SLA)</label><input type="date" id="ptF_approvalDate" value="${esc(toIsoDate(d.approvalDate))}" /></div>
        <div class="form-field">
          <label>Item Stock</label>
          <select id="ptF_itemStock">
            <option value="" ${!d.itemStock ? "selected" : ""}>— Select —</option>
            <option value="In-Stock" ${d.itemStock === "In-Stock" ? "selected" : ""}>In-Stock</option>
            <option value="Order New" ${d.itemStock === "Order New" ? "selected" : ""}>Order New</option>
          </select>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-field"><label>Item Order/Prepare Date</label><input type="date" id="ptF_itemOrderPrepareDate" value="${esc(toIsoDate(d.itemOrderPrepareDate))}" /></div>
        <div class="form-field"><label>Item Receive & Setup Date</label><input type="date" id="ptF_itemReceiveSetupDate" value="${esc(toIsoDate(d.itemReceiveSetupDate))}" /></div>
      </div>
      <div class="form-grid">
        <div class="form-field"><label>Delivery Date</label><input type="date" id="ptF_deliveryDate" value="${esc(toIsoDate(d.deliveryDate))}" /></div>
        <div class="form-field">
          <label>Status</label>
          <select id="ptF_status">
            <option value="Pending" ${normalizeStatus(d.status, d) === "Pending" ? "selected" : ""}>Pending</option>
            <option value="In Progress" ${normalizeStatus(d.status, d) === "In Progress" ? "selected" : ""}>In Progress</option>
            <option value="DONE" ${normalizeStatus(d.status, d) === "DONE" ? "selected" : ""}>DONE</option>
            <option value="On Hold" ${normalizeStatus(d.status, d) === "On Hold" ? "selected" : ""}>On Hold</option>
          </select>
        </div>
      </div>
    `;
  }

  modal.classList.add("show");
}

function closeTaskModal() {
  const modal = document.getElementById("ptTaskModal");
  if (modal) modal.classList.remove("show");
}

async function handleTaskFormSubmit(e) {
  e.preventDefault();
  if (!trackerState) return;
  const tab = getTabConfig();
  const list = [...getActiveList()];
  const val = (id) => (document.getElementById(id)?.value || "").trim();

  let payload;
  if (tab.kind === "hq") {
    payload = {
      id: editingItemId || `hq-${Date.now()}`,
      no: editingItemId ? (list.find(i => i.id === editingItemId)?.no || list.length + 1) : list.length + 1,
      hq: val("ptF_hq"),
      itemList: val("ptF_itemList"),
      requestReplace: val("ptF_requestReplace"),
      startDate: val("ptF_startDate"),
      comparisonStart: val("ptF_comparisonStart"),
      compatibilityStart: val("ptF_compatibilityStart"),
      finaliseStart: val("ptF_finaliseStart"),
      quotationCompareStart: val("ptF_quotationCompareStart"),
      quotationApprovalStart: val("ptF_quotationApprovalStart"),
      purchaseOrderStart: val("ptF_purchaseOrderStart"),
      deliveryOrderStart: val("ptF_deliveryOrderStart"),
      setupTestingStart: val("ptF_setupTestingStart"),
      completionDeadline: val("ptF_completionDeadline"),
      assignProject: val("ptF_assignProject"),
      status: val("ptF_status")
    };
  } else {
    payload = {
      id: editingItemId || `${tab.key.slice(0, 3)}-${Date.now()}`,
      no: editingItemId ? (list.find(i => i.id === editingItemId)?.no || list.length + 1) : list.length + 1,
      staffName: val("ptF_staffName"),
      hqClinic: val("ptF_hqClinic"),
      itemList: val("ptF_itemList"),
      quantity: Math.max(1, Number(val("ptF_quantity")) || 1),
      requestReplace: val("ptF_requestReplace"),
      requestOrderDate: val("ptF_requestOrderDate"),
      approvalStatus: val("ptF_approvalStatus"),
      approvalDate: val("ptF_approvalDate"),
      itemStock: val("ptF_itemStock"),
      itemOrderPrepareDate: val("ptF_itemOrderPrepareDate"),
      itemReceiveSetupDate: val("ptF_itemReceiveSetupDate"),
      deliveryDate: val("ptF_deliveryDate"),
      status: val("ptF_status"),
      taskAssign: val("ptF_taskAssign")
    };
  }

  if (editingItemId) {
    const idx = list.findIndex(i => i.id === editingItemId);
    if (idx !== -1) list[idx] = payload;
  } else {
    list.push(payload);
  }

  closeTaskModal();
  await persistTracker({ ...trackerState, [tab.key]: list }, `${editingItemId ? "Updated" : "Added"} in ${tab.label} & saved to Firebase.`);
}

// Export all 6 sheets to Excel (.xlsx) in the exact format of the uploaded workbook
async function exportToExcel() {
  if (!trackerState) return;
  const ExcelJS = window.ExcelJS;
  if (!ExcelJS) {
    showToast("Excel export library is still loading. Please try again in a moment.", true);
    return;
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "Careclinics HQ Services";
  wb.created = new Date();

  const headerFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCEAF7" } };
  const thinBorder = {
    top: { style: "thin", color: { argb: "FFBFBFBF" } },
    left: { style: "thin", color: { argb: "FFBFBFBF" } },
    bottom: { style: "thin", color: { argb: "FFBFBFBF" } },
    right: { style: "thin", color: { argb: "FFBFBFBF" } }
  };
  const headerFont = { name: "Calibri", size: 10, bold: true, color: { argb: "FF000000" } };
  const bodyFont = { name: "Calibri", size: 10, color: { argb: "FF000000" } };

  // Sheet 1: HQ PROJECT TASK TRACKER
  {
    const ws = wb.addWorksheet("HQ PROJECT TASK TRACKER");
    ws.mergeCells("E6:O6");
    const bannerCell = ws.getCell("E6");
    bannerCell.value = "TIMELINE PROCESS";
    bannerCell.fill = headerFill;
    bannerCell.font = headerFont;
    bannerCell.alignment = { horizontal: "center", vertical: "middle" };
    bannerCell.border = thinBorder;
    ws.getRow(6).height = 22;

    const headers = [
      "No ",
      "HQ",
      "Item List",
      "Request/Replace",
      "START DATE",
      "COMPARISON MODEL BRAND & FEATURES\n1 WEEKS TIMELINE\nSTART DATE",
      "CHECK COMPABILITY\n1 WEEK TIMELINE\nSTART DATE",
      "FINALISE BRAND & MODEL\n1 WEEK TIMELINE\nSTART DATE",
      "QUOTATION PRICE COMPARISON WITH 3 VENDOR AFTER FINALISE BRAND\n1 WEEK TIMELINE",
      "QUOTATION APPROVAL\n1 WEEK TIMELINE",
      "PURCHASE ORDER\n1 WEEK TIMELINE",
      "DELIVERY ORDER\n2 WEEKS TIMELINE",
      "SETUP INSTALLATION\n& TESTING\n2 WEEKS TIMELINE",
      "DATELINE COMPLETION TOTAL",
      "ASSIGN PROJECT"
    ];
    const hRow = ws.getRow(7);
    hRow.height = 52;
    headers.forEach((text, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = text;
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.border = thinBorder;
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });

    const items = trackerState.hqProjects || [];
    items.forEach((item, idx) => {
      const r = ws.getRow(8 + idx);
      const vals = [
        idx + 1,
        item.hq || "",
        item.itemList || "",
        item.requestReplace || "",
        formatDotDate(item.startDate),
        formatDotDate(item.comparisonStart),
        formatDotDate(item.compatibilityStart),
        formatDotDate(item.finaliseStart),
        formatDotDate(item.quotationCompareStart),
        formatDotDate(item.quotationApprovalStart),
        formatDotDate(item.purchaseOrderStart),
        formatDotDate(item.deliveryOrderStart),
        formatDotDate(item.setupTestingStart),
        formatDotDate(item.completionDeadline),
        item.assignProject || ""
      ];
      vals.forEach((v, i) => {
        const cell = r.getCell(i + 1);
        cell.value = v;
        cell.font = bodyFont;
        cell.border = thinBorder;
        cell.alignment = { horizontal: i === 0 ? "center" : "left", vertical: "middle" };
      });
    });

    const widths = [6, 16, 18, 16, 13, 22, 18, 18, 26, 18, 16, 16, 18, 18, 16];
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  }

  // Sheets 2-6: Request List Trackers
  for (const tab of TRACKER_TABS.filter(t => t.kind === "request")) {
    const ws = wb.addWorksheet(tab.sheetName);
    const hRowNum = tab.headerRow;
    const headers = [
      "No ",
      tab.staffHeader,
      "HQ/Clinic",
      "Item List",
      "Quantity",
      "Request/Replace",
      "Request Order Date",
      "Approval Status",
      "Approval Date\n2 day timeline From Request order date",
      "Item Stock (Order New / In-Stock)",
      "Item Order/Prepare Date\n1 Week Timeline from Approval Date",
      "Item Receive & setup\n1 week Timeline",
      "Delivery Date\n3 days from date Item Receive completion",
      "Status",
      "TASK ASSIGN"
    ];
    const hRow = ws.getRow(hRowNum);
    hRow.height = 46;
    headers.forEach((text, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = text;
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.border = thinBorder;
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });

    const items = trackerState[tab.key] || [];
    items.forEach((item, idx) => {
      const r = ws.getRow(hRowNum + 1 + idx);
      const exportStatus = item.status === "DONE" ? "DONE" : (item.status === "Pending" || item.status === "In Progress" ? "" : (item.status || ""));
      const vals = [
        idx + 1,
        item.staffName || "",
        item.hqClinic || "",
        item.itemList || "",
        Number(item.quantity) || 1,
        item.requestReplace || "",
        formatDotDate(item.requestOrderDate),
        item.approvalStatus || "",
        formatDotDate(item.approvalDate),
        item.itemStock || "",
        formatDotDate(item.itemOrderPrepareDate),
        formatDotDate(item.itemReceiveSetupDate),
        formatDotDate(item.deliveryDate),
        exportStatus,
        item.taskAssign || ""
      ];
      vals.forEach((v, i) => {
        const cell = r.getCell(i + 1);
        cell.value = v;
        cell.font = bodyFont;
        cell.border = thinBorder;
        cell.alignment = { horizontal: (i === 0 || i === 4) ? "center" : "left", vertical: "middle" };
      });
    });

    const widths = [6, 26, 26, 20, 10, 16, 16, 15, 20, 18, 22, 20, 20, 12, 14];
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `HQ_PROJECT_AND_REQUEST_TRACKER_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("Excel workbook exported with all 6 sheets!");
}

export function initProjectTrackerUI() {
  const searchEl = document.getElementById("ptSearchInput");
  const assigneeEl = document.getElementById("ptFilterAssignee");
  const statusEl = document.getElementById("ptFilterStatus");
  const addBtn = document.getElementById("ptBtnAddTask");
  const exportBtn = document.getElementById("ptBtnExportExcel");
  const formEl = document.getElementById("ptTaskForm");
  const closeBtn = document.getElementById("ptBtnCloseModal");
  const cancelBtn = document.getElementById("ptBtnCancelModal");

  searchEl?.addEventListener("input", (e) => { filterSearch = e.target.value; renderGantt(); renderTable(); });
  assigneeEl?.addEventListener("change", (e) => { filterAssignee = e.target.value; renderGantt(); renderTable(); });
  statusEl?.addEventListener("change", (e) => { filterStatus = e.target.value; renderGantt(); renderTable(); });

  document.querySelectorAll("[data-pt-view]").forEach(btn => {
    btn.addEventListener("click", () => {
      viewMode = btn.dataset.ptView;
      document.querySelectorAll("[data-pt-view]").forEach(b => b.classList.toggle("active", b.dataset.ptView === viewMode));
      renderGantt();
      renderTable();
    });
  });

  addBtn?.addEventListener("click", openAddModal);
  exportBtn?.addEventListener("click", exportToExcel);
  formEl?.addEventListener("submit", handleTaskFormSubmit);
  closeBtn?.addEventListener("click", closeTaskModal);
  cancelBtn?.addEventListener("click", closeTaskModal);
}

export function updateProjectTrackerState(nextTracker) {
  if (!nextTracker) return;
  trackerState = nextTracker;
  renderAll();
}
