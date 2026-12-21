// The founder: a small blocky figure in the same voxel style as the board.
// Original art drawn in code; each block gets a lit front face and a darker
// side and top so it reads as a little 3D figurine.

export const AVATAR_OPTIONS = {
  hair: ['Crop', 'Long', 'Top bun', 'Curls'],
  hairColor: [['Ink', '#2b2233'], ['Chestnut', '#7a4a2a'], ['Copper', '#c2622d'], ['Wheat', '#e3c27a']],
  glasses: ['None', 'Round', 'Square'],
  top: [['Teal hoodie', '#2fb8a6'], ['Amber tee', '#f2a93b'], ['Violet jacket', '#8b6be0'], ['Moss vest', '#6f9a4a']],
  skin: ['#f6d7c3', '#e8b896', '#c98e66', '#a86d48', '#7d4e32', '#5a3624'],
};

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
  return `rgb(${c.join(',')})`;
};

// Draws the avatar to fill a square canvas (CSS size `px`).
export function drawAvatar(canvas, a, px = canvas.clientWidth || 96) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(px * dpr);
  canvas.height = Math.round(px * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, px, px);
  const u = px / 16; // one voxel
  const d = u * 0.45; // depth of the side faces
  const block = (x, y, w, h, color) => {
    const X = x * u, Y = y * u, W = w * u, H = h * u;
    ctx.fillStyle = shade(color, 0.72); // right side
    ctx.beginPath();
    ctx.moveTo(X + W, Y); ctx.lineTo(X + W + d, Y - d); ctx.lineTo(X + W + d, Y + H - d); ctx.lineTo(X + W, Y + H);
    ctx.fill();
    ctx.fillStyle = shade(color, 1.15); // top
    ctx.beginPath();
    ctx.moveTo(X, Y); ctx.lineTo(X + d, Y - d); ctx.lineTo(X + W + d, Y - d); ctx.lineTo(X + W, Y);
    ctx.fill();
    ctx.fillStyle = color; // front
    ctx.fillRect(X, Y, W, H);
  };
  const skin = AVATAR_OPTIONS.skin[a.skin] || AVATAR_OPTIONS.skin[2];
  const hair = (AVATAR_OPTIONS.hairColor[a.hairColor] || AVATAR_OPTIONS.hairColor[1])[1];
  const top = (AVATAR_OPTIONS.top[a.top] || AVATAR_OPTIONS.top[0])[1];

  // body and arms
  block(4, 11, 8, 5, top);
  block(2.6, 11.6, 1.6, 4.4, shade(top, 0.9).replace('rgb', 'rgb'));
  block(11.8, 11.6, 1.6, 4.4, top);
  if (a.top === 0) block(6.5, 11, 3, 1, shade(top, 0.8)); // hood
  if (a.top === 2) { block(7.6, 11, 0.8, 5, shade(top, 0.75)); } // zip
  if (a.top === 3) block(6, 11, 4, 5, '#e9e4d6'); // shirt under the vest
  if (a.top === 3) { block(4, 11, 2, 5, top); block(10, 11, 2, 5, top); }
  // neck and head
  block(7, 10, 2, 1.2, shade(skin, 0.9));
  if (a.hair === 1) block(3.6, 4, 8.8, 8, hair); // long hair behind
  block(4, 3, 8, 7.4, skin);
  // hair on top
  if (a.hair === 0) { block(4, 2, 8, 2, hair); block(4, 3.6, 1.2, 2, hair); }
  if (a.hair === 1) { block(4, 2, 8, 2.2, hair); block(4, 4, 1.3, 5, hair); block(10.7, 4, 1.3, 5, hair); }
  if (a.hair === 2) { block(4, 2.2, 8, 1.8, hair); block(6.5, 0.4, 3, 2, hair); }
  if (a.hair === 3) for (let i = 0; i < 4; i++) block(3.6 + i * 2.1, 1.6 + (i % 2) * 0.5, 2.3, 2.3, hair);
  // face
  block(5.6, 6.2, 1.2, 1.2, '#1d1a24');
  block(9.2, 6.2, 1.2, 1.2, '#1d1a24');
  block(6.8, 8.6, 2.4, 0.6, shade(skin, 0.7));
  if (a.glasses === 1 || a.glasses === 2) {
    ctx.strokeStyle = '#1d1a24';
    ctx.lineWidth = Math.max(1, u * 0.35);
    for (const cx of [6.2, 9.8]) {
      ctx.beginPath();
      if (a.glasses === 1) ctx.arc(cx * u, 6.8 * u, u * 1.25, 0, Math.PI * 2);
      else ctx.rect((cx - 1.3) * u, 5.6 * u, 2.6 * u, 2.3 * u);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(7.5 * u, 6.7 * u);
    ctx.lineTo(8.5 * u, 6.7 * u);
    ctx.stroke();
  }
}
