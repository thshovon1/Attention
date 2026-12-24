# A 45-minute 4K screen recording with a full frame only every ten seconds, for the scrubbing measurement. One minute is encoded and
# its packets are repeated, so making it takes minutes and playing it costs what a real one does. Every frame carries its number within
# the minute as twelve bars along the bottom edge.  Usage: python3 make-4k.py out.webm [minutes]
import subprocess, sys
from PIL import Image, ImageDraw
W, H, FPS, N = 3840, 2160, 30, 1800
out, minutes = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 45
one = out + '.minute.webm'
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-tile-columns', '3',
                        '-threads', '4', '-g', '300', '-keyint_min', '300', '-auto-alt-ref', '0', '-lag-in-frames', '0', '-b:v', '9M', '-pix_fmt', 'yuv420p', one], stdin=subprocess.PIPE)
base = Image.new('RGB', (W, H), '#f4f6f8'); d = ImageDraw.Draw(base)
d.rectangle((0, 0, 520, H), fill='#16324f')
for i in range(14): d.rounded_rectangle((60, 200 + i * 110, 440, 260 + i * 110), 12, fill='#2b5378')
for r in range(9):
    for c in range(4): d.rounded_rectangle((620 + c * 790, 300 + r * 190, 1360 + c * 790, 450 + r * 190), 16, fill='white', outline='#c8d2dc', width=3); d.rectangle((660 + c * 790, 350 + r * 190, 900 + c * 790 + r * 30, 370 + r * 190), fill='#5b7690')
for n in range(N):
    if n % 30 == 0:  # once a second a panel changes
        k = n // 30; d.rounded_rectangle((620, 60, 3720, 240), 16, fill=('#e8f1fa', '#fdf1e2', '#e9f7ee')[k % 3], outline='#c8d2dc', width=3)
        for i in range(24): d.rectangle((680 + i * 124, 210 - (k * 37 + i * 53) % 130, 760 + i * 124, 210), fill='#2a7de1')
    f = base.copy(); g = ImageDraw.Draw(f); x, y = 700 + (n * 17) % 2900, 400 + int(1300 * abs((n % 400) / 200 - 1))
    g.polygon(((x, y), (x, y + 64), (x + 17, y + 49), (x + 46, y + 46)), fill='black', outline='white')
    for b in range(12): g.rectangle((b * W // 12, H * 9 // 10, (b + 1) * W // 12, H), fill='white' if n >> b & 1 else 'black')
    enc.stdin.write(f.tobytes())
enc.stdin.close(); assert enc.wait() == 0
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-stream_loop', str(minutes - 1), '-i', one, '-c', 'copy', out], check=True)
