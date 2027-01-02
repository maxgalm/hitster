// Small animations, drawn on <canvas data-anim="…">: a mirror ball for the wait in the lobby, and a
// record that turns while a song plays and gets scratched when a turn is skipped.
// Drawn here, not with images or inline styles, which the content security policy forbids.
const TILT = -0.28;           // we look up at it a little
const LIGHT = [-0.48, -0.6, 0.64];
const GLINTS = ["#06aee3", "#12d67a", "#fec601", "#ff0081"]; // the board colors, as reflections
const noise = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

function point(lat, lon) {
  const x = Math.cos(lat) * Math.sin(lon), y = -Math.sin(lat), z = Math.cos(lat) * Math.cos(lon);
  return [x, y * Math.cos(TILT) - z * Math.sin(TILT), y * Math.sin(TILT) + z * Math.cos(TILT)];
}

function sparkle(pen, x, y, size, alpha) {
  pen.globalAlpha = alpha;
  pen.fillStyle = "#fff";
  pen.beginPath();
  pen.moveTo(x, y - size);
  for (const [dx, dy] of [[size, 0], [0, size], [-size, 0], [0, -size]]) pen.quadraticCurveTo(x, y, x + dx, y + dy);
  pen.fill();
  pen.globalAlpha = 1;
}

// Spots of light on a ring around the ball, going against the way it turns and pulsing, each in its
// own time. Called once for the far half, before the ball, which then hides them, and once for the
// near half, on top of it.
// Each spot also drifts up and down on a wave of its own, different every time the page is opened.
const WAVES = GLINTS.map(() => ({ speed: 1.6 + Math.random() * 1.8, start: Math.random() * Math.PI * 2, height: 0.035 + Math.random() * 0.03 }));
function orbit(pen, cx, cy, w, turn, near) {
  GLINTS.forEach((color, k) => {
    const a = turn * 0.9 + (k * Math.PI) / 2;
    const depth = Math.cos(a); // 1 is closest to us, -1 farthest away
    if (depth > 0 !== near) return;
    const pulse = 0.5 + 0.5 * Math.sin(turn * 7 + k * 1.9); // 0 dim, 1 bright
    // Seen from a little below, the near side of the ring sits lower. Farther spots look smaller.
    const wave = WAVES[k], bob = Math.sin(turn * wave.speed + wave.start) * w * wave.height;
    const x = cx - Math.sin(a) * w * 0.44, y = cy + depth * w * 0.09 + (k % 2 ? -1 : 1) * w * 0.1 + bob;
    const size = w * (0.018 + 0.006 * depth);
    const dot = (radius, fill, alpha) => {
      pen.globalAlpha = alpha;
      pen.fillStyle = fill;
      pen.beginPath();
      pen.arc(x, y, radius, 0, Math.PI * 2);
      pen.fill();
      pen.globalAlpha = 1;
    };
    dot(size * (1.7 + pulse), color, 0.22 * pulse);          // its glow
    dot(size, color, (0.35 + 0.6 * pulse) * (0.85 + 0.15 * depth));
    dot(size * 0.5, "#fff", 0.7 * pulse * pulse);            // white hot at the peak
  });
}

function disco(canvas, time) {
  const pen = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  const cx = w / 2, cy = h * 0.54, r = w * 0.34;
  const turn = time / 2600;
  pen.clearRect(0, 0, w, h);

  const glow = pen.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 1.33);
  glow.addColorStop(0, "rgba(160, 220, 255, .18)");
  glow.addColorStop(1, "rgba(160, 220, 255, 0)");
  pen.fillStyle = glow;
  pen.fillRect(0, 0, w, h);

  pen.fillStyle = "#6d828a";
  orbit(pen, cx, cy, w, turn, false);
  pen.beginPath();
  pen.arc(cx, cy, r, 0, Math.PI * 2);
  pen.fillStyle = "#0b2229";                            // the gaps between the mirrors
  pen.fill();

  const bright = [];
  const rows = 15, tall = Math.PI / rows;
  for (let row = 0; row < rows; row++) {
    const lat = -Math.PI / 2 + (row + 0.5) * tall;
    const count = Math.max(6, Math.round(32 * Math.cos(lat)));
    const wide = (Math.PI * 2) / count;
    for (let i = 0; i < count; i++) {
      const lon = i * wide + turn;
      const [nx, ny, nz] = point(lat, lon);
      if (nz <= 0) continue; // on the far side
      pen.beginPath();
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], k) => {
        const [x, y] = point(lat + b * tall * 0.44, lon + a * wide * 0.44);
        pen[k ? "lineTo" : "moveTo"](cx + x * r, cy + y * r);
      });
      const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      // Every mirror sits a bit differently, so each flashes at its own moment.
      const flash = Math.max(0, Math.sin(turn * 7 + noise(row, i) * 40)) ** 18;
      const light = Math.min(96, 20 + 46 * lambert + 16 * noise(i, row) + 55 * flash);
      pen.fillStyle = `hsl(196 ${14 + 10 * noise(row + 3, i)}% ${light}%)`;
      pen.fill();
      if (noise(row + 9, i + 5) > 0.86) {
        pen.globalAlpha = 0.25 + 0.55 * nz * Math.abs(Math.sin(turn * 2 + i));
        pen.fillStyle = GLINTS[(row + i) % GLINTS.length];
        pen.fill();
        pen.globalAlpha = 1;
      }
      if (flash > 0.75 && nz > 0.5) bright.push([cx + nx * r, cy + ny * r, flash]);
    }
  }
  for (const [x, y, flash] of bright.slice(0, 5)) sparkle(pen, x, y, w * 0.055 * flash, flash);

  orbit(pen, cx, cy, w, turn, true); // the spots in front
}

const FLAT = 0.58; // how much of its height a record lying on the table shows
// seconds: since the scratching record appeared, or null for one that just keeps playing.
function record(canvas, time, seconds) {
  const pen = canvas.getContext("2d");
  const w = 440, h = 340; // drawn at this size, sharpened for dense screens
  const cx = w * 0.45, cy = h * 0.62, r = w * 0.39;
  const HIT = 0.9; // when the needle jumps
  const since = seconds === null ? -1 : seconds - HIT;
  // It runs, then after the scratch jerks back and forth until it stands.
  const turn = since < 0 ? time / 1800 * Math.PI * 2
    : HIT * 1000 / 1800 * Math.PI * 2 + 0.5 * Math.sin(since * 22) * Math.exp(-since * 3.5);
  pen.setTransform(canvas.width / w, 0, 0, canvas.width / w, 0, 0);
  pen.clearRect(0, 0, w, h);

  const disc = (radius, color) => { pen.beginPath(); pen.arc(0, 0, radius, 0, Math.PI * 2); pen.fillStyle = color; pen.fill(); };
  const arc = (radius, from, to, color, width) => {
    pen.beginPath(); pen.arc(0, 0, radius, from, to); pen.strokeStyle = color; pen.lineWidth = width; pen.stroke();
  };
  // A circle seen from this angle, "down" pixels below the top of the record.
  const ellipse = (radius, down, color) => {
    pen.beginPath(); pen.ellipse(cx, cy + down, radius, radius * FLAT, 0, 0, Math.PI * 2); pen.fillStyle = color; pen.fill();
  };
  // Stacked from the bottom up, they give the platter and the record their edges.
  for (let down = 20; down > 8; down--) ellipse(r * 1.06, down, down > 18 ? "#1d2c33" : "#5b7078");
  ellipse(r * 1.06, 8, "#a9bbc1");
  for (let down = 7; down > 0; down--) ellipse(r, down, down > 2 ? "#020506" : "#2b414a");
  pen.save();
  pen.translate(cx, cy);
  pen.scale(1, FLAT); // from here on the record can be drawn as if seen from above
  disc(r, "#04080a");
  arc(r - 1, 0, Math.PI * 2, "#5b7078", 2);
  for (let g = r * 0.42; g < r * 0.95; g += 7) arc(g, 0, Math.PI * 2, "#17262c", 1.5);
  // The shine stays where the lamp is, the record turns below it.
  for (const side of [-2.3, 0.85]) {
    for (let g = r * 0.42; g < r * 0.95; g += 7) arc(g, side - 0.3, side + 0.3, "rgba(190, 225, 240, .17)", 3);
  }
  pen.rotate(turn);
  GLINTS.forEach((color, k) => {
    pen.beginPath(); pen.moveTo(0, 0); pen.arc(0, 0, r * 0.35, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2); pen.fillStyle = color; pen.fill();
  });
  disc(r * 0.13, "#f4f7f8");
  disc(r * 0.035, "#00161d");
  arc(r * 0.68, 0.2, 0.75, "rgba(255, 255, 255, .22)", 2); // a mark that shows the turning
  if (since > 0) {
    pen.beginPath();
    [[0.38, -0.62], [0.5, -0.42], [0.47, -0.3], [0.68, -0.12], [0.62, 0.02], [0.9, 0.2]]
      .forEach(([x, y], i) => pen[i ? "lineTo" : "moveTo"](x * r, y * r));
    pen.strokeStyle = "#fff"; pen.lineWidth = 4; pen.lineJoin = "round"; pen.stroke();
  }
  pen.restore();

  // The arm stands above the record: its needle rides on it, or has been flung up and away.
  const px = w * 0.9, py = cy - r * 0.62;
  const off = since < 0 ? 0 : Math.min(1, since / 0.16) + 0.25 * Math.sin(since * 18) * Math.exp(-since * 5);
  const nx = cx + r * 0.52 + off * w * 0.1 + (since < 0 ? Math.sin(time / 130) * 1.5 : 0);
  const ny = cy - r * 0.46 * FLAT - off * h * 0.22;
  const line = (points, color, width) => {
    pen.beginPath();
    points.forEach(([x, y], i) => pen[i ? "lineTo" : "moveTo"](x, y));
    pen.strokeStyle = color; pen.lineWidth = width; pen.lineCap = "round"; pen.lineJoin = "round"; pen.stroke();
  };
  const arm = [[px, py - 24], [px + (nx - px) * 0.25, ny - 34], [nx, ny - 12]];
  line(arm.map(([x, y]) => [x - 6, y + 22 + off * 20]), "rgba(0, 0, 0, .35)", 8); // its shadow
  line([[px, py + 8], [px, py - 24]], "#5b7078", 16);                           // the post it turns on
  pen.fillStyle = "#8ea2a9";
  pen.beginPath(); pen.ellipse(px, py + 10, w * 0.06, w * 0.06 * FLAT, 0, 0, Math.PI * 2); pen.fill();
  line(arm, "#7f949b", 9);
  line(arm.map(([x, y]) => [x, y - 2]), "#dfe8ea", 4);
  pen.fillStyle = "#dfe8ea";
  pen.beginPath(); pen.ellipse(px, py - 24, 11, 11 * FLAT, 0, 0, Math.PI * 2); pen.fill();
  pen.save(); pen.translate(nx, ny - 8); pen.rotate(0.65);
  pen.fillStyle = "#93a6ac"; pen.fillRect(-9, -8, 18, 24);
  pen.fillStyle = "#fff"; pen.fillRect(-9, -13, 18, 20);
  pen.restore();

  if (since < 0) { // notes drifting up, as long as it plays
    pen.font = `700 ${w * 0.085}px system-ui, sans-serif`;
    GLINTS.slice(0, 3).forEach((color, k) => {
      const p = (time / 2400 + k / 3) % 1;
      pen.globalAlpha = Math.sin(p * Math.PI);
      pen.fillStyle = color;
      pen.fillText(k % 2 ? "♫" : "♪", w * (0.02 + 0.07 * k) + Math.sin(p * 7 + k) * 10, h * (0.55 - 0.45 * p));
    });
    pen.globalAlpha = 1;
  } else if (since > 0) {
    const pop = Math.min(1, since / 0.18);
    pen.save();
    pen.translate(w * 0.36, h * 0.13);
    pen.rotate(-0.16);
    pen.scale(pop * (1 + 0.25 * Math.sin(pop * Math.PI)), pop);
    pen.font = `900 ${w * 0.13}px system-ui, sans-serif`;
    pen.textAlign = "center"; pen.textBaseline = "middle";
    pen.lineWidth = 10; pen.lineJoin = "round"; pen.strokeStyle = "#00161d"; pen.strokeText("KRRZZT!", 0, 0);
    pen.fillStyle = GLINTS[2]; pen.fillText("KRRZZT!", 0, 0);
    pen.restore();
  }
}

// The cup for the first three places: it stands upright and still on a small pedestal.
// The golden one is the grand one, with a laurel wreath and a crown.
const METALS = { 1: ["#fff3b0", "#fec601", "#8a6400"], 2: ["#ffffff", "#c9d6da", "#5f747b"], 3: ["#ffd9b0", "#e0914a", "#6f3b12"] };
function trophy(canvas, seconds, place) {
  const pen = canvas.getContext("2d");
  const w = 440, h = 340;
  const [shine, metal, shade] = METALS[place];
  const grand = place === 1;
  pen.setTransform(canvas.width / w, 0, 0, canvas.width / w, 0, 0);
  pen.clearRect(0, 0, w, h);

  // Light from the upper left: this makes round things look round.
  const round = (half, colors = [shade, metal, shine, metal, shade]) => {
    const across = pen.createLinearGradient(-half, 0, half, 0);
    [0, 0.18, 0.34, 0.62, 1].forEach((at, i) => across.addColorStop(at, colors[i]));
    return across;
  };
  const oval = (x, y, rx, ry, color) => { pen.beginPath(); pen.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); pen.fillStyle = color; pen.fill(); };
  // A round slab between two heights, seen slightly from above.
  const slab = (half, top, bottom, side, lid) => {
    const deep = half * 0.2;
    pen.beginPath();
    pen.ellipse(0, bottom, half, deep, 0, 0, Math.PI);
    pen.lineTo(-half, top);
    pen.lineTo(half, top);
    pen.closePath();
    pen.fillStyle = side;
    pen.fill();
    oval(0, top, half, deep, lid);
  };

  const t = Math.min(seconds / 0.6, 1);
  const size = 0.76 * (1 - (1 - t) ** 3); // grows in once and then stands
  pen.save();
  pen.translate(w / 2, h - 18);
  pen.scale(size, size);

  oval(8, 6, 108, 18, "rgba(0, 0, 0, .45)"); // shadow on the floor
  const stone = round(86, ["#0c2027", "#2c4a55", "#5b7d88", "#25404a", "#081a20"]);
  slab(86, -56, 0, stone, "#46646f");
  pen.beginPath(); pen.ellipse(0, -30, 86, 17, 0, 0, Math.PI); pen.strokeStyle = round(86); pen.lineWidth = 7; pen.stroke();
  oval(5, -55, 58, 10, "rgba(0, 0, 0, .35)"); // shadow of the cup

  pen.translate(0, -56);
  if (grand) { // laurel, growing up both sides
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const a = 1.2 - i * 0.25; // from the foot upwards
        const x = side * Math.cos(a) * 148, y = -150 + Math.sin(a) * 128;
        for (const out of [-1, 1]) {
          pen.save();
          pen.translate(x, y);
          pen.rotate(side * (a - Math.PI / 2) + out * 0.6);
          oval(out * 8, 0, 7, 17, out * side > 0 ? "#12d67a" : "#0a7f4a");
          pen.restore();
        }
      }
    }
  }

  for (const side of [-1, 1]) { // handles
    for (const [width, color, lift] of [[22, shade, 0], [14, metal, 0], [4, shine, -3]]) {
      pen.beginPath(); pen.ellipse(side * 84, -200 + lift, 34, 44, 0, 0, Math.PI * 2);
      pen.strokeStyle = color; pen.lineWidth = width; pen.stroke();
    }
  }
  slab(54, -30, -8, round(54), shine);   // foot
  slab(36, -48, -30, round(36), metal);
  pen.fillStyle = round(15);
  pen.fillRect(-13, -116, 26, 70);
  oval(0, -86, 24, 13, round(24));        // knob

  const bowl = () => {
    pen.beginPath();
    pen.moveTo(-90, -258);
    pen.bezierCurveTo(-88, -160, -50, -112, 0, -108);
    pen.bezierCurveTo(50, -112, 88, -160, 90, -258);
    pen.ellipse(0, -258, 90, 18, 0, 0, Math.PI);
    pen.closePath();
  };
  bowl();
  pen.fillStyle = round(90);
  pen.fill();
  const under = pen.createLinearGradient(0, -220, 0, -108); // darker where it curves away
  under.addColorStop(0, "rgba(0, 0, 0, 0)");
  under.addColorStop(1, "rgba(0, 0, 0, .45)");
  bowl();
  pen.fillStyle = under;
  pen.fill();
  pen.beginPath(); // gloss
  pen.moveTo(-66, -232);
  pen.bezierCurveTo(-62, -180, -46, -148, -22, -132);
  pen.strokeStyle = "rgba(255, 255, 255, .6)"; pen.lineWidth = 10; pen.lineCap = "round"; pen.stroke();
  oval(0, -258, 90, 18, shine);           // rim
  oval(0, -257, 78, 13, shade);           // and the hollow inside
  oval(0, -254, 68, 9, "rgba(0, 0, 0, .35)");

  pen.font = "900 82px system-ui, sans-serif";
  pen.textAlign = "center"; pen.textBaseline = "middle";
  pen.fillStyle = shine; pen.fillText(String(place), 2, -185);
  pen.fillStyle = shade; pen.fillText(String(place), -1, -188);

  if (grand) { // the crown floats above
    const y = -296;
    const points = [[-56, 0], [-68, -46], [-30, -22], [0, -60], [30, -22], [68, -46], [56, 0]];
    oval(0, y, 56, 10, shade);
    pen.beginPath();
    points.forEach(([x, dy], i) => pen[i ? "lineTo" : "moveTo"](x, y + dy));
    pen.ellipse(0, y, 56, 10, 0, 0, Math.PI);
    pen.closePath();
    pen.fillStyle = round(68); pen.fill();
    [[-68, -46, "#ff0081"], [0, -60, "#06aee3"], [68, -46, "#12d67a"], [-26, -4, "#06aee3"], [0, -2, "#ff0081"], [26, -4, "#12d67a"]].forEach(([x, dy, color]) => {
      oval(x, y + dy, 8, 8, color);
      oval(x - 2.5, y + dy - 2.5, 2.5, 2.5, "#fff");
    });
  }
  pen.restore();

  [[150, 90], [292, 150]].forEach(([x, y], i) => {
    const flash = Math.max(0, Math.sin(seconds * 3 + i * 1.7)) ** 4;
    if (flash > 0.05) sparkle(pen, x, y, 20 * flash, flash);
  });
}

// Falling confetti over the whole screen, and fireworks for the winner.
function confetti(canvas, seconds, place) {
  const pen = canvas.getContext("2d");
  const w = canvas.clientWidth, h = canvas.clientHeight, dense = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dense) || canvas.height !== Math.round(h * dense)) { canvas.width = Math.round(w * dense); canvas.height = Math.round(h * dense); }
  pen.setTransform(dense, 0, 0, dense, 0, 0);
  pen.clearRect(0, 0, w, h);
  for (let b = 0; b < (place === 1 ? 2 : 0); b++) { // rockets bursting one after the other, each time somewhere else
    const time = seconds + b * 1.05, round = Math.floor(time / 2.1), age = time - round * 2.1;
    if (age > 1.3) continue;
    const x = w * (0.15 + 0.7 * noise(round, b)), y = h * (0.08 + 0.3 * noise(b, round + 3));
    pen.globalAlpha = 1 - age / 1.3;
    pen.fillStyle = GLINTS[(round + b) % GLINTS.length];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2, far = (1 - Math.exp(-age * 4)) * (60 + 40 * noise(i, round));
      pen.beginPath(); pen.arc(x + Math.cos(a) * far, y + Math.sin(a) * far + 40 * age * age, 3, 0, Math.PI * 2); pen.fill();
    }
  }
  pen.globalAlpha = 1;
  for (let i = 0; i < (place === 1 ? 55 : 24); i++) {
    const fall = 70 + 110 * noise(i, 1);
    const y = ((noise(i, 2) * (h + 40) + seconds * fall) % (h + 40)) - 20;
    const x = noise(i, 3) * w + Math.sin(seconds * 2 + i) * 18;
    pen.save();
    pen.translate(x, y);
    pen.rotate(seconds * (noise(i, 4) * 6 - 3) + i);
    pen.scale(1, Math.cos(seconds * 5 + i)); // flutters
    pen.fillStyle = GLINTS[i % GLINTS.length];
    pen.fillRect(-4, -7, 8, 14);
    pen.restore();
  }
}

const SCRATCH_ENDS = 2.6; // seconds, then nothing moves any more
const still = matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0, drawn = 0;
function tick(time) {
  let moving = false;
  const late = time - drawn > 30; // about 30 pictures a second are plenty and easy on the battery
  for (const canvas of document.querySelectorAll("canvas[data-anim]")) {
    if (!canvas.getClientRects().length || canvas.done) continue; // not on screen, or finished
    moving = true;
    if (!late) continue;
    const kind = canvas.dataset.anim;
    if (kind === "disco") disco(canvas, still.matches ? 0 : time);
    else if (kind === "play") record(canvas, still.matches ? 0 : time, null);
    else if (kind === "trophy" || kind === "confetti") {
      canvas.since ??= time;
      const seconds = still.matches ? 3 : (time - canvas.since) / 1000;
      if (kind === "confetti") confetti(canvas, seconds, Number(canvas.dataset.place));
      else trophy(canvas, seconds, Number(canvas.dataset.place));
    } else {
      canvas.since ??= time;
      const seconds = still.matches ? SCRATCH_ENDS : (time - canvas.since) / 1000;
      record(canvas, time, seconds);
      canvas.done = seconds >= SCRATCH_ENDS;
    }
  }
  if (late) drawn = time;
  frame = moving && !still.matches ? requestAnimationFrame(tick) : 0;
}
// Call after the page changed: starts whatever is on it.
export function animate() {
  if (!frame) { drawn = -100; frame = requestAnimationFrame(tick); }
}
// Starts the animations inside a box from their beginning.
export function restart(box) {
  for (const canvas of box.querySelectorAll("canvas[data-anim]")) canvas.since = canvas.done = undefined;
  animate();
}
// Plays the scratch from its beginning. "from" is where the playing record just was: the scratched
// one takes over there, at the same angle, and glides to its own place.
export function replay(canvas, from) {
  canvas.since = canvas.done = undefined;
  record(canvas, performance.now(), 0); // never an empty frame in between
  if (from && !still.matches) {
    const to = canvas.getBoundingClientRect();
    const dx = from.x + from.width / 2 - to.x - to.width / 2, dy = from.y + from.height / 2 - to.y - to.height / 2;
    canvas.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` }, { transform: "none" }],
      { duration: 600, easing: "ease-in-out" });
  }
  animate();
}
