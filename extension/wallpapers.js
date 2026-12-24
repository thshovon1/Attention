/* Attention wallpapers: drawn in code, so they work offline, scale to any size and cost nothing to ship.
   Used by Studio, the video editor and the background page (quick copy with your saved look). */
export const WALL = (() => {
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const lin = (c, x0, y0, x1, y1, stops) => { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
  const glow = (c, x, y, r, col) => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)')); c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r); };
  function grain(c, W, H, amt, seed) {
    const n = Math.min(W * H, 4e6), im = c.getImageData(0, 0, W, H), d = im.data, r = rng(seed);
    for (let i = 0; i < d.length; i += 4) { const v = (r() - .5) * amt; d[i] += v; d[i + 1] += v; d[i + 2] += v; }
    if (n) c.putImageData(im, 0, 0);
  }
  function waves(c, W, H, base, cols, amp, seed) {
    const r = rng(seed);
    cols.forEach((col, i) => {
      const y0 = base + i * H * .09, a = amp * (1 + r()), f = (1.2 + r() * 1.8) / W * Math.PI * 2, ph = r() * 7;
      c.beginPath(); c.moveTo(0, H);
      for (let x = 0; x <= W; x += W / 120) c.lineTo(x, y0 + Math.sin(x * f + ph) * a + Math.sin(x * f * 2.3 + ph * 2) * a * .35);
      c.lineTo(W, H); c.closePath(); c.fillStyle = col; c.fill();
    });
  }
  // Calm wallpapers: a soft diagonal gradient lit from the top left, with a little grain so big exports don't band.
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; };
  const calm = (name, c1, c2) => ({ name, calm: true, draw(c, W, H) {
    const a = 155 * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), r = (Math.abs(W * dx) + Math.abs(H * dy)) / 2, m = Math.max(W, H);
    c.fillStyle = lin(c, W / 2 - dx * r, H / 2 - dy * r, W / 2 + dx * r, H / 2 + dy * r, [[0, c1], [1, c2]]); c.fillRect(0, 0, W, H);
    glow(c, W * .12, 0, m * .7, rgba(c1, .75)); glow(c, W, H, m * .6, rgba(c2, .6)); grain(c, W, H, 5, 3);
  } });
  const D = {
    porcelain: { name:'Porcelain', draw(c,W,H) {
      c.fillStyle=lin(c,0,0,W,H,[[0,'#fffcf7'],[.62,'#eeeae0'],[1,'#e1dacf']]); c.fillRect(0,0,W,H);
      glow(c,W*.32,H*.12,Math.max(W,H)*.65,'rgba(255,255,255,.82)');
      grain(c,W,H,5,49);
    } },
    prism: { name:'Glass', draw(c,W,H) {
      c.fillStyle=lin(c,0,0,W,H,[[0,'#263969'],[.32,'#688ecc'],[.69,'#a5e7ee'],[1,'#346886']]); c.fillRect(0,0,W,H);
      glow(c,W*.2,H*.7,Math.max(W,H)*.72,'rgba(212,186,255,.8)');
      c.save(); c.translate(W*.5,H*.5); c.rotate(-.47);
      const R = Math.hypot(W,H);
      for(let j=-4;j<4;j++){
        const x=j*R/7;
        c.fillStyle=lin(c,x,0,x+R/7,0,[[0,'rgba(255,255,255,.36)'],[.36,'rgba(224,250,255,.03)'],[1,'rgba(20,52,115,.13)']]);
        c.fillRect(x,-R,R/7,2*R);
      }
      c.restore();
    } },
    spotlight: { name:'Studio', draw(c,W,H) {
      c.fillStyle=lin(c,0,0,0,H,[[0,'#241627'],[.6,'#101322'],[1,'#060a0f']]); c.fillRect(0,0,W,H);
      const m=Math.max(W,H);
      glow(c,W*.78,0,m*.7,'rgba(244,117,74,.86)'); glow(c,0,H*.88,m*.7,'rgba(32,142,212,.78)');
      glow(c,W*.45,H*.5,m*.58,'rgba(214,167,255,.4)'); grain(c,W,H,6,28);
    } },
    blueprint: { name:'Blueprint', draw(c,W,H) {
      c.fillStyle=lin(c,0,0,W,H,[[0,'#123c7b'],[.6,'#145497'],[1,'#093875']]); c.fillRect(0,0,W,H);
      const pitch=Math.max(7,Math.max(W,H)/56); c.lineWidth=Math.max(.7,pitch/38);
      for(let i=0;i<2;i++) {
        c.beginPath();
        for(let x=0;x<=W;x+=pitch*(i?5:1)){c.moveTo(x,0);c.lineTo(x,H);}
        for(let y=0;y<=H;y+=pitch*(i?5:1)){c.moveTo(0,y);c.lineTo(W,y);}
        c.strokeStyle=i?'rgba(193,230,255,.3)':'rgba(201,241,255,.13)'; c.stroke();
      }
    } },
    glacier: calm('Glacier', '#e4ecf4', '#9fb4ca'), graphite: calm('Graphite', '#5b6270', '#24272e'), sand: calm('Sand', '#f2e8da', '#d2bea2'),
    sage: calm('Sage', '#dfe6d8', '#a4b597'), lilac: calm('Dusk', '#c9c3d6', '#6f6a86'), linen: calm('Paper', '#f6f6f4', '#e2e2de'),
    obsidian: calm('Obsidian', '#2a2d33', '#0c0d10'), fog: calm('Fog', '#eef0f2', '#c9ced5'), clay: calm('Clay', '#e9cfc0', '#b98a72'),
    moss: calm('Moss', '#a9b6a0', '#4f5f4a'), midnight: calm('Night', '#2b3a52', '#121a26'),
    aurora: { name: 'Aurora', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#0b1026'], [1, '#141a3a']]); c.fillRect(0, 0, W, H); const m = Math.max(W, H);
      c.globalCompositeOperation = 'screen';
      glow(c, W * .2, H * .25, m * .55, 'rgba(56,189,248,.55)'); glow(c, W * .8, H * .3, m * .5, 'rgba(168,85,247,.55)');
      glow(c, W * .55, H * .9, m * .55, 'rgba(236,72,153,.45)'); glow(c, W * .1, H * .9, m * .4, 'rgba(52,211,153,.35)');
      c.globalCompositeOperation = 'source-over'; grain(c, W, H, 10, 1);
    } },
    dusk: { name: 'Dusk dunes', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#ffb36b'], [.45, '#f0727d'], [1, '#5b2a6e']]); c.fillRect(0, 0, W, H);
      glow(c, W * .7, H * .38, Math.min(W, H) * .22, 'rgba(255,240,200,.9)');
      waves(c, W, H, H * .55, ['rgba(160,70,110,.75)', 'rgba(110,45,100,.85)', 'rgba(70,30,80,.95)'], H * .04, 3);
    } },
    peach: { name: 'Peach mesh', draw(c, W, H) {
      c.fillStyle = '#ffe3d3'; c.fillRect(0, 0, W, H); const m = Math.max(W, H);
      glow(c, 0, 0, m * .8, 'rgba(255,170,150,.9)'); glow(c, W, 0, m * .7, 'rgba(255,214,140,.85)');
      glow(c, 0, H, m * .7, 'rgba(200,170,255,.8)'); glow(c, W, H, m * .8, 'rgba(255,150,200,.75)'); grain(c, W, H, 8, 2);
    } },
    ocean: { name: 'Ocean', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#7dd3fc'], [.5, '#2563eb'], [1, '#0b1f4d']]); c.fillRect(0, 0, W, H);
      waves(c, W, H, H * .35, ['rgba(255,255,255,.12)', 'rgba(30,64,175,.45)', 'rgba(23,37,84,.55)', 'rgba(10,20,50,.6)'], H * .035, 7);
    } },
    mountains: { name: 'Mountains', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#cfe7ff'], [.6, '#fde2c8'], [1, '#f7c59f']]); c.fillRect(0, 0, W, H);
      glow(c, W * .72, H * .42, Math.min(W, H) * .16, 'rgba(255,255,255,.95)');
      const r = rng(11);
      [['#9fb3c8', .5], ['#6b7f99', .62], ['#3d4a5c', .75], ['#232b38', .88]].forEach(([col, base], i) => {
        c.beginPath(); c.moveTo(0, H); let y = H * base;
        for (let x = 0; x <= W; x += W / (10 + i * 4)) { y = H * base - r() * H * (.22 - i * .04); c.lineTo(x, y); }
        c.lineTo(W, H); c.closePath(); c.fillStyle = col; c.fill();
      });
    } },
    bokeh: { name: 'Bokeh', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, W, H, [[0, '#1b1036'], [1, '#3b0f2e']]); c.fillRect(0, 0, W, H);
      const r = rng(5), m = Math.min(W, H), cols = ['255,190,120', '255,120,170', '150,170,255', '255,240,200'];
      for (let i = 0; i < 70; i++) { const rad = m * (.02 + r() * .09); glow(c, r() * W, r() * H, rad, `rgba(${cols[i % 4]},${(.15 + r() * .35).toFixed(2)})`); }
    } },
    synth: { name: 'Synthwave', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#120428'], [.55, '#3a0b52'], [.551, '#0d0221'], [1, '#05010d']]); c.fillRect(0, 0, W, H);
      const hz = H * .55, sr = Math.min(W, H) * .2;
      c.save(); c.beginPath(); c.arc(W / 2, hz, sr, Math.PI, 0); c.closePath(); c.fillStyle = lin(c, 0, hz - sr, 0, hz, [[0, '#ffd319'], [1, '#ff2975']]); c.fill(); c.restore();
      c.strokeStyle = 'rgba(255,41,117,.7)'; c.lineWidth = Math.max(1, H / 500);
      for (let i = 1; i < 18; i++) { const y = hz + (H - hz) * Math.pow(i / 18, 2.2); c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      for (let i = -20; i <= 20; i++) { c.beginPath(); c.moveTo(W / 2 + i * W * .02, hz); c.lineTo(W / 2 + i * W * .16, H); c.stroke(); }
    } },
    silk: { name: 'Silk', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, W, H, [[0, '#0f172a'], [1, '#312e81']]); c.fillRect(0, 0, W, H);
      const r = rng(9); c.lineCap = 'round';
      for (let i = 0; i < 26; i++) {
        c.strokeStyle = `hsla(${200 + i * 5},90%,${60 + r() * 15}%,${.08 + r() * .12})`; c.lineWidth = Math.max(2, H * (.01 + r() * .03));
        c.beginPath(); const y = H * (.2 + i / 40); c.moveTo(-W * .1, y);
        c.bezierCurveTo(W * .3, y - H * (.3 + r() * .2), W * .6, y + H * (.3 + r() * .2), W * 1.1, y - H * .1); c.stroke();
      }
    } },
    paper: { name: 'Parchment', draw(c, W, H) {
      c.fillStyle = '#f3ead8'; c.fillRect(0, 0, W, H); const m = Math.max(W, H);
      glow(c, W / 2, H / 2, m * .7, 'rgba(255,250,240,.6)');
      const v = c.createRadialGradient(W / 2, H / 2, m * .35, W / 2, H / 2, m * .75); v.addColorStop(0, 'rgba(120,90,40,0)'); v.addColorStop(1, 'rgba(120,90,40,.28)'); c.fillStyle = v; c.fillRect(0, 0, W, H);
      grain(c, W, H, 14, 4);
    } },
    topo: { name: 'Contours', draw(c, W, H) {
      c.fillStyle = '#e9efe6'; c.fillRect(0, 0, W, H); const r = rng(21), m = Math.max(W, H);
      c.strokeStyle = 'rgba(70,100,80,.28)'; c.lineWidth = Math.max(1, m / 900);
      for (let k = 0; k < 3; k++) {
        const cx = r() * W, cy = r() * H, ph = r() * 6;
        for (let i = 1; i < 22; i++) {
          const rad = i * m * .03; c.beginPath();
          for (let a = 0; a <= Math.PI * 2 + .01; a += .08) { const rr = rad * (1 + .12 * Math.sin(a * 3 + ph + i * .2) + .06 * Math.sin(a * 5 - ph)); const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; a ? c.lineTo(x, y) : c.moveTo(x, y); }
          c.stroke();
        }
      }
    } },
    night: { name: 'Night city', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#020617'], [.7, '#1e1b4b'], [1, '#3b2a5a']]); c.fillRect(0, 0, W, H);
      const r = rng(13);
      for (let i = 0; i < 220; i++) { c.fillStyle = `rgba(255,255,255,${(r() * .8).toFixed(2)})`; const s = Math.max(1, r() * H / 500); c.fillRect(r() * W, r() * H * .6, s, s); }
      let x = 0; while (x < W) {
        const w = W * (.03 + r() * .06), h = H * (.15 + r() * .35); c.fillStyle = '#0b0a1a'; c.fillRect(x, H - h, w, h);
        c.fillStyle = 'rgba(255,214,140,.75)'; const s = Math.max(2, w / 9);
        for (let yy = H - h + s; yy < H - s; yy += s * 2) for (let xx = x + s; xx < x + w - s; xx += s * 2) if (r() < .3) c.fillRect(xx, yy, s, s);
        x += w + W * .004;
      }
    } },
    blobs: { name: 'Pastel blobs', draw(c, W, H) {
      c.fillStyle = '#fdf6ff'; c.fillRect(0, 0, W, H); const r = rng(17), m = Math.min(W, H), cols = ['#ffd6e8', '#c8e7ff', '#d8f5d0', '#fff1b8', '#e6d9ff'];
      for (let i = 0; i < 9; i++) {
        const cx = r() * W, cy = r() * H, rad = m * (.15 + r() * .25); c.beginPath();
        for (let a = 0; a <= Math.PI * 2 + .01; a += .1) { const rr = rad * (1 + .18 * Math.sin(a * 3 + i)); const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; a ? c.lineTo(x, y) : c.moveTo(x, y); }
        c.fillStyle = cols[i % 5]; c.globalAlpha = .85; c.fill(); c.globalAlpha = 1;
      }
    } },
    bronze: { name: 'Bronze', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, W, H, [[0, '#3b2b17'], [.5, '#8a6a3a'], [1, '#2a1e10']]); c.fillRect(0, 0, W, H);
      const m = Math.max(W, H); glow(c, W * .3, H * .2, m * .6, 'rgba(255,220,160,.35)'); grain(c, W, H, 18, 8);
    } },
    forest: { name: 'Forest', draw(c, W, H) {
      c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#d7f0e3'], [1, '#7fb79a']]); c.fillRect(0, 0, W, H);
      const r = rng(31);
      [['#5f9a7c', .55], ['#3f7a5e', .68], ['#245540', .82], ['#123326', .95]].forEach(([col, base]) => {
        c.fillStyle = col; let x = -W * .05;
        while (x < W * 1.05) { const w = W * (.03 + r() * .04), h = H * (.18 + r() * .2), y = H * base; c.beginPath(); c.moveTo(x, y); c.lineTo(x + w / 2, y - h); c.lineTo(x + w, y); c.fill(); x += w * .55; }
        c.fillRect(0, H * base - 1, W, H);
      });
    } },
  };
  const cache = new Map(); let pixels = 0;
  // A rendered wallpaper at the given size, cached so editors and exports can reuse it every frame.
  function render(id, W, H) {
    W = Math.max(1, Math.round(W)); H = Math.max(1, Math.round(H));
    const k = id + W + 'x' + H; if (cache.has(k)) { const hit = cache.get(k); cache.delete(k); cache.set(k,hit); return hit; }
    const d = D[id] || D.glacier, c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
    d.draw(g, W, H);
    if (W*H>10e6) return c;
    while (cache.size && (cache.size>=28 || pixels+W*H>10e6)) {
      const [name,old]=cache.entries().next().value; pixels-=old.width*old.height; cache.delete(name);
    }
    pixels+=W*H;
    cache.set(k, c); return c;
  }
  const list = () => Object.entries(D).map(([id, d]) => ({ id, name: d.name, calm: !!d.calm }));
  return { render, list };
})();
