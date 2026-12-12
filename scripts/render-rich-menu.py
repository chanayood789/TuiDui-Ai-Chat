#!/usr/bin/env python3
"""Render the 2500×1686 ตุ๋ยดุ้ย LINE rich menu with a Thai-capable font."""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

WIDTH = 2500
HEIGHT = 1686
OUT = Path(__file__).resolve().parents[1] / "public" / "rich-menu.png"

INK = (30, 42, 34)
MUTED = (62, 76, 64)
ORANGE = (245, 124, 0)
WHITE = (255, 253, 248)
LIME = (147, 201, 78)
LIME_DEEP = (123, 184, 58)
CREAM = (250, 248, 243)
MINT = (231, 246, 201)


def font_file(kind: str, bold: bool) -> Path:
    name = {
        ("thai", True): "NotoSansThai-Bold.ttf",
        ("thai", False): "NotoSansThai-Regular.ttf",
        ("latin", True): "NotoSans-Bold.ttf",
        ("latin", False): "NotoSans-Regular.ttf",
    }[(kind, bold)]
    for root in (Path("/usr/share/fonts/truetype/noto"), Path("/tmp")):
        path = root / name
        if path.exists():
            return path
    raise SystemExit(f"Missing {name}. Install fonts-noto-core so Thai and Latin glyphs both render.")


def load_pair(size: int, bold: bool) -> tuple[ImageFont.FreeTypeFont, ImageFont.FreeTypeFont]:
    thai = ImageFont.truetype(str(font_file("thai", bold)), size)
    latin = ImageFont.truetype(str(font_file("latin", bold)), size)
    if thai.getbbox("ตั้งเตือน")[2] <= 0:
        raise SystemExit("Thai font did not render Thai glyphs")
    if latin.getbbox("Gemini")[2] <= 0:
        raise SystemExit("Latin font did not render Gemini")
    return thai, latin


def text_runs(text: str):
    if not text:
        return
    def is_thai(char: str) -> bool:
        return "\u0e00" <= char <= "\u0e7f"

    thai_run = is_thai(text[0])
    buffer = text[0]
    for char in text[1:]:
        if is_thai(char) == thai_run:
            buffer += char
            continue
        yield thai_run, buffer
        buffer = char
        thai_run = is_thai(char)
    yield thai_run, buffer


def text_width(text: str, thai: ImageFont.FreeTypeFont, latin: ImageFont.FreeTypeFont) -> float:
    width = 0.0
    for is_thai, run in text_runs(text):
        width += (thai if is_thai else latin).getlength(run)
    return width


def draw_text(
    draw: ImageDraw.ImageDraw,
    xy: tuple[float, float],
    text: str,
    size: int,
    bold: bool,
    fill: tuple[int, int, int],
) -> None:
    thai, latin = load_pair(size, bold)
    x, y = xy
    for is_thai, run in text_runs(text):
        font = thai if is_thai else latin
        draw.text((x, y), run, font=font, fill=fill)
        x += font.getlength(run)


def rounded(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], fill: tuple[int, int, int], radius: int = 46) -> None:
    x, y, w, h = box
    pad = 18
    draw.rounded_rectangle((x + pad, y + pad, x + w - pad, y + h - pad), radius=radius, fill=fill)


def center_text(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    lines: list[tuple[str, int, bool, tuple[int, int, int]]],
    gap: int = 18,
) -> None:
    x, y, w, h = box
    measured = []
    for text, size, bold, _fill in lines:
        thai, latin = load_pair(size, bold)
        measured.append((text_width(text, thai, latin), size))
    total = sum(size for _width, size in measured) + gap * (len(lines) - 1)
    cursor = y + (h - total) / 2
    for (text, size, bold, fill), (width, _line_size) in zip(lines, measured):
        draw_text(draw, (x + (w - width) / 2, cursor), text, size, bold, fill)
        cursor += size + gap


def mascot(draw: ImageDraw.ImageDraw, cx: int, cy: int, scale: float = 1.0) -> None:
    def c(rx: int, ry: int) -> tuple[int, int]:
        return (int(cx + rx * scale), int(cy + ry * scale))

    r = int(78 * scale)
    draw.ellipse((cx - r, cy - r + int(8 * scale), cx + r, cy + r + int(8 * scale)), fill=(255, 248, 232))
    leaf = [c(-10, -78), c(18, -130), c(46, -70), c(8, -62)]
    draw.polygon(leaf, fill=LIME_DEEP)
    eye = int(10 * scale)
    for dx in (-28, 28):
        ex, ey = c(dx, -4)
        draw.ellipse((ex - eye, ey - eye, ex + eye, ey + eye), fill=INK)
    draw.arc(
        (cx - int(26 * scale), cy + int(8 * scale), cx + int(26 * scale), cy + int(36 * scale)),
        start=20,
        end=160,
        fill=ORANGE,
        width=max(3, int(5 * scale)),
    )
    cheek = int(9 * scale)
    for dx in (-48, 48):
        px, py = c(dx, 14)
        draw.ellipse((px - cheek, py - cheek, px + cheek, py + cheek), fill=(246, 199, 161))


def main() -> None:
    image = Image.new("RGB", (WIDTH, HEIGHT), CREAM)
    draw = ImageDraw.Draw(image)
    areas = [
        (0, 0, 1250, 1120, LIME),
        (1250, 0, 1250, 560, WHITE),
        (1250, 560, 1250, 560, MINT),
        (0, 1120, 625, 566, WHITE),
        (625, 1120, 625, 566, (255, 247, 236)),
        (1250, 1120, 625, 566, WHITE),
        (1875, 1120, 625, 566, (255, 247, 236)),
    ]
    for box in areas:
        rounded(draw, box[:4], box[4])

    mascot(draw, 250, 430, 1.7)
    draw_text(draw, (430, 300), "ตั้งเตือน", 108, True, INK)
    draw_text(draw, (430, 450), "เตือนครั้งเดียว · เตือนซ้ำ", 40, False, INK)
    draw_text(draw, (430, 520), "เตือนจากรูป", 40, False, INK)

    draw_text(draw, (1360, 150), "ค้นหาเน็ตเรียลไทม์", 78, True, INK)
    draw_text(draw, (1360, 270), "ข่าว · ราคา · อากาศ", 40, False, MUTED)
    draw.ellipse((2200, 150, 2340, 290), outline=ORANGE, width=14)
    draw.line((2310, 270, 2388, 348), fill=ORANGE, width=14)

    draw_text(draw, (1360, 730), "โหมดคิดลึก Gemini 4", 72, True, INK)
    draw_text(draw, (1360, 850), "วิเคราะห์ละเอียด · แม่นยำ", 40, False, MUTED)
    draw.polygon([(2260, 900), (2300, 800), (2340, 900), (2440, 940), (2340, 980), (2300, 1080), (2260, 980), (2160, 940)], fill=ORANGE)

    bottom = [
        (0, 1120, 625, 566, "วันนี้", "เปิดแอป"),
        (625, 1120, 625, 566, "โน้ต/ไฟล์", "คลังความจำ"),
        (1250, 1120, 625, 566, "ตั้งค่า", "โหมด AI"),
        (1875, 1120, 625, 566, "วิธีใช้", "คำสั่งสั้นๆ"),
    ]
    for box in bottom:
        center_text(
            draw,
            box[:4],
            [(box[4], 64, True, INK), (box[5], 34, False, MUTED)],
            gap=22,
        )

    # Orange accent bar on the search card so the cell stays distinct.
    draw.rounded_rectangle((1286, 48, 1312, 512), radius=12, fill=ORANGE)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUT, "PNG")
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    sys.exit(main())
