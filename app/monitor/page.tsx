"use client";

import { useCallback, useEffect, useState } from "react";

type Status = {
  ok: boolean;
  checkedAt: string;
  environment: string;
  region: string;
  checks: Record<string, "ok" | "error" | "not_configured">;
  note: string;
};

const labels: Record<string, string> = {
  database: "ฐานข้อมูล PostgreSQL",
  line: "LINE Messaging API (ตั้งค่า)",
  ai: "AI Provider (ตั้งค่า)",
  files: "Cloudflare R2 (ตั้งค่า)",
  cron: "Cron authentication",
};

export default function MonitorPage() {
  const [password, setPassword] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");

  const refresh = useCallback(async () => {
    const response = await fetch("/api/monitor/status", { cache: "no-store" });
    if (response.status === 401) {
      setAuthenticated(false);
      setStatus(null);
      return;
    }
    const data = await response.json();
    setStatus(data);
    setLastUpdated(new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }));
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [authenticated, refresh]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/monitor/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!response.ok) throw new Error("รหัสผ่านไม่ถูกต้อง หรือระบบยังไม่ได้ตั้งค่า");
      setPassword("");
      setAuthenticated(true);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "เข้าสู่ระบบไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    await fetch("/api/monitor/logout", { method: "POST" });
    setAuthenticated(false);
    setStatus(null);
  }

  const statusColor = (value: string) => value === "ok" ? "#15803d" : value === "error" ? "#dc2626" : "#a16207";
  const statusText = (value: string) => value === "ok" ? "ตั้งค่าแล้ว" : value === "error" ? "ผิดปกติ" : "ไม่ได้ตั้งค่า";

  return (
    <main style={{ minHeight: "100vh", background: "#f3f6fb", color: "#142033", padding: "32px 16px", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 850, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 24 }}>
          <div><p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>TUIDUI AI CHAT</p><h1 style={{ margin: "4px 0", fontSize: 28 }}>System Monitoring</h1></div>
          {authenticated && <button onClick={logout} style={buttonStyle}>ออกจากระบบ</button>}
        </header>
        {!authenticated ? (
          <form onSubmit={login} style={panelStyle}>
            <h2 style={{ marginTop: 0 }}>เข้าสู่ Dashboard</h2>
            <p style={{ color: "#64748b" }}>กรอกรหัสผ่าน Monitoring เพื่อดูสถานะระบบส่วนตัว</p>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={32} style={inputStyle} placeholder="รหัสผ่าน Monitoring" />
            {error && <p role="alert" style={{ color: "#dc2626" }}>{error}</p>}
            <button disabled={loading} type="submit" style={{ ...buttonStyle, width: "100%", background: "#155eef", color: "white" }}>{loading ? "กำลังตรวจสอบ..." : "เข้าสู่ระบบ"}</button>
          </form>
        ) : (
          <>
            <section style={{ ...panelStyle, marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div><div style={{ color: "#64748b", fontSize: 13 }}>สถานะการตรวจสอบ</div><h2 style={{ margin: "6px 0", color: status?.ok ? "#15803d" : "#dc2626" }}>{status?.ok ? "HEALTHY" : "CHECK REQUIRED"}</h2></div>
                <button onClick={() => void refresh()} style={buttonStyle}>ตรวจสอบตอนนี้</button>
              </div>
              <p style={{ color: "#64748b", marginBottom: 0, fontSize: 13 }}>อัปเดตอัตโนมัติทุก 60 วินาที · ตรวจล่าสุด {lastUpdated || "กำลังตรวจสอบ"}</p>
            </section>
            <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
              {Object.entries(status?.checks ?? {}).map(([key, value]) => (
                <article key={key} style={panelStyle}>
                  <div style={{ color: "#64748b", fontSize: 13 }}>{labels[key] ?? key}</div>
                  <strong style={{ display: "block", marginTop: 8, fontSize: 21, color: statusColor(value) }}>{statusText(value)}</strong>
                </article>
              ))}
            </section>
            <section style={{ ...panelStyle, marginTop: 16 }}>
              <h3 style={{ marginTop: 0 }}>รายละเอียด</h3>
              <p>Environment: <strong>{status?.environment ?? "—"}</strong></p>
              <p>Region: <strong>{status?.region ?? "—"}</strong></p>
              <p>เวลาตรวจล่าสุด: <strong>{status?.checkedAt ? new Date(status.checkedAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) : "—"}</strong></p>
              <p style={{ color: "#64748b", fontSize: 13 }}>{status?.note}</p>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

const panelStyle: React.CSSProperties = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, padding: 22, boxShadow: "0 2px 8px rgba(15,23,42,.04)" };
const buttonStyle: React.CSSProperties = { border: 0, borderRadius: 10, padding: "11px 16px", background: "#e2e8f0", color: "#142033", fontWeight: 650, cursor: "pointer" };
const inputStyle: React.CSSProperties = { boxSizing: "border-box", width: "100%", padding: 13, border: "1px solid #cbd5e1", borderRadius: 10, marginBottom: 14, fontSize: 16 };
