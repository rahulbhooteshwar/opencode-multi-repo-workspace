"""Headless terminal recorder: runs a program in a pseudo-terminal, emulates the
screen with pyte, and renders frames to PIL images. Used to record the README
demo from the real OpenCode TUI (see record-demo.py)."""

import os
import pty
import select
import struct
import fcntl
import termios
import time

import pyte
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

FONT_DIR = "/usr/share/fonts/truetype/jetbrains-mono"

# xterm default 16-color palette (One Dark-ish) for named colors.
NAMED = {
    "black": (40, 44, 52), "red": (224, 108, 117), "green": (152, 195, 121), "brown": (229, 192, 123),
    "yellow": (229, 192, 123), "blue": (97, 175, 239), "magenta": (198, 120, 221), "cyan": (86, 182, 194),
    "white": (220, 223, 228), "brightblack": (92, 99, 112), "brightred": (224, 108, 117),
    "brightgreen": (152, 195, 121), "brightyellow": (229, 192, 123), "brightblue": (97, 175, 239),
    "brightmagenta": (198, 120, 221), "brightcyan": (86, 182, 194), "brightwhite": (255, 255, 255),
}
DEFAULT_FG = (220, 223, 228)
DEFAULT_BG = (24, 26, 31)

# Block elements drawn as exact rectangles (fractions of the cell): x0, y0, x1, y1.
BLOCKS = {
    "█": (0, 0, 1, 1), "▀": (0, 0, 1, 0.5), "▄": (0, 0.5, 1, 1), "▌": (0, 0, 0.5, 1), "▐": (0.5, 0, 1, 1),
    "▔": (0, 0, 1, 0.125), "▁": (0, 0.875, 1, 1), "▏": (0, 0, 0.125, 1), "▕": (0.875, 0, 1, 1),
}


def parse_color(value, default):
    if value == "default" or value is None:
        return default
    if value in NAMED:
        return NAMED[value]
    if isinstance(value, str) and len(value) == 6:
        try:
            return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))
        except ValueError:
            return default
    return default


class Terminal:
    def __init__(self, argv, cwd, env, cols=120, rows=34):
        self.cols, self.rows = cols, rows
        self.screen = pyte.Screen(cols, rows)
        self.stream = pyte.ByteStream(self.screen)
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chdir(cwd)
            os.execvpe(argv[0], argv, env)
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        self.raw = bytearray()

    def pump(self, seconds):
        end = time.time() + seconds
        while True:
            remaining = end - time.time()
            if remaining <= 0:
                return
            ready, _, _ = select.select([self.fd], [], [], min(remaining, 0.05))
            if ready:
                try:
                    data = os.read(self.fd, 65536)
                except OSError:
                    return
                if not data:
                    return
                self.raw.extend(data)
                self.stream.feed(data)

    def send(self, data):
        os.write(self.fd, data.encode() if isinstance(data, str) else data)

    def text(self):
        return "\n".join(self.screen.display)

    def wait_for(self, needle, timeout=30.0):
        end = time.time() + timeout
        while time.time() < end:
            self.pump(0.2)
            if needle in self.text():
                return True
        raise TimeoutError(f"did not see {needle!r}\n{self.text()}")

    def close(self):
        try:
            os.kill(self.pid, 9)
        except ProcessLookupError:
            pass


class Renderer:
    def __init__(self, cols, rows, size=15, pad=18):
        self.font = ImageFont.truetype(f"{FONT_DIR}/JetBrainsMono-Regular.ttf", size)
        self.bold = ImageFont.truetype(f"{FONT_DIR}/JetBrainsMono-Bold.ttf", size)
        primary = f"{FONT_DIR}/JetBrainsMono-Regular.ttf"
        fallbacks = [
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
            "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
        self.coverage = TTFont(primary).getBestCmap().keys()
        self.fallbacks = [(set(TTFont(f).getBestCmap().keys()), ImageFont.truetype(f, size)) for f in fallbacks]
        box = self.font.getbbox("M")
        self.cw = self.font.getlength("M")
        self.ch = int(size * 1.32)
        self.pad = pad
        self.cols, self.rows = cols, rows
        self.width = int(self.cw * cols) + pad * 2
        self.height = self.ch * rows + pad * 2 + 30
        del box

    def render(self, screen):
        img = Image.new("RGB", (self.width, self.height), DEFAULT_BG)
        draw = ImageDraw.Draw(img)
        # window chrome
        draw.rectangle([0, 0, self.width, 28], fill=(36, 39, 46))
        for i, color in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
            draw.ellipse([14 + i * 20, 9, 26 + i * 20, 21], fill=color)
        top = 28 + self.pad // 2
        cells = []
        for y in range(self.rows):
            line = screen.buffer[y]
            for x in range(self.cols):
                cell = line[x]
                fg = parse_color(cell.fg, DEFAULT_FG)
                bg = parse_color(cell.bg, DEFAULT_BG)
                if cell.reverse:
                    fg, bg = bg, fg
                px = self.pad + x * self.cw
                py = top + y * self.ch
                cells.append((px, py, cell, fg))
                if bg != DEFAULT_BG:
                    draw.rectangle([px, py, px + self.cw + 0.6, py + self.ch], fill=bg)
        # Text after all backgrounds so descenders are never clipped by the next row.
        for px, py, cell, fg in cells:
            ch = cell.data
            if not ch or ch == " ":
                continue
            block = BLOCKS.get(ch)
            if block:
                x0, y0, x1, y1 = block
                draw.rectangle(
                    [px + x0 * self.cw, py + y0 * self.ch, px + x1 * self.cw + 0.6, py + y1 * self.ch], fill=fg
                )
                continue
            font = self.bold if cell.bold else self.font
            if ord(ch[0]) not in self.coverage:
                font = next((f for cmap, f in self.fallbacks if ord(ch[0]) in cmap), font)
            draw.text((px, py + 2), ch, font=font, fill=fg)
        return img
