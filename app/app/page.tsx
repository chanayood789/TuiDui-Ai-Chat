"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { REMINDER_URGENCY_LABEL, classifyReminderUrgency } from "@/src/reminders/tone";
import { addBkkDays, bkkDateTime, bkkParts, formatBkkDateKey, formatHm, formatThaiDay, MONTH_TH, timeOfDayGreeting, WEEKDAY_TH } from "@/src/time/bangkok";
import "./mini.css";

const TOKEN_KEY = "tuidui.token";
const SHORT_DAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

type Tab = "today" | "vault" | "settings";
type Repeat = "once" | "daily" | "weekly" | "monthly";
type VaultFilter = "all" | "notes" | "images" | "pdf";
type IconName = "today" | "vault" | "settings" | "refresh" | "search" | "bell" | "check" | "clock" | "trash" | "plus";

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

interface ReminderDraft {
  text: string;
  date: string;
  time: string;
  repeat: Repeat;
  urgent: boolean;
}

interface ComposerSeed {
  text: string;
  time: string;
  urgent: boolean;
}

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function storedFileHref(token: string, id: string, blobUrl: string | null): string | null {
  if (!blobUrl) return null;
  if (/^https?:\/\//i.test(blobUrl)) return blobUrl;
  if (blobUrl.startsWith("r2://")) return `/api/app/vault/${encodeURIComponent(id)}/file?t=${encodeURIComponent(token)}`;
  return null;
}

function OpenFileLink({ token, id, blobUrl }: { token: string; id: string; blobUrl: string | null }) {
  const href = storedFileHref(token, id, blobUrl);
  if (!href) return null;
  return (
    <a className="td-link-btn" href={href} target="_blank" rel="noreferrer" referrerPolicy="no-referrer">
      เปิดไฟล์
    </a>
  );
}

async function api<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.body && !isForm ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, body.error || "ไม่สำเร็จค่ะ");
  return body as T;
}

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const props = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  if (name === "today") {
    return (
      <svg {...props}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
      </svg>
    );
  }
  if (name === "vault") {
    return (
      <svg {...props}>
        <path d="M4 7h16v12H4z" />
        <path d="M8 7V5h8v2M8 12h8M8 16h5" />
      </svg>
    );
  }
  if (name === "settings") {
    return (
      <svg {...props}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
      </svg>
    );
  }
  if (name === "refresh") {
    return (
      <svg {...props}>
        <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" />
        <path d="M3 21v-5h5" />
        <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" />
        <path d="M21 3v5h-5" />
      </svg>
    );
  }
  if (name === "search") {
    return (
      <svg {...props}>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    );
  }
  if (name === "bell") {
    return (
      <svg {...props}>
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9" />
        <path d="M10 21a2 2 0 0 0 4 0" />
      </svg>
    );
  }
  if (name === "check") {
    return (
      <svg {...props}>
        <path d="M5 12.5 9.2 17 19 7" />
      </svg>
    );
  }
  if (name === "clock") {
    return (
      <svg {...props}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v5l3 2" />
      </svg>
    );
  }
  if (name === "trash") {
    return (
      <svg {...props}>
        <path d="M4 7h16M9 7V5h6v2M8 7l1 13h6l1-13" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function Mascot({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" aria-hidden="true">
      <circle cx="40" cy="44" r="26" fill="#F0F9FF" />
      <ellipse cx="40" cy="20" rx="8" ry="12" fill="#0284C7" transform="rotate(-18 40 20)" />
      <circle cx="30" cy="44" r="3.2" fill="#0F172A" />
      <circle cx="50" cy="44" r="3.2" fill="#0F172A" />
      <path d="M32 53c3 4 13 4 16 0" stroke="#0369A1" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <circle cx="24" cy="50" r="3" fill="#BAE6FD" />
      <circle cx="56" cy="50" r="3" fill="#BAE6FD" />
    </svg>
  );
}

function readTab(): Tab {
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "vault" || tab === "settings") return tab;
  return "today";
}

function writeTab(next: Tab) {
  const params = new URLSearchParams(window.location.search);
  params.set("tab", next);
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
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

function bkkDateTimeFromKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return bkkDateTime(year || 2026, month || 1, day || 1, 12, 0);
}

function formatHeaderDate(now: Date): string {
  const parts = bkkParts(now);
  return `${WEEKDAY_TH[parts.weekday]} ${parts.day} ${MONTH_TH[parts.month - 1]} ${parts.year + 543}`;
}

function clockFromWhen(when: string): { hour: number; minute: number } | null {
  const match = /(\d{1,2}):(\d{2})/.exec(when);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function timingOf(dateKey: string, when: string, now: Date): "upcoming" | "overdue" | "untimed" {
  const clock = clockFromWhen(when);
  if (!clock) return "untimed";
  const today = formatBkkDateKey(now);
  if (dateKey > today) return "upcoming";
  if (dateKey < today) return "overdue";
  const delta = clock.hour * 60 + clock.minute - (bkkParts(now).hour * 60 + bkkParts(now).minute);
  return delta < 0 ? "overdue" : "upcoming";
}

function relativeLabel(dateKey: string, when: string, now: Date): string | null {
  const clock = clockFromWhen(when);
  if (!clock) return null;
  const today = formatBkkDateKey(now);
  if (dateKey < today) return "ผ่านไปแล้ว";
  if (dateKey > today) return null;
  const delta = clock.hour * 60 + clock.minute - (bkkParts(now).hour * 60 + bkkParts(now).minute);
  if (delta === 0) return "ถึงเวลาแล้ว";
  const abs = Math.abs(delta);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  const body = [hours ? `${hours} ชม.` : "", minutes ? `${minutes} นาที` : ""].filter(Boolean).join(" ");
  return delta > 0 ? `อีก ${body}` : `เลยมา ${body}`;
}

function slotInPast(dateKey: string, time: string, now: Date): boolean {
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!clock || !day) return false;
  const due = bkkDateTime(Number(day[1]), Number(day[2]), Number(day[3]), Number(clock[1]), Number(clock[2]));
  return due.getTime() <= now.getTime();
}

function InlineStatus({ label }: { label: string }) {
  if (!label) return null;
  return (
    <div className="td-inline" role="status">
      <span className="td-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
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
        <div className="td-loading" role="status">
          <span className="td-spinner" aria-hidden="true" />
          กำลังเปิดตุ๋ยดุ้ย…
        </div>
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
  const [now, setNow] = useState(() => new Date());
  const [today, setToday] = useState<TodayData | null>(null);
  const [vault, setVault] = useState<VaultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; at: number } | null>(null);
  const [composer, setComposer] = useState(initialComposer);
  const [composerSeed, setComposerSeed] = useState<ComposerSeed | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!toast) return;
    window.scrollTo(0, 0);
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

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

  const todayForDate = today?.date === date ? today : null;
  const user = today?.user ?? null;
  const greeting = `${timeOfDayGreeting(now)}${calledName(user) ? ` ${calledName(user)}` : ""}`;

  function selectTab(next: Tab) {
    setTab(next);
    writeTab(next);
  }

  const closeComposer = useCallback(() => setComposer(false), []);

  function openComposer(seed: ComposerSeed | null = null) {
    setComposerSeed(seed);
    setComposer(true);
  }

  async function run(task: () => Promise<void>, success?: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await task();
      if (success) setToast({ text: success, at: Date.now() });
      return true;
    } catch (reason) {
      setToast(null);
      if (reason instanceof ApiError && reason.status === 401) onSignOut();
      else setError(reason instanceof Error ? reason.message : "ไม่สำเร็จค่ะ");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveReminder(input: ReminderDraft) {
    await api("/api/app/reminders", token, { method: "POST", body: JSON.stringify(input) });
    closeComposer();
    selectTab("today");
    if (input.date !== date) setDate(input.date);
    else await refreshToday();
  }

  return (
    <div className="td">
      <a className="td-skip" href="#td-main">ข้ามไปเนื้อหา</a>
      <div className="td-shell">
        <header className="td-head">
          <div className="td-head-row">
            <div className="td-brand">
              <div className="td-brand-mark" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 48 48" fill="none">
                  <path d="M24 40c0-10 6-16 14-18-2 8-8 14-14 18Z" fill="#E0F2FE" />
                  <path d="M24 40c0-12-8-20-18-22 3 10 10 18 18 22Z" fill="#FFFFFF" />
                  <path d="M24 40V16" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
                  <circle cx="24" cy="14" r="3.2" fill="#FDE68A" />
                </svg>
              </div>
              <div>
                <h1>ตุ๋ยดุ้ย</h1>
                <p className="td-date">
                  <time dateTime={formatBkkDateKey(now)}>{formatHeaderDate(now)}</time>
                </p>
              </div>
            </div>
            <div className="td-head-tools">
              <span className="td-user">
                <span className="td-dot" aria-hidden="true" />
                <span>{calledName(user) || "เข้าสู่ระบบแล้ว"}</span>
              </span>
              <button
                type="button"
                className={`td-icon-btn${busy ? " is-spin" : ""}`}
                aria-label="รีเฟรช"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await refreshToday();
                    if (tab === "vault" || vault) await refreshVault();
                  })
                }
              >
                <Icon name="refresh" size={18} />
              </button>
            </div>
          </div>
          {toast ? <div className="td-toast" role="status">{toast.text}</div> : null}
        </header>
        <main className="td-main" id="td-main">
          {error ? <div className="td-banner" role="alert">{error}</div> : null}
          {tab === "today" ? (
            <TodayPane
              token={token}
              data={todayForDate}
              date={date}
              now={now}
              busy={busy}
              pending={!todayForDate && !error}
              failed={!todayForDate && Boolean(error)}
              greeting={greeting}
              onSelectDate={setDate}
              onAdd={() => openComposer(null)}
              onAdvanced={(seed) => openComposer(seed)}
              onReminder={(input) => run(async () => { await saveReminder(input); }, "ตั้งเตือนให้แล้ว")}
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
              token={token}
              data={vault}
              busy={busy}
              pending={!vault && !error}
              failed={!vault && Boolean(error)}
              onUpload={(file) =>
                run(async () => {
                  const body = new FormData();
                  body.set("file", file);
                  const result = await api<{ stored: boolean }>("/api/app/vault/upload", token, { method: "POST", body });
                  await refreshVault();
                  await refreshToday();
                  if (!result.stored) throw new Error("บันทึกรายการแล้ว แต่ยังไม่ได้ตั้งที่เก็บไฟล์ค่ะ");
                }, "เก็บไฟล์แล้วค่ะ")
              }
              onDelete={(id, kind) =>
                run(async () => {
                  await api(`/api/app/vault/${id}?kind=${kind}`, token, { method: "DELETE" });
                  await refreshVault();
                })
              }
            />
          ) : null}
          {tab === "settings" ? (
            user ? (
              <SettingsPane
                user={user}
                busy={busy}
                onSave={(patch) =>
                  run(async () => {
                    await api("/api/app/settings", token, { method: "PATCH", body: JSON.stringify(patch) });
                    await refreshToday();
                  }, "บันทึกการตั้งค่าแล้ว")
                }
              />
            ) : (
              <InlineStatus label={error ? "" : "กำลังโหลดการตั้งค่า…"} />
            )
          ) : null}
        </main>
        {tab === "today" ? null : (
          <button type="button" className="td-fab" aria-label="เพิ่มรายการ" onClick={() => openComposer(null)}>
            <Icon name="plus" size={26} />
          </button>
        )}
        <nav className="td-tabs" aria-label="เมนูหลัก">
          <button type="button" className={tab === "today" ? "is-on" : ""} aria-current={tab === "today" ? "page" : undefined} onClick={() => selectTab("today")}>
            <Icon name="today" />
            วันนี้
          </button>
          <button type="button" className={tab === "vault" ? "is-on" : ""} aria-current={tab === "vault" ? "page" : undefined} onClick={() => selectTab("vault")}>
            <Icon name="vault" />
            คลัง
          </button>
          <button type="button" className={tab === "settings" ? "is-on" : ""} aria-current={tab === "settings" ? "page" : undefined} onClick={() => selectTab("settings")}>
            <Icon name="settings" />
            ตั้งค่า
          </button>
        </nav>
        {composer ? (
          <Composer
            date={date}
            now={now}
            seed={composerSeed}
            busy={busy}
            onClose={closeComposer}
            onReminder={(input) =>
              run(async () => {
                await saveReminder(input);
              }, "ตั้งเตือนให้แล้ว")
            }
            onNote={(content) =>
              run(async () => {
                await api("/api/app/notes", token, { method: "POST", body: JSON.stringify({ content }) });
                closeComposer();
                setVault(null);
                selectTab("vault");
                await refreshVault();
                await refreshToday();
              }, "จดโน้ตแล้ว")
            }
          />
        ) : null}
      </div>
    </div>
  );
}

function TodayPane({
  token,
  data,
  date,
  now,
  busy,
  pending,
  failed,
  greeting,
  onSelectDate,
  onAdd,
  onAdvanced,
  onReminder,
  onAction,
}: {
  token: string;
  data: TodayData | null;
  date: string;
  now: Date;
  busy: boolean;
  pending: boolean;
  failed: boolean;
  greeting: string;
  onSelectDate: (date: string) => void;
  onAdd: () => void;
  onAdvanced: (seed: ComposerSeed) => void;
  onReminder: (input: ReminderDraft) => Promise<boolean>;
  onAction: (id: string, action: "done" | "snooze" | "delete") => void;
}) {
  const reminders = data?.reminders ?? [];
  const summary = reminders.reduce(
    (counts, reminder) => {
      if (timingOf(date, reminder.when, now) === "overdue") counts.overdue += 1;
      else counts.upcoming += 1;
      return counts;
    },
    { upcoming: 0, overdue: 0 },
  );
  return (
    <>
      <p className="td-greeting">{greeting}</p>
      <div className="td-week" role="group" aria-label="ปฏิทิน 7 วัน">
        {weekKeys(date).map((key) => {
          const current = formatBkkDateKey(now);
          const parts = bkkParts(bkkDateTimeFromKey(key));
          return (
            <button
              key={key}
              type="button"
              className={`td-day${key === current ? " is-today" : ""}${key === date ? " is-selected" : ""}`}
              aria-label={formatThaiDay(bkkDateTimeFromKey(key))}
              aria-pressed={key === date}
              onClick={() => onSelectDate(key)}
            >
              <span>{SHORT_DAYS[parts.weekday]}</span>
              <strong>{parts.day}</strong>
            </button>
          );
        })}
      </div>
      {data ? (
        <>
          <div className="td-stats" aria-label="สรุปรายการของวันที่เลือก">
            <div className="td-stat is-next">
              <b>{summary.upcoming}</b>
              <span>กำลังจะถึง</span>
            </div>
            <div className={`td-stat${summary.overdue > 0 ? " is-hot" : ""}`}>
              <b>{summary.overdue}</b>
              <span>เลยเวลา</span>
            </div>
            <div className="td-stat">
              <b>{reminders.length}</b>
              <span>ทั้งหมด</span>
            </div>
          </div>
          <p className="td-countline">รอเตือน {data.counts.waiting} · เตือนซ้ำ {data.counts.recurring}</p>
        </>
      ) : null}
      <QuickAdd date={date} now={now} busy={busy} onSubmit={onReminder} onAdvanced={onAdvanced} />
      <h2 className="td-section-title">
        {date === formatBkkDateKey(now) ? "แจ้งเตือนวันนี้" : `แจ้งเตือน ${formatThaiDay(bkkDateTimeFromKey(date))}`}
      </h2>
      {pending ? <InlineStatus label="กำลังโหลดรายการ…" /> : null}
      {failed ? <p className="td-meta">โหลดรายการไม่สำเร็จ ลองกดรีเฟรชอีกครั้งค่ะ</p> : null}
      {data && reminders.length === 0 ? (
        <section className="td-card td-empty">
          <Mascot size={92} />
          <p>{date === formatBkkDateKey(now) ? "วันนี้ยังว่างอยู่ค่ะ ตั้งเตือนแล้วตุ๋ยดุ้ยจะช่วยจำให้" : "วันที่เลือกยังไม่มีเตือนค่ะ ตั้งเตือนแล้วตุ๋ยดุ้ยจะช่วยจำให้"}</p>
          <button type="button" className="td-cta" onClick={onAdd}>ตั้งเตือน</button>
        </section>
      ) : null}
      {data
        ? reminders.map((reminder) => {
            const urgency = classifyReminderUrgency(reminder);
            const late = timingOf(date, reminder.when, now) === "overdue";
            const clock = clockFromWhen(reminder.when);
            const relative = relativeLabel(date, reminder.when, now);
            return (
              <article key={reminder.id} className={`td-card td-reminder is-${urgency}`}>
                <div className="td-card-top">
                  <div className="td-pills">
                    {clock ? (
                      <span className={`td-timepill${late ? " is-late" : ""}`}>
                        <Icon name="clock" size={14} />
                        {formatHm(clock.hour, clock.minute)}
                      </span>
                    ) : null}
                    {relative ? <span className={`td-timepill${late ? " is-late" : ""}`}>{relative}</span> : null}
                    {reminder.recurring ? <span className="td-tag">ซ้ำ</span> : null}
                  </div>
                  <span className="td-badge">{REMINDER_URGENCY_LABEL[urgency]}</span>
                </div>
                <h3>{reminder.text}</h3>
                <p className="td-meta">{reminder.when}</p>
                <div className="td-actions">
                  <button type="button" className="td-btn-done" disabled={busy} onClick={() => onAction(reminder.id, "done")}>
                    <Icon name="check" size={16} />
                    เรียบร้อย
                  </button>
                  <button type="button" className="td-btn-snooze" disabled={busy} onClick={() => onAction(reminder.id, "snooze")}>
                    เลื่อน 1 ชม.
                  </button>
                  <button type="button" className="td-btn-delete" disabled={busy} onClick={() => onAction(reminder.id, "delete")}>
                    <Icon name="trash" size={16} />
                    ลบ
                  </button>
                </div>
              </article>
            );
          })
        : null}
      {data ? (
        <details className="td-drawer">
          <summary>{date === formatBkkDateKey(now) ? "โน้ตและไฟล์วันนี้" : `โน้ตและไฟล์ ${formatThaiDay(bkkDateTimeFromKey(date))}`}</summary>
          {data.assets.length === 0 ? <p className="td-meta">ยังไม่มีโน้ตหรือไฟล์ของวันนี้ค่ะ</p> : null}
          {data.assets.map((asset) => (
            <article key={asset.id} className="td-card">
              <span className="td-tag">{assetKindLabel(asset)}</span>
              <h3>{asset.title}</h3>
              {asset.summary ? <p className="td-meta">{asset.summary}</p> : null}
              <p className="td-meta">{asset.when}</p>
              <OpenFileLink token={token} id={asset.id} blobUrl={asset.blobUrl} />
            </article>
          ))}
        </details>
      ) : null}
    </>
  );
}

function QuickAdd({
  date,
  now,
  busy,
  onSubmit,
  onAdvanced,
}: {
  date: string;
  now: Date;
  busy: boolean;
  onSubmit: (input: ReminderDraft) => Promise<boolean>;
  onAdvanced: (seed: ComposerSeed) => void;
}) {
  const [text, setText] = useState("");
  const [time, setTime] = useState("09:00");
  const [urgent, setUrgent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const past = slotInPast(date, time, now);

  return (
    <form
      className="td-card td-quick"
      onSubmit={(event) => {
        event.preventDefault();
        const cleaned = text.trim();
        if (!cleaned) {
          setFormError("ใส่ข้อความเตือนสั้นๆ ก่อนนะคะ");
          return;
        }
        setFormError(null);
        void onSubmit({ text: cleaned, date, time, repeat: "once", urgent }).then((ok) => {
          if (!ok) return;
          setText("");
          setUrgent(false);
        });
      }}
    >
      <div className="td-card-top">
        <h2 className="td-section-title">ตั้งเตือนใหม่</h2>
        <button type="button" className="td-inline-link" onClick={() => onAdvanced({ text: text.trim(), time, urgent })}>
          ตัวเลือกเพิ่ม
        </button>
      </div>
      <p className="td-meta">สำหรับ{formatThaiDay(bkkDateTimeFromKey(date))}</p>
      <label className="td-field">
        ข้อความ
        <input value={text} maxLength={200} onChange={(event) => setText(event.target.value)} placeholder="เช่น ไปหาหมอ" required />
      </label>
      <label className="td-field">
        เวลา
        <input type="time" value={time} onChange={(event) => setTime(event.target.value)} required />
      </label>
      <label className={`td-check${urgent ? " is-on" : ""}`}>
        <input type="checkbox" checked={urgent} onChange={(event) => setUrgent(event.target.checked)} />
        ด่วน
      </label>
      {formError ? <p className="td-hint">{formError}</p> : null}
      {past ? <p className="td-hint">เวลานี้ผ่านมาแล้วค่ะ เลือกเวลาถัดไปนะคะ</p> : null}
      <button className="td-cta" type="submit" disabled={busy}>ตั้งเตือน</button>
    </form>
  );
}

function assetKindLabel(asset: { kind: string; mimeType?: string | null; filename?: string | null }): string {
  if (asset.kind === "memory") return "ความจำ";
  if (asset.kind === "note") return "โน้ต";
  if (asset.kind === "image") return "รูปภาพ";
  const filename = asset.filename ?? "";
  if (asset.mimeType === "application/pdf" || filename.toLowerCase().endsWith(".pdf")) return "PDF";
  return "ไฟล์";
}

function VaultPane({
  token,
  data,
  busy,
  pending,
  failed,
  onUpload,
  onDelete,
}: {
  token: string;
  data: VaultData | null;
  busy: boolean;
  pending: boolean;
  failed: boolean;
  onUpload: (file: File) => void;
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
  const filtering = query.trim().length > 0 || filter !== "all";

  if (!data) {
    if (pending) return <InlineStatus label="กำลังโหลดคลัง…" />;
    if (failed) return <p className="td-meta">โหลดคลังไม่สำเร็จ ลองกดรีเฟรชอีกครั้งค่ะ</p>;
    return null;
  }

  return (
    <>
      <label className="td-upload">
        อัปโหลดรูปหรือ PDF
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = "";
            if (file) onUpload(file);
          }}
        />
      </label>
      <div className="td-search-wrap">
        <Icon name="search" size={18} />
        <input className="td-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นในคลัง" aria-label="ค้นในคลัง" type="search" enterKeyHint="search" />
      </div>
      <div className="td-chips" role="group" aria-label="ตัวกรองคลัง">
        {chips.map((chip) => (
          <button key={chip.id} type="button" className={`td-chip${filter === chip.id ? " is-on" : ""}`} aria-pressed={filter === chip.id} onClick={() => setFilter(chip.id)}>
            {chip.label}
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        filtering ? (
          <p className="td-meta">ไม่พบรายการที่ตรงกับคำค้นหรือตัวกรองนี้ค่ะ</p>
        ) : (
          <section className="td-card td-empty">
            <Mascot size={92} />
            <p>คลังยังว่างอยู่ค่ะ จดโน้ตหรือฝากความจำจากปุ่มบวกได้เลย</p>
          </section>
        )
      ) : null}
      {items.map((item) => (
        <article key={`${item.deleteKind}-${item.id}`} className="td-card">
          <div className="td-card-top">
            <span className="td-tag">{assetKindLabel(item)}</span>
            <span className="td-meta">{item.when}</span>
          </div>
          <h3>{item.kind === "memory" ? item.body : item.title}</h3>
          {item.kind !== "memory" && item.body ? <p className="td-meta">{item.body}</p> : null}
          <div className="td-actions">
            <OpenFileLink token={token} id={item.id} blobUrl={item.blobUrl} />
            <button type="button" className="td-btn-delete" disabled={busy} onClick={() => onDelete(item.id, item.deleteKind)}>
              <Icon name="trash" size={16} />
              ลบ
            </button>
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
      <section className="td-group">
        <h2 className="td-group-label">โปรไฟล์</h2>
        <div className="td-group-card">
          <label className="td-field">
            ชื่อเล่น
            <input value={draft.nickname ?? ""} maxLength={40} autoComplete="nickname" onChange={(event) => setDraft({ ...draft, nickname: event.target.value })} placeholder="ชื่อที่ให้ตุ๋ยดุ้ยเรียก" />
          </label>
        </div>
      </section>
      <section className="td-group">
        <h2 className="td-group-label">สไตล์การคุย</h2>
        <div className="td-group-card" role="group" aria-label="สไตล์การคุย">
          <Choice on={draft.tone === "friendly"} onClick={() => setDraft({ ...draft, tone: "friendly" })} title="สุภาพเป็นกันเอง" detail="นุ่มนวล ใช้ค่ะ/คะ" />
          <Choice on={draft.tone === "close"} onClick={() => setDraft({ ...draft, tone: "close" })} title="เพื่อนสนิทแบบเป็นกันเอง" detail="อบอุ่น เป็นธรรมชาติ" />
        </div>
      </section>
      <section className="td-group">
        <h2 className="td-group-label">สรุปเช้า</h2>
        <div className="td-group-card">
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
        </div>
      </section>
      <section className="td-group">
        <h2 className="td-group-label">โหมด AI</h2>
        <div className="td-group-card" role="group" aria-label="โหมด AI">
          <Choice on={draft.aiMode === "auto"} onClick={() => setDraft({ ...draft, aiMode: "auto" })} title="อัตโนมัติ (แนะนำ)" detail="เรื่องทั่วไปใช้โมเดลเร็ว เรื่องยากสลับไปคิดลึก" />
          <Choice on={draft.aiMode === "fast"} onClick={() => setDraft({ ...draft, aiMode: "fast" })} title="เร็วและประหยัด (3.1 Flash-Lite)" />
          <Choice on={draft.aiMode === "deep"} onClick={() => setDraft({ ...draft, aiMode: "deep" })} title="คิดลึกแม่นยำ (Gemini 4 Hydrogen)" />
        </div>
      </section>
      <section className="td-group">
        <h2 className="td-group-label">การค้นหา</h2>
        <div className="td-group-card">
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
        </div>
      </section>
      <button className="td-cta" type="submit" disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}</button>
    </form>
  );
}

function Choice({ on, onClick, title, detail }: { on: boolean; onClick: () => void; title: string; detail?: string }) {
  return (
    <button type="button" className={`td-choice${on ? " is-on" : ""}`} aria-pressed={on} onClick={onClick}>
      <span>
        {title}
        {detail ? <small>{detail}</small> : null}
      </span>
      <span className="td-choice-mark" aria-hidden="true">{on ? <Icon name="check" size={14} /> : null}</span>
    </button>
  );
}

function Composer({
  date,
  now,
  seed,
  busy,
  onClose,
  onReminder,
  onNote,
}: {
  date: string;
  now: Date;
  seed: ComposerSeed | null;
  busy: boolean;
  onClose: () => void;
  onReminder: (input: ReminderDraft) => void;
  onNote: (content: string) => void;
}) {
  const [mode, setMode] = useState<"reminder" | "note">("reminder");
  const [text, setText] = useState(seed?.text ?? "");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState(date);
  const [time, setTime] = useState(seed?.time ?? "09:00");
  const [repeat, setRepeat] = useState<Repeat>("once");
  const [urgent, setUrgent] = useState(seed?.urgent ?? false);
  const [formError, setFormError] = useState<string | null>(null);
  const past = repeat === "once" && slotInPast(when, time, now);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="td-backdrop" onClick={onClose}>
      <div className="td-sheet" role="dialog" aria-modal="true" aria-labelledby="composer-title" onClick={(event) => event.stopPropagation()}>
        <div className="td-grab" aria-hidden="true" />
        <h2 id="composer-title">เพิ่มรายการ</h2>
        <div className="td-switcher" role="group" aria-label="ชนิดรายการ">
          <button type="button" className={mode === "reminder" ? "is-on" : ""} onClick={() => { setMode("reminder"); setFormError(null); }}>ตั้งเตือนใหม่</button>
          <button type="button" className={mode === "note" ? "is-on" : ""} onClick={() => { setMode("note"); setFormError(null); }}>จดโน้ต/ความจำใหม่</button>
        </div>
        {mode === "reminder" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const cleaned = text.trim();
              if (!cleaned) {
                setFormError("ใส่ข้อความเตือนสั้นๆ ก่อนนะคะ");
                return;
              }
              setFormError(null);
              onReminder({ text: cleaned, date: when, time, repeat, urgent });
            }}
          >
            <label className="td-field">
              ข้อความ
              <input value={text} maxLength={200} onChange={(event) => setText(event.target.value)} required placeholder="เช่น ไปหาหมอ" />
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
            <label className={`td-check${urgent ? " is-on" : ""}`}>
              <input type="checkbox" checked={urgent} onChange={(event) => setUrgent(event.target.checked)} />
              ด่วน
            </label>
            {formError ? <p className="td-hint">{formError}</p> : null}
            {past ? <p className="td-hint">เวลานี้ผ่านมาแล้วค่ะ เลือกเวลาถัดไปนะคะ</p> : null}
            <button className="td-cta" type="submit" disabled={busy}>บันทึกเตือน</button>
          </form>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const cleaned = note.trim();
              if (!cleaned) {
                setFormError("เขียนโน้ตสักนิดก่อนนะคะ");
                return;
              }
              setFormError(null);
              onNote(cleaned);
            }}
          >
            <label className="td-field">
              โน้ตหรือความจำ
              <textarea rows={4} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} required placeholder="เช่น สูตรส้มตำของแม่" />
            </label>
            {formError ? <p className="td-hint">{formError}</p> : null}
            <button className="td-cta" type="submit" disabled={busy}>จดไว้</button>
          </form>
        )}
        <button type="button" className="td-text-btn" onClick={onClose}>ปิด</button>
      </div>
    </div>
  );
}
