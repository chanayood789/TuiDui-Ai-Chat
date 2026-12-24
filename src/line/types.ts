export type LineQuickReplyAction =
  | { type: "message"; label: string; text: string }
  | { type: "postback"; label: string; data: string; displayText: string }
  | { type: "camera"; label: string }
  | { type: "cameraRoll"; label: string };

export interface LineQuickReplyItem {
  type: "action";
  imageUrl?: string;
  action: LineQuickReplyAction;
}

export interface LineQuickReply {
  items: LineQuickReplyItem[];
}

export interface LineStickerMessage {
  type: "sticker";
  packageId: string;
  stickerId: string;
  quickReply?: LineQuickReply;
}

export interface LineTextMessage {
  type: "text";
  text: string;
  quickReply?: LineQuickReply;
}

export interface LinePostbackAction {
  type: "postback";
  label: string;
  data: string;
  displayText: string;
}

export interface LineTemplateMessage {
  type: "template";
  altText: string;
  quickReply?: LineQuickReply;
  template:
    | {
        type: "buttons";
        title?: string;
        text: string;
        actions: LinePostbackAction[];
      }
    | {
        type: "confirm";
        text: string;
        actions: [LinePostbackAction, LinePostbackAction];
      };
}

type FlexSpacing = "none" | "xs" | "sm" | "md" | "lg" | "xl" | "xxl";
type FlexFontSize = "xxs" | "xs" | "sm" | "md" | "lg" | "xl" | "xxl" | "3xl" | "4xl" | "5xl";
type FlexBorderWidth = "none" | "light" | "normal" | "medium" | "semi-bold" | "bold";

export interface LineFlexText {
  type: "text";
  text: string;
  weight?: "regular" | "bold";
  size?: FlexFontSize;
  color?: string;
  wrap?: boolean;
  align?: "start" | "center" | "end";
  margin?: FlexSpacing;
}

export interface LineUriAction {
  type: "uri";
  label: string;
  uri: string;
}

export interface LineFlexButton {
  type: "button";
  style?: "primary" | "secondary" | "link";
  color?: string;
  height?: "sm" | "md";
  action: LinePostbackAction | LineUriAction;
}

export interface LineFlexBox {
  type: "box";
  layout: "vertical" | "horizontal" | "baseline";
  spacing?: FlexSpacing;
  paddingAll?: FlexSpacing;
  backgroundColor?: string;
  borderColor?: string;
  borderWidth?: FlexBorderWidth;
  contents: LineFlexComponent[];
}

export type LineFlexComponent = LineFlexText | LineFlexButton | LineFlexBox;

export interface LineFlexBubble {
  type: "bubble";
  size?: "nano" | "micro" | "kilo" | "mega" | "giga";
  header?: LineFlexBox;
  body: LineFlexBox;
  footer?: LineFlexBox;
}

export interface LineFlexMessage {
  type: "flex";
  altText: string;
  quickReply?: LineQuickReply;
  contents: LineFlexBubble;
}

/** LINE image message. URLs must be HTTPS, JPEG or PNG; original <= 10 MB, preview <= 1 MB, URLs <= 2000 chars. */
export interface LineImageMessage {
  type: "image";
  originalContentUrl: string;
  previewImageUrl: string;
  quickReply?: LineQuickReply;
}

export type LineMessage = LineTextMessage | LineTemplateMessage | LineFlexMessage | LineStickerMessage | LineImageMessage;

export interface LineContent {
  data: Buffer;
  contentType: string;
}

export interface LineGateway {
  reply(replyToken: string, messages: LineMessage[]): Promise<void>;
  push(to: string, messages: LineMessage[]): Promise<void>;
  /** Push with LINE idempotency; reuse the key for retries of the same payload. */
  pushWithRetryKey?(to: string, messages: LineMessage[], retryKey: string): Promise<void>;
  getMessageContent(messageId: string): Promise<LineContent>;
  /** Marks the user's 1:1 message read. Must not throw. */
  markAsRead(markAsReadToken: string): Promise<void>;
  /** Shows the typing bubble in a 1:1 chat. Must not throw. */
  startLoadingAnimation(chatId: string, loadingSeconds?: number): Promise<void>;
}

export interface IncomingEvent {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  timestamp?: number;
  source?: { type?: string; userId?: string };
  message?: {
    id?: string;
    type?: string;
    text?: string;
    fileName?: string;
    markAsReadToken?: string;
    packageId?: string;
    stickerId?: string;
    stickerResourceType?: string;
    keywords?: string[];
    duration?: number;
    /** Present when the user sent this message as a reply to an earlier message. */
    quotedMessageId?: string;
  };
  postback?: { data?: string };
}
