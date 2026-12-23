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
    // случайные непрозрачные точки картинки с их цветом — для звезды из частиц
    const sample = (count) => {
      const out = [];
      for (let tries = 0; out.length < count && tries < count * 40; tries++) {
        const x = Math.random() * w, y = Math.random() * h, i = ((y | 0) * w + (x | 0)) * 4;
        if (a[i + 3] < 150) continue;
        out.push({ x: (x - cx) / S, y: -(y - cy) / S, r: a[i] / 255, g: a[i + 1] / 255, b: a[i + 2] / 255 });
      }
      return out;
    };
    return { pts, r: rs.map((d) => d / S), uv, texture, w, h, sample };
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
    const back = new THREE.MeshStandardMaterial({ color: 0x2c2924, roughness: 1 });   // изнанка — чистая бумага, приглушённая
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

  // звезда в стеклянном шаре: бумажная вырезка парит внутри прозрачной сферы
  function orb(data) {
    const g = new THREE.Group();
    const star = paper(data);
    star.scale.setScalar(0.72);
    g.add(star);
    const glass = new THREE.Mesh(
      new THREE.SphereGeometry(1.05, 48, 32),
      new THREE.MeshPhysicalMaterial({ color: 0x9fd8d0, transparent: true, opacity: 0.07, roughness: 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false }),
    );
    g.add(glass);
    // край стекла: тонкий светлый ободок, как отблеск на шаре
    const rimGlow = new THREE.Mesh(
      new THREE.SphereGeometry(1.06, 48, 32),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
        vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 3.0); gl_FragColor = vec4(vec3(0.85, 0.97, 0.95) * f, f * 0.9); }',
      }),
    );
    g.add(rimGlow);
    const dust = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 90 * 3 }, () => (Math.random() * 2 - 1) * 0.8), 3)),
      new THREE.PointsMaterial({ color: 0xfff3dc, size: 0.025, transparent: true, opacity: 0.8 }),
    );
    g.add(dust);
    g.userData.animate = (t) => { star.rotation.y = t * 0.6; star.rotation.x = Math.sin(t * 0.7) * 0.3; dust.rotation.y = -t * 0.15; };
    g.userData.selfSpin = true;   // крутится звезда внутри, шар стоит
    return g;
  }

  // звезда из осколков: коллаж разбит на треугольники, они то расходятся, то собираются
  function shards(data) {
    const A = 36, R = [0, 0.3, 0.55, 0.8, 1];
    const step = Math.floor(N / A), grid = [];
    for (const f of R) grid.push(Array.from({ length: A }, (_, i) => [data.pts[i * step][0] * f, data.pts[i * step][1] * f]));
    const base = [], dirs = [];
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < A; i++) {
      const a = grid[j][i], b = grid[j][(i + 1) % A], c = grid[j + 1][i], d = grid[j + 1][(i + 1) % A];
      for (const tri of [[a, c, d], [a, d, b]]) {
        if (j === 0 && tri === undefined) continue;
        const mx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, my = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
        const len = Math.hypot(mx, my) || 1, dz = (Math.random() * 2 - 1) * 0.9;
        tri.forEach(([x, y]) => { base.push(x, y, 0); dirs.push(mx / len, my / len, dz); });
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(base.slice(), 3));
    setUV(geo, data);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: data.texture, roughness: 0.55, side: THREE.DoubleSide }));
    const pos = geo.attributes.position, ph = Math.random() * 6;
    mesh.userData.animate = (t) => {
      const k = Math.pow(Math.max(0, Math.sin(t * 0.7 + ph)), 3) * 0.45;   // большую часть времени звезда цела
      for (let i = 0; i < pos.count; i++) {
        const tri = Math.floor(i / 3) * 3, wob = 0.6 + 0.4 * Math.sin(tri * 1.7);
        pos.setXYZ(i, base[i * 3] + dirs[tri * 3] * k * wob, base[i * 3 + 1] + dirs[tri * 3 + 1] * k * wob, dirs[tri * 3 + 2] * k * wob);
      }
      pos.needsUpdate = true;
    };
    return mesh;
  }

  // звезда из светящихся частиц: каждая точка — пиксель коллажа своего цвета
  function particles(data) {
    const pts = data.sample(4200), pos = [], col = [], seed = [];
    pts.forEach((p) => { pos.push(p.x, p.y, (Math.random() * 2 - 1) * 0.12); col.push(p.r, p.g, p.b); seed.push(Math.random() * 6); });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.028, vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
    const p = geo.attributes.position;
    mesh.userData.animate = (t) => {
      for (let i = 0; i < p.count; i++) p.setZ(i, pos[i * 3 + 2] + Math.sin(t * 1.3 + seed[i]) * 0.06);   // частицы дышат
      p.needsUpdate = true;
    };
    return mesh;
  }

  // ёлочная игрушка: вырезка висит на нити и качается, как маятник
  function ornament(data) {
    const g = new THREE.Group(), pivot = new THREE.Group();
    g.add(pivot);
    const star = paper(data);
    star.position.y = -0.35;
    star.scale.setScalar(0.8);
    pivot.add(star);
    const thread = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.75, 6), new THREE.MeshBasicMaterial({ color: 0xf2efe6 }));
    thread.position.y = 0.8;
    pivot.add(thread);
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffe14d, emissive: 0x664400, roughness: 0.3 }));
    bead.position.y = 0.42;
    pivot.add(bead);
    pivot.position.y = 0.4;                // точка подвеса сверху
    const ph = Math.random() * 6;
    g.userData.animate = (t) => { pivot.rotation.z = Math.sin(t * 1.1 + ph) * 0.22; star.rotation.y = t * 0.5 + ph; };
    g.userData.selfSpin = true;
    return g;
  }

  // звёздная пыль: звезда из светящихся частиц-пикселей коллажа; время от времени рассыпается и собирается.
  // Вся анимация — на видеокарте (шейдер), чтобы десяток таких звёзд не тормозил и на телефоне.
  // mesh.userData.u — ручки: time, scatter (0 — собрана, 1 — рассыпана), size (px), alpha.
  function stardust(data, opts = {}) {
    const pts = data.sample(opts.count || 3200), n = pts.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), dir = new Float32Array(n * 3), seed = new Float32Array(n);
    pts.forEach((p, i) => {
      pos.set([p.x, p.y, (Math.random() * 2 - 1) * 0.1], i * 3);
      // тёмные места коллажа чуть подсвечены, чтобы силуэт звезды читался
      col.set([0.12 + p.r * 0.88, 0.12 + p.g * 0.88, 0.12 + p.b * 0.88], i * 3);
      const len = Math.hypot(p.x, p.y) || 1, sp = 0.5 + Math.random();
      dir.set([(p.x / len) * sp + (Math.random() - 0.5) * 0.6, (p.y / len) * sp + (Math.random() - 0.5) * 0.6, (Math.random() * 2 - 1) * 0.9], i * 3);
      seed[i] = Math.random() * 100;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const u = { uTime: { value: 0 }, uScatter: { value: 0 }, uSize: { value: opts.size || 2.4 }, uAlpha: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 color; attribute vec3 aDir; attribute float aSeed;
        uniform float uTime, uScatter, uSize; varying vec3 vColor; varying float vFade;
        void main() {
          float k = uScatter * (0.55 + 0.45 * sin(aSeed * 7.1));
          vec3 p = position + aDir * k * 0.9;
          p.z += sin(uTime * 1.3 + aSeed) * 0.04;                    // частицы дышат
          vColor = color;
          vFade = 1.0 - 0.6 * uScatter;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = uSize * (0.6 + 0.8 * fract(aSeed * 13.7)) * (1.0 + 0.3 * sin(uTime * 2.0 + aSeed));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uAlpha; varying vec3 vColor; varying float vFade;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(vColor * a, a * uAlpha * vFade);
        }`,
    });
    const mesh = new THREE.Points(geo, mat);
    mesh.userData.u = u;
    const ph = Math.random() * 6;
    // для страницы-сравнения: сама рассыпается и собирается
    mesh.userData.animate = (t) => { u.uTime.value = t; u.uScatter.value = Math.pow(Math.max(0, Math.sin(t * 0.55 + ph)), 4); };
    return mesh;
  }

  const BUILD = { paper, puffy, crystal, orb, shards, particles, ornament, stardust };
  window.SongStars3D = { load, mesh: (data, style) => BUILD[style](data), STYLES: Object.keys(BUILD) };
})();
