import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Home Pantry Manager — single-file React app
// - Mobile-first, offline (localStorage) inventory + shopping list
// - Quick add/consume, thresholds -> auto shopping list
// - Import/Export backup, CSV export, simple analytics
// ---------------------------------------------------

// ===== Utilities =====
const uid = () => Math.random().toString(36).slice(2, 10);
const todayISO = () => new Date().toISOString().slice(0, 10);

const prettyNumber = (n) => {
  if (Number.isNaN(Number(n))) return "0";
  const num = Number(n);
  if (Number.isInteger(num)) return String(num);
  return num.toFixed(2).replace(/\.00$/, "");
};

// ===== Storage Layer =====
const STORAGE_KEY = "pantry_manager_v1";

const defaultState = {
  items: [], // {id, name, category, qty, unit, location, min, expires, notes, createdAt, updatedAt}
  list: [], // {id, name, targetQty, unit, notes, fromAuto, linkedItemId}
  barcodeMap: {}, // { [code]: { name, unit } }
  settings: {
    darkMode: false,
    categories: [
      "Dispensa",
      "Frigo",
      "Freezer",
      "Freschi",
      "Bevande",
      "Detersivi",
      "Igiene",
      "Altro",
    ],
    units: ["pz", "kg", "g", "L", "ml", "busta", "scatola"],
    locations: ["Dispensa", "Frigo", "Freezer", "Bagno", "Lavanderia", "Altro"],
  },
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState;
    const parsed = JSON.parse(raw);
    // simple migration: ensure keys exist
    return {
      ...defaultState,
      ...parsed,
      settings: { ...defaultState.settings, ...(parsed.settings || {}) },
    };
  } catch (e) {
    console.error("Failed to load state", e);
    return defaultState;
  }
}

function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

// ===== Hooks =====
function usePantry() {
  const [state, setState] = useState(loadState);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.settings.darkMode);
  }, [state.settings.darkMode]);

  useEffect(() => {
    saveState(state);
  }, [state]);

  // Inventory operations
  const addItem = (item) =>
    setState((s) => ({
      ...s,
      items: [
        ...s.items,
        {
          id: uid(),
          name: item.name.trim(),
          category: item.category || "Altro",
          qty: Number(item.qty || 0),
          unit: item.unit || "pz",
          location: item.location || "Altro",
          min: Number(item.min || 0),
          expires: item.expires || "",
          notes: item.notes || "",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    }));

  const updateItem = (id, patch) =>
    setState((s) => ({
      ...s,
      items: s.items.map((it) =>
        it.id === id ? { ...it, ...patch, updatedAt: new Date().toISOString() } : it
      ),
    }));

  const deleteItem = (id) =>
    setState((s) => ({ ...s, items: s.items.filter((it) => it.id !== id) }));

  const adjustQty = (id, delta) =>
    setState((s) => ({
      ...s,
      items: s.items.map((it) =>
        it.id === id ? { ...it, qty: Math.max(0, Number(it.qty) + delta), updatedAt: new Date().toISOString() } : it
      ),
    }));

  // Shopping list operations
  const addToList = (entry) =>
    setState((s) => {
      const name = (entry.name || "").trim();
      if (!name) return s; // niente nome → nessuna modifica
      const unit = entry.unit || "pz";
      const addQty = Math.max(1, Number(entry.targetQty || 1));

      // merge con esistente (case-insensitive) dopo trim
      const idx = s.list.findIndex(
        (e) => e.name.toLowerCase() === name.toLowerCase() && (e.unit || "pz") === unit
      );
      if (idx >= 0) {
        const updated = [...s.list];
        updated[idx] = {
          ...updated[idx],
          targetQty: Number(updated[idx].targetQty || 0) + addQty,
          notes: [updated[idx].notes, entry.notes].filter(Boolean).join("; "),
        };
        return { ...s, list: updated };
      }
      return {
        ...s,
        list: [
          ...s.list,
          {
            id: uid(),
            name,
            targetQty: addQty,
            unit,
            notes: entry.notes || "",
            fromAuto: !!entry.fromAuto,
            linkedItemId: entry.linkedItemId || null,
          },
        ],
      };
    });

  const removeFromList = (id) => setState((s) => ({ ...s, list: s.list.filter((e) => e.id !== id) }));

  const toggleFromAuto = (id) =>
    setState((s) => ({
      ...s,
      list: s.list.map((e) => (e.id === id ? { ...e, fromAuto: !e.fromAuto } : e)),
    }));

  const clearList = () => setState((s) => ({ ...s, list: [] }));

  const markBought = (id) =>
    setState((s) => {
      const entry = s.list.find((e) => e.id === id);
      if (!entry) return s;
      // If linked to inventory, add qty; else create item
      const linked = entry.linkedItemId ? s.items.find((i) => i.id === entry.linkedItemId) : null;
      let items = s.items;
      if (linked) {
        items = s.items.map((i) =>
          i.id === linked.id
            ? { ...i, qty: Number(i.qty) + Number(entry.targetQty || 1), updatedAt: new Date().toISOString() }
            : i
        );
      } else {
        items = [
          ...s.items,
          {
            id: uid(),
            name: entry.name,
            category: "Altro",
            qty: Number(entry.targetQty || 1),
            unit: entry.unit || "pz",
            location: "Altro",
            min: 0,
            expires: "",
            notes: entry.notes || "",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
      }
      return { ...s, items, list: s.list.filter((e) => e.id !== id) };
    });

  const markAllBought = () =>
    setState((s) => {
      let items = [...s.items];
      s.list.forEach((entry) => {
        if (entry.linkedItemId) {
          items = items.map((i) =>
            i.id === entry.linkedItemId
              ? { ...i, qty: Number(i.qty) + Number(entry.targetQty || 1), updatedAt: new Date().toISOString() }
              : i
          );
        } else {
          items.push({
            id: uid(),
            name: entry.name,
            category: "Altro",
            qty: Number(entry.targetQty || 1),
            unit: entry.unit || "pz",
            location: "Altro",
            min: 0,
            expires: "",
            notes: entry.notes || "",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
      });
      return { ...s, items, list: [] };
    });

  // Auto-populate shopping list based on thresholds
  useEffect(() => {
    setState((s) => {
      // Build a set of names already on list (auto) to avoid duplicates
      const autoIds = new Set(s.list.filter((e) => e.fromAuto && e.linkedItemId).map((e) => e.linkedItemId));
      const newAutos = [];
      s.items.forEach((it) => {
        if (it.min > 0 && Number(it.qty) < Number(it.min)) {
          if (!autoIds.has(it.id)) {
            newAutos.push({
              id: uid(),
              name: it.name,
              targetQty: Math.max(Number(it.min) - Number(it.qty), 1),
              unit: it.unit,
              notes: "Auto: sotto scorta",
              fromAuto: true,
              linkedItemId: it.id,
            });
          }
        }
      });
      if (newAutos.length === 0) return s;
      return { ...s, list: [...s.list, ...newAutos] };
    });
  }, [state.items.length]); // run when inventory length changes (add/delete)

  // Settings operations
  const updateSettings = (patch) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));

  const importJSON = (jsonObj) => setState(() => ({ ...defaultState, ...jsonObj }));
  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pantry_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCSV = () => {
    const header = [
      "name",
      "category",
      "qty",
      "unit",
      "location",
      "min",
      "expires",
      "notes",
      "updatedAt",
    ];
    const rows = state.items.map((it) =>
      [it.name, it.category, it.qty, it.unit, it.location, it.min, it.expires, (it.notes || "").replace(/\n/g, " "), it.updatedAt].
        map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")
    );
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pantry_inventory_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

    const updateBarcodeMap = (patch) => setState((s) => ({ ...s, barcodeMap: { ...s.barcodeMap, ...patch } }));

  return {
    state,
    addItem,
    updateItem,
    deleteItem,
    adjustQty,
    addToList,
    removeFromList,
    toggleFromAuto,
    clearList,
    markBought,
    markAllBought,
    updateSettings,
    importJSON,
    exportJSON,
    exportCSV,
    updateBarcodeMap,
  };
}

// ===== UI: Controls =====
function NumberStepper({ value, onChange, min = 0, step = 1 }) {
  return (
    <div className="inline-flex items-center rounded-2xl border dark:border-zinc-700">
      <button
        type="button"
        className="px-3 py-2 text-lg disabled:opacity-30"
        onClick={() => onChange(Math.max(min, Number(value || 0) - step))}
        aria-label="meno"
      >
        −
      </button>
      <input
        className="w-16 text-center bg-transparent outline-none"
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        step={step}
        min={min}
      />
      <button
        type="button"
        className="px-3 py-2 text-lg"
        onClick={() => onChange(Number(value || 0) + step)}
        aria-label="più"
      >
        +
      </button>
    </div>
  );
}

function Pill({ children }) {
  return (
    <span className="inline-block rounded-full px-2 py-0.5 text-xs bg-zinc-200 dark:bg-zinc-800">
      {children}
    </span>
  );
}


function Section({ title, right, children }) {
  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-xl font-semibold">{title}</h2>
        {right}
      </div>
      <div className="rounded-2xl border p-3 md:p-4 bg-white/60 dark:bg-zinc-900/60 backdrop-blur-sm shadow-sm dark:border-zinc-700">
        {children}
      </div>
    </div>
  );
}

// ===== Forms =====
function ItemForm({ onSubmit, item, categories, units, locations, onCancel }) {
  const [form, setForm] = useState(
    item || {
      name: "",
      category: categories[0] || "Altro",
      qty: 1,
      unit: units[0] || "pz",
      location: locations[0] || "Altro",
      min: 0,
      expires: "",
      notes: "",
    }
  );

  const submit = (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    onSubmit(form);
  };

  return (
    <form onSubmit={submit} className="grid gap-3">
      <div className="grid gap-2">
        <label className="text-sm">Nome prodotto *</label>
        <input
          className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          placeholder="Es. Pasta, Detersivo, Mele"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          required
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-2">
          <label className="text-sm">Categoria</label>
          <select
            className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <label className="text-sm">Luogo</label>
          <select
            className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
            value={form.location}
            onChange={(e) => setForm({ ...form, location: e.target.value })}
          >
            {locations.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="grid gap-2">
          <label className="text-sm">Quantità</label>
          <NumberStepper
            value={form.qty}
            onChange={(v) => setForm({ ...form, qty: v })}
            min={0}
          />
        </div>
        <div className="grid gap-2">
          <label className="text-sm">Unità</label>
          <select
            className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
            value={form.unit}
            onChange={(e) => setForm({ ...form, unit: e.target.value })}
          >
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <label className="text-sm">Soglia (min.)</label>
          <input
            className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
            type="number"
            value={form.min}
            onChange={(e) => setForm({ ...form, min: Number(e.target.value) })}
            min={0}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-2">
          <label className="text-sm">Scadenza (opz.)</label>
          <input
            className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
            type="date"
            value={form.expires}
            onChange={(e) => setForm({ ...form, expires: e.target.value })}
          />
        </div>
        <div className="grid gap-2">
          <label className="text-sm">Note</label>
          <input
            className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
            placeholder="Marca, gusto, ecc."
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
      </div>
      <div className="flex gap-2 justify-end pt-1">
        {onCancel && (
          <button type="button" onClick={onCancel} className="px-3 py-2 rounded-xl border dark:border-zinc-700">
            Annulla
          </button>
        )}
        <button className="px-4 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black">
          Salva
        </button>
      </div>
    </form>
  );
}

// ===== Inventory Table =====
function Inventory({ pantry }) {
  const { state, adjustQty, updateItem, deleteItem, addToList } = pantry;
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("Tutte");
  const [sort, setSort] = useState("name");
  const [editing, setEditing] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = state.items.filter((it) => {
      const matchesQ = !q ||
        it.name.toLowerCase().includes(q) ||
        (it.notes || "").toLowerCase().includes(q);
      const matchesCat = cat === "Tutte" || it.category === cat;
      return matchesQ && matchesCat;
    });
    return list.sort((a, b) => {
      if (sort === "qty") return Number(a.qty) - Number(b.qty);
      if (sort === "expires") return (a.expires || "9999-12-31").localeCompare(b.expires || "9999-12-31");
      return a.name.localeCompare(b.name);
    });
  }, [state.items, query, cat, sort]);

  const low = (it) => it.min > 0 && Number(it.qty) < Number(it.min);
  const expired = (it) => it.expires && it.expires < todayISO();
  const expSoon = (it) => it.expires && it.expires <= new Date(Date.now() + 1000*60*60*24*5).toISOString().slice(0,10);

  return (
    <Section
      title="Inventario"
      right={
        <div className="hidden md:flex gap-2 text-sm">
          <Pill>{state.items.length} prodotti</Pill>
          <Pill>
            sotto scorta: {state.items.filter(low).length}
          </Pill>
          <Pill>in scadenza: {state.items.filter(expSoon).length}</Pill>
        </div>
      }
    >
      <div className="flex flex-col md:flex-row gap-3 mb-3">
        <input
          className="flex-1 rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          placeholder="Cerca per nome o note..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          value={cat}
          onChange={(e) => setCat(e.target.value)}
        >
          <option>Tutte</option>
          {state.settings.categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select
          className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="name">Ordina: Nome</option>
          <option value="qty">Ordina: Quantità</option>
          <option value="expires">Ordina: Scadenza</option>
        </select>
      </div>

      <div className="grid gap-2">
        {filtered.map((it) => (
          <div
            key={it.id}
            className={`flex flex-col md:flex-row md:items-center gap-2 md:gap-4 p-3 rounded-2xl border dark:border-zinc-700 ${
              expired(it)
                ? "bg-red-50 dark:bg-red-950/30"
                : low(it)
                ? "bg-amber-50 dark:bg-amber-950/30"
                : expSoon(it)
                ? "bg-emerald-50/40 dark:bg-emerald-950/20"
                : ""
            }`}
          >
            <div className="flex-1">
              <div className="font-medium text-lg">{it.name}</div>
              <div className="text-sm opacity-80 flex flex-wrap gap-2 mt-1">
                <Pill>{it.category}</Pill>
                <Pill>{it.location}</Pill>
                {it.expires && <Pill>Scade: {it.expires}</Pill>}
                {it.min > 0 && <Pill>Soglia: {it.min}</Pill>}
                {it.notes && <span className="italic">{it.notes}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <NumberStepper
                value={it.qty}
                onChange={(v) => updateItem(it.id, { qty: Math.max(0, Number(v)) })}
              />
              <span className="w-10 text-center">{it.unit}</span>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                className="px-3 py-2 rounded-xl border dark:border-zinc-700"
                onClick={() => adjustQty(it.id, -1)}
              >
                -1
              </button>
              <button
                className="px-3 py-2 rounded-xl border dark:border-zinc-700"
                onClick={() => adjustQty(it.id, +1)}
              >
                +1
              </button>
              <button
                className="px-3 py-2 rounded-xl border dark:border-zinc-700"
                onClick={() => setEditing(it)}
              >
                Modifica
              </button>
              <button
                className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black"
                onClick={() => addToList({
                  name: it.name,
                  targetQty: Math.max(1, Number(it.min || 1)),
                  unit: it.unit,
                  notes: "Aggiunto dalla scheda",
                  fromAuto: false,
                  linkedItemId: it.id,
                })}
              >
                + Lista
              </button>
              <button
                className="px-3 py-2 rounded-xl border border-red-300 text-red-600 dark:border-red-600"
                onClick={() => {
                  if (window.confirm(`Eliminare ${it.name}?`)) deleteItem(it.id);
                }}
              >
                Elimina
              </button>
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="p-6 text-center opacity-70">Nessun prodotto trovato.</div>
        )}
      </div>

      {editing && (
        <Modal title={`Modifica: ${editing.name}`} onClose={() => setEditing(null)}>
          <ItemForm
            item={editing}
            onCancel={() => setEditing(null)}
            categories={state.settings.categories}
            units={state.settings.units}
            locations={state.settings.locations}
            onSubmit={(form) => {
              updateItem(editing.id, form);
              setEditing(null);
            }}
          />
        </Modal>
      )}
    </Section>
  );
}

// ===== Shopping List =====
function ShoppingList({ pantry }) {
  const { state, addToList, removeFromList, toggleFromAuto, clearList, markBought, markAllBought, updateBarcodeMap } = pantry;
  const [name, setName] = useState("");
  const [qty, setQty] = useState(1);
  const [unit, setUnit] = useState(state.settings.units[0] || "pz");
  const [copied, setCopied] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [mapBarcode, setMapBarcode] = useState(null);

  const shareList = async () => {
    const lines = state.list.map((e) => `- ${e.name} (${prettyNumber(e.targetQty)} ${e.unit})`);
    const text = `Lista della spesa — ${todayISO()}
${lines.join("") || "(vuota)"}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Lista della spesa", text });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    } catch (e) {
      console.warn("share failed", e);
    }
  };

  const handleDetected = (code) => {
    const map = state.barcodeMap?.[code];
    if (map?.name) {
      addToList({ name: map.name, unit: map.unit || "pz", targetQty: 1, fromAuto: false });
      setScanOpen(false);
    } else {
      setScanOpen(false);
      setMapBarcode({ code });
    }
  };

  return (
    <Section
      title="Lista della spesa"
      right={
        <div className="flex gap-2">
          <button className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={clearList}>
            Svuota lista
          </button>
          <button className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={shareList}>
            Condividi / Copia
          </button>
          <button className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black" onClick={markAllBought}>
            Segna TUTTO comprato
          </button>
        </div>
      }
    >
      <div className="flex gap-2 mb-3">
        <input
          className="flex-1 rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          placeholder="Aggiungi prodotto…"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <NumberStepper value={qty} onChange={setQty} min={1} />
        <select
          className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
        >
          {state.settings.units.map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
        <button type="button" className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={() => setScanOpen(true)}>Scansiona</button>
        <button
          className="px-4 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black"
          onClick={() => {
            if (!name.trim()) return;
            addToList({ name, targetQty: qty, unit, fromAuto: false });
            setName("");
            setQty(1);
          }}
        >
          Aggiungi
        </button>
      </div>

      <div className="grid gap-2">
        {state.list.map((e) => (
          <div key={e.id} className="flex flex-col md:flex-row md:items-center gap-2 p-3 rounded-2xl border dark:border-zinc-700">
            <div className="flex-1">
              <div className="font-medium text-lg">{e.name}</div>
              <div className="text-sm opacity-80 flex flex-wrap gap-2 mt-1">
                <Pill>
                  {prettyNumber(e.targetQty)} {e.unit}
                </Pill>
                {e.fromAuto && <Pill>Auto</Pill>}
                {e.notes && <span className="italic">{e.notes}</span>}
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              {e.fromAuto && (
                <button className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={() => toggleFromAuto(e.id)}>
                  Togli "Auto"
                </button>
              )}
              <button className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black" onClick={() => markBought(e.id)}>
                Comprato
              </button>
              <button className="px-3 py-2 rounded-xl border border-red-300 text-red-600 dark:border-red-600" onClick={() => removeFromList(e.id)}>
                Rimuovi
              </button>
            </div>
          </div>
        ))}
        {state.list.length === 0 && <div className="p-6 text-center opacity-70">La lista è vuota.</div>}
      </div>
      {copied && <div className="mt-3 text-sm opacity-70">Copiata negli appunti ✓</div>}
      {scanOpen && (<ScanModal onClose={() => setScanOpen(false)} onDetected={handleDetected} />)}
      {mapBarcode && (
        <MapBarcodeModal
          code={mapBarcode.code}
          units={state.settings.units}
          onCancel={() => setMapBarcode(null)}
          onSave={(n, u) => {
            updateBarcodeMap({ [mapBarcode.code]: { name: n, unit: u } });
            addToList({ name: n, unit: u, targetQty: 1, fromAuto: false });
            setMapBarcode(null);
          }}
        />
      )}
    </Section>
  );
}

// ===== Settings / Backup =====
function Settings({ pantry }) {
  const { state, updateSettings, exportJSON, importJSON, exportCSV } = pantry;
  const fileRef = useRef(null);
  return (
    <Section title="Impostazioni & Backup">
      <div className="grid gap-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium">Tema scuro</div>
            <div className="text-sm opacity-70">Più comodo al supermercato.</div>
          </div>
          <label className="inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              className="sr-only"
              checked={state.settings.darkMode}
              onChange={(e) => updateSettings({ darkMode: e.target.checked })}
            />
            <span className="w-12 h-6 bg-zinc-300 dark:bg-zinc-700 rounded-full p-1">
              <span
                className={`block w-4 h-4 rounded-full bg-white dark:bg-black transition ${
                  state.settings.darkMode ? "translate-x-6" : ""
                }`}
              />
            </span>
          </label>
        </div>

        <div className="grid md:grid-cols-3 gap-3">
          <div>
            <div className="font-medium mb-1">Categorie</div>
            <TagsEditor
              values={state.settings.categories}
              onChange={(values) => updateSettings({ categories: values })}
            />
          </div>
          <div>
            <div className="font-medium mb-1">Unità</div>
            <TagsEditor values={state.settings.units} onChange={(values) => updateSettings({ units: values })} />
          </div>
          <div>
            <div className="font-medium mb-1">Luoghi</div>
            <TagsEditor
              values={state.settings.locations}
              onChange={(values) => updateSettings({ locations: values })}
            />
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-3">
          <div className="rounded-2xl border p-3 dark:border-zinc-700">
            <div className="font-medium mb-2">Backup</div>
            <div className="flex gap-2">
              <button className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={exportJSON}>
                Esporta JSON
              </button>
              <button
                className="px-3 py-2 rounded-xl border dark:border-zinc-700"
                onClick={() => fileRef.current?.click()}
              >
                Importa JSON
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    try {
                      const data = JSON.parse(reader.result?.toString() || "{}");
                      importJSON(data);
                    } catch (err) {
                      alert("JSON non valido");
                    }
                  };
                  reader.readAsText(file);
                  e.currentTarget.value = ""; // reset
                }}
              />
            </div>
          </div>
          <div className="rounded-2xl border p-3 dark:border-zinc-700">
            <div className="font-medium mb-2">Esporta CSV</div>
            <div className="flex gap-2">
              <button className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={exportCSV}>
                Inventario → CSV
              </button>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

function TagsEditor({ values, onChange }) {
  const [text, setText] = useState("");
  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-2">
        {values.map((v, idx) => (
          <span key={v} className="inline-flex items-center gap-2 px-3 py-1 rounded-full border dark:border-zinc-700">
            {v}
            <button
              className="opacity-70 hover:opacity-100"
              onClick={() => onChange(values.filter((_, i) => i !== idx))}
              aria-label={`rimuovi ${v}`}
            >
              ×
            </button>
          </span>
        ))}
        {values.length === 0 && <span className="opacity-60">Nessuno</span>}
      </div>
      <div className="flex gap-2">
        <input
          className="flex-1 rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700"
          placeholder="Aggiungi…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black"
          onClick={() => {
            if (!text.trim()) return;
            if (values.includes(text.trim())) return;
            onChange([...values, text.trim()]);
            setText("");
          }}
        >
          Aggiungi
        </button>
      </div>
    </div>
  );
}

// ===== Modal =====
function Modal({ title, children, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/30 backdrop-blur-sm flex items-end md:items-center md:justify-center overflow-y-auto">
      <div className="w-full md:max-w-xl bg-white dark:bg-zinc-900 rounded-t-3xl md:rounded-3xl p-4 md:p-6 border-t md:border dark:border-zinc-700 mx-3 max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button className="px-3 py-1 rounded-xl border dark:border-zinc-700" onClick={onClose}>
            Chiudi
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

function ScanModal({ onClose, onDetected }) {
  const videoRef = useRef(null);
  const animRef = useRef(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let stream;
    let active = true;
    let detector;

    async function start() {
      try {
        if (!("BarcodeDetector" in window)) {
          setError("Il tuo browser non supporta BarcodeDetector. Usa l'input manuale.");
          return;
        }
        detector = new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "code_128", "upc_e", "qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!active) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();

        const tick = async () => {
          if (!active) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes && codes.length > 0) {
              const code = codes[0]?.rawValue;
              if (code) {
                stop();
                onDetected(code);
                return;
              }
            }
          } catch (e) {}
          animRef.current = requestAnimationFrame(tick);
        };
        animRef.current = requestAnimationFrame(tick);
      } catch (e) {
        setError("Impossibile aprire la fotocamera: " + (e.message || e));
      }
    }

    function stop() {
      active = false;
      if (animRef.current) cancelAnimationFrame(animRef.current);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    }

    start();
    return stop;
  }, [onClose, onDetected]);

  return (
    <Modal title="Scansiona codice" onClose={onClose}>
      {error ? (
        <div className="text-sm opacity-80">{error}</div>
      ) : (
        <div className="grid gap-3">
          <video ref={videoRef} className="w-full rounded-2xl bg-black" muted playsInline />
          <div className="text-sm opacity-80">Inquadra il codice a barre/QR…</div>
        </div>
      )}
    </Modal>
  );
}

function MapBarcodeModal({ code, units, onCancel, onSave }) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState(units[0] || "pz");
  return (
    <Modal title={`Abbina codice: ${code}`} onClose={onCancel}>
      <div className="grid gap-3">
        <div className="grid gap-1">
          <label className="text-sm">Nome prodotto</label>
          <input className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <label className="text-sm">Unità</label>
          <select className="rounded-xl border p-2 dark:bg-zinc-900 dark:border-zinc-700" value={unit} onChange={(e) => setUnit(e.target.value)}>
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="px-3 py-2 rounded-xl border dark:border-zinc-700" onClick={onCancel}>Annulla</button>
          <button type="button" className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black" onClick={() => name.trim() && onSave(name.trim(), unit)}>Salva</button>
        </div>
      </div>
    </Modal>
  );
}

// ===== Add New Item Card =====
function QuickAdd({ pantry }) {
  const { state, addItem } = pantry;
  const [open, setOpen] = useState(false);
  return (
    <Section
      title="Aggiunta rapida"
      right={
        <button className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black" onClick={() => setOpen(true)}>
          Nuovo prodotto
        </button>
      }
    >
      <div className="opacity-75 text-sm">
        Tocca "Nuovo prodotto" per inserire nome, quantità, unità, categoria, luogo e (opzionale) scadenza.
      </div>
      {open && (
        <Modal title="Nuovo prodotto" onClose={() => setOpen(false)}>
          <ItemForm
            categories={state.settings.categories}
            units={state.settings.units}
            locations={state.settings.locations}
            onSubmit={(form) => {
              addItem(form);
              setOpen(false);
            }}
            onCancel={() => setOpen(false)}
          />
        </Modal>
      )}
    </Section>
  );
}

// ===== Analytics (lightweight) =====
function Analytics({ pantry }) {
  const { state } = pantry;
  const totalItems = state.items.length;
  const lowCount = state.items.filter((it) => it.min > 0 && Number(it.qty) < Number(it.min)).length;
  const expSoonCount = state.items.filter((it) => it.expires && it.expires <= new Date(Date.now() + 1000*60*60*24*5).toISOString().slice(0,10)).length;

  const byCategory = useMemo(() => {
    const map = new Map();
    state.items.forEach((it) => map.set(it.category, (map.get(it.category) || 0) + 1));
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [state.items]);

  return (
    <Section title="Panoramica">
      <div className="grid md:grid-cols-3 gap-3 mb-3">
        <StatCard label="Prodotti" value={totalItems} />
        <StatCard label="Sotto scorta" value={lowCount} />
        <StatCard label="In scadenza (≤5g)" value={expSoonCount} />
      </div>
      <div className="rounded-2xl border p-3 dark:border-zinc-700">
        <div className="font-medium mb-2">Per categoria</div>
        <div className="flex flex-wrap gap-2">
          {byCategory.map(([cat, n]) => (
            <Pill key={cat}>
              {cat}: {n}
            </Pill>
          ))}
          {byCategory.length === 0 && <span className="opacity-60">Nessun dato</span>}
        </div>
      </div>
    </Section>
  );
}

function StatCard({ label, value }) {
  return (
    <div className="rounded-2xl border p-4 text-center dark:border-zinc-700">
      <div className="text-3xl font-bold">{value}</div>
      <div className="opacity-70">{label}</div>
    </div>
  );
}

// ===== App Shell =====
function App() {
  const pantry = usePantry();
  const [tab, setTab] = useState("inventario");

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      const swUrl = (process.env.PUBLIC_URL || '') + '/sw.js';
      navigator.serviceWorker.register(swUrl).catch(() => {});
    }
  }, []);

  useEffect(() => {
    // Mobile: scroll to top on tab change
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [tab]);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="sticky top-0 z-20 backdrop-blur supports-[backdrop-filter]:bg-white/60 dark:supports-[backdrop-filter]:bg-zinc-900/60 border-b dark:border-zinc-800">
        <div className="max-w-4xl mx-auto px-3 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-2xl bg-black dark:bg-white" />
            <div className="font-semibold">Gestore Valinor</div>
          </div>
          <nav className="hidden md:flex gap-2">
            <TabButton active={tab === "inventario"} onClick={() => setTab("inventario")}>Inventario</TabButton>
            <TabButton active={tab === "spesa"} onClick={() => setTab("spesa")}>Lista Spesa</TabButton>
            <TabButton active={tab === "panoramica"} onClick={() => setTab("panoramica")}>Panoramica</TabButton>
            <TabButton active={tab === "impostazioni"} onClick={() => setTab("impostazioni")}>Impostazioni</TabButton>
          </nav>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-3 md:p-6">
        <div className="md:hidden mb-3 grid grid-cols-4 gap-2">
          <TabButton small active={tab === "inventario"} onClick={() => setTab("inventario")}>Inventario</TabButton>
          <TabButton small active={tab === "spesa"} onClick={() => setTab("spesa")}>Spesa</TabButton>
          <TabButton small active={tab === "panoramica"} onClick={() => setTab("panoramica")}>Info</TabButton>
          <TabButton small active={tab === "impostazioni"} onClick={() => setTab("impostazioni")}>Impost.</TabButton>
        </div>

        {tab === "inventario" && (
          <>
            <QuickAdd pantry={pantry} />
            <Inventory pantry={pantry} />
          </>
        )}
        {tab === "spesa" && <ShoppingList pantry={pantry} />}
        {tab === "panoramica" && <Analytics pantry={pantry} />}
        {tab === "impostazioni" && <Settings pantry={pantry} />}
      </main>

      <footer className="max-w-4xl mx-auto px-3 pb-8 opacity-60 text-center text-xs">
        Dati salvati sul tuo dispositivo. Nessun account richiesto.
      </footer>
    </div>
  );
}

function TabButton({ active, onClick, children, small }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-2xl border px-3 ${small ? "py-1 text-xs" : "py-2"} ${
        active
          ? "bg-black text-white dark:bg-white dark:text-black"
          : "bg-white/60 dark:bg-zinc-900/60 dark:border-zinc-700"
      }`}
    >
      {children}
    </button>
  );
}

export default App;
