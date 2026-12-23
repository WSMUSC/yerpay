import {
  CATEGORIES,
  buildGroupChatSummary,
  calculateTripSummary,
  computeExpenseSharesMinor,
  formatMoney,
  fromMinorUnits,
  toMinorUnits,
} from "./settlement.js?v=22";
import {
  clearCloudExpenses,
  deleteCloudExpense,
  deleteCloudTrip,
  getShareableTripUrl,
  getTripIdFromUrl,
  isCloudEnabled,
  saveCloudExpense,
  saveTripMeta,
  setTripIdInUrl,
  subscribeToAllTrips,
  subscribeToTrip,
} from "./cloud.js?v=22";
import {
  GUEST_PALETTE,
  PERMANENT_MEMBERS,
  createEmptyTrip,
  defaultTripName,
  exportTripToFile,
  formatTripDateName,
  loadState,
  saveState,
  uid,
  validateImportedTrip,
} from "./storage.js?v=22";

const THAI_COLLATOR = new Intl.Collator("th");

function sortTravelersAlpha(travelers) {
  return [...(travelers || [])].sort((a, b) => THAI_COLLATOR.compare(a.name, b.name));
}

const PERMANENT_BY_ID = new Map(PERMANENT_MEMBERS.map((m) => [m.id, m]));
const PERMANENT_BY_NAME = new Map(PERMANENT_MEMBERS.map((m) => [m.name, m]));

function getStyleForTraveler(traveler, fallbackIndex = 0) {
  const perm = PERMANENT_BY_ID.get(traveler.id) || PERMANENT_BY_NAME.get(traveler.name);
  const p = perm || GUEST_PALETTE[fallbackIndex % GUEST_PALETTE.length];
  return `--p-color:${p.color};--p-bg:${p.bg};--p-ink:${p.ink}`;
}

function getTravelerStyleMap(trip) {
  const map = new Map();
  let guestIdx = 0;
  trip.travelers.forEach((t) => {
    const isPerm = PERMANENT_BY_ID.has(t.id) || PERMANENT_BY_NAME.has(t.name);
    map.set(t.id, getStyleForTraveler(t, isPerm ? 0 : guestIdx++));
  });
  return map;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function getTodayPasscode() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yy = String(now.getFullYear()).slice(-2);
  return `${dd}${mm}${yy}`;
}

// App State
let state = loadState();
let activeTab = "bills";
let selectedCategory = "food";
let selectedPayerId = null;
let selectedSplitIds = new Set();
let splitMode = "shares"; // "shares" | "equal" | "exact"
let sharesDraft = {};
let exactDraft = {};
let filterPersonId = null; // null = all people
let toastTimer = null;
let unsubscribeCloud = null;
let unsubscribeAllTrips = null;
let subscribedTripId = null;
let pendingPasscodeAction = null; // "create" | "close" | "reopen"
let pendingSettlement = null; // { fromId, toId, fromName, toName, amount, slipDataUrl }
let passcodeDateLabelText = "";
let settingsDateLabelText = "";

// DOM Refs
const el = {
  syncPill: document.getElementById("sync-pill"),
  btnTripsList: document.getElementById("btn-trips-list"),
  currentTripSymbol: document.getElementById("current-trip-symbol"),
  currentTripLabel: document.getElementById("current-trip-label"),
  btnShareTrip: document.getElementById("btn-share-trip"),
  btnSettings: document.getElementById("btn-settings"),

  closedBanner: document.getElementById("closed-banner"),
  btnReopenBanner: document.getElementById("btn-reopen-banner"),

  modalTrips: document.getElementById("modal-trips"),
  btnModalNewTrip: document.getElementById("btn-modal-new-trip"),
  openTripsCount: document.getElementById("open-trips-count"),
  openTripsList: document.getElementById("open-trips-list"),
  closedTripsSection: document.getElementById("closed-trips-section"),
  closedTripsCount: document.getElementById("closed-trips-count"),
  closedTripsList: document.getElementById("closed-trips-list"),

  summaryStrip: document.getElementById("summary-strip"),
  statTotal: document.getElementById("stat-total"),
  statCount: document.getElementById("stat-count"),
  statAvg: document.getElementById("stat-avg"),
  badgeTransfers: document.getElementById("badge-transfers"),

  memberSetup: document.getElementById("member-setup"),
  setupMemberPills: document.getElementById("setup-member-pills"),
  btnSetupAll: document.getElementById("btn-setup-all"),
  btnStartTrip: document.getElementById("btn-start-trip"),

  mainNav: document.getElementById("main-nav"),
  tabs: document.querySelectorAll(".seg-tab"),
  panels: document.querySelectorAll(".panel"),

  quickForm: document.getElementById("quick-form"),
  editExpenseId: document.getElementById("edit-expense-id"),
  inputAmount: document.getElementById("input-amount"),
  btnCancelEdit: document.getElementById("btn-cancel-edit"),
  categoryChips: document.getElementById("category-chips"),
  inputNote: document.getElementById("input-note"),
  payerPills: document.getElementById("payer-pills"),
  splitEqualWrap: document.getElementById("split-equal-wrap"),
  splitPills: document.getElementById("split-pills"),
  sharesInputs: document.getElementById("shares-inputs"),
  exactInputs: document.getElementById("exact-inputs"),
  splitPreviewInline: document.getElementById("split-preview-inline"),
  btnToggleAll: document.getElementById("btn-toggle-all"),
  splitModeBtns: document.querySelectorAll("[data-split-mode]"),
  formError: document.getElementById("form-error"),
  btnSave: document.getElementById("btn-save"),

  listCountLabel: document.getElementById("list-count-label"),
  personFilterPills: document.getElementById("person-filter-pills"),
  personFilterSummary: document.getElementById("person-filter-summary"),
  expensesList: document.getElementById("expenses-list"),

  transfersList: document.getElementById("transfers-list"),
  settleLockNotice: document.getElementById("settle-lock-notice"),
  btnLockToSettle: document.getElementById("btn-lock-to-settle"),
  completedTransfersCard: document.getElementById("completed-transfers-card"),
  completedTransfersCount: document.getElementById("completed-transfers-count"),
  completedTransfersList: document.getElementById("completed-transfers-list"),
  balancesList: document.getElementById("balances-list"),
  btnCopySummary: document.getElementById("btn-copy-summary"),

  modalSettings: document.getElementById("modal-settings"),
  formTripName: document.getElementById("form-trip-name"),
  settingsDateLabel: document.getElementById("settings-date-label"),
  settingsTripName: document.getElementById("settings-trip-name"),
  settingsTripDate: document.getElementById("settings-trip-date"),
  settingsMemberCount: document.getElementById("settings-member-count"),
  settingsPermanentPills: document.getElementById("settings-permanent-pills"),
  settingsGuests: document.getElementById("settings-guests"),
  formAddMember: document.getElementById("form-add-member"),
  inputNewMember: document.getElementById("input-new-member"),
  settingsError: document.getElementById("settings-error"),
  btnToggleStatus: document.getElementById("btn-toggle-status"),
  btnNewTrip: document.getElementById("btn-new-trip"),
  btnExportTrip: document.getElementById("btn-export-trip"),
  inputImportTrip: document.getElementById("input-import-trip"),
  btnClearBills: document.getElementById("btn-clear-bills"),
  btnDeleteTrip: document.getElementById("btn-delete-trip"),

  modalPasscode: document.getElementById("modal-passcode"),
  passcodeTitle: document.getElementById("passcode-title"),
  formPasscode: document.getElementById("form-passcode"),
  passcodeTripNameGroup: document.getElementById("passcode-tripname-group"),
  passcodeDateLabel: document.getElementById("passcode-date-label"),
  passcodeTripName: document.getElementById("passcode-trip-name"),
  passcodeTripDate: document.getElementById("passcode-trip-date"),
  inputPasscode: document.getElementById("input-passcode"),
  passcodeError: document.getElementById("passcode-error"),
  btnPasscodeSubmit: document.getElementById("btn-passcode-submit"),

  modalSettleSlip: document.getElementById("modal-settle-slip"),
  formSettleSlip: document.getElementById("form-settle-slip"),
  settleSlipSummary: document.getElementById("settle-slip-summary"),
  inputSlipFile: document.getElementById("input-slip-file"),
  slipUploadPlaceholder: document.getElementById("slip-upload-placeholder"),
  slipPreviewImg: document.getElementById("slip-preview-img"),
  btnClearSlip: document.getElementById("btn-clear-slip"),

  modalViewSlip: document.getElementById("modal-view-slip"),
  viewSlipTitle: document.getElementById("view-slip-title"),
  viewSlipImg: document.getElementById("view-slip-img"),

  toast: document.getElementById("toast"),
};

function getActiveTrip() {
  let trip = state.trips.find((t) => t.id === state.activeTripId);
  if (!trip) {
    trip = state.trips[0];
    if (!trip) {
      trip = createEmptyTrip(defaultTripName());
      state.trips = [trip];
    }
    state.activeTripId = trip.id;
  }
  return trip;
}

function persist() {
  saveState(state);
}

function getTripStatusInfo(trip) {
  const hasExpenses = Array.isArray(trip.expenses) && trip.expenses.length > 0;
  const summary = hasExpenses ? calculateTripSummary(trip) : null;
  const remaining = summary ? summary.transfers.length : (trip.remainingTransfers ?? 0);
  const expCount = summary ? summary.expenseCount : (trip.expenseCount ?? 0);

  if (trip.status !== "closed") {
    return { symbol: "🟢", label: "เปิดอยู่", cls: "open", title: "เปิดลงบิลอยู่" };
  }
  if (remaining > 0) {
    return { symbol: "🔒", label: `ล็อก · รอโอน ${remaining}`, cls: "pending", title: `ล็อกบิลแล้ว · รอโอน ${remaining} ยอด` };
  }
  if (expCount > 0) {
    return { symbol: "✅", label: "ปิด · โอนครบ", cls: "settled", title: "ปิดทริปและโอนครบแล้ว" };
  }
  return { symbol: "🔒", label: "ปิดแล้ว", cls: "settled", title: "ปิดทริปแล้ว" };
}

async function syncTripMetaToCloud(trip) {
  if (!isCloudEnabled() || !trip) return;
  try {
    const summary = calculateTripSummary(trip);
    trip.totalSpent = summary.totalSpent;
    trip.expenseCount = summary.expenseCount;
    trip.remainingTransfers = summary.transfers.length;
    await saveTripMeta(trip);
  } catch (err) {
    console.error("Cloud sync error:", err);
    showToast("ซิงก์ข้อมูลไม่สำเร็จ (ลองใหม่อีกครั้ง)");
  }
}

async function connectAllTripsStream() {
  if (!isCloudEnabled() || unsubscribeAllTrips) return;
  try {
    unsubscribeAllTrips = await subscribeToAllTrips({
      onUpdate(cloudList) {
        el.syncPill.classList.remove("hidden");
        const localById = new Map(state.trips.map((t) => [t.id, t]));
        const merged = cloudList.map((ct) => {
          const local = localById.get(ct.id);
          return {
            ...ct,
            status: ct.status || "open",
            expenses: local?.expenses || [],
          };
        });
        // Only keep an un-synced local trip if it has already been started
        const activeLocal = localById.get(state.activeTripId);
        if (activeLocal && activeLocal.ready && !merged.some((t) => t.id === activeLocal.id)) {
          merged.unshift(activeLocal);
        }
        if (merged.length > 0) {
          state.trips = merged;
          if (!state.trips.some((t) => t.id === state.activeTripId)) {
            const firstOpen = state.trips.find((t) => t.status !== "closed") || state.trips[0];
            state.activeTripId = firstOpen.id;
            connectCloudForTrip(state.activeTripId);
          }
          persist();
          render();
          if (!el.modalTrips.classList.contains("hidden")) {
            renderTripsModal();
          }
        }
      },
      onError(err) {
        console.error("All trips stream error:", err);
      },
    });
  } catch (err) {
    console.error("Failed to subscribe to all trips:", err);
  }
}

async function connectCloudForTrip(tripId) {
  if (!isCloudEnabled() || !tripId) return;
  if (subscribedTripId === tripId && unsubscribeCloud) return;

  if (unsubscribeCloud) {
    unsubscribeCloud();
    unsubscribeCloud = null;
  }
  subscribedTripId = tripId;
  setTripIdInUrl(tripId);

  try {
    unsubscribeCloud = await subscribeToTrip(tripId, {
      onUpdate(cloudTrip) {
        el.syncPill.classList.remove("hidden");
        const idx = state.trips.findIndex((t) => t.id === cloudTrip.id);
        if (idx >= 0) {
          state.trips[idx] = cloudTrip;
        } else {
          state.trips.unshift(cloudTrip);
        }
        state.activeTripId = cloudTrip.id;
        persist();
        render();
      },
      onNotFound() {
        // Never auto-push an unstarted empty local trip on page load
        const local = state.trips.find((t) => t.id === tripId);
        if (local && local.ready) {
          el.syncPill.classList.remove("hidden");
          saveTripMeta(local).catch(console.error);
          (local.expenses || []).forEach((exp) =>
            saveCloudExpense(local.id, exp).catch(console.error)
          );
        }
      },
      onError(err) {
        console.error("Firestore subscription error:", err);
        showToast("เชื่อมต่อคลาวด์ไม่สำเร็จ");
      },
    });
  } catch (err) {
    console.error("Failed to subscribe to cloud trip:", err);
  }
}

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2200);
}

const SHARE_PRESETS = [0, 1, 2, 3];

function formatShareNum(n) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function resetComposerForTrip(trip, { keepMode = false } = {}) {
  el.editExpenseId.value = "";
  el.inputAmount.value = "";
  el.inputNote.value = "";
  el.btnCancelEdit.classList.add("hidden");
  el.btnSave.textContent = "บันทึก";
  el.formError.classList.add("hidden");

  selectedCategory = "food";
  if (!selectedPayerId || !trip.travelers.some((t) => t.id === selectedPayerId)) {
    selectedPayerId = trip.travelers[0]?.id || null;
  }
  selectedSplitIds = new Set(trip.travelers.map((t) => t.id));
  if (!keepMode) splitMode = "shares";
  sharesDraft = {};
  exactDraft = {};
  trip.travelers.forEach((t) => {
    sharesDraft[t.id] = 1;
    exactDraft[t.id] = "";
  });
}

/* ==================== RENDERING ==================== */

function render() {
  const trip = getActiveTrip();
  if (trip.travelers && trip.travelers.length > 1) {
    trip.travelers = sortTravelersAlpha(trip.travelers);
  }
  const isClosed = trip.status === "closed";

  // Header switcher button
  const statusInfo = getTripStatusInfo(trip);
  el.currentTripSymbol.textContent = statusInfo.symbol;
  el.currentTripSymbol.title = statusInfo.title;
  el.currentTripLabel.textContent = trip.name;

  // Show member setup screen until user picks members & starts the trip
  const needsSetup = !trip.ready || trip.travelers.length < 2;
  el.memberSetup.classList.toggle("hidden", !needsSetup);
  el.summaryStrip.classList.toggle("hidden", needsSetup);
  el.mainNav.classList.toggle("hidden", needsSetup);
  el.panels.forEach((p) => {
    if (needsSetup) p.classList.remove("active");
    else p.classList.toggle("active", p.id === `tab-${activeTab}`);
  });

  if (needsSetup) {
    renderMemberSetup(trip);
    return;
  }

  // Show/hide composer vs closed banner
  el.closedBanner.classList.toggle("hidden", !isClosed);
  el.quickForm.classList.toggle("hidden", isClosed);

  const summary = calculateTripSummary(trip);
  const travelerById = new Map(trip.travelers.map((t) => [t.id, t]));

  // Ensure selections stay valid for active trip
  if (!selectedPayerId || !travelerById.has(selectedPayerId)) {
    selectedPayerId = trip.travelers[0]?.id || null;
  }
  for (const id of Array.from(selectedSplitIds)) {
    if (!travelerById.has(id)) selectedSplitIds.delete(id);
  }
  if (selectedSplitIds.size === 0 && splitMode === "equal") {
    trip.travelers.forEach((t) => selectedSplitIds.add(t.id));
  }
  if (filterPersonId && !travelerById.has(filterPersonId)) {
    filterPersonId = null;
  }
  trip.travelers.forEach((t) => {
    if (sharesDraft[t.id] === undefined) sharesDraft[t.id] = 1;
  });

  // Summary strip
  el.statTotal.textContent = formatMoney(summary.totalSpent, summary.currency);
  el.statCount.textContent = `${summary.expenseCount} รายการ`;
  el.statAvg.textContent = `เฉลี่ย ${formatMoney(summary.avgPerPerson, summary.currency)}/คน`;

  if (summary.transfers.length > 0) {
    el.badgeTransfers.textContent = String(summary.transfers.length);
    el.badgeTransfers.classList.remove("hidden");
  } else {
    el.badgeTransfers.classList.add("hidden");
  }

  renderComposer(trip);
  renderExpensesList(trip, travelerById, summary);
  renderSettle(trip, summary);
}

function renderMemberSetup(trip) {
  const chosenIds = new Set(trip.travelers.map((t) => t.id));
  const allChosen = PERMANENT_MEMBERS.every((m) => chosenIds.has(m.id));
  el.btnSetupAll.textContent = allChosen ? "ล้างทั้งหมด" : "เลือกทุกคน";

  el.setupMemberPills.innerHTML = PERMANENT_MEMBERS.map((m) => {
    const active = chosenIds.has(m.id);
    return `<button type="button" class="pill ${active ? "active" : ""}" style="${getStyleForTraveler(m)}" data-setup-member="${escapeHtml(m.id)}"><span class="person-dot"></span>${escapeHtml(m.name)}</button>`;
  }).join("");

  const count = trip.travelers.length;
  el.btnStartTrip.disabled = count < 2;
  el.btnStartTrip.textContent = count >= 2 ? `เริ่มทริป (${count} คน)` : "เริ่มทริป (เลือกอย่างน้อย 2 คน)";
}

function renderComposer(trip) {
  const styleMap = getTravelerStyleMap(trip);

  // Category chips
  el.categoryChips.querySelectorAll(".chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.cat === selectedCategory);
  });

  // Payer pills
  el.payerPills.innerHTML = trip.travelers
    .map(
      (t) =>
        `<button type="button" class="pill ${t.id === selectedPayerId ? "active" : ""}" style="${styleMap.get(t.id) || ""}" data-payer="${escapeHtml(t.id)}"><span class="person-dot"></span>${escapeHtml(t.name)}</button>`
    )
    .join("");

  // Split mode buttons
  el.splitModeBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.splitMode === splitMode);
  });

  el.splitEqualWrap.classList.toggle("hidden", splitMode !== "equal");
  el.sharesInputs.classList.toggle("hidden", splitMode !== "shares");
  el.exactInputs.classList.toggle("hidden", splitMode !== "exact");

  if (splitMode === "exact") {
    el.exactInputs.innerHTML = trip.travelers
      .map(
        (t) => `
        <div class="exact-item ${(parseFloat(exactDraft[t.id]) || 0) > 0 ? "has-val" : ""}" style="${styleMap.get(t.id) || ""}">
          <span class="inline-person"><span class="person-dot"></span>${escapeHtml(t.name)}</span>
          <input
            type="number"
            inputmode="decimal"
            step="any"
            min="0"
            class="exact-input"
            data-exact="${escapeHtml(t.id)}"
            value="${escapeHtml(exactDraft[t.id] ?? "")}"
            placeholder="0"
          />
        </div>`
      )
      .join("");
  } else if (splitMode === "shares") {
    const amount = parseFloat(el.inputAmount.value) || 0;
    const totalShares = trip.travelers.reduce((sum, t) => sum + (Number(sharesDraft[t.id]) || 0), 0);
    const toolbarHtml = `
      <div class="shares-toolbar">
        <button type="button" class="text-btn" data-shares-all="1">ทุกคน = 1</button>
        <button type="button" class="text-btn" data-shares-all="0">ล้างเป็น 0</button>
      </div>`;
    const rowsHtml = trip.travelers
      .map((t) => {
        const w = Number(sharesDraft[t.id]) || 0;
        const preview = totalShares > 0 && amount > 0 && w > 0 ? formatMoney((amount * w) / totalShares, trip.currency) : "—";
        const isCustom = !SHARE_PRESETS.includes(w);
        const presetBtns = SHARE_PRESETS.map(
          (val) =>
            `<button type="button" class="preset-btn ${w === val ? "active" : ""}" data-share-set="${escapeHtml(t.id)}" data-val="${val}">${val}</button>`
        ).join("");
        const plusBtn = isCustom
          ? `<button type="button" class="preset-btn custom-val" data-share-inc="${escapeHtml(t.id)}" title="เพิ่มอีก 1">${formatShareNum(w)}+</button>`
          : `<button type="button" class="preset-btn" data-share-inc="${escapeHtml(t.id)}" title="เพิ่มอีก 1">+</button>`;

        return `
          <div class="share-row ${w === 0 ? "is-zero" : ""}" style="${styleMap.get(t.id) || ""}">
            <div class="share-left">
              <span class="share-name inline-person"><span class="person-dot"></span>${escapeHtml(t.name)}</span>
              <span class="share-amount" data-share-preview="${escapeHtml(t.id)}">${preview}</span>
            </div>
            <div class="share-presets">
              ${presetBtns}
              ${plusBtn}
            </div>
          </div>`;
      })
      .join("");
    el.sharesInputs.innerHTML = toolbarHtml + rowsHtml;
  } else {
    const allSelected = selectedSplitIds.size === trip.travelers.length;
    el.btnToggleAll.textContent = allSelected ? "ล้างทั้งหมด" : "เลือกทุกคน";
    el.splitPills.innerHTML = trip.travelers
      .map(
        (t) =>
          `<button type="button" class="pill ${selectedSplitIds.has(t.id) ? "active" : ""}" style="${styleMap.get(t.id) || ""}" data-split="${escapeHtml(t.id)}"><span class="person-dot"></span>${escapeHtml(t.name)}</button>`
      )
      .join("");
  }

  updateSplitPreview(trip);
}

function updateSplitPreview(trip) {
  const amount = parseFloat(el.inputAmount.value) || 0;
  const currency = trip.currency || "THB";
  el.splitPreviewInline.classList.remove("status-ok", "status-warn");

  if (splitMode === "exact") {
    const totalMinor = toMinorUnits(amount, currency);
    let assignedMinor = 0;
    for (const t of trip.travelers) {
      assignedMinor += toMinorUnits(parseFloat(exactDraft[t.id]) || 0, currency);
    }
    const diff = totalMinor - assignedMinor;
    if (amount <= 0) {
      el.splitPreviewInline.textContent = "";
    } else if (Math.abs(diff) <= 1) {
      el.splitPreviewInline.textContent = "· ครบยอด ✓";
      el.splitPreviewInline.classList.add("status-ok");
    } else if (diff > 0) {
      el.splitPreviewInline.textContent = `· ขาด ${formatMoney(fromMinorUnits(diff, currency), currency)}`;
      el.splitPreviewInline.classList.add("status-warn");
    } else {
      el.splitPreviewInline.textContent = `· เกิน ${formatMoney(fromMinorUnits(-diff, currency), currency)}`;
      el.splitPreviewInline.classList.add("status-warn");
    }
    return;
  }

  if (splitMode === "shares") {
    const totalShares = trip.travelers.reduce((sum, t) => sum + (Number(sharesDraft[t.id]) || 0), 0);
    if (totalShares <= 0) {
      el.splitPreviewInline.textContent = "· เลือกอย่างน้อย 1 ส่วน";
    } else if (amount > 0) {
      el.splitPreviewInline.textContent = `· รวม ${formatShareNum(totalShares)} ส่วน (${formatMoney(amount / totalShares, currency)}/ส่วน)`;
    } else {
      el.splitPreviewInline.textContent = `· รวม ${formatShareNum(totalShares)} ส่วน`;
    }
    trip.travelers.forEach((t) => {
      const elPrev = el.sharesInputs.querySelector(`[data-share-preview="${CSS.escape(t.id)}"]`);
      if (elPrev) {
        const w = Number(sharesDraft[t.id]) || 0;
        elPrev.textContent = totalShares > 0 && amount > 0 && w > 0 ? formatMoney((amount * w) / totalShares, currency) : "—";
      }
    });
    return;
  }

  const count = selectedSplitIds.size;
  if (count === 0) {
    el.splitPreviewInline.textContent = "· เลือกอย่างน้อย 1 คน";
  } else if (amount > 0) {
    el.splitPreviewInline.textContent = `· ${count} คน (${formatMoney(amount / count, currency)}/คน)`;
  } else {
    el.splitPreviewInline.textContent = `· ${count} คน`;
  }
}

function renderExpensesList(trip, travelerById, summary) {
  const styleMap = getTravelerStyleMap(trip);

  // Render 1-tap person filter pills
  el.personFilterPills.innerHTML =
    `<button type="button" class="filter-pill ${!filterPersonId ? "active" : ""}" data-filter-person="">ทั้งหมด</button>` +
    trip.travelers
      .map(
        (t) =>
          `<button type="button" class="filter-pill ${filterPersonId === t.id ? "active" : ""}" style="${styleMap.get(t.id) || ""}" data-filter-person="${escapeHtml(t.id)}"><span class="person-dot"></span>${escapeHtml(t.name)}</button>`
      )
      .join("");

  // Personal summary bar when a member is selected
  if (filterPersonId) {
    const b = summary.balances.find((x) => x.id === filterPersonId);
    if (b) {
      const cls = b.net > 0.005 ? "pos" : b.net < -0.005 ? "neg" : "zero";
      const valText =
        b.net > 0.005
          ? `จะได้รับคืนอีก ${formatMoney(b.net, summary.currency)}`
          : b.net < -0.005
          ? `ต้องจ่ายอีก ${formatMoney(Math.abs(b.net), summary.currency)}`
          : "ครบแล้ว";
      el.personFilterSummary.setAttribute("style", styleMap.get(b.id) || "");
      el.personFilterSummary.innerHTML = `
        <div class="person-summary-left">
          <span class="person-summary-name inline-person"><span class="person-dot"></span>${escapeHtml(b.name)}</span>
          <span class="person-summary-nums">จ่ายไป ${formatMoney(b.paid, summary.currency)} · ส่วนของตัวเอง ${formatMoney(b.share, summary.currency)}</span>
        </div>
        <span class="balance-val ${cls}">${valText}</span>
      `;
      el.personFilterSummary.classList.remove("hidden");
    }
  } else {
    el.personFilterSummary.classList.add("hidden");
  }

  const allItems = [...trip.expenses].reverse();
  const items = filterPersonId
    ? allItems.filter((exp) => {
        if (exp.paidBy === filterPersonId) return true;
        const shares = computeExpenseSharesMinor(exp, trip.currency);
        return (shares[filterPersonId] || 0) > 0;
      })
    : allItems;

  el.listCountLabel.textContent = items.length ? `${items.length} รายการ` : "";

  if (items.length === 0) {
    const filterName = filterPersonId ? travelerById.get(filterPersonId)?.name : "";
    el.expensesList.innerHTML = `<div class="empty-box">${
      filterName
        ? `ยังไม่มีรายการของ ${escapeHtml(filterName)}`
        : "ยังไม่มีรายการ — ใส่ยอดแล้วกดบันทึกได้เลย"
    }</div>`;
    return;
  }

  el.expensesList.innerHTML = items
    .map((exp) => {
      const cat = CATEGORIES[exp.category] || CATEGORIES.other;
      const payerName = travelerById.get(exp.paidBy)?.name || "?";
      const shares = computeExpenseSharesMinor(exp, trip.currency);
      const splitIds = Object.keys(shares);
      const isSettlement = exp.category === "settlement";

      let subText = "";
      if (isSettlement) {
        const toName = travelerById.get(splitIds[0])?.name || "?";
        subText = `${payerName} โอนให้ ${toName}`;
      } else if (exp.splitMode === "exact") {
        subText = `${payerName} จ่าย · ระบุยอด ${splitIds.length} คน`;
      } else if (exp.splitMode === "shares") {
        const parts = Object.entries(exp.splits || {})
          .filter(([, w]) => Number(w) > 0)
          .map(([id, w]) => `${travelerById.get(id)?.name || "?"}×${w}`);
        subText = `${payerName} จ่าย · สัดส่วน (${parts.join(", ")})`;
      } else if (splitIds.length === trip.travelers.length) {
        subText = `${payerName} จ่าย · หารทุกคน`;
      } else {
        const names = splitIds.map((id) => travelerById.get(id)?.name).filter(Boolean);
        subText = `${payerName} จ่าย · หาร ${names.join(", ")}`;
      }

      const payerStyle = styleMap.get(exp.paidBy) || "";
      let personShareHtml = "";
      if (filterPersonId && !isSettlement && shares[filterPersonId]) {
        const personName = travelerById.get(filterPersonId)?.name || "";
        const personAmt = fromMinorUnits(shares[filterPersonId], trip.currency);
        personShareHtml = `<span class="expense-person-share" style="${styleMap.get(filterPersonId) || ""}">ส่วนของ${escapeHtml(personName)} ${formatMoney(personAmt, trip.currency)}</span>`;
      }

      return `
        <div class="expense-row ${isSettlement ? "is-settlement" : ""}">
          <div class="expense-left">
            <span class="expense-emoji cat-${escapeHtml(exp.category || "other")}">${cat.icon}</span>
            <div class="expense-info">
              <div class="expense-title">${escapeHtml(exp.description)}</div>
              <div class="expense-sub"><span class="inline-person" style="${payerStyle}"><span class="person-dot"></span></span> ${escapeHtml(subText)}</div>
            </div>
          </div>
          <div class="expense-right">
            ${
              exp.slipDataUrl
                ? `<button class="slip-badge-btn" type="button" data-view-slip="${escapeHtml(exp.id)}">🧾 ดูสลิป</button>`
                : ""
            }
            <div class="expense-amount-wrap">
              <span class="expense-amount">${formatMoney(exp.amount, trip.currency)}</span>
              ${personShareHtml}
            </div>
            ${
              trip.status === "closed"
                ? ""
                : `<div class="mini-actions">
              ${isSettlement ? "" : `<button class="mini-btn" data-edit="${escapeHtml(exp.id)}" type="button">แก้</button>`}
              <button class="mini-btn" data-del="${escapeHtml(exp.id)}" type="button" aria-label="ลบ">✕</button>
            </div>`
            }
          </div>
        </div>`;
    })
    .join("");
}

function renderSettle(trip, summary) {
  const styleMap = getTravelerStyleMap(trip);
  const isLockedForSettle = trip.status === "closed";

  el.settleLockNotice.classList.toggle(
    "hidden",
    isLockedForSettle || summary.transfers.length === 0
  );

  if (summary.transfers.length === 0) {
    el.transfersList.innerHTML = `<div class="all-settled">เคลียร์ยอดครบทุกคนแล้ว ✓</div>`;
  } else {
    el.transfersList.innerHTML = summary.transfers
      .map(
        (tr) => `
        <div class="transfer-row">
          <div class="transfer-who">
            <span class="inline-person" style="${styleMap.get(tr.fromId) || ""}"><span class="person-dot"></span>${escapeHtml(tr.fromName)}</span><span class="transfer-arrow">→</span><span class="inline-person" style="${styleMap.get(tr.toId) || ""}"><span class="person-dot"></span>${escapeHtml(tr.toName)}</span>
          </div>
          <div class="transfer-right">
            <span class="transfer-amt">${formatMoney(tr.amount, summary.currency)}</span>
            ${
              isLockedForSettle
                ? `<button
              class="btn-subtle"
              type="button"
              data-settle-from="${escapeHtml(tr.fromId)}"
              data-settle-to="${escapeHtml(tr.toId)}"
              data-settle-amt="${tr.amount}"
            >โอนแล้ว</button>`
                : ""
            }
          </div>
        </div>`
      )
      .join("");
  }

  // Completed settlements list inside สรุปยอด
  const travelerById = new Map(trip.travelers.map((t) => [t.id, t]));
  const completed = [...(trip.expenses || [])]
    .filter((exp) => exp.category === "settlement")
    .reverse();

  el.completedTransfersCard.classList.toggle("hidden", completed.length === 0);
  el.completedTransfersCount.textContent = `${completed.length} รายการ`;
  el.completedTransfersList.innerHTML = completed
    .map((exp) => {
      const toId = Array.isArray(exp.participants) ? exp.participants[0] : Object.keys(exp.splits || {})[0];
      const fromName = travelerById.get(exp.paidBy)?.name || "?";
      const toName = travelerById.get(toId)?.name || "?";
      return `
        <div class="transfer-row is-done">
          <div class="transfer-who">
            <span class="inline-person" style="${styleMap.get(exp.paidBy) || ""}"><span class="person-dot"></span>${escapeHtml(fromName)}</span><span class="transfer-arrow">→</span><span class="inline-person" style="${styleMap.get(toId) || ""}"><span class="person-dot"></span>${escapeHtml(toName)}</span>
          </div>
          <div class="transfer-right">
            ${
              exp.slipDataUrl
                ? `<button class="slip-badge-btn" type="button" data-view-slip="${escapeHtml(exp.id)}">🧾 ดูสลิป</button>`
                : ""
            }
            <span class="transfer-amt">${formatMoney(exp.amount, summary.currency)}</span>
            <button class="mini-btn" type="button" data-undo-settle="${escapeHtml(exp.id)}" title="ยกเลิกการโอน" aria-label="ยกเลิกการโอน">✕</button>
          </div>
        </div>`;
    })
    .join("");

  el.balancesList.innerHTML = summary.balances
    .map((b) => {
      const cls = b.net > 0.005 ? "pos" : b.net < -0.005 ? "neg" : "zero";
      const valText =
        b.net > 0.005
          ? `จะได้รับคืนอีก ${formatMoney(b.net, summary.currency)}`
          : b.net < -0.005
          ? `ต้องจ่ายอีก ${formatMoney(Math.abs(b.net), summary.currency)}`
          : "ครบแล้ว";
      return `
        <div class="balance-row" data-jump-person="${escapeHtml(b.id)}" title="แตะเพื่อดูรายการของ ${escapeHtml(b.name)}">
          <div>
            <div class="balance-name inline-person" style="${styleMap.get(b.id) || ""}"><span class="person-dot"></span>${escapeHtml(b.name)}</div>
            <div class="balance-sub">จ่ายไป ${formatMoney(b.paid, summary.currency)} · ส่วนของตัวเอง ${formatMoney(b.share, summary.currency)}</div>
          </div>
          <div class="balance-val ${cls}">${valText}</div>
        </div>`;
    })
    .join("");
}

const THAI_DATE_PREFIX_RE = /^(\d{1,2}\s+[ก-๙.]+\s+\d{2,4})(?:\s+(.*))?$/;

function splitTripName(fullName) {
  const m = (fullName || "").trim().match(THAI_DATE_PREFIX_RE);
  if (m) {
    return { datePart: m[1], labelPart: (m[2] || "").trim() };
  }
  return { datePart: defaultTripName(), labelPart: (fullName || "").trim() };
}

function combineTripName(datePart, labelPart) {
  const cleanLabel = (labelPart || "").trim();
  return cleanLabel ? `${datePart} ${cleanLabel}` : datePart;
}

function renderSettingsModal(trip) {
  const { datePart, labelPart } = splitTripName(trip.name);
  settingsDateLabelText = datePart;
  el.settingsDateLabel.textContent = datePart;
  el.settingsTripName.value = labelPart;
  el.settingsTripDate.value = todayISO();
  el.settingsMemberCount.textContent = String(trip.travelers.length);
  el.btnToggleStatus.textContent = trip.status === "closed" ? "เปิดทริปอีกครั้ง" : "ปิดทริปนี้";
  el.settingsError.classList.add("hidden");

  const activeIds = new Set(trip.travelers.map((t) => t.id));
  el.settingsPermanentPills.innerHTML = PERMANENT_MEMBERS.map((m) => {
    const on = activeIds.has(m.id);
    return `<button type="button" class="pill ${on ? "active" : ""}" style="${getStyleForTraveler(m)}" data-toggle-perm="${escapeHtml(m.id)}"><span class="person-dot"></span>${escapeHtml(m.name)}</button>`;
  }).join("");

  const guests = trip.travelers.filter((t) => !PERMANENT_BY_ID.has(t.id));
  el.settingsGuests.classList.toggle("hidden", guests.length === 0);
  el.settingsGuests.innerHTML = guests
    .map(
      (t) => `
      <span class="member-tag">
        ${escapeHtml(t.name)}
        <button type="button" data-remove-member="${escapeHtml(t.id)}" aria-label="ลบ ${escapeHtml(t.name)}">&times;</button>
      </span>`
    )
    .join("");
}

function renderTripsModal() {
  const activeId = state.activeTripId;
  const openTrips = state.trips.filter((t) => t.status !== "closed");
  const closedTrips = state.trips.filter((t) => t.status === "closed");

  el.openTripsCount.textContent = `${openTrips.length} ทริป`;
  el.closedTripsCount.textContent = `${closedTrips.length} ทริป`;
  el.closedTripsSection.classList.toggle("hidden", closedTrips.length === 0);

  const renderCard = (t) => {
    const isCurrent = t.id === activeId;
    const isClosed = t.status === "closed";
    const styleMap = getTravelerStyleMap(t);
    const total =
      t.expenses && t.expenses.length > 0
        ? calculateTripSummary(t).totalSpent
        : t.totalSpent || 0;
    const count =
      t.expenses && t.expenses.length > 0
        ? calculateTripSummary(t).expenseCount
        : t.expenseCount || 0;
    const dotsHtml = (t.travelers || [])
      .map(
        (m) =>
          `<span class="person-dot" style="${styleMap.get(m.id) || ""}" title="${escapeHtml(m.name)}"></span>`
      )
      .join("");

    const statusInfo = getTripStatusInfo(t);
    return `
      <button type="button" class="trip-card-btn ${isCurrent ? "is-active" : ""} ${isClosed ? "is-closed" : ""}" data-select-trip="${escapeHtml(t.id)}">
        <div class="trip-card-left">
          <div class="trip-card-name">
            <span class="trip-symbol" title="${escapeHtml(statusInfo.title)}">${statusInfo.symbol}</span>
            <span>${escapeHtml(t.name)}</span>
          </div>
          <div class="trip-card-dots">
            ${dotsHtml || `<span class="trip-card-meta">ยังไม่เลือกสมาชิก</span>`}
          </div>
        </div>
        <div class="trip-card-right">
          <div class="trip-card-total">${formatMoney(total, t.currency || "THB")}</div>
          <span class="trip-status-pill ${statusInfo.cls}">${escapeHtml(statusInfo.label)}</span>
        </div>
      </button>`;
  };

  el.openTripsList.innerHTML = openTrips.length
    ? openTrips.map(renderCard).join("")
    : `<div class="empty-box">ยังไม่มีทริปที่เปิดอยู่</div>`;
  el.closedTripsList.innerHTML = closedTrips.map(renderCard).join("");
}

function compressImageFile(file, maxWidth = 800, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("อ่านไฟล์รูปไม่สำเร็จ"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("ไฟล์รูปไม่ถูกต้อง"));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function openSettleSlipModal({ fromId, toId, fromName, toName, amount, currency }) {
  pendingSettlement = { fromId, toId, fromName, toName, amount, slipDataUrl: null };
  el.settleSlipSummary.innerHTML = `
    ${escapeHtml(fromName)} → ${escapeHtml(toName)}
    <span class="slip-summary-amt">${formatMoney(amount, currency)}</span>
  `;
  el.inputSlipFile.value = "";
  el.slipPreviewImg.src = "";
  el.slipPreviewImg.classList.add("hidden");
  el.slipUploadPlaceholder.classList.remove("hidden");
  el.btnClearSlip.classList.add("hidden");
  el.modalSettleSlip.classList.remove("hidden");
}

function openPasscodeModal(action) {
  pendingPasscodeAction = action;
  el.inputPasscode.value = "";
  el.passcodeError.classList.add("hidden");

  if (action === "create") {
    el.passcodeTitle.textContent = "สร้างทริปใหม่";
    el.passcodeTripNameGroup.classList.remove("hidden");
    const todayLabel = defaultTripName();
    passcodeDateLabelText = todayLabel;
    el.passcodeDateLabel.textContent = todayLabel;
    el.passcodeTripName.value = "";
    el.passcodeTripDate.value = todayISO();
    el.passcodeTripName.required = false;
    el.btnPasscodeSubmit.textContent = "สร้างทริป";
  } else if (action === "reopen") {
    el.passcodeTitle.textContent = "ยืนยันเปิดลงบิลอีกครั้ง";
    el.passcodeTripNameGroup.classList.add("hidden");
    el.passcodeTripName.required = false;
    el.btnPasscodeSubmit.textContent = "ปลดล็อกทริป";
  } else {
    el.passcodeTitle.textContent = "ยืนยันล็อกบิล / ปิดทริป";
    el.passcodeTripNameGroup.classList.add("hidden");
    el.passcodeTripName.required = false;
    el.btnPasscodeSubmit.textContent = "ล็อกบิลเพื่อโอน";
  }

  el.modalPasscode.classList.remove("hidden");
  el.inputPasscode.focus();
}

function toggleTripStatus() {
  const trip = getActiveTrip();
  if (!trip) return;
  openPasscodeModal(trip.status === "closed" ? "reopen" : "close");
}

function createNewTripPrompt() {
  openPasscodeModal("create");
}

/* ==================== EVENTS ==================== */

function bindEvents() {
  // Member setup screen (tap to toggle permanent members in/out)
  el.setupMemberPills.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-setup-member]");
    if (!btn) return;
    const trip = getActiveTrip();
    const id = btn.dataset.setupMember;
    const exists = trip.travelers.some((t) => t.id === id);
    if (exists) {
      trip.travelers = trip.travelers.filter((t) => t.id !== id);
    } else {
      const m = PERMANENT_BY_ID.get(id);
      if (m) trip.travelers.push({ id: m.id, name: m.name });
      // Keep canonical permanent order
      trip.travelers.sort(
        (a, b) =>
          PERMANENT_MEMBERS.findIndex((x) => x.id === a.id) -
          PERMANENT_MEMBERS.findIndex((x) => x.id === b.id)
      );
    }
    persist();
    renderMemberSetup(trip);
  });

  el.btnSetupAll.addEventListener("click", () => {
    const trip = getActiveTrip();
    const allChosen = PERMANENT_MEMBERS.every((m) => trip.travelers.some((t) => t.id === m.id));
    trip.travelers = allChosen ? [] : PERMANENT_MEMBERS.map((m) => ({ id: m.id, name: m.name }));
    persist();
    renderMemberSetup(trip);
  });

  el.btnStartTrip.addEventListener("click", () => {
    const trip = getActiveTrip();
    if (trip.travelers.length < 2) return;
    trip.ready = true;
    persist();
    syncTripMetaToCloud(trip);
    resetComposerForTrip(trip);
    render();
    el.inputAmount.focus();
  });

  // Share trip link
  el.btnShareTrip.addEventListener("click", async () => {
    const trip = getActiveTrip();
    if (!trip) return;
    if (!isCloudEnabled()) {
      showToast("ยังไม่ได้ต่อ Firebase (ใส่ config ใน js/firebase-config.js ก่อน)");
      return;
    }
    await syncTripMetaToCloud(trip);
    const shareUrl = getShareableTripUrl(trip.id);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `เย๋ร์Pay — ${trip.name}`,
          text: `มาช่วยกันลงบิลทริป "${trip.name}" ใน เย๋ร์Pay`,
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or share failed; fall back to copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast("คัดลอกลิงก์ทริปแล้ว ส่งเข้าแชทกลุ่มได้เลย!");
    } catch {
      window.prompt("คัดลอกลิงก์ทริปนี้:", shareUrl);
    }
  });

  // Tabs
  el.tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      activeTab = tab.dataset.tab;
      el.tabs.forEach((t) => {
        const on = t.dataset.tab === activeTab;
        t.classList.toggle("active", on);
        t.setAttribute("aria-selected", String(on));
      });
      el.panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${activeTab}`));
    });
  });

  // Trips modal switcher
  el.btnTripsList.addEventListener("click", () => {
    renderTripsModal();
    el.modalTrips.classList.remove("hidden");
  });

  el.modalTrips.addEventListener("click", (e) => {
    if (e.target === el.modalTrips) {
      el.modalTrips.classList.add("hidden");
      return;
    }
    const card = e.target.closest("[data-select-trip]");
    if (!card) return;
    state.activeTripId = card.dataset.selectTrip;
    persist();
    resetComposerForTrip(getActiveTrip());
    el.modalTrips.classList.add("hidden");
    render();
    connectCloudForTrip(state.activeTripId);
  });

  el.btnModalNewTrip.addEventListener("click", createNewTripPrompt);
  el.btnToggleStatus.addEventListener("click", toggleTripStatus);
  el.btnReopenBanner.addEventListener("click", toggleTripStatus);
  el.btnLockToSettle.addEventListener("click", toggleTripStatus);

function parseDateInputToThaiLabel(dateInputEl) {
  const val = dateInputEl.value;
  if (!val) return "";
  const [y, m, d] = val.split("-").map(Number);
  return formatTripDateName(new Date(y, m - 1, d));
}

  // Passcode modal backdrop, calendar picker & submit
  el.modalPasscode.addEventListener("click", (e) => {
    if (e.target === el.modalPasscode) el.modalPasscode.classList.add("hidden");
  });

  el.passcodeTripDate.addEventListener("click", () => {
    if (typeof el.passcodeTripDate.showPicker === "function") {
      try {
        el.passcodeTripDate.showPicker();
      } catch {
        // Native click handles it
      }
    }
  });

  el.passcodeTripDate.addEventListener("change", () => {
    const label = parseDateInputToThaiLabel(el.passcodeTripDate);
    if (label) {
      passcodeDateLabelText = label;
      el.passcodeDateLabel.textContent = label;
    }
  });

  el.settingsTripDate.addEventListener("click", () => {
    if (typeof el.settingsTripDate.showPicker === "function") {
      try {
        el.settingsTripDate.showPicker();
      } catch {
        // Native click handles it
      }
    }
  });

  el.settingsTripDate.addEventListener("change", () => {
    const label = parseDateInputToThaiLabel(el.settingsTripDate);
    if (label) {
      settingsDateLabelText = label;
      el.settingsDateLabel.textContent = label;
    }
  });

  el.formPasscode.addEventListener("submit", (e) => {
    e.preventDefault();
    const entered = el.inputPasscode.value.trim();
    if (entered !== getTodayPasscode()) {
      el.passcodeError.textContent = "รหัสไม่ถูกต้อง";
      el.passcodeError.classList.remove("hidden");
      el.inputPasscode.select();
      return;
    }

    if (pendingPasscodeAction === "create") {
      const name = combineTripName(passcodeDateLabelText || defaultTripName(), el.passcodeTripName.value);
      const trip = createEmptyTrip(name);
      state.trips.unshift(trip);
      state.activeTripId = trip.id;
      persist();
      syncTripMetaToCloud(trip);
      connectCloudForTrip(trip.id);
      resetComposerForTrip(trip);
      el.modalPasscode.classList.add("hidden");
      el.modalSettings.classList.add("hidden");
      el.modalTrips.classList.add("hidden");
      render();
      showToast(`สร้าง "${trip.name}" แล้ว`);
    } else if (pendingPasscodeAction === "close") {
      const trip = getActiveTrip();
      if (trip) {
        trip.status = "closed";
        persist();
        syncTripMetaToCloud(trip);
        el.modalPasscode.classList.add("hidden");
        el.modalSettings.classList.add("hidden");
        render();
        showToast("ล็อกการลงบิลแล้ว — โอนคืนได้เลย");
      }
    } else if (pendingPasscodeAction === "reopen") {
      const trip = getActiveTrip();
      if (trip) {
        trip.status = "open";
        persist();
        syncTripMetaToCloud(trip);
        el.modalPasscode.classList.add("hidden");
        el.modalSettings.classList.add("hidden");
        render();
        showToast("เปิดลงบิลอีกครั้งแล้ว");
      }
    }
    pendingPasscodeAction = null;
  });

  // Amount live preview
  el.inputAmount.addEventListener("input", () => updateSplitPreview(getActiveTrip()));

  // Category chips
  el.categoryChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    selectedCategory = chip.dataset.cat;
    renderComposer(getActiveTrip());
  });

  // Payer pills
  el.payerPills.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-payer]");
    if (!pill) return;
    selectedPayerId = pill.dataset.payer;
    renderComposer(getActiveTrip());
  });

  // Split pills
  el.splitPills.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-split]");
    if (!pill) return;
    const id = pill.dataset.split;
    if (selectedSplitIds.has(id)) selectedSplitIds.delete(id);
    else selectedSplitIds.add(id);
    renderComposer(getActiveTrip());
  });

  // Exact inputs
  el.exactInputs.addEventListener("input", (e) => {
    const id = e.target.dataset.exact;
    if (!id) return;
    exactDraft[id] = e.target.value;
    const item = e.target.closest(".exact-item");
    if (item) item.classList.toggle("has-val", (parseFloat(e.target.value) || 0) > 0);
    updateSplitPreview(getActiveTrip());
  });

  // Toggle all / clear
  el.btnToggleAll.addEventListener("click", () => {
    const trip = getActiveTrip();
    if (selectedSplitIds.size === trip.travelers.length) {
      selectedSplitIds.clear();
    } else {
      selectedSplitIds = new Set(trip.travelers.map((t) => t.id));
    }
    renderComposer(trip);
  });

  // Split mode switcher
  el.splitModeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      splitMode = btn.dataset.splitMode;
      el.formError.classList.add("hidden");
      renderComposer(getActiveTrip());
    });
  });

  // Shares 1-tap presets & quick reset
  el.sharesInputs.addEventListener("click", (e) => {
    const allBtn = e.target.closest("[data-shares-all]");
    if (allBtn) {
      const val = Number(allBtn.dataset.sharesAll);
      getActiveTrip().travelers.forEach((t) => (sharesDraft[t.id] = val));
      renderComposer(getActiveTrip());
      return;
    }
    const setBtn = e.target.closest("[data-share-set]");
    if (setBtn) {
      sharesDraft[setBtn.dataset.shareSet] = Number(setBtn.dataset.val);
      renderComposer(getActiveTrip());
      return;
    }
    const incBtn = e.target.closest("[data-share-inc]");
    if (incBtn) {
      const id = incBtn.dataset.shareInc;
      const cur = Math.floor(Number(sharesDraft[id]) || 0);
      sharesDraft[id] = Math.min(20, cur + 1);
      renderComposer(getActiveTrip());
    }
  });

  // Cancel edit
  el.btnCancelEdit.addEventListener("click", () => {
    resetComposerForTrip(getActiveTrip());
    render();
  });

  // Save expense
  el.quickForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const trip = getActiveTrip();
    const amount = parseFloat(el.inputAmount.value);
    const showErr = (msg) => {
      el.formError.textContent = msg;
      el.formError.classList.remove("hidden");
    };

    if (!amount || amount <= 0) return showErr("กรุณาใส่จำนวนเงิน");
    if (!selectedPayerId) return showErr("กรุณาเลือกคนจ่าย");

    const catInfo = CATEGORIES[selectedCategory] || CATEGORIES.other;
    const description = el.inputNote.value.trim() || catInfo.label;

    const existingExp = el.editExpenseId.value
      ? trip.expenses.find((x) => x.id === el.editExpenseId.value)
      : null;

    const expenseData = {
      id: el.editExpenseId.value || uid("exp"),
      description,
      amount: Math.round(amount * 100) / 100,
      paidBy: selectedPayerId,
      category: selectedCategory,
      date: todayISO(),
      splitMode,
      createdAt: existingExp?.createdAt || Date.now(),
    };

    if (splitMode === "exact") {
      const totalMinor = toMinorUnits(amount, trip.currency);
      let assignedMinor = 0;
      const splits = {};
      for (const t of trip.travelers) {
        const val = parseFloat(exactDraft[t.id]) || 0;
        if (val > 0) {
          splits[t.id] = val;
          assignedMinor += toMinorUnits(val, trip.currency);
        }
      }
      if (Math.abs(totalMinor - assignedMinor) > 1) {
        return showErr("ยอดที่ระบุแต่ละคนต้องรวมกันเท่ากับยอดบิล");
      }
      expenseData.splits = splits;
    } else if (splitMode === "shares") {
      const splits = {};
      let totalW = 0;
      for (const t of trip.travelers) {
        const w = Number(sharesDraft[t.id]) || 0;
        if (w > 0) {
          splits[t.id] = w;
          totalW += w;
        }
      }
      if (totalW <= 0) return showErr("เลือกสัดส่วนอย่างน้อย 1 ส่วน");
      expenseData.splits = splits;
    } else {
      const participants = Array.from(selectedSplitIds);
      if (participants.length === 0) return showErr("เลือกคนหารอย่างน้อย 1 คน");
      expenseData.participants = participants;
    }

    const idx = trip.expenses.findIndex((x) => x.id === expenseData.id);
    if (idx >= 0) {
      trip.expenses[idx] = expenseData;
      showToast("แก้ไขรายการแล้ว");
    } else {
      trip.expenses.push(expenseData);
      showToast(`บันทึก ${formatMoney(expenseData.amount, trip.currency)} แล้ว`);
    }

    persist();
    if (isCloudEnabled()) {
      saveCloudExpense(trip.id, expenseData).catch(console.error);
      syncTripMetaToCloud(trip);
    }
    const lastPayer = selectedPayerId;
    resetComposerForTrip(trip, { keepMode: true });
    selectedPayerId = lastPayer; // keep last payer & split mode convenient for rapid entry
    render();
    el.inputAmount.focus();
  });

  // 1-tap filter by person above expense list
  el.personFilterPills.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter-person]");
    if (!btn) return;
    const id = btn.dataset.filterPerson || null;
    filterPersonId = filterPersonId === id ? null : id;
    render();
  });

  // Tap a person in สรุปแต่ละคน to jump to their filtered bills
  el.balancesList.addEventListener("click", (e) => {
    const row = e.target.closest("[data-jump-person]");
    if (!row) return;
    filterPersonId = row.dataset.jumpPerson;
    activeTab = "bills";
    el.tabs.forEach((t) => {
      const on = t.dataset.tab === activeTab;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    el.panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${activeTab}`));
    render();
    el.personFilterPills.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  // Edit / Delete / View Slip from list
  el.expensesList.addEventListener("click", (e) => {
    const trip = getActiveTrip();
    const slipBtn = e.target.closest("[data-view-slip]");
    if (slipBtn) {
      const exp = trip.expenses.find((x) => x.id === slipBtn.dataset.viewSlip);
      if (exp?.slipDataUrl) {
        el.viewSlipTitle.textContent = exp.description || "สลิปโอนเงิน";
        el.viewSlipImg.src = exp.slipDataUrl;
        el.modalViewSlip.classList.remove("hidden");
      }
      return;
    }
    const editBtn = e.target.closest("[data-edit]");
    const delBtn = e.target.closest("[data-del]");

    if (editBtn) {
      const exp = trip.expenses.find((x) => x.id === editBtn.dataset.edit);
      if (!exp) return;
      el.editExpenseId.value = exp.id;
      el.inputAmount.value = exp.amount;
      const catLabel = (CATEGORIES[exp.category] || CATEGORIES.other).label;
      el.inputNote.value = exp.description === catLabel ? "" : exp.description;
      selectedCategory = exp.category || "food";
      selectedPayerId = exp.paidBy;
      splitMode = exp.splitMode || "equal";
      if (splitMode === "exact") {
        exactDraft = {};
        trip.travelers.forEach((t) => (exactDraft[t.id] = exp.splits?.[t.id] ?? ""));
      } else if (splitMode === "shares") {
        sharesDraft = {};
        trip.travelers.forEach((t) => (sharesDraft[t.id] = exp.splits?.[t.id] ?? 0));
      } else {
        selectedSplitIds = new Set(exp.participants || []);
      }
      el.btnCancelEdit.classList.remove("hidden");
      el.btnSave.textContent = "อัปเดต";
      el.formError.classList.add("hidden");
      renderComposer(trip);
      window.scrollTo({ top: 0, behavior: "smooth" });
      el.inputAmount.focus();
    } else if (delBtn) {
      const delId = delBtn.dataset.del;
      trip.expenses = trip.expenses.filter((x) => x.id !== delId);
      persist();
      if (isCloudEnabled()) {
        deleteCloudExpense(trip.id, delId).catch(console.error);
        syncTripMetaToCloud(trip);
      }
      render();
      showToast("ลบรายการแล้ว");
    }
  });

  // Mark settlement paid (opens slip upload modal, only allowed after logging is locked)
  el.transfersList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-settle-from]");
    if (!btn) return;
    const trip = getActiveTrip();
    if (trip.status !== "closed") return;
    const fromId = btn.dataset.settleFrom;
    const toId = btn.dataset.settleTo;
    const amount = parseFloat(btn.dataset.settleAmt);
    const fromName = trip.travelers.find((t) => t.id === fromId)?.name || "";
    const toName = trip.travelers.find((t) => t.id === toId)?.name || "";

    openSettleSlipModal({ fromId, toId, fromName, toName, amount, currency: trip.currency });
  });

  // View slip or undo a completed transfer inside สรุปยอด
  el.completedTransfersList.addEventListener("click", (e) => {
    const trip = getActiveTrip();
    const slipBtn = e.target.closest("[data-view-slip]");
    if (slipBtn) {
      const exp = trip.expenses.find((x) => x.id === slipBtn.dataset.viewSlip);
      if (exp?.slipDataUrl) {
        el.viewSlipTitle.textContent = exp.description || "สลิปโอนเงิน";
        el.viewSlipImg.src = exp.slipDataUrl;
        el.modalViewSlip.classList.remove("hidden");
      }
      return;
    }
    const undoBtn = e.target.closest("[data-undo-settle]");
    if (undoBtn) {
      if (!window.confirm("ยกเลิกรายการโอนนี้?")) return;
      const delId = undoBtn.dataset.undoSettle;
      trip.expenses = trip.expenses.filter((x) => x.id !== delId);
      persist();
      if (isCloudEnabled()) {
        deleteCloudExpense(trip.id, delId).catch(console.error);
        syncTripMetaToCloud(trip);
      }
      render();
      showToast("ยกเลิกรายการโอนแล้ว");
    }
  });

  // Slip modal interactions
  el.modalSettleSlip.addEventListener("click", (e) => {
    if (e.target === el.modalSettleSlip) el.modalSettleSlip.classList.add("hidden");
  });

  el.modalViewSlip.addEventListener("click", (e) => {
    if (e.target === el.modalViewSlip) el.modalViewSlip.classList.add("hidden");
  });

  el.inputSlipFile.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !pendingSettlement) return;
    try {
      const dataUrl = await compressImageFile(file);
      pendingSettlement.slipDataUrl = dataUrl;
      el.slipPreviewImg.src = dataUrl;
      el.slipPreviewImg.classList.remove("hidden");
      el.slipUploadPlaceholder.classList.add("hidden");
      el.btnClearSlip.classList.remove("hidden");
    } catch (err) {
      showToast(err.message || "โหลดรูปไม่สำเร็จ");
    }
  });

  el.btnClearSlip.addEventListener("click", () => {
    if (pendingSettlement) pendingSettlement.slipDataUrl = null;
    el.inputSlipFile.value = "";
    el.slipPreviewImg.src = "";
    el.slipPreviewImg.classList.add("hidden");
    el.slipUploadPlaceholder.classList.remove("hidden");
    el.btnClearSlip.classList.add("hidden");
  });

  el.formSettleSlip.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!pendingSettlement) return;
    const trip = getActiveTrip();
    const { fromId, toId, fromName, toName, amount, slipDataUrl } = pendingSettlement;

    const settleExpense = {
      id: uid("settle"),
      description: `โอนคืน ${fromName} → ${toName}`,
      amount,
      paidBy: fromId,
      category: "settlement",
      date: todayISO(),
      splitMode: "equal",
      participants: [toId],
      createdAt: Date.now(),
    };
    if (slipDataUrl) {
      settleExpense.slipDataUrl = slipDataUrl;
    }

    trip.expenses.push(settleExpense);
    persist();
    if (isCloudEnabled()) {
      saveCloudExpense(trip.id, settleExpense).catch(console.error);
      syncTripMetaToCloud(trip);
    }
    pendingSettlement = null;
    el.modalSettleSlip.classList.add("hidden");
    render();
    showToast(
      slipDataUrl
        ? `บันทึกการโอน ${formatMoney(amount, trip.currency)} พร้อมสลิปแล้ว`
        : `บันทึกการโอน ${formatMoney(amount, trip.currency)} แล้ว`
    );
  });

  // Copy summary for LINE / chat
  el.btnCopySummary.addEventListener("click", async () => {
    const trip = getActiveTrip();
    const text = buildGroupChatSummary(trip, calculateTripSummary(trip));
    try {
      await navigator.clipboard.writeText(text);
      showToast("คัดลอกสรุปส่งแชทแล้ว");
    } catch {
      window.prompt("คัดลอกข้อความนี้:", text);
    }
  });

  // Settings Modal
  el.btnSettings.addEventListener("click", () => {
    renderSettingsModal(getActiveTrip());
    el.modalSettings.classList.remove("hidden");
  });

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close)?.classList.add("hidden");
    });
  });

  el.modalSettings.addEventListener("click", (e) => {
    if (e.target === el.modalSettings) el.modalSettings.classList.add("hidden");
  });

  el.formTripName.addEventListener("submit", (e) => {
    e.preventDefault();
    const trip = getActiveTrip();
    const name = combineTripName(settingsDateLabelText || defaultTripName(), el.settingsTripName.value);
    trip.name = name;
    persist();
    syncTripMetaToCloud(trip);
    render();
    showToast("เปลี่ยนชื่อทริปแล้ว");
  });

  el.formAddMember.addEventListener("submit", (e) => {
    e.preventDefault();
    const trip = getActiveTrip();
    const name = el.inputNewMember.value.trim();
    if (!name) return;
    if (trip.travelers.some((t) => t.name === name)) {
      el.settingsError.textContent = `มี "${name}" อยู่แล้ว`;
      el.settingsError.classList.remove("hidden");
      return;
    }
    const newPerson = { id: uid("p"), name };
    trip.travelers.push(newPerson);
    trip.travelers = sortTravelersAlpha(trip.travelers);
    selectedSplitIds.add(newPerson.id);
    exactDraft[newPerson.id] = "";
    el.inputNewMember.value = "";
    persist();
    syncTripMetaToCloud(trip);
    renderSettingsModal(trip);
    render();
    showToast(`เพิ่ม ${name} แล้ว`);
  });

  // Toggle permanent member inside Settings
  el.settingsPermanentPills.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-toggle-perm]");
    if (!btn) return;
    const trip = getActiveTrip();
    const id = btn.dataset.togglePerm;
    const exists = trip.travelers.some((t) => t.id === id);

    if (exists) {
      if (trip.travelers.length <= 2 && trip.ready) {
        el.settingsError.textContent = "ต้องมีสมาชิกอย่างน้อย 2 คน";
        el.settingsError.classList.remove("hidden");
        return;
      }
      const used = trip.expenses.some(
        (exp) =>
          exp.paidBy === id ||
          (exp.participants && exp.participants.includes(id)) ||
          (exp.splits && Object.prototype.hasOwnProperty.call(exp.splits, id))
      );
      if (used) {
        el.settingsError.textContent = "เอาออกไม่ได้เพราะมีชื่ออยู่ในรายการบิลแล้ว";
        el.settingsError.classList.remove("hidden");
        return;
      }
      trip.travelers = trip.travelers.filter((t) => t.id !== id);
      selectedSplitIds.delete(id);
    } else {
      const m = PERMANENT_BY_ID.get(id);
      if (m) {
        trip.travelers.push({ id: m.id, name: m.name });
        trip.travelers = sortTravelersAlpha(trip.travelers);
        selectedSplitIds.add(m.id);
        sharesDraft[m.id] = 1;
        exactDraft[m.id] = "";
      }
    }
    el.settingsError.classList.add("hidden");
    persist();
    syncTripMetaToCloud(trip);
    renderSettingsModal(trip);
    render();
  });

  el.settingsGuests.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-member]");
    if (!btn) return;
    const trip = getActiveTrip();
    const id = btn.dataset.removeMember;
    if (trip.travelers.length <= 2 && trip.ready) {
      el.settingsError.textContent = "ต้องมีสมาชิกอย่างน้อย 2 คน";
      el.settingsError.classList.remove("hidden");
      return;
    }
    const used = trip.expenses.some(
      (exp) =>
        exp.paidBy === id ||
        (exp.participants && exp.participants.includes(id)) ||
        (exp.splits && Object.prototype.hasOwnProperty.call(exp.splits, id))
    );
    if (used) {
      el.settingsError.textContent = "ลบไม่ได้เพราะมีชื่ออยู่ในรายการบิลแล้ว";
      el.settingsError.classList.remove("hidden");
      return;
    }
    trip.travelers = trip.travelers.filter((t) => t.id !== id);
    selectedSplitIds.delete(id);
    persist();
    syncTripMetaToCloud(trip);
    renderSettingsModal(trip);
    render();
    showToast("ลบสมาชิกแล้ว");
  });

  el.btnNewTrip.addEventListener("click", createNewTripPrompt);

  el.btnExportTrip.addEventListener("click", () => {
    exportTripToFile(getActiveTrip());
    showToast("Export ไฟล์แล้ว");
  });

  el.inputImportTrip.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = validateImportedTrip(JSON.parse(await file.text()));
      state.trips.unshift(imported);
      state.activeTripId = imported.id;
      persist();
      resetComposerForTrip(imported);
      el.modalSettings.classList.add("hidden");
      render();
      showToast(`นำเข้า "${imported.name}" แล้ว`);
    } catch (err) {
      el.settingsError.textContent = err.message || "นำเข้าไฟล์ไม่สำเร็จ";
      el.settingsError.classList.remove("hidden");
    } finally {
      el.inputImportTrip.value = "";
    }
  });

  el.btnClearBills.addEventListener("click", () => {
    const trip = getActiveTrip();
    if (!trip.expenses.length) return;
    if (!window.confirm("ล้างรายการค่าใช้จ่ายทั้งหมดในทริปนี้?")) return;
    const expIds = trip.expenses.map((x) => x.id);
    trip.expenses = [];
    persist();
    if (isCloudEnabled()) {
      clearCloudExpenses(trip.id, expIds).catch(console.error);
      syncTripMetaToCloud(trip);
    }
    el.modalSettings.classList.add("hidden");
    render();
    showToast("ล้างรายการแล้ว");
  });

  el.btnDeleteTrip.addEventListener("click", () => {
    const trip = getActiveTrip();
    if (!window.confirm(`ลบทริป "${trip.name}"?`)) return;
    const deletedId = trip.id;
    const deletedExpIds = (trip.expenses || []).map((x) => x.id);
    state.trips = state.trips.filter((t) => t.id !== deletedId);
    if (!state.trips.length) {
      const fresh = createEmptyTrip(defaultTripName());
      state.trips = [fresh];
    }
    state.activeTripId = state.trips[0].id;
    persist();
    if (isCloudEnabled()) {
      deleteCloudTrip(deletedId, deletedExpIds).catch(console.error);
    }
    connectCloudForTrip(state.activeTripId);
    resetComposerForTrip(getActiveTrip());
    el.modalSettings.classList.add("hidden");
    render();
    showToast("ลบทริปแล้ว");
  });
}

// Init
function init() {
  bindEvents();

  if (isCloudEnabled()) {
    connectAllTripsStream();
    const urlTripId = getTripIdFromUrl();
    if (urlTripId) {
      const existing = state.trips.find((t) => t.id === urlTripId);
      if (existing) state.activeTripId = existing.id;
      resetComposerForTrip(getActiveTrip());
      render();
      connectCloudForTrip(urlTripId);
      return;
    }
    const trip = getActiveTrip();
    resetComposerForTrip(trip);
    render();
    // Only subscribe to active local trip if it was already started; otherwise wait for cloud stream
    if (trip.ready) {
      connectCloudForTrip(trip.id);
    }
    return;
  }

  const trip = getActiveTrip();
  resetComposerForTrip(trip);
  render();
}

init();
