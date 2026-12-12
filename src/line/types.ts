export interface LineQuickReplyItem {
  type: "action";
  action: { type: "message"; label: string; text: string };
}

export interface LineTextMessage {
  type: "text";
  text: string;
  quickReply?: { items: LineQuickReplyItem[] };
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

export interface LineFlexMessage {
  type: "flex";
  altText: string;
  contents: {
    type: "bubble";
    size?: "mega" | "kilo" | "micro";
    body: {
      type: "box";
      layout: "vertical";
      spacing?: "sm" | "md" | "lg";
      contents: Array<Record<string, unknown>>;
    };
  };
}

export type LineMessage = LineTextMessage | LineTemplateMessage | LineFlexMessage;

export interface LineContent {
  data: Buffer;
  contentType: string;
}

export interface LineGateway {
  reply(replyToken: string, messages: LineMessage[]): Promise<void>;
  push(to: string, messages: LineMessage[]): Promise<void>;
  getMessageContent(messageId: string): Promise<LineContent>;
}

export interface IncomingEvent {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  timestamp?: number;
  source?: { type?: string; userId?: string };
  message?: { id?: string; type?: string; text?: string; fileName?: string };
  postback?: { data?: string };
}
