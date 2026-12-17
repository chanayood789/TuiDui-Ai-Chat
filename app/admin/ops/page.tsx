"use client";

import { useState, type CSSProperties, type FormEvent } from "react";

interface OpsEvent {
  id: number;
  kind: string;
  status: string;
  details: Record<string, unknown>;
  createdAt: string;
}
interface OpsPayload {
  ok: boolean;
  checkedAt: string;
  health: Record<string, unknown>;
  summary: {
    lastHour: { ok: number; failed: number; degraded: number };
    lastCron: OpsEvent | null;
    cronWatchdog: { status: "healthy" | "stale" | "unknown"; ageSeconds: number | null; staleAfterSeconds: number };
  };
  lineRequests: Array<{
    action: string;
    requests: number;
    ok: number;
    failed: number;
    degraded: number;
    avgLatencyMs: number | null;
  }>;
  aiProviders: Array<{
    provider: string;
    model: string;
    requests: number;
    ok: number;
    failed: number;
    degraded: number;
    avgLatencyMs: number | null;
  }>;
  events: OpsEvent[];
}

const panel: CSSProperties = {
  background: "#fff",
  border: "1px solid #e5e7eb",
  borderRadius: 14,
  padding: 16,
};
const muted: CSSProperties = { color: "#64748b", fontSize: 13 };

export default function OperationsPage() {
  const [secret, setSecret] = useState("");
  const [data, setData] = useState<OpsPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!secret.trim()) {
      setError("กรอก MONITORING_PASSWORD ก่อนครับ");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/ops", {
        headers: { Authorization: "Bearer " + secret.trim() },
        cache: "no-store",
      });
      const payload = await response.json() as OpsPayload & { error?: string };
      if (!response.ok) throw new Error(response.status === 401 ? "MONITORING_PASSWORD ไม่ถูกต้อง" : payload.error || "โหลดข้อมูลไม่สำเร็จ");
      setData(payload);
    } catch (reason) {
      setData(null);
      setError(reason instanceof Error ? reason.message : "เชื่อมต่อไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ maxWidth: 960, margin: "32px auto", padding: "0 16px", color: "#0f172a", fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: 26, fontWeight: 700, marginBottom: 6 }}>TuiDui Operations</h1>
      <p style={muted}>Health Monitor · Cron · AI/Search · Backup · Logs</p>
      <form onSubmit={load} style={{ ...panel, display: "flex", gap: 10, marginTop: 18, flexWrap: "wrap" }}>
        <input
          type="password"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          placeholder="MONITORING_PASSWORD"
          autoComplete="off"
          style={{ flex: "1 1 260px", minWidth: 0, border: "1px solid #cbd5e1", borderRadius: 9, padding: "11px 12px" }}
        />
        <button type="submit" disabled={loading} style={{ border: 0, borderRadius: 9, padding: "10px 18px", background: "#0f172a", color: "white", fontWeight: 600, cursor: "pointer" }}>
          {loading ? "กำลังตรวจสอบ..." : "ตรวจสอบระบบ"}
        </button>
      </form>
      {error ? <p role="alert" style={{ color: "#b91c1c", marginTop: 12 }}>{error}</p> : null}
      {data ? (
        <>
          <p style={{ ...muted, marginTop: 14 }}>ตรวจล่าสุด: {new Date(data.checkedAt).toLocaleString("th-TH")}</p>
          <section style={{ ...panel, marginTop: 14, borderColor: data.summary.cronWatchdog.status === "healthy" ? "#86efac" : "#fca5a5" }}>
            <strong>Cron Watchdog: {data.summary.cronWatchdog.status.toUpperCase()}</strong>
            <p style={muted}>
              {data.summary.cronWatchdog.ageSeconds === null
                ? "ยังไม่มีประวัติ Cron ที่บันทึกได้"
                : `Cron ล่าสุดเมื่อ ${data.summary.cronWatchdog.ageSeconds} วินาทีก่อน (เกณฑ์แจ้งเตือน ${data.summary.cronWatchdog.staleAfterSeconds} วินาที)`}
            </p>
            <p style={muted}>ตัวตรวจนี้อ่านเวลาการทำงานล่าสุดเมื่อเปิด Dashboard ไม่ได้ส่งการแจ้งเตือนอัตโนมัติ</p>
          </section>
          <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, marginTop: 14 }}>
            {Object.entries(data.health).map(([name, value]) => (
              <div key={name} style={panel}>
                <div style={muted}>{name}</div>
                <strong style={{ color: value === "failed" || value === false || (Boolean(value) && typeof value === "object" && Object.values(value as Record<string, unknown>).some((item) => item === false)) ? "#b91c1c" : "#15803d" }}>
                {typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}
              </strong>
              </div>
            ))}
          </section>
          <section style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginTop: 14 }}>
            {(["ok", "degraded", "failed"] as const).map((key) => (
              <div key={key} style={panel}>
                <div style={muted}>Last hour · {key}</div>
                <strong style={{ fontSize: 24 }}>{data.summary.lastHour[key]}</strong>
              </div>
            ))}
          </section>
          <section style={{ ...panel, marginTop: 14 }}>
            <h2 style={{ fontWeight: 700, marginBottom: 10 }}>LINE API · Last 24 hours</h2>
            {data.lineRequests.length ? (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr><th align="left">Action</th><th align="right">Requests</th><th align="right">OK</th><th align="right">Failed</th><th align="right">Degraded</th><th align="right">Avg ms</th></tr></thead>
                  <tbody>
                    {data.lineRequests.map((item) => (
                      <tr key={item.action} style={{ borderTop: "1px solid #e5e7eb" }}>
                        <td style={{ padding: "9px 6px" }}>{item.action}</td>
                        <td align="right">{item.requests}</td>
                        <td align="right">{item.ok}</td>
                        <td align="right">{item.failed}</td>
                        <td align="right">{item.degraded}</td>
                        <td align="right">{item.avgLatencyMs ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p style={muted}>ยังไม่มีประวัติการเรียก LINE API ในช่วง 24 ชั่วโมงล่าสุด</p>}
            <p style={muted}>ไม่เก็บ LINE user ID, reply token, retry key, ข้อความ หรือ payload</p>
          </section>
          <section style={{ ...panel, marginTop: 14 }}>
            <h2 style={{ fontWeight: 700, marginBottom: 10 }}>AI Provider · Last 24 hours</h2>
            {data.aiProviders.length ? (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr><th align="left">Provider / Model</th><th align="right">Requests</th><th align="right">OK</th><th align="right">Failed</th><th align="right">Degraded</th><th align="right">Avg ms</th></tr></thead>
                  <tbody>
                    {data.aiProviders.map((item) => (
                      <tr key={item.provider + ":" + item.model} style={{ borderTop: "1px solid #e5e7eb" }}>
                        <td style={{ padding: "9px 6px" }}><strong>{item.provider}</strong><br /><span style={muted}>{item.model}</span></td>
                        <td align="right">{item.requests}</td>
                        <td align="right">{item.ok}</td>
                        <td align="right">{item.failed}</td>
                        <td align="right">{item.degraded}</td>
                        <td align="right">{item.avgLatencyMs ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p style={muted}>ยังไม่มีข้อมูลการเรียก AI ในช่วง 24 ชั่วโมงล่าสุด</p>}
            <p style={muted}>เก็บเฉพาะชื่อ Provider/Model, HTTP status, latency และผลการเรียก ไม่เก็บ prompt, คำตอบ, API key หรือข้อมูลผู้ใช้</p>
          </section>
          <section style={{ ...panel, marginTop: 14 }}>
            <h2 style={{ fontWeight: 700, marginBottom: 8 }}>Latest Cron</h2>
            {data.summary.lastCron ? (
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>{JSON.stringify(data.summary.lastCron, null, 2)}</pre>
            ) : <p style={muted}>ยังไม่มีประวัติ Cron</p>}
          </section>
          <section style={{ ...panel, marginTop: 14 }}>
            <h2 style={{ fontWeight: 700, marginBottom: 10 }}>Recent Events (50)</h2>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr><th align="left">เวลา</th><th align="left">งาน</th><th align="left">สถานะ</th><th align="left">รายละเอียด</th></tr></thead>
                <tbody>
                  {data.events.map((item) => (
                    <tr key={item.id} style={{ borderTop: "1px solid #e5e7eb" }}>
                      <td style={{ padding: "9px 6px", whiteSpace: "nowrap" }}>{new Date(item.createdAt).toLocaleString("th-TH")}</td>
                      <td style={{ padding: "9px 6px" }}>{item.kind}</td>
                      <td style={{ padding: "9px 6px" }}>{item.status}</td>
                      <td style={{ padding: "9px 6px", minWidth: 180 }}><code>{JSON.stringify(item.details)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}
