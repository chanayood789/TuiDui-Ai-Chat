export interface LineTextMessage {
  type: "text";
  text: string;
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

export type LineMessage = LineTextMessage | LineTemplateMessage;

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
