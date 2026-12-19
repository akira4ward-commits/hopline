#!/usr/bin/env python3
"""Draw the Hopline icon (a line with one dot) as PNGs, no dependencies."""
import struct, zlib, math, sys
def png(path, n):
    def seg(x, y, a, b):
        dx, dy = b[0]-a[0], b[1]-a[1]; t = max(0, min(1, ((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)))
        return math.hypot(x-a[0]-t*dx, y-a[1]-t*dy)
    rows = bytearray(); px = 1/n
    for j in range(n):
        rows.append(0)
        for i in range(n):
            x, y = (i+.5)/n, (j+.5)/n
            line = .5-(seg(x, y, (.24,.5), (.76,.5))-.022)/px
            hole = .5-(math.hypot(x-.62, y-.5)-.135)/px
            dot = .5-(math.hypot(x-.62, y-.5)-.095)/px
            c = lambda v: max(0, min(1, v))
            v = max(c(line)*(1-c(hole)), c(dot)); g = round(12+v*(250-12)); rows += bytes((g, g, g))
    ch = lambda t, d: struct.pack(">I", len(d))+t+d+struct.pack(">I", zlib.crc32(t+d))
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n"+ch(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0))+ch(b"IDAT", zlib.compress(bytes(rows), 9))+ch(b"IEND", b""))
for n in (180, 512): png(f"{sys.argv[1]}/icon-{n}.png", n)
