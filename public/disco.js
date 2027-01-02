// A slowly turning mirror ball for the wait in the lobby, drawn on <canvas class="disco">.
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

function draw(canvas, time) {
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
  pen.fillRect(cx - 1.5, 0, 3, cy - r);                 // the string
  pen.fillRect(cx - w * 0.03, cy - r - 8, w * 0.06, 12); // its cap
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

  // Spots of light that circle around the ball.
  GLINTS.forEach((color, k) => {
    const a = turn * 0.9 + (k * Math.PI) / 2;
    pen.globalAlpha = 0.25 + 0.45 * Math.abs(Math.sin(a * 2 + k));
    pen.fillStyle = color;
    pen.beginPath();
    pen.arc(cx + Math.cos(a) * w * 0.45, cy + Math.sin(a) * w * 0.17 + (k % 2 ? -1 : 1) * w * 0.14, w * 0.014, 0, Math.PI * 2);
    pen.fill();
    pen.globalAlpha = 1;
  });
}

const still = matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0, drawn = 0;
function tick(time) {
  const canvas = document.querySelector("canvas.disco");
  if (!canvas) { frame = 0; return; } // the lobby is over
  if (time - drawn > 30) {            // about 30 pictures a second are plenty and easy on the battery
    draw(canvas, still.matches ? 0 : time);
    drawn = time;
  }
  frame = still.matches ? 0 : requestAnimationFrame(tick);
}
// Call after the page was drawn: starts the ball if there is one.
export function spinDiscoBall() {
  if (!frame && document.querySelector("canvas.disco")) { drawn = -100; frame = requestAnimationFrame(tick); }
}
