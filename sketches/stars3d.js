/*
 * Объёмные звёзды песен (three.js).
 *
 * Из картинки-вырезки (PNG с прозрачным фоном) снимается контур: из центра звезды
 * по 180 лучам ищется самый дальний непрозрачный пиксель. Из контура строится объём,
 * на который натягивается сам коллаж. Три вида объёма:
 *   paper   — бумажная вырезка с настоящей толщиной и скошенной кромкой;
 *   puffy   — надутая, как подушка: коллаж ложится на мягкий объём;
 *   crystal — гранёная, как кристалл: каждый луч звезды — пирамида.
 *
 * window.SongStars3D.load(src)        → Promise<данные звезды>
 * window.SongStars3D.mesh(data, style) → THREE.Mesh, размером ~1 по большей стороне
 */
(() => {
  'use strict';
  const N = 180;                        // лучей контура

  function load(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(fromImage(img));
      img.onerror = reject;
      img.src = src;
    });
  }

  function fromImage(img) {
    const w = img.naturalWidth, h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const a = g.getImageData(0, 0, w, h).data;
    const alpha = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : a[((y | 0) * w + (x | 0)) * 4 + 3]);
    // центр звезды — центр масс непрозрачных пикселей
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (alpha(x, y) > 128) { sx += x; sy += y; n++; }
    const cx = sx / n, cy = sy / n;
    const maxR = Math.hypot(w, h);
    const r = [];
    for (let i = 0; i < N; i++) {
      const t = (i / N) * Math.PI * 2, dx = Math.cos(t), dy = -Math.sin(t);
      let last = 2;
      for (let d = 1; d < maxR; d += 0.75) if (alpha(cx + dx * d, cy + dy * d) > 110) last = d;
      r.push(last);
    }
    // лёгкое сглаживание, чтобы край не «лесенкой»
    const rs = r.map((_, i) => (r[(i + N - 1) % N] + 2 * r[i] + r[(i + 1) % N]) / 4);
    const S = Math.max(w, h) / 2;       // нормировка: большая сторона ≈ 1
    const pts = rs.map((d, i) => { const t = (i / N) * Math.PI * 2; return [Math.cos(t) * d / S, Math.sin(t) * d / S]; });
    const texture = new THREE.Texture(img);
    texture.encoding = THREE.sRGBEncoding;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    // точка (x, y) объёма → место на картинке
    const uv = (x, y) => [(cx + x * S) / w, 1 - (cy - y * S) / h];
    return { pts, r: rs.map((d) => d / S), uv, texture, w, h };
  }

  function setUV(geo, data) {
    const p = geo.attributes.position, uvs = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { const [u, v] = data.uv(p.getX(i), p.getY(i)); uvs[i * 2] = u; uvs[i * 2 + 1] = v; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }

  // бумажная вырезка с толщиной
  function paper(data) {
    const shape = new THREE.Shape(data.pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const depth = 0.05;
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.022, bevelSize: 0.014, bevelSegments: 3, curveSegments: 1 });
    geo.translate(0, 0, -depth / 2);
    setUV(geo, data);
    const face = new THREE.MeshStandardMaterial({ map: data.texture, roughness: 0.75, metalness: 0.02 });
    const edge = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.9 });
    const back = new THREE.MeshStandardMaterial({ color: 0x8f897d, roughness: 1 });   // изнанка — чистая бумага, приглушённая
    // крышки (группа 0) делим на лицо и изнанку по тому, куда смотрит треугольник
    const caps = geo.groups[0], sides = geo.groups.slice(1), p = geo.attributes.position;
    const runs = [];
    for (let i = caps.start; i < caps.start + caps.count; i += 3) {
      const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3, m = z < 0 ? 2 : 0;
      if (runs.length && runs[runs.length - 1].m === m) runs[runs.length - 1].count += 3;
      else runs.push({ start: i, count: 3, m });
    }
    geo.clearGroups();
    runs.forEach((r) => geo.addGroup(r.start, r.count, r.m));
    sides.forEach((g) => geo.addGroup(g.start, g.count, 1));
    return new THREE.Mesh(geo, [face, edge, back]);
  }

  // надутая звезда: купол над каждым лучом, высота плавно спадает к краю
  function puffy(data) {
    const J = 16, H = 0.2, pts = data.pts, rmax = Math.max(...data.r);
    const pos = [], idx = [], counts = [];
    for (const side of [1, -1]) {
      const before = idx.length;
      const base = pos.length / 3;
      for (let j = 0; j <= J; j++) {
        const f = j / J;
        for (let i = 0; i < N; i++) {
          const k = 0.45 + 0.55 * (data.r[i] / rmax);
          const z = side * H * Math.sqrt(Math.max(0, 1 - f * f)) * (1 + (k - 1) * f);
          pos.push(pts[i][0] * f, pts[i][1] * f, z);
        }
      }
      for (let j = 0; j < J; j++) for (let i = 0; i < N; i++) {
        const a = base + j * N + i, b = base + j * N + ((i + 1) % N), c = a + N, d = b + N;
        if (side > 0) idx.push(a, b, d, a, d, c); else idx.push(a, d, b, a, c, d);
      }
      counts.push(idx.length - before);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    setUV(geo, data);
    geo.addGroup(0, counts[0], 0);
    geo.addGroup(counts[0], counts[1], 1);
    return new THREE.Mesh(geo, [
      new THREE.MeshStandardMaterial({ map: data.texture, roughness: 0.45, metalness: 0.05 }),
      backOf(data, { roughness: 0.6 }),
    ]);
  }

  // гранёный кристалл: вершины лучей и впадины между ними, к центру — пирамиды
  function crystal(data) {
    const r = data.r, mean = r.reduce((s, v) => s + v, 0) / N, win = Math.round(N / 28);
    let tips = [];
    for (let i = 0; i < N; i++) {
      let best = true;
      for (let k = -win; k <= win; k++) if (k && r[(i + k + N) % N] > r[i]) { best = false; break; }
      if (best && r[i] > mean * 1.04) tips.push(i);
    }
    tips = tips.filter((t, k) => !k || t - tips[k - 1] > win);
    if (tips.length < 4) tips = Array.from({ length: 6 }, (_, k) => Math.round((k * N) / 6));
    const ring = [];
    tips.forEach((t, k) => {
      const nx = tips[(k + 1) % tips.length] + (k === tips.length - 1 ? N : 0);
      let vi = t, vr = Infinity;
      for (let i = t; i <= nx; i++) if (r[i % N] < vr) { vr = r[i % N]; vi = i % N; }
      ring.push([data.pts[t], 0.03], [data.pts[vi], 0.0]);
    });
    const H = 0.24, front = [], rear = [];
    for (let k = 0; k < ring.length; k++) {
      const [[ax, ay]] = ring[k], [[bx, by]] = ring[(k + 1) % ring.length];
      front.push(0, 0, H, ax, ay, 0, bx, by, 0);        // лицо
      rear.push(0, 0, -H, bx, by, 0, ax, ay, 0);        // изнанка
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(front.concat(rear), 3));
    geo.computeVertexNormals();
    setUV(geo, data);
    geo.addGroup(0, front.length / 3, 0);
    geo.addGroup(front.length / 3, rear.length / 3, 1);
    return new THREE.Mesh(geo, [
      new THREE.MeshStandardMaterial({ map: data.texture, roughness: 0.3, metalness: 0.15, flatShading: true }),
      backOf(data, { roughness: 0.4, metalness: 0.15, flatShading: true }),
    ]);
  }

  // изнанка: тот же коллаж, но тёмный — текст с обратной стороны почти не читается
  function backOf(data, opts) {
    return new THREE.MeshStandardMaterial({ map: data.texture, color: 0x2a2a33, ...opts });
  }

  const BUILD = { paper, puffy, crystal };
  window.SongStars3D = { load, mesh: (data, style) => BUILD[style](data), STYLES: Object.keys(BUILD) };
})();
