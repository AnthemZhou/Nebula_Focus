"""Bake the compact Nebula ScreenShot bevel and rim for the plugin's button sizes.

Optical model adapted from Liquid Glass Engineering and Glass HQ (MIT).
See THIRD-PARTY-NOTICES.md. Only geometry is baked. The backdrop stays live.
"""
from math import cos, hypot, sqrt
from pathlib import Path
from struct import pack
from zlib import compress, crc32

DEST = Path(__file__).resolve().parents[1] / 'assets' / 'glass'
SCALE = 2


def sat(value):
    return max(0., min(1., value))


def field(x, y, width, height, radius):
    # Signed distance and outward normal of a rounded rectangle.
    dx = abs(x) - (width / 2 - radius)
    dy = abs(y) - (height / 2 - radius)
    length = hypot(max(0, dx), max(0, dy))
    if length:
        nx, ny = max(0, dx) / length, max(0, dy) / length
    else:
        nx, ny = (1, 0) if dx > dy else (0, 1)
    return length + min(max(dx, dy), 0) - radius, nx if x >= 0 else -nx, ny if y >= 0 else -ny


def channels(x, y, width, height, radius, material):
    distance, nx, ny = field(x, y, width, height, radius)
    bevel = min(12, min(width, height) * .32)
    depth = sat(-distance / bevel)
    edge = 1 - sqrt((2 - depth) * depth)
    if material == 'displacement':
        # feDisplacementMap samples at scale * (channel - 0.5).
        return .5 - nx * edge / 2, .5 - ny * edge / 2, .5, 1

    dark = material == 'dark'
    pixel = 1 / SCALE
    coverage = sat(.5 - distance / pixel)
    direction = sat((abs(ny) - cos(1.08)) / (1 - cos(1.08))) ** 1.25
    stroke = sat((distance + .9) / pixel + .5) * coverage
    specular = direction * stroke
    specular /= 1 + .5 * (1 - specular)
    diffuse = sat((abs(ny) - cos(.702)) / (1 - cos(.702))) ** 1.25
    diffuse *= .18 * (1 - sat(-distance / 4.5)) ** 2 * coverage
    light = sat(specular * (.82 if dark else 1) + diffuse * (.4 if dark else 1))
    # The light transmitted through the bevel varies with optical depth even
    # where the compositor cannot sample a displaced backdrop (iOS WebKit).
    shade = edge * (.22 if dark else .16) * abs(nx) * coverage
    alpha = (light + shade * (1 - light)) * coverage
    color = (.82 if dark else 1) * light * coverage / alpha if alpha else 0
    return color, color, color, alpha


def chunk(kind, data):
    return pack('>I', len(data)) + kind + data + pack('>I', crc32(kind + data))


def bake(name, width, height, radius, material):
    pixels = bytearray()
    for row in range(height * SCALE):
        pixels.append(0)
        for col in range(width * SCALE):
            rgba = channels((col + .5) / SCALE - width / 2, (row + .5) / SCALE - height / 2,
                            width, height, radius, material)
            pixels.extend(round(255 * sat(c)) for c in rgba)
    header = pack('>2I5B', width * SCALE, height * SCALE, 8, 6, 0, 0, 0)
    (DEST / (name + '.png')).write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) +
                                         chunk(b'IDAT', compress(pixels, 9)) + chunk(b'IEND', b''))


if __name__ == '__main__':
    DEST.mkdir(parents=True, exist_ok=True)
    # Shared highlight texture for the circular settings button on both platforms.
    for theme in ('light', 'dark'):
        bake('rim-' + theme, 49, 49, 24, theme)
    bake('settings-lens', 32, 32, 16, 'displacement')
