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
  contents: LineFlexBubble;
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
