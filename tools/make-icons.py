#!/usr/bin/env python3
"""Generate Ephemeral Files icons without runtime dependencies."""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "icons"
SIZE = 512
BASE = "#B3261E"
PAGE = "#FFF4E8"
FOLD = "#E4C7B6"
INK = "#8F1D17"


def font(size):
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    for candidate in candidates:
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def draw_icon():
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    draw.rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=104, fill=BASE)

    page_left, page_top = 132, 88
    page_right, page_bottom = 380, 424
    fold = 68

    draw.polygon(
        [
            (page_left, page_top),
            (page_right - fold, page_top),
            (page_right, page_top + fold),
            (page_right, page_bottom),
            (page_left, page_bottom),
        ],
        fill=PAGE,
    )
    draw.polygon(
        [
            (page_right - fold, page_top),
            (page_right - fold, page_top + fold),
            (page_right, page_top + fold),
        ],
        fill=FOLD,
    )

    label = "FILE"
    label_font = font(92)
    box = draw.textbbox((0, 0), label, font=label_font)
    text_width = box[2] - box[0]
    text_height = box[3] - box[1]
    draw.text(
        (
            page_left + (page_right - page_left - text_width) / 2,
            page_top + 116 - text_height / 2,
        ),
        label,
        font=label_font,
        fill=INK,
    )

    draw.line(
        [(108, 402), (404, 108)],
        fill=(255, 255, 255, 235),
        width=34,
    )
    draw.ellipse((91, 385, 125, 419), fill=(255, 255, 255, 235))
    draw.ellipse((387, 91, 421, 125), fill=(255, 255, 255, 235))

    return image


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    source = draw_icon()

    for size in (16, 32, 48, 128):
        resized = source.resize((size, size), Image.Resampling.LANCZOS)
        resized.save(OUTPUT / f"icon{size}.png", "PNG", optimize=True)


if __name__ == "__main__":
    main()
