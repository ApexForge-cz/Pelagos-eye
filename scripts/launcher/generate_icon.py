"""Generate OceanScope's multi-resolution Windows .ico icon using stdlib only.

Renders the OceanScope nautical compass-wave emblem (deep obsidian shield,
warm brass-gold & oceanic-azure bevel ring, cardinal compass ticks, brass North
needle, and sweeping teal-emerald ocean swell) into 16/32/48/64/256px PNG frames
packed into a standard Windows .ico container.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _mix_rgb(
    c1: tuple[float, float, float],
    c2: tuple[float, float, float],
    t: float,
) -> tuple[float, float, float]:
    t = _clamp(t)
    return (_lerp(c1[0], c2[0], t), _lerp(c1[1], c2[1], t), _lerp(c1[2], c2[2], t))


def _blend(
    dst: tuple[float, float, float, float],
    src_rgb: tuple[float, float, float],
    src_a: float,
) -> tuple[float, float, float, float]:
    a = _clamp(src_a)
    if a <= 0.0:
        return dst
    out_a = a + dst[3] * (1.0 - a)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    r = (src_rgb[0] * a + dst[0] * dst[3] * (1.0 - a)) / out_a
    g = (src_rgb[1] * a + dst[1] * dst[3] * (1.0 - a)) / out_a
    b = (src_rgb[2] * a + dst[2] * dst[3] * (1.0 - a)) / out_a
    return (r, g, b, out_a)


def _dist_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    c1 = vx * wx + vy * wy
    if c1 <= 0.0:
        return math.hypot(px - ax, py - ay)
    c2 = vx * vx + vy * vy
    if c2 <= c1:
        return math.hypot(px - bx, py - by)
    t = c1 / c2
    return math.hypot(px - (ax + t * vx), py - (ay + t * vy))


def _point_in_triangle(
    px: float,
    py: float,
    ax: float,
    ay: float,
    bx: float,
    by: float,
    cx: float,
    cy: float,
) -> bool:
    d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
    d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
    d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (has_neg and has_pos)


def _render_rgba(size: int) -> bytes:
    out = bytearray(size * size * 4)
    aa = 1.6 / size
    c_bg_top = (19 / 255, 29 / 255, 47 / 255)
    c_bg_bot = (7 / 255, 10 / 255, 17 / 255)
    c_gold = (251 / 255, 191 / 255, 36 / 255)
    c_amber = (245 / 255, 158 / 255, 11 / 255)
    c_sky = (56 / 255, 189 / 255, 248 / 255)
    c_teal = (45 / 255, 212 / 255, 191 / 255)
    c_green = (52 / 255, 211 / 255, 153 / 255)
    c_slate = (100 / 255, 116 / 255, 139 / 255)

    for py_i in range(size):
        y = (py_i + 0.5) / size
        for px_i in range(size):
            x = (px_i + 0.5) / size
            # Normalized space [-1, 1]
            nx = (x - 0.5) * 2.0
            ny = (y - 0.5) * 2.0

            # Rounded square SDF (radius 0.42, half-extent 0.90)
            qx = abs(nx) - 0.50
            qy = abs(ny) - 0.50
            sdf = math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - 0.41

            px_col = (0.0, 0.0, 0.0, 0.0)
            if sdf < aa:
                fill_a = _clamp((aa - sdf) / (2.0 * aa))
                bg = _mix_rgb(c_bg_top, c_bg_bot, (x * 0.45 + y * 0.55))
                px_col = _blend(px_col, bg, fill_a)

                # Multi-tone gold -> azure -> teal border ring
                border_dist = abs(sdf + 0.036)
                if border_dist < 0.044 + aa:
                    ba = _clamp((0.044 + aa - border_dist) / (2.0 * aa)) * fill_a
                    t_ring = _clamp((x + y) * 0.52)
                    ring_col = (
                        _mix_rgb(c_gold, c_sky, t_ring * 2.0)
                        if t_ring < 0.5
                        else _mix_rgb(c_sky, c_teal, (t_ring - 0.5) * 2.0)
                    )
                    px_col = _blend(px_col, ring_col, ba)

                r = math.hypot(nx, ny)
                # Subtle outer compass circle
                d_outer = abs(r - 0.66)
                if d_outer < 0.02 + aa:
                    ang = math.atan2(ny, nx)
                    if math.sin(ang * 12.0) > -0.15:
                        px_col = _blend(
                            px_col, c_slate, _clamp((0.018 + aa - d_outer) / (2 * aa)) * 0.55
                        )

                # Inner meridian circle
                d_globe = abs(r - 0.48)
                if d_globe < 0.022 + aa:
                    px_col = _blend(
                        px_col, c_sky, _clamp((0.02 + aa - d_globe) / (2 * aa)) * 0.55
                    )

                # North gold compass needle (apex at (0, -0.66), wings at (+/-0.14, -0.11))
                in_north = _point_in_triangle(nx, ny, 0.0, -0.66, -0.145, -0.10, 0.0, -0.21) or (
                    _point_in_triangle(nx, ny, 0.0, -0.66, 0.145, -0.10, 0.0, -0.21)
                )
                if in_north:
                    needle_col = _mix_rgb((1.0, 0.92, 0.65), c_amber, _clamp((ny + 0.66) / 0.56))
                    px_col = _blend(px_col, needle_col, 0.98)

                # South counterweight needle
                if _point_in_triangle(nx, ny, 0.0, 0.20, -0.09, -0.05, 0.09, -0.05):
                    px_col = _blend(px_col, c_slate, 0.88)

                # Sweeping dual ocean swell waves (x in [-0.56, 0.56])
                if -0.58 <= nx <= 0.58:
                    wave1_y = 0.24 - 0.11 * math.sin((nx + 0.04) * 4.9)
                    d_w1 = abs(ny - wave1_y)
                    if d_w1 < 0.068 + aa:
                        t_w = _clamp((nx + 0.56) / 1.12)
                        w_col = (
                            _mix_rgb(c_sky, c_teal, t_w * 2.0)
                            if t_w < 0.5
                            else _mix_rgb(c_teal, c_green, (t_w - 0.5) * 2.0)
                        )
                        px_col = _blend(px_col, w_col, _clamp((0.062 + aa - d_w1) / (2 * aa)))

                if -0.44 <= nx <= 0.46:
                    wave2_y = 0.44 - 0.075 * math.sin((nx + 0.08) * 5.2)
                    d_w2 = abs(ny - wave2_y)
                    if d_w2 < 0.046 + aa:
                        px_col = _blend(
                            px_col, c_sky, _clamp((0.042 + aa - d_w2) / (2 * aa)) * 0.78
                        )

                # Center brass pivot dot
                d_pivot = math.hypot(nx, ny + 0.08)
                if d_pivot < 0.095 + aa:
                    px_col = _blend(px_col, c_gold, _clamp((0.092 + aa - d_pivot) / (2 * aa)))
                if d_pivot < 0.048 + aa:
                    px_col = _blend(px_col, c_bg_bot, _clamp((0.046 + aa - d_pivot) / (2 * aa)))

            idx = (py_i * size + px_i) * 4
            out[idx] = int(_clamp(px_col[0]) * 255 + 0.5)
            out[idx + 1] = int(_clamp(px_col[1]) * 255 + 0.5)
            out[idx + 2] = int(_clamp(px_col[2]) * 255 + 0.5)
            out[idx + 3] = int(_clamp(px_col[3]) * 255 + 0.5)
    return bytes(out)


def _encode_png(width: int, height: int, rgba: bytes) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)
        raw_rows.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw_rows), 9))
        + chunk(b"IEND", b"")
    )


def build_ico(output: Path) -> None:
    sizes = [16, 32, 48, 64, 256]
    frames = [_encode_png(s, s, _render_rgba(s)) for s in sizes]

    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    directory = bytearray()
    for size, png_bytes in zip(sizes, frames, strict=True):
        dim = 0 if size >= 256 else size
        directory.extend(
            struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset)
        )
        offset += len(png_bytes)

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(header + bytes(directory) + b"".join(frames))
    print(f"Generated {output} ({output.stat().st_size} bytes, sizes={sizes})")


if __name__ == "__main__":
    build_ico(Path(__file__).resolve().parent / "oceanscope.ico")
