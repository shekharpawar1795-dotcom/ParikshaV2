import { writeFileSync } from "node:fs";
let seed = 49;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 740 300"><defs><linearGradient id="sky"><stop stop-color="#fff2dc" stop-opacity="0"/><stop offset="1" stop-color="#ffd594"/></linearGradient><linearGradient id="mist"><stop stop-color="#fff2dc"/><stop offset=".48" stop-color="#fff2dc" stop-opacity="0"/></linearGradient></defs><path fill="url(#sky)" d="M0 0H740V300H0Z"/><circle cx="472" cy="128" r="89" fill="#ffaf49"/>';
function path(d, fill) {
  svg += '<path fill="' + fill + '" d="' + d + '"/>';
}
function rect(x, y, w, h, c) {
  path("M" + x + " " + y + "h" + w + "v" + h + "h-" + w + "Z", c);
}
for (let i = 0; i < 21; i++)
  rect(
    rand() * 730,
    20 + rand() * 125,
    20 + rand() * 109,
    rand() * 3,
    "#fff5d888",
  );
for (let i = 0; i < 8; i++) {
  let x = 230 + rand() * 150,
    y = 35 + rand() * 72;
  path(
    "M" + x + " " + y + "q6 -1 10 4q3 -7 11 -7q-8 3 -10 10q-5 -6 -11 -7",
    "#80391c",
  );
}
function ridge(pts, c, j = 3, trees = 0) {
  let d = "M0 300";
  for (let i = 1; i < pts.length; i++) {
    let [a, b] = pts[i - 1],
      [x, y] = pts[i];
    for (let k = a; k < x; k += 3) {
      let h = b + ((k - a) * (y - b)) / (x - a) + rand() * j;
      d += "L" + k + " " + Math.round(h);
      if (trees && rand() < 0.7)
        svg +=
          '<circle cx="' +
          k +
          '" cy="' +
          Math.round(h) +
          '" r="' +
          (1 + rand() * trees).toFixed(1) +
          '" fill="' +
          c +
          '"/>';
    }
  }
  path(d + "L750 300Z", c);
}
ridge(
  [
    [0, 159],
    [120, 142],
    [186, 169],
    [289, 124],
    [350, 163],
    [430, 152],
    [560, 165],
    [654, 114],
    [693, 114],
    [740, 86],
  ],
  "#f6c174",
);
ridge(
  [
    [0, 194],
    [150, 172],
    [201, 188],
    [340, 144],
    [389, 160],
    [481, 175],
    [627, 164],
    [740, 130],
  ],
  "#eaa65b",
);
ridge(
  [
    [0, 210],
    [225, 215],
    [292, 189],
    [365, 203],
    [550, 185],
    [740, 152],
  ],
  "#db8742",
  5,
);
ridge(
  [
    [0, 275],
    [200, 254],
    [315, 220],
    [387, 201],
    [440, 175],
    [488, 148],
    [584, 115],
    [683, 126],
    [740, 102],
  ],
  "#b95b2a",
  6,
  4,
);
const ink = "#743519",
  dark = "#49261c",
  lit = "#d77931";
function wall(x, y, w, h, c) {
  rect(x, y, w, h, c);
  for (let i = 0; i < w - 3; i += 7) rect(x + i, y - 5, 5, 7, c);
  rect(x, y + 5, w, 2, dark);
  for (let i = 0; i < 80; i++)
    rect(
      Math.floor(x + rand() * (w - 6)),
      Math.floor(y + 9 + rand() * (h - 9)),
      5,
      1,
      "#f9b45044",
    );
}
function tower(x, y, w, h) {
  wall(x, y, w, h, ink);
  rect(x, y, w * 0.39, h, lit);
  rect(x + w * 0.66, y, w * 0.34, h, dark);
  rect(x - 2, y + 6, w + 4, 3, dark);
  for (let i = 6; i < w; i += 12) rect(x + i, y + 13, 3, 7, dark);
}
rect(563, 19, 2, 88, ink);
path("M565 20c-19 9 -31 -10 -63 2l23 4 -32 10c31 -5 43 16 72 4Z", "#ec570a");
wall(481, 117, 260, 66, ink);
wall(536, 95, 69, 65, lit);
tower(510, 105, 33, 55);
tower(600, 90, 38, 85);
path("M558 138v-14q8 -22 17 0v14", dark);
tower(671, 114, 48, 79);
wall(415, 150, 107, 45, lit);
tower(440, 134, 42, 58);
ridge(
  [
    [0, 310],
    [312, 242],
    [396, 193],
    [521, 175],
    [580, 140],
    [610, 151],
    [700, 175],
    [740, 168],
  ],
  ink,
  9,
  5,
);
wall(322, 207, 106, 39, ink);
tower(368, 191, 39, 54);
ridge(
  [
    [0, 308],
    [170, 289],
    [240, 257],
    [338, 240],
    [424, 220],
    [451, 191],
    [515, 185],
    [543, 194],
    [620, 171],
    [677, 209],
    [740, 180],
  ],
  dark,
  8,
  5,
);
path("M365 300l165 -78 -65 10 134 -58 -90 49 60 -11 -138 88", "#bc682e");
ridge(
  [
    [0, 300],
    [160, 294],
    [212, 268],
    [330, 281],
    [420, 306],
    [550, 273],
    [611, 236],
    [740, 208],
  ],
  "#30271f",
  12,
  10,
);
rect(0, 0, 740, 300, "url(#mist)");
writeFileSync("public/fort.svg", svg + "</svg>");
