"use client";

import { useEffect, useMemo, useState } from "react";
import { addBkkDays, bkkDateTime, bkkParts, formatBkkDateKey, formatThaiDay, timeOfDayGreeting } from "@/src/time/bangkok";
import "./mini.css";

const TOKEN_KEY = "tuidui.token";
const SHORT_DAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

type Tab = "today" | "vault" | "settings";
type Repeat = "once" | "daily" | "weekly" | "monthly";
type VaultFilter = "all" | "notes" | "images" | "pdf";

interface MiniUser {
  nickname: string | null;
  displayName: string | null;
  tone: "friendly" | "close";
  aiMode: "auto" | "fast" | "deep";
  webSearchEnabled: boolean;
  morningSummaryTime: string;
  morningSummaryEnabled: boolean;
}

interface MiniReminder {
  id: string;
  text: string;
  when: string;
  urgent: boolean;
  recurring: boolean;
}

interface MiniAsset {
  id: string;
  kind: "note" | "image" | "file";
  title: string;
  summary: string | null;
  blobUrl: string | null;
  mimeType?: string | null;
  filename?: string | null;
  when: string;
}

interface MiniMemory {
  id: string;
  content: string;
  when: string;
}

interface TodayData {
  user: MiniUser;
  date: string;
  counts: { recurring: number; waiting: number };
  reminders: MiniReminder[];
  assets: MiniAsset[];
}

interface VaultData {
  memories: MiniMemory[];
  assets: Array<MiniAsset & { filename: string | null }>;
}

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function api<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, body.error || "ไม่สำเร็จค่ะ");
  return body as T;
}

function Mascot({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" aria-hidden="true">
      <circle cx="40" cy="44" r="26" fill="#FFF8E8" />
      <ellipse cx="40" cy="20" rx="8" ry="12" fill="#7BB83A" transform="rotate(-18 40 20)" />
      <circle cx="30" cy="44" r="3.2" fill="#1E2A22" />
      <circle cx="50" cy="44" r="3.2" fill="#1E2A22" />
      <path d="M32 53c3 4 13 4 16 0" stroke="#F57C00" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <circle cx="24" cy="50" r="3" fill="#F6C7A1" />
      <circle cx="56" cy="50" r="3" fill="#F6C7A1" />
    </svg>
  );
}

function readTab(): Tab {
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "vault" || tab === "settings") return tab;
  return "today";
}

function readStoredToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
}

function takeToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("t");
  if (fromUrl) {
    sessionStorage.setItem(TOKEN_KEY, fromUrl);
    localStorage.setItem(TOKEN_KEY, fromUrl);
    params.delete("t");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    return fromUrl;
  }
  return readStoredToken();
}

function consumeAddIntent(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.get("add") !== "1") return false;
  params.delete("add");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  return true;
}

function storeToken(token: string) {
  sessionStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(TOKEN_KEY, token);
}

function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

async function liffToken(): Promise<string | null> {
  const liffId = process.env.NEXT_PUBLIC_LIFF_ID;
  if (!liffId) return null;
  try {
    const liff = (await import("@line/liff")).default;
    await liff.init({ liffId });
    if (!liff.isInClient()) return null;
    const idToken = liff.getIDToken();
    if (!idToken) return null;
    const session = await api<{ token: string }>("/api/app/session", "", {
      method: "POST",
      body: JSON.stringify({ idToken }),
    });
    return session.token;
  } catch {
    return null;
  }
}

function weekKeys(selected: string): string[] {
  const [year, month, day] = selected.split("-").map(Number);
  const anchor = bkkDateTime(year || 2026, month || 1, day || 1, 12, 0);
  const offset = (bkkParts(anchor).weekday + 6) % 7;
  const monday = addBkkDays(anchor, -offset, 12, 0);
  return Array.from({ length: 7 }, (_, index) => formatBkkDateKey(addBkkDays(monday, index, 12, 0)));
}

function calledName(user: MiniUser | null): string {
  return user?.nickname?.trim() || user?.displayName?.trim() || "";
}

export default function MiniAppPage() {
  const [phase, setPhase] = useState<"loading" | "guest" | "ready">("loading");
  const [token, setToken] = useState("");
  const [tab, setTab] = useState<Tab>("today");
  const [openComposer, setOpenComposer] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setTab(readTab());
      const wantsAdd = new URLSearchParams(window.location.search).get("add") === "1";
      // Keep a signed ?t= on this phone. Rich Menu links open /app directly and
      // do not send a new token, so localStorage has to outlive the webview.
      const fromUrl = takeToken();
      let next: string | null = null;
      if (process.env.NEXT_PUBLIC_LIFF_ID) next = await liffToken();
      if (!next) {
        next = fromUrl || readStoredToken();
        if (next) {
          try {
            await api("/api/app/today", next);
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) {
              clearToken();
              next = null;
            }
          }
        }
      }
      if (cancelled) return;
      if (!next) {
        setPhase("guest");
        return;
      }
      storeToken(next);
      if (wantsAdd) {
        consumeAddIntent();
        setOpenComposer(true);
      }
      setToken(next);
      setPhase("ready");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (phase === "loading") {
    return (
      <div className="td">
        <div className="td-loading">กำลังเปิดตุ๋ยดุ้ย…</div>
      </div>
    );
  }
  if (phase === "guest") return <Guest />;
  return <Shell token={token} initialTab={tab} initialComposer={openComposer} onSignOut={() => { clearToken(); setPhase("guest"); }} />;
}

function Guest() {
  return (
    <div className="td">
      <main className="td-guest">
        <section className="td-guest-card">
          <Mascot size={88} />
          <h1>ตุ๋ยดุ้ย</h1>
          <p>เปิดจากลิงก์ที่ตุ๋ยดุ้ยส่งในแชทครั้งแรก ลิงก์นั้นจะจำการเข้าสู่ระบบไว้บนเครื่องนี้ แล้วเมนูวันนี้ โน้ต/ไฟล์ และตั้งค่าจะเปิดหน้านี้ให้เลย</p>
          <p>ถ้าเปิดใน LINE และตั้งค่า LIFF ไว้ ระบบจะเข้าให้เองโดยไม่ต้องกดเพิ่ม</p>
        </section>
      </main>
    </div>
  );
}

function Shell({
  token,
  initialTab,
  initialComposer,
  onSignOut,
}: {
  token: string;
  initialTab: Tab;
  initialComposer: boolean;
  onSignOut: () => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [date, setDate] = useState(() => formatBkkDateKey(new Date()));
  const [today, setToday] = useState<TodayData | null>(null);
  const [vault, setVault] = useState<VaultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [composer, setComposer] = useState(initialComposer);
  const [busy, setBusy] = useState(false);

  async function refreshToday(nextDate = date) {
    const data = await api<TodayData>(`/api/app/today?date=${nextDate}`, token);
    setToday(data);
  }

  async function refreshVault() {
    const data = await api<VaultData>("/api/app/vault", token);
    setVault(data);
  }

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void refreshToday(date).catch((reason: unknown) => {
      if (cancelled) return;
      if (reason instanceof ApiError && reason.status === 401) onSignOut();
      else setError(reason instanceof Error ? reason.message : "โหลดไม่สำเร็จ");
    });
    return () => {
      cancelled = true;
    };
    // refreshToday closes over token via the argument path; date is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, token]);

  useEffect(() => {
    if (tab !== "vault" || vault) return;
    void refreshVault().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "โหลดคลังไม่สำเร็จ"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const user = today?.user ?? null;
  const greeting = `${timeOfDayGreeting(new Date())}${calledName(user) ? ` ${calledName(user)}` : ""}`;

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) onSignOut();
      else setError(reason instanceof Error ? reason.message : "ไม่สำเร็จค่ะ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="td">
      <div className="td-shell">
        <header className="td-head">
          <div className="td-hello">
            <Mascot />
            <div>
              <h1>{tab === "today" ? greeting : tab === "vault" ? "คลัง" : "ตั้งค่า"}</h1>
              <p className="td-date">{tab === "today" ? formatThaiDay(bkkDateTimeFromKey(date)) : "ตุ๋ยดุ้ย"}</p>
            </div>
          </div>
          {tab === "today" && today ? (
            <>
              <div className="td-week" role="listbox" aria-label="ปฏิทิน 7 วัน">
                {weekKeys(date).map((key) => {
                  const current = formatBkkDateKey(new Date());
                  const parts = bkkParts(bkkDateTimeFromKey(key));
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`td-day${key === current ? " is-today" : ""}${key === date ? " is-selected" : ""}`}
                      aria-label={formatThaiDay(bkkDateTimeFromKey(key))}
                      aria-selected={key === date}
                      onClick={() => setDate(key)}
                    >
                      <span>{SHORT_DAYS[parts.weekday]}</span>
                      <strong>{parts.day}</strong>
                    </button>
                  );
                })}
              </div>
              <div className="td-pills" aria-label="ที่ตั้งไว้">
                <span className="td-pill">ที่ตั้งไว้</span>
                <span className="td-pill">เตือนซ้ำ {today.counts.recurring}</span>
                <span className="td-pill">รอเตือน {today.counts.waiting}</span>
              </div>
            </>
          ) : null}
        </header>
        <main className="td-main">
          {error ? <div className="td-banner">{error}</div> : null}
          {tab === "today" ? (
            <TodayPane
              data={today}
              busy={busy}
              onAdd={() => setComposer(true)}
              onAction={(id, action) =>
                run(async () => {
                  await api(`/api/app/reminders/${id}`, token, { method: "POST", body: JSON.stringify({ action }) });
                  await refreshToday();
                })
              }
            />
          ) : null}
          {tab === "vault" ? (
            <VaultPane
              data={vault}
              busy={busy}
              onDelete={(id, kind) =>
                run(async () => {
                  await api(`/api/app/vault/${id}?kind=${kind}`, token, { method: "DELETE" });
                  await refreshVault();
                })
              }
            />
          ) : null}
          {tab === "settings" && user ? (
            <SettingsPane
              user={user}
              busy={busy}
              onSave={(patch) =>
                run(async () => {
                  await api("/api/app/settings", token, { method: "PATCH", body: JSON.stringify(patch) });
                  await refreshToday();
                })
              }
            />
          ) : null}
        </main>
        <button type="button" className="td-fab" aria-label="เพิ่มรายการ" onClick={() => setComposer(true)}>
          +
        </button>
        <nav className="td-tabs" aria-label="เมนูหลัก">
          <button type="button" className={tab === "today" ? "is-on" : ""} aria-current={tab === "today" ? "page" : undefined} onClick={() => setTab("today")}>วันนี้</button>
          <button type="button" className={tab === "vault" ? "is-on" : ""} aria-current={tab === "vault" ? "page" : undefined} onClick={() => setTab("vault")}>คลัง</button>
          <button type="button" className={tab === "settings" ? "is-on" : ""} aria-current={tab === "settings" ? "page" : undefined} onClick={() => setTab("settings")}>ตั้งค่า</button>
        </nav>
        {composer ? (
          <Composer
            date={date}
            busy={busy}
            onClose={() => setComposer(false)}
            onReminder={(input) =>
              run(async () => {
                await api("/api/app/reminders", token, { method: "POST", body: JSON.stringify(input) });
                setComposer(false);
                setTab("today");
                if (input.date !== date) setDate(input.date);
                else await refreshToday();
              })
            }
            onNote={(content) =>
              run(async () => {
                await api("/api/app/notes", token, { method: "POST", body: JSON.stringify({ content }) });
                setComposer(false);
                setVault(null);
                setTab("vault");
                await refreshVault();
                await refreshToday();
              })
            }
          />
        ) : null}
      </div>
    </div>
  );
}

function bkkDateTimeFromKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return bkkDateTime(year || 2026, month || 1, day || 1, 12, 0);
}

function TodayPane({
  data,
  busy,
  onAdd,
  onAction,
}: {
  data: TodayData | null;
  busy: boolean;
  onAdd: () => void;
  onAction: (id: string, action: "done" | "snooze" | "delete") => void;
}) {
  const reminders = data?.reminders ?? [];
  return (
    <>
      <h2 className="td-section-title">แจ้งเตือนวันนี้</h2>
      {reminders.length === 0 ? (
        <section className="td-card td-empty">
          <Mascot size={92} />
          <p>วันนี้ยังว่างอยู่ค่ะ ตั้งเตือนแล้วตุ๋ยดุ้ยจะช่วยจำให้</p>
          <button type="button" className="td-cta" onClick={onAdd}>+ ตั้งเตือน</button>
        </section>
      ) : (
        reminders.map((reminder) => (
          <article key={reminder.id} className="td-card">
            <h3>
              {reminder.text}
              {reminder.urgent ? <span className="td-urgent">ด่วน</span> : null}
            </h3>
            <p className="td-meta">{reminder.when}</p>
            <div className="td-actions">
              <button type="button" disabled={busy} onClick={() => onAction(reminder.id, "done")}>เสร็จแล้ว</button>
              <button type="button" disabled={busy} onClick={() => onAction(reminder.id, "snooze")}>เลื่อน 1 ชม.</button>
              <button type="button" className="is-danger" disabled={busy} onClick={() => onAction(reminder.id, "delete")}>ลบ</button>
            </div>
          </article>
        ))
      )}
      <details className="td-drawer">
        <summary>โน้ตและไฟล์วันนี้</summary>
        {(data?.assets.length ?? 0) === 0 ? <p className="td-meta">ยังไม่มีโน้ตหรือไฟล์ของวันนี้ค่ะ</p> : null}
        {data?.assets.map((asset) => (
          <article key={asset.id} className="td-card">
            <h3>{asset.title}</h3>
            {asset.summary ? <p className="td-meta">{asset.summary}</p> : null}
            <p className="td-meta">{asset.when}</p>
            {asset.blobUrl ? <a className="td-link" href={asset.blobUrl} target="_blank" rel="noreferrer">เปิดไฟล์</a> : null}
          </article>
        ))}
      </details>
    </>
  );
}

function VaultPane({
  data,
  busy,
  onDelete,
}: {
  data: VaultData | null;
  busy: boolean;
  onDelete: (id: string, kind: "memory" | "asset") => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<VaultFilter>("all");
  const items = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const memories = (data?.memories ?? []).map((memory) => ({
      id: memory.id,
      kind: "memory" as const,
      title: "ความจำ",
      body: memory.content,
      when: memory.when,
      blobUrl: null as string | null,
      deleteKind: "memory" as const,
    }));
    const assets = (data?.assets ?? []).map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      title: asset.title,
      body: asset.summary || asset.filename || "",
      when: asset.when,
      blobUrl: asset.blobUrl,
      mimeType: asset.mimeType,
      filename: asset.filename,
      deleteKind: "asset" as const,
    }));
    return [...memories, ...assets].filter((item) => {
      if (filter === "notes" && item.kind !== "memory" && item.kind !== "note") return false;
      if (filter === "images" && item.kind !== "image") return false;
      if (filter === "pdf") {
        const mime = "mimeType" in item ? item.mimeType : "";
        const filename = "filename" in item ? item.filename : "";
        const isPdf = mime === "application/pdf" || (filename ?? "").toLowerCase().endsWith(".pdf");
        if (!isPdf) return false;
      }
      if (!needle) return true;
      return `${item.title} ${item.body}`.toLowerCase().includes(needle);
    });
  }, [data, filter, query]);

  const chips: Array<{ id: VaultFilter; label: string }> = [
    { id: "all", label: "ทั้งหมด" },
    { id: "notes", label: "ความจำ/โน้ต" },
    { id: "images", label: "รูปภาพ" },
    { id: "pdf", label: "ไฟล์ PDF" },
  ];

  return (
    <>
      <input className="td-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นในคลัง" aria-label="ค้นในคลัง" />
      <div className="td-chips" role="tablist" aria-label="ตัวกรองคลัง">
        {chips.map((chip) => (
          <button key={chip.id} type="button" className={`td-chip${filter === chip.id ? " is-on" : ""}`} aria-pressed={filter === chip.id} onClick={() => setFilter(chip.id)}>
            {chip.label}
          </button>
        ))}
      </div>
      {items.length === 0 ? <p className="td-meta">ยังไม่เจอรายการในมุมนี้ค่ะ</p> : null}
      {items.map((item) => (
        <article key={`${item.deleteKind}-${item.id}`} className="td-card">
          <h3>{item.title}</h3>
          <p className="td-meta">{item.body}</p>
          <p className="td-meta">{item.when}</p>
          <div className="td-actions">
            {item.blobUrl ? <a className="td-link" href={item.blobUrl} target="_blank" rel="noreferrer">เปิดไฟล์</a> : null}
            <button type="button" className="is-danger" disabled={busy} onClick={() => onDelete(item.id, item.deleteKind)}>ลบ</button>
          </div>
        </article>
      ))}
    </>
  );
}

function SettingsPane({
  user,
  busy,
  onSave,
}: {
  user: MiniUser;
  busy: boolean;
  onSave: (patch: MiniUser) => void;
}) {
  const [draft, setDraft] = useState(user);
  useEffect(() => setDraft(user), [user]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <label className="td-field">
        ชื่อเล่น
        <input value={draft.nickname ?? ""} onChange={(event) => setDraft({ ...draft, nickname: event.target.value })} placeholder="ชื่อที่ให้ตุ๋ยดุ้ยเรียก" />
      </label>
      <p className="td-meta">สไตล์การคุย</p>
      <button type="button" className={`td-choice${draft.tone === "friendly" ? " is-on" : ""}`} aria-pressed={draft.tone === "friendly"} onClick={() => setDraft({ ...draft, tone: "friendly" })}>
        สุภาพเป็นกันเอง
        <small>นุ่มนวล ใช้ค่ะ/คะ</small>
      </button>
      <button type="button" className={`td-choice${draft.tone === "close" ? " is-on" : ""}`} aria-pressed={draft.tone === "close"} onClick={() => setDraft({ ...draft, tone: "close" })}>
        เพื่อนสนิทแบบเป็นกันเอง
        <small>อบอุ่น เป็นธรรมชาติ</small>
      </button>
      <button
        type="button"
        className="td-toggle"
        role="switch"
        aria-checked={draft.morningSummaryEnabled}
        onClick={() => setDraft({ ...draft, morningSummaryEnabled: !draft.morningSummaryEnabled })}
      >
        <span>สรุปเช้าอัตโนมัติ</span>
        <span className={`td-knob${draft.morningSummaryEnabled ? " is-on" : ""}`}><i /></span>
      </button>
      <label className="td-field">
        เวลาสรุปเช้า
        <input type="time" value={draft.morningSummaryTime} disabled={!draft.morningSummaryEnabled} onChange={(event) => setDraft({ ...draft, morningSummaryTime: event.target.value })} />
      </label>
      <p className="td-meta">โหมด AI</p>
      <button type="button" className={`td-choice${draft.aiMode === "auto" ? " is-on" : ""}`} aria-pressed={draft.aiMode === "auto"} onClick={() => setDraft({ ...draft, aiMode: "auto" })}>
        อัตโนมัติ (แนะนำ)
        <small>เรื่องทั่วไปใช้โมเดลเร็ว เรื่องยากสลับไปคิดลึก</small>
      </button>
      <button type="button" className={`td-choice${draft.aiMode === "fast" ? " is-on" : ""}`} aria-pressed={draft.aiMode === "fast"} onClick={() => setDraft({ ...draft, aiMode: "fast" })}>
        เร็วและประหยัด (3.1 Flash-Lite)
      </button>
      <button type="button" className={`td-choice${draft.aiMode === "deep" ? " is-on" : ""}`} aria-pressed={draft.aiMode === "deep"} onClick={() => setDraft({ ...draft, aiMode: "deep" })}>
        คิดลึกแม่นยำ (Gemini 4 Hydrogen)
      </button>
      <button
        type="button"
        className="td-toggle"
        role="switch"
        aria-checked={draft.webSearchEnabled}
        onClick={() => setDraft({ ...draft, webSearchEnabled: !draft.webSearchEnabled })}
      >
        <span>ค้นหาข้อมูลจากเน็ตเรียลไทม์</span>
        <span className={`td-knob${draft.webSearchEnabled ? " is-on" : ""}`}><i /></span>
      </button>
      <button className="td-cta" type="submit" disabled={busy}>บันทึกการตั้งค่า</button>
    </form>
  );
}

function Composer({
  date,
  busy,
  onClose,
  onReminder,
  onNote,
}: {
  date: string;
  busy: boolean;
  onClose: () => void;
  onReminder: (input: { text: string; date: string; time: string; repeat: Repeat; urgent: boolean }) => void;
  onNote: (content: string) => void;
}) {
  const [mode, setMode] = useState<"reminder" | "note">("reminder");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState(date);
  const [time, setTime] = useState("09:00");
  const [repeat, setRepeat] = useState<Repeat>("once");
  const [urgent, setUrgent] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="td-backdrop" onClick={onClose}>
      <div className="td-sheet" role="dialog" aria-modal="true" aria-labelledby="composer-title" onClick={(event) => event.stopPropagation()}>
        <h2 id="composer-title">เพิ่มรายการ</h2>
        <div className="td-switcher">
          <button type="button" className={mode === "reminder" ? "is-on" : ""} onClick={() => setMode("reminder")}>ตั้งเตือนใหม่</button>
          <button type="button" className={mode === "note" ? "is-on" : ""} onClick={() => setMode("note")}>จดโน้ต/ความจำใหม่</button>
        </div>
        {mode === "reminder" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onReminder({ text, date: when, time, repeat, urgent });
            }}
          >
            <label className="td-field">
              ข้อความ
              <input value={text} onChange={(event) => setText(event.target.value)} required placeholder="เช่น ไปหาหมอ" />
            </label>
            <div className="td-row">
              <label className="td-field">
                วันที่
                <input type="date" value={when} onChange={(event) => setWhen(event.target.value)} required />
              </label>
              <label className="td-field">
                เวลา
                <input type="time" value={time} onChange={(event) => setTime(event.target.value)} required />
              </label>
            </div>
            <label className="td-field">
              เตือนซ้ำ
              <select value={repeat} onChange={(event) => setRepeat(event.target.value as Repeat)}>
                <option value="once">ครั้งเดียว</option>
                <option value="daily">ทุกวัน</option>
                <option value="weekly">ทุกสัปดาห์</option>
                <option value="monthly">ทุกเดือน</option>
              </select>
            </label>
            <label className="td-check">
              <input type="checkbox" checked={urgent} onChange={(event) => setUrgent(event.target.checked)} />
              ด่วน
            </label>
            <button className="td-cta" type="submit" disabled={busy}>บันทึกเตือน</button>
          </form>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onNote(note);
            }}
          >
            <label className="td-field">
              โน้ตหรือความจำ
              <textarea rows={4} value={note} onChange={(event) => setNote(event.target.value)} required placeholder="เช่น สูตรส้มตำของแม่" />
            </label>
            <button className="td-cta" type="submit" disabled={busy}>จดไว้</button>
          </form>
        )}
        <button type="button" className="td-text-btn" onClick={onClose} style={{ marginTop: 10 }}>ปิด</button>
      </div>
    </div>
  );
}
