"""Printed artwork for laptop.py: key legends, display, circuit board and battery labels.

Drawn in centimetres, seen from above with the hinge at the top. Needs rsvg-convert.
"""

import subprocess
from random import Random

W, D = 35.485, 24.751
LID = 24.3
FONT = 'font-family="Avenir Next, Helvetica Neue, sans-serif" font-weight="500"'
PITCH = 1.9
WELL = (28.9, 11.8, 5.0)  # width, depth and centre
MARK = (
    '<rect x="1" y="1" width="25" height="25" rx="5" fill="none" stroke="{0}" stroke-width="2"/>'
    '<path d="M11.85 5h3.3v6.5H21V15H6v-3.5h5.85zM6 19h15v2H6z" fill="{0}"/>'
)

ROWS = [
    [("esc", 1.5)] + [(f"F{i}", 1) for i in range(1, 13)] + [("power", 1.5)],
    [(k, 1) for k in "~` !1 @2 #3 $4 %5 ^6 &7 *8 (9 )0 _- +=".split()] + [("delete", 2)],
    [("tab", 1.5)] + [(k, 1) for k in "QWERTYUIOP"] + [("{[", 1), ("}]", 1), ("|\\", 1.5)],
    [("caps", 1.8)] + [(k, 1) for k in "ASDFGHJKL"] + [(":;", 1), ("\"'", 1), ("return", 2.2)],
    [("shift", 2.35)] + [(k, 1) for k in "ZXCVBNM"] + [("<,", 1), (">.", 1), ("?/", 1), ("shift ", 2.65)],
    [("fn", 1), ("ctrl", 1), ("alt", 1), ("cmd", 1.3), ("space", 5.4), ("cmd ", 1.3), ("alt ", 1), ("left", 1), ("updown", 1), ("right", 1)],
]


def keys():
    """Name, centre and size of every key cap."""
    gap = 0.24
    for row, line in enumerate(ROWS):
        x, y = -7.5 * PITCH, WELL[2] + (2.5 - row) * PITCH
        for name, units in line:
            w, h = units * PITCH, PITCH - gap
            if name == "updown":
                yield "up", x + w / 2, y + h / 4 + 0.02, w - gap, h / 2 - 0.04
                yield "down", x + w / 2, y - h / 4 - 0.02, w - gap, h / 2 - 0.04
            elif name in ("left", "right"):
                yield name, x + w / 2, y - h / 4 - 0.02, w - gap, h / 2 - 0.04
            else:
                yield name, x + w / 2, y, w - gap, h
            x += w


def render(path, width, w, h, body):
    """Rasterise at the given pixel width. The drawing is in hundredths of a centimetre."""
    svg = path.with_suffix(".svg")
    svg.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w * 100:.1f} {h * 100:.1f}">{body}</svg>'
    )
    subprocess.run(["rsvg-convert", "-w", str(width), str(svg), "-o", str(path)], check=True)
    return str(path)


def escape(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace('"', "&quot;")


def deck(path, width=4096):
    """White legends for the caps and dark perforations for the speakers, on a clear ground."""
    parts = []

    def text(x, y, size, value, anchor="middle"):
        parts.append(
            f'<text x="{(x + W / 2) * 100:.1f}" y="{(D / 2 - y) * 100:.1f}" font-size="{size * 100:.0f}" '
            f'text-anchor="{anchor}" fill="#f2f5f6" {FONT}>{escape(value)}</text>'
        )

    arrows = {"up": 0, "right": 90, "down": 180, "left": 270}
    for name, x, y, w, h in keys():
        label = name.strip()
        if label in arrows:
            parts.append(
                f'<path d="M-16 10L0 -13L16 10z" fill="#f2f5f6" transform="translate({(x + W / 2) * 100:.1f} '
                f'{(D / 2 - y) * 100:.1f}) rotate({arrows[label]})"/>'
            )
        elif label == "power":
            cx, cy = (x + W / 2) * 100, (D / 2 - y) * 100
            parts.append(
                f'<path d="M{cx - 17:.1f} {cy - 15:.1f}a24 24 0 1 0 34 0M{cx:.1f} {cy - 28:.1f}v26" fill="none" '
                'stroke="#2a1c02" stroke-width="7" stroke-linecap="round"/>'
            )
        elif label == "space":
            continue
        elif len(label) == 1:
            text(x, y - 0.24, 0.68, label)
        elif len(label) == 2 and not label.isalnum():
            text(x, y + 0.2, 0.5, label[0])
            text(x, y - 0.48, 0.5, label[1])
        elif label[0] == "F":
            text(x, y - 0.14, 0.42, label)
        else:
            left = x < 4 and label not in ("cmd", "alt")
            text(x - w / 2 + 0.2 if left else x + w / 2 - 0.2, y - h / 2 + 0.26, 0.4, label, "start" if left else "end")
    pitch = 0.19
    for side in (-1, 1):
        for i in range(12):
            for j in range(61):
                x, y = side * 16.08 + (i - 5.5) * pitch, WELL[2] + (j - 30) * pitch
                parts.append(f'<circle cx="{(x + W / 2) * 100:.1f}" cy="{(D / 2 - y) * 100:.1f}" r="5.4" fill="#050607"/>')
    return render(path, width, W, D, "".join(parts))


def display(path, dead=False, width=3072):
    """Dunes at dusk behind the press's own load chart. A dead panel keeps a ghost of the picture."""
    w, h = W * 100, LID * 100
    left, top, right, bottom = 55, 60, w - 55, h - 150
    body = [
        '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#0d1c3c"/><stop offset=".45" stop-color="#2c4a78"/>'
        '<stop offset=".72" stop-color="#d9735a"/><stop offset="1" stop-color="#ffc163"/></linearGradient>'
        '<radialGradient id="sun"><stop offset="0" stop-color="#fff0c4"/><stop offset=".3" stop-color="#ffd58a"/>'
        '<stop offset=".34" stop-color="#ffb765" stop-opacity=".55"/><stop offset="1" stop-color="#ff8a5a" stop-opacity="0"/></radialGradient>'
        '<filter id="ink"><feGaussianBlur stdDeviation="9"/></filter>'
        f'<clipPath id="lit"><rect x="{left}" y="{top}" width="{right - left}" height="{bottom - top}" rx="42"/></clipPath>'
    ]
    dunes = [
        (1330, 120, "#8d4a63", "#5b3560"), (1500, -150, "#c4604f", "#6d3355"), (1660, 170, "#8a3f56", "#3a2348"),
        (1850, -190, "#53305a", "#1f1a3c"), (2050, 130, "#2a2148", "#0e1128"),
    ]
    for i, (_, _, a, b) in enumerate(dunes):
        body.append(
            f'<linearGradient id="d{i}" x1="{i % 2}" y1="0" x2="{1 - i % 2}" y2=".7"><stop offset="0" stop-color="{a}"/>'
            f'<stop offset="1" stop-color="{b}"/></linearGradient>'
        )
    body.append(f'</defs><rect width="{w}" height="{h}" fill="#030405"/><g clip-path="url(#lit)">')
    body.append(f'<rect width="{w}" height="{h}" fill="url(#sky)"/>')
    body.append('<circle cx="2560" cy="1120" r="620" fill="url(#sun)"/>')
    for i, (y, swing, _, _) in enumerate(dunes):
        body.append(
            f'<path d="M0 {y}C600 {y - swing} 1000 {y + swing * 1.3:.0f} 1700 {y + swing * .3:.0f}'
            f'S2900 {y - swing * 1.4:.0f} {w} {y + swing * .5:.0f}V{h}H0z" fill="url(#d{i})"/>'
        )
    # Menu bar.
    body.append(f'<rect x="{left}" y="{top}" width="{right - left}" height="74" fill="#0a1020" fill-opacity=".45"/>')
    body.append(f'<g transform="translate({left + 40} {top + 15}) scale(1.6)">{MARK.format("#ffffff")}</g>')
    for x, value in ((170, "Press Lab"), (400, "File"), (520, "Edit"), (650, "View"), (790, "Window")):
        weight = 'font-weight="700"' if x == 170 else ""
        body.append(f'<text x="{x}" y="{top + 51}" font-size="42" fill="#fff" {FONT if not weight else FONT.replace("500", "700")}>{value}</text>')
    body.append(f'<text x="{right - 45}" y="{top + 51}" font-size="42" text-anchor="end" fill="#fff" {FONT}>Thu 10:09</text>')
    # The load chart, a moment before the yield point.
    body.append(
        '<g transform="translate(330 420)"><rect x="-6" y="14" width="1372" height="900" rx="46" fill="#000" fill-opacity=".28"/>'
        '<rect width="1360" height="890" rx="40" fill="#141c28" fill-opacity=".94"/>'
        '<circle cx="58" cy="54" r="15" fill="#ff6b5e"/><circle cx="108" cy="54" r="15" fill="#ffca52"/><circle cx="158" cy="54" r="15" fill="#58c98b"/>'
        f'<text x="680" y="70" font-size="44" text-anchor="middle" fill="#c9d3de" {FONT}>Load test 11</text>'
    )
    for i in range(5):
        body.append(f'<path d="M110 {230 + i * 135}H1290" stroke="#33404f" stroke-width="4"/>')
    curve = "M110 770C300 762 380 735 520 640S700 330 850 300S940 470 1010 480S1150 300 1290 215"
    body.append(f'<path d="{curve}V770H110z" fill="#ffca52" fill-opacity=".16"/><path d="{curve}" fill="none" stroke="#ffca52" stroke-width="13" stroke-linecap="round"/>')
    body.append('<circle cx="1290" cy="215" r="22" fill="#fff3d0"/>')
    body.append(f'<text x="110" y="180" font-size="76" fill="#fff" {FONT.replace("500", "700")}>2,500 N</text>')
    body.append(f'<text x="110" y="845" font-size="40" fill="#8796a6" {FONT}>0 mm</text><text x="1290" y="845" font-size="40" text-anchor="end" fill="#8796a6" {FONT}>180 mm</text></g>')
    # Dock.
    icons = ["#ffca52", "#4fb0e8", "#f2f4f6", "#58c98b", "#ff6b5e", "#9a7bea", "#33404f"]
    x0 = w / 2 - len(icons) * 82
    body.append(f'<rect x="{x0 - 30:.0f}" y="{bottom - 215}" width="{len(icons) * 164 + 44}" height="184" rx="50" fill="#e8eef6" fill-opacity=".3"/>')
    for i, color in enumerate(icons):
        x = x0 + i * 164
        body.append(f'<rect x="{x:.0f}" y="{bottom - 193}" width="140" height="140" rx="34" fill="{color}"/>')
        glyph = [
            f'<g transform="translate(29 29) scale(3)">{MARK.format("#1b2530")}</g>', '<circle cx="70" cy="70" r="36" fill="none" stroke="#fff" stroke-width="13"/>',
            '<path d="M38 48h64M38 72h64M38 96h40" stroke="#33404f" stroke-width="10"/>', '<path d="M36 74l24 24 46-54" fill="none" stroke="#fff" stroke-width="14"/>',
            '<path d="M56 98V46l46-10v50" fill="none" stroke="#fff" stroke-width="12"/><circle cx="46" cy="98" r="13" fill="#fff"/><circle cx="92" cy="88" r="13" fill="#fff"/>',
            '<path d="M36 96l26-42 20 28 12-14 18 28z" fill="#fff"/>', '<path d="M40 48l24 22-24 22M74 96h30" fill="none" stroke="#ffca52" stroke-width="11"/>',
        ][i]
        body.append(f'<g transform="translate({x:.0f} {bottom - 193})">{glyph}</g>')
    if dead:
        r = Random(3)
        body.append(f'<rect width="{w}" height="{h}" fill="#04060b" fill-opacity=".5"/>')
        for _ in range(46):
            color = r.choice(["#ff3df0", "#30f0ff", "#ffffff", "#6bff5a", "#2f5bff", "#ffca52"])
            body.append(f'<rect x="{r.uniform(left, right):.0f}" y="{top}" width="{r.choice((3, 3, 5, 9, 20))}" height="{bottom - top}" fill="{color}" fill-opacity="{r.uniform(.25, .8):.2f}"/>')
        for _ in range(11):
            x, y, s = r.uniform(300, w - 300), r.uniform(300, h - 300), r.uniform(70, 260)
            blob = " ".join(f"{x + s * r.uniform(.5, 1.1) * c:.0f},{y + s * r.uniform(.5, 1.1) * q:.0f}" for c, q in ((1, 0), (.8, .6), (.3, .95), (-.3, .95), (-.8, .6), (-1, 0), (-.8, -.6), (-.3, -.95), (.3, -.95), (.8, -.6)))
            body.append(f'<polygon points="{blob}" fill="#010103" stroke="#010103" stroke-width="90" stroke-linejoin="round" filter="url(#ink)"/>')
    body.append("</g>")
    body.append(f'<circle cx="{w / 2}" cy="30" r="9" fill="#16202c" stroke="#2b3947" stroke-width="3"/>')
    body.append(f'<g transform="translate({w / 2 - 132} {h - 104}) scale(1.9)">{MARK.format("#8d979f")}</g>')
    body.append(f'<text x="{w / 2 - 62}" y="{h - 63}" font-size="49" fill="#8d979f" {FONT.replace("500", "600")}>Press Lab</text>')
    return render(path, width, W, LID, "".join(body))


def board(path, width=3072):
    """Solder mask, traces, vias and gold pads, over the whole footprint."""
    r = Random(41)
    body = [f'<rect width="{W * 100}" height="{D * 100}" fill="#0b4a3c"/>']
    for _ in range(330):
        x, y = r.uniform(0, W * 100), r.uniform(0, D * 100)
        lanes, reach, run = r.randrange(2, 9), r.choice((-1, 1)) * r.uniform(40, 170), r.choice((-1, 1))
        for i in range(lanes):
            o = i * 11
            body.append(
                f'<path d="M{x:.0f} {y + o:.0f}h{reach:.0f}l{60 * run} 60v{r.uniform(40, 190):.0f}" fill="none" stroke="#23806a" stroke-width="4.5"/>'
                f'<circle cx="{x:.0f}" cy="{y + o:.0f}" r="5" fill="#d8b25a"/>'
            )
    for _ in range(700):
        x, y = r.uniform(0, W * 100), r.uniform(0, D * 100)
        body.append(f'<rect x="{x:.0f}" y="{y:.0f}" width="{r.choice((9, 14, 22))}" height="{r.choice((9, 14))}" fill="#d8b25a"/>')
    for _ in range(170):
        x, y = r.uniform(0, W * 100), r.uniform(0, D * 100)
        body.append(f'<text x="{x:.0f}" y="{y:.0f}" font-size="19" fill="#d9ebe4" {FONT}>{r.choice("RCUQLJ")}{r.randrange(10, 990)}</text>')
    return render(path, width, W, D, "".join(body))


def battery(path, w, h, width=1024):
    """Label for one pouch cell."""
    a, b = w * 100, h * 100
    body = (
        f'<rect width="{a}" height="{b}" fill="#7b828a"/>'
        f'<rect x="60" y="{b * .1:.0f}" width="{a - 120}" height="{b * .5:.0f}" rx="16" fill="#e9ecee"/>'
        f'<rect x="60" y="{b * .1:.0f}" width="{a - 120}" height="150" rx="16" fill="#ffca52"/>'
        f'<path d="M150 {b * .1 + 124:.0f}l58 -100 58 100z" fill="#17191c"/><path d="M208 {b * .1 + 56:.0f}v34M208 {b * .1 + 100:.0f}v9" stroke="#ffca52" stroke-width="11"/>'
        f'<text x="296" y="{b * .1 + 98:.0f}" font-size="58" fill="#17191c" {FONT.replace("500", "700")}>DO NOT CRUSH</text>'
        f'<text x="110" y="{b * .1 + 260:.0f}" font-size="62" fill="#17191c" {FONT.replace("500", "700")}>Li-ion 11.4 V</text>'
        f'<text x="110" y="{b * .1 + 335:.0f}" font-size="46" fill="#17191c" {FONT}>8,690 mAh   99 Wh</text>'
    )
    r = Random(6)
    x = 110
    while x < a - 150:
        bar = r.choice((5, 5, 9, 14))
        body += f'<rect x="{x}" y="{b * .1 + 390:.0f}" width="{bar}" height="90" fill="#17191c"/>'
        x += bar + r.choice((6, 9, 14))
    return render(path, width, w, h, body)


if __name__ == "__main__":
    from pathlib import Path

    folder = Path(__file__).resolve().parents[2] / ".previews" / "laptop"
    folder.mkdir(parents=True, exist_ok=True)
    deck(folder / "art-deck.png")
    display(folder / "art-display.png")
    display(folder / "art-dead.png", True)
    board(folder / "art-board.png")
    battery(folder / "art-battery.png", 8.2, 10.8)
