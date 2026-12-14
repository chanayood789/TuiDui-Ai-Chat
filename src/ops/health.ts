export async function checkLineApi(token: string, fetchImpl: typeof fetch = fetch): Promise<{ configured: boolean; ok: boolean; status?: number }> {
  if (!token) return { configured: false, ok: false };
  try {
    const response = await fetchImpl("https://api.line.me/v2/bot/info", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    await response.arrayBuffer();
    return { configured: true, ok: response.ok, status: response.status };
  } catch {
    return { configured: true, ok: false };
  }
}
