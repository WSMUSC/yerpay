/**
 * Storage adapter for เย๋ร์Pay.
 * Keeps the 7 permanent members with fixed IDs & signature colors,
 * while each new trip starts empty until the user taps who's going.
 */

const STORAGE_KEY = "yerpay_state_v2";

export const PERMANENT_MEMBERS = [
  { id: "m_keen",    name: "คีน",      color: "#dc2626", bg: "#fee2e2", ink: "#991b1b" },
  { id: "m_singmei", name: "ซิงเหม่ย", color: "#16a34a", bg: "#dcfce7", ink: "#166534" },
  { id: "m_nara",    name: "ณารา",    color: "#d97706", bg: "#fef3c7", ink: "#92400e" },
  { id: "m_nana",    name: "นาน่า",    color: "#2563eb", bg: "#dbeafe", ink: "#1e40af" },
  { id: "m_yiwa",    name: "ยิหว๋า",   color: "#ec4899", bg: "#fce7f3", ink: "#9d174d" },
  { id: "m_ai",      name: "อัยย์",    color: "#9333ea", bg: "#f3e8ff", ink: "#6b21a8" },
  { id: "m_ing",     name: "อิง",      color: "#0891b2", bg: "#cffafe", ink: "#155e75" },
];

export const GUEST_PALETTE = [
  { color: "#0d9488", bg: "#ccfbf1", ink: "#115e59" },
  { color: "#ea580c", bg: "#ffedd5", ink: "#9a3412" },
  { color: "#4f46e5", bg: "#e0e7ff", ink: "#3730a3" },
  { color: "#65a30d", bg: "#ecfccb", ink: "#3f6212" },
];

export function uid(prefix = "id") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function formatTripDateName(date = new Date()) {
  return date.toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "2-digit",
  });
}

export function defaultTripName() {
  return formatTripDateName(new Date());
}

export function createEmptyTrip(name = defaultTripName()) {
  return {
    id: uid("trip"),
    name,
    currency: "THB",
    status: "open",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ready: false, // stays on member-picker until user confirms members
    travelers: [],
    expenses: [],
    totalSpent: 0,
    expenseCount: 0,
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.trips) && parsed.trips.length > 0) {
        parsed.trips.forEach((t) => {
          if (t.name === "ทริปนี้" && (!t.expenses || t.expenses.length === 0)) {
            t.name = defaultTripName();
          }
        });
        return parsed;
      }
    }
  } catch {
    // Fall through to empty trip
  }
  const initialTrip = createEmptyTrip(defaultTripName());
  const initialState = { activeTripId: initialTrip.id, trips: [initialTrip] };
  saveState(initialState);
  return initialState;
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function exportTripToFile(trip) {
  const blob = new Blob([JSON.stringify(trip, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `yerpay-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function validateImportedTrip(data) {
  if (!data || typeof data !== "object") throw new Error("ไฟล์ JSON ไม่ถูกต้อง");
  if (typeof data.name !== "string" || !data.name.trim()) throw new Error("ไม่พบชื่อทริป");
  if (!Array.isArray(data.travelers)) throw new Error("ไม่พบรายชื่อสมาชิก");
  if (!Array.isArray(data.expenses)) throw new Error("ไม่พบรายการค่าใช้จ่าย");
  return {
    ...data,
    id: uid("trip"),
    currency: data.currency || "THB",
    ready: data.travelers.length >= 2,
  };
}
