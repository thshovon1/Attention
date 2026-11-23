import sys
from PIL import Image
def band_color(i): return ((i*37)%256,(i*91)%256,(i*53)%256)
def check_long(path, n, band=500):
    im = Image.open(path).convert('RGB'); W, H = im.size; k = H / (n*band); bad = []
    px = im.load()
    for i in range(n):
        exp = band_color(i)
        for frac in (0.03, 0.5, 0.97):  # near both edges and middle: catches seams, shifts, duplicates
            y = int((i + frac) * band * k); c = px[5, y]
            if max(abs(a-b) for a, b in zip(c, exp)) > 6: bad.append((i, frac, y, c, exp))
    # blank rows (pure white/transparent) would indicate missing content
    blank = sum(1 for y in range(0, H, max(1, H//2000)) if px[5, y] == (255, 255, 255))
    return dict(size=(W, H), k=round(k, 4), mismatches=len(bad), first=bad[:3], blank_rows=blank)
def count(path, x, col, tol=4):
    im = Image.open(path).convert('RGB'); W, H = im.size; px = im.load(); x = x if x >= 0 else W + x
    rows = [y for y in range(H) if max(abs(a-b) for a, b in zip(px[x, y], col)) <= tol]
    runs = []; 
    for y in rows:
        if runs and y == runs[-1][1] + 1: runs[-1][1] = y
        else: runs.append([y, y])
    return dict(rows=len(rows), runs=[(a, b-a+1) for a, b in runs][:6])
cmd = sys.argv[1]
if cmd == 'long': print(check_long(sys.argv[2], int(sys.argv[3])))
elif cmd == 'count': print(count(sys.argv[2], int(sys.argv[3]), tuple(map(int, sys.argv[4].split(',')))))
def seam(path, n, band=500, x=5):
    im = Image.open(path).convert('RGB'); W, H = im.size; k = H / (n*band); px = im.load(); bad = []
    for y in range(H):
        i = int(y / (band*k)); pos = y - i*band*k
        if pos < 1.5 or band*k - pos < 1.5: continue  # anti-aliased band edge
        exp = band_color(min(i, n-1)); c = px[x, y]
        if max(abs(a-b) for a, b in zip(c, exp)) > 6: bad.append(y)
    return dict(rows_checked=H, bad_rows=len(bad), first=bad[:5])
if cmd == 'seam': print(seam(sys.argv[2], int(sys.argv[3])))
