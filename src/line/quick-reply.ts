import type { LineMessage, LineQuickReplyAction, LineQuickReplyItem } from "@/src/line/types";

export const QUICK_REPLY_LABEL_LIMIT = 20;
export const QUICK_REPLY_ITEM_LIMIT = 13;
const IMAGE_URL_LIMIT = 2000;

interface QuickReplyDef {
  file: string;
  action: LineQuickReplyAction;
}

const QUICK_REPLY_DEFS: readonly QuickReplyDef[] = [
  { file: "qr-remind.png", action: { type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" } },
  { file: "qr-gallery.png", action: { type: "cameraRoll", label: "ส่งรูปให้จำ" } },
  { file: "qr-camera.png", action: { type: "camera", label: "ถ่ายรูป" } },
  { file: "qr-list.png", action: { type: "message", label: "การเตือนของฉัน", text: "มีเตือนอะไรบ้าง" } },
  { file: "qr-search.png", action: { type: "message", label: "ค้นหา", text: "ค้นหา" } },
];

function quickReplyIconOrigin(appBaseUrl: string | null | undefined): string | null {
  const base = (appBaseUrl ?? "").trim().replace(/\/+$/, "");
  if (!base.startsWith("https://")) return null;
  if (base.length <= "https://".length) return null;
  return base;
}

function cloneAction(action: LineQuickReplyAction): LineQuickReplyAction {
  if (action.type === "message") return { type: "message", label: action.label, text: action.text };
  if (action.type === "camera") return { type: "camera", label: action.label };
  if (action.type === "cameraRoll") return { type: "cameraRoll", label: action.label };
  return { type: "postback", label: action.label, data: action.data, displayText: action.displayText };
}

export function defaultQuickReplyItems(appBaseUrl?: string | null): LineQuickReplyItem[] {
  const origin = quickReplyIconOrigin(appBaseUrl);
  const withIcons =
    origin != null && QUICK_REPLY_DEFS.every((item) => `${origin}/icons/${item.file}`.length <= IMAGE_URL_LIMIT);
  return QUICK_REPLY_DEFS.map((item) => {
    const entry: LineQuickReplyItem = { type: "action", action: cloneAction(item.action) };
    if (withIcons && origin) entry.imageUrl = `${origin}/icons/${item.file}`;
    return entry;
  });
}

/**
 * Returns a new message list whose last bubble carries the default quick reply,
 * unless that bubble already has one. Caller objects are left untouched.
 */
export function attachDefaultQuickReply(messages: readonly LineMessage[], appBaseUrl?: string | null): LineMessage[] {
  if (messages.length === 0) return [];
  const last = messages[messages.length - 1];
  if (!last) return [];
  if (last.quickReply != null) return messages.slice();
  const decorated: LineMessage = { ...last, quickReply: { items: defaultQuickReplyItems(appBaseUrl) } };
  return [...messages.slice(0, -1), decorated];
}
