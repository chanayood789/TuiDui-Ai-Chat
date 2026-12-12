export async function verifyLineIdToken(
  idToken: string,
  clientId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ userId: string; name: string | null } | null> {
  if (!idToken || !clientId) return null;
  const response = await fetchImpl("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: clientId }),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as { sub?: unknown; name?: unknown };
  if (typeof payload.sub !== "string" || !payload.sub) return null;
  const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : null;
  return { userId: payload.sub, name };
}
