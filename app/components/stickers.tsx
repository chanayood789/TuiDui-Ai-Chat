import type { ReactNode } from "react";

type StickerProps = {
  size?: number;
  className?: string;
};

function Frame({
  size = 64,
  className,
  children,
  viewBox = "0 0 72 72",
}: StickerProps & { children: ReactNode; viewBox?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox={viewBox} fill="none" aria-hidden="true">
      {children}
    </svg>
  );
}

export function Mascot({ size = 80, cheer = false, className }: StickerProps & { cheer?: boolean }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 200 200" fill="none" aria-hidden="true">
      <ellipse cx="100" cy="186" rx="48" ry="8" fill="#7ED92B" opacity="0.35" />
      <path d="M50 104c0-36 22-58 50-58s50 22 50 58" stroke="#3B9BFF" strokeWidth="10" strokeLinecap="round" />
      <circle cx="46" cy="108" r="18" fill="#3B9BFF" />
      <circle cx="46" cy="108" r="9" fill="#F3FBFF" />
      <circle cx="43" cy="105" r="3" fill="#FFFFFF" />
      <circle cx="154" cy="108" r="18" fill="#2E86F0" />
      <circle cx="154" cy="108" r="9" fill="#F3FBFF" />
      <circle cx="151" cy="105" r="3" fill="#FFFFFF" />
      {cheer ? (
        <g>
          <rect x="16" y="138" width="34" height="26" rx="12" fill="#FFFFFF" stroke="#C5E4FF" strokeWidth="3" />
          <rect x="24" y="118" width="16" height="28" rx="8" fill="#FFFFFF" stroke="#C5E4FF" strokeWidth="3" />
        </g>
      ) : null}
      <rect x="52" y="58" width="96" height="114" rx="42" fill="#FFFFFF" stroke="#D7EEFF" strokeWidth="3" />
      <ellipse cx="100" cy="78" rx="34" ry="12" fill="#F4FBFF" />
      <rect x="68" y="78" width="64" height="54" rx="22" fill="#10284F" />
      <ellipse cx="100" cy="88" rx="22" ry="6" fill="#FFFFFF" opacity="0.14" />
      <ellipse cx="86" cy="102" rx="10" ry="13" fill="#67F0FF" />
      <ellipse cx="114" cy="102" rx="10" ry="13" fill="#67F0FF" />
      <ellipse cx="83" cy="97" rx="4" ry="5" fill="#FFFFFF" />
      <ellipse cx="111" cy="97" rx="4" ry="5" fill="#FFFFFF" />
      <path d="M86 118c5 8 23 8 28 0" stroke="#7AF3FF" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="60" cy="136" r="6" fill="#FFB7C8" />
      <circle cx="140" cy="136" r="6" fill="#FFB7C8" />
      {cheer ? (
        <g>
          <rect x="74" y="146" width="52" height="20" rx="10" fill="#FFE033" />
          <text x="100" y="161" textAnchor="middle" fontSize="14" fontWeight="700" fill="#0B1E4A" fontFamily="var(--font-display), sans-serif">
            Ai
          </text>
        </g>
      ) : null}
      <path d="M100 58V34" stroke="#132B5E" strokeWidth="4" strokeLinecap="round" />
      <circle cx="100" cy="28" r="10" fill="#7ED92B" stroke="#0B1E4A" strokeWidth="2.5" />
      <circle cx="97" cy="25" r="3" fill="#FFFFFF" />
      <path d="M168 46l2.2 5.2 5.3 1.6-5.3 1.6L168 60l-2.2-5.6-5.3-1.6 5.3-1.6L168 46Z" fill="#FFE033" />
      <path d="M30 46l1.6 3.8 3.8 1.2-3.8 1.2L30 56l-1.6-4.2-3.8-1.2 3.8-1.2L30 46Z" fill="#FFFFFF" />
    </svg>
  );
}

export function StickerCalendar({ size = 64, className }: StickerProps) {
  return (
    <Frame size={size} className={className}>
      <rect x="10" y="16" width="44" height="44" rx="14" fill="#FFFFFF" stroke="#3B9BFF" strokeWidth="3" />
      <path d="M10 28h44v-4.5A11.5 11.5 0 0 0 42.5 12h-19A13.5 13.5 0 0 0 10 25.5V28Z" fill="#3B9BFF" />
      <rect x="20" y="8" width="6" height="12" rx="3" fill="#0B1E4A" />
      <rect x="38" y="8" width="6" height="12" rx="3" fill="#0B1E4A" />
      <circle cx="50" cy="50" r="16" fill="#3B9BFF" stroke="#FFFFFF" strokeWidth="3" />
      <circle cx="50" cy="50" r="10" fill="#FFFFFF" />
      <path d="M50 44.5V51l4.5 2.5" stroke="#FF8A00" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </Frame>
  );
}

export function StickerPhoto({ size = 64, className }: StickerProps) {
  return (
    <Frame size={size} className={className}>
      <rect x="6" y="12" width="52" height="46" rx="14" fill="#7ED92B" />
      <rect x="10" y="16" width="44" height="38" rx="10" fill="#DDF1FF" />
      <circle cx="22" cy="28" r="5" fill="#FFE033" />
      <path d="M12 48l12-12 8 7 7-6 13 11v2a8 8 0 0 1-8 8H18a6 6 0 0 1-6-6v-4Z" fill="#4BB518" />
      <circle cx="54" cy="52" r="13" fill="#FFE033" stroke="#FFFFFF" strokeWidth="3" />
      <path d="M54 44.5l1.7 3.8 4.1.4-3.1 2.7.9 4-3.6-2.1-3.6 2.1.9-4-3.1-2.7 4.1-.4L54 44.5Z" fill="#FFFFFF" />
    </Frame>
  );
}

export function StickerGear({ size = 64, className }: StickerProps) {
  return (
    <Frame size={size} className={className} viewBox="0 0 24 24">
      <path
        fill="#4B5568"
        d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.74 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.03-1.58z"
      />
      <circle cx="12" cy="12" r="3.15" fill="#FFFFFF" />
      <circle cx="12" cy="12" r="1.45" fill="#FF8A00" />
    </Frame>
  );
}

export function StickerSearch({ size = 64, className }: StickerProps) {
  return (
    <Frame size={size} className={className}>
      <circle cx="32" cy="32" r="16" fill="#EAF6FF" stroke="#1570D6" strokeWidth="6" />
      <path d="M24 24c3-3 7-4 11-2" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
      <path d="M44 44.5l12 12" stroke="#1570D6" strokeWidth="7" strokeLinecap="round" />
      <path d="M58 16l1.5 3.4 3.5.4-3.5.4L58 24l-1.5-4.2-3.5-.4 3.5-.4L58 16Z" fill="#FFE033" />
      <path d="M14 18l1 2.4 2.5.3-2.5.3L14 24l-1-2.7-2.5-.3 2.5-.3L14 18Z" fill="#FF8A00" />
    </Frame>
  );
}

export function Sparkle({ size = 18, color = "#FFE033", className }: StickerProps & { color?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
      <path d="M12 1.2 14.4 8.4 21.8 10 14.4 11.6 12 18.8 9.6 11.6 2.2 10 9.6 8.4 12 1.2Z" />
    </svg>
  );
}
