// Minimal zero-dependency ISO/IEC 18004 QR Code (Byte mode, EC Level M, Versions 1..10) SVG generator.
// Used by Music Remote (PC Player) to render a crisp local scannable pairing QR code with zero external API calls.

// Total codewords & EC codewords per block for EC Level M (Versions 1..10)
// [totalCodewords, ecCodewordsPerBlock, group1Blocks, group1DataCW, group2Blocks, group2DataCW]
const QR_VER_M = [
  null,
  [26,  10, 1, 16, 0, 0],   // V1  (21x21, max 14 bytes)
  [44,  16, 1, 28, 0, 0],   // V2  (25x25, max 26 bytes)
  [70,  26, 1, 44, 0, 0],   // V3  (29x29, max 42 bytes)
  [100, 18, 2, 32, 0, 0],   // V4  (33x33, max 62 bytes)
  [134, 24, 2, 43, 0, 0],   // V5  (37x37, max 84 bytes)
  [172, 16, 4, 27, 0, 0],   // V6  (41x41, max 106 bytes)
  [196, 18, 4, 31, 0, 0],   // V7  (45x45, max 122 bytes)
  [242, 22, 2, 38, 2, 39],  // V8  (49x49, max 152 bytes)
  [292, 22, 3, 36, 2, 37],  // V9  (53x53, max 180 bytes)
  [346, 26, 4, 43, 1, 44]   // V10 (57x57, max 213 bytes)
];

const ALIGN_POS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50]
];

// GF(256) log/exp tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function encodeUtf8Bytes(text) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(text));
  const s = unescape(encodeURIComponent(String(text)));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function pickVersion(byteLen) {
  for (let v = 1; v < QR_VER_M.length; v++) {
    const [, , g1b, g1d, g2b, g2d] = QR_VER_M[v];
    const capData = g1b * g1d + g2b * g2d;
    const countBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= capData * 8) return v;
  }
  throw Error('QR 文本过长，超出版本 10 容量');
}

function buildCodewords(bytes, version) {
  const [, ecLen, g1b, g1d, g2b, g2d] = QR_VER_M[version];
  const totalData = g1b * g1d + g2b * g2d;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCW = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataCW.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (dataCW.length < totalData) {
    dataCW.push(padBytes[pi & 1]);
    pi++;
  }

  // Split into RS blocks and interleave
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1b; i++) {
    const blk = dataCW.slice(offset, offset + g1d);
    offset += g1d;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecLen));
  }
  for (let i = 0; i < g2b; i++) {
    const blk = dataCW.slice(offset, offset + g2d);
    offset += g2d;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecLen));
  }

  const out = [];
  const maxDataLen = Math.max(g1d, g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of ecBlocks) out.push(ec[i]);
  }
  return out;
}

function calcFormatBits(mask) {
  // EC Level M = 00
  const data = (0b00 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function calcVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if (rem & (1 << i)) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskPredicate(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function evaluatePenalty(grid, size) {
  let penalty = 0;
  // Rule 1: adjacent runs >= 5
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r * size + c] === grid[r * size + c - 1]) run++;
      else { if (run >= 5) penalty += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r * size + c] === grid[(r - 1) * size + c]) run++;
      else { if (run >= 5) penalty += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }
  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r * size + c];
      if (v === grid[r * size + c + 1] && v === grid[(r + 1) * size + c] && v === grid[(r + 1) * size + c + 1]) {
        penalty += 3;
      }
    }
  }
  // Rule 4: dark ratio balance
  let dark = 0;
  for (let i = 0; i < grid.length; i++) dark += grid[i];
  const pct = (dark * 100) / grid.length;
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return penalty;
}

export function generateQrMatrix(text) {
  const bytes = encodeUtf8Bytes(text);
  const version = pickVersion(bytes.length);
  const size = 17 + version * 4;
  const codewords = buildCodewords(bytes, version);

  const base = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);
  const setFunc = (r, c, val) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = val ? 1 : 0;
    isFunc[r * size + c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inBox && (border || core));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const align = ALIGN_POS[version];
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      const r0 = align[i], c0 = align[j];
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r0 + dr, c0 + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, 0);
      setFunc(i, 8, 0);
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, 0);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, 0);
  setFunc(size - 8, 8, 1);

  // Version info for Version >= 7
  if (version >= 7) {
    const vBits = calcVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFunc(r, c, bit);
      setFunc(c, r, bit);
    }
  }

  // Place data bits in upward/downward 2-column zigzag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((size - 1 - right) >> 1) % 2 === 0;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let colOff = 0; colOff < 2; colOff++) {
        const c = right - colOff;
        const idx = r * size + c;
        if (isFunc[idx]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
        }
        base[idx] = bit;
        bitIdx++;
      }
    }
  }

  // Pick lowest-penalty mask (0..7)
  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = base.slice();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (!isFunc[idx] && maskPredicate(mask, r, c)) grid[idx] ^= 1;
      }
    }
    const fmt = calcFormatBits(mask);
    // Write format bits around top-left and split bottom-left / top-right
    const writeFmt = (r, c, b) => { grid[r * size + c] = b; };
    for (let i = 0; i <= 5; i++) writeFmt(8, i, (fmt >>> (14 - i)) & 1);
    writeFmt(8, 7, (fmt >>> 8) & 1);
    writeFmt(8, 8, (fmt >>> 7) & 1);
    writeFmt(7, 8, (fmt >>> 6) & 1);
    for (let i = 0; i <= 5; i++) writeFmt(5 - i, 8, (fmt >>> (5 - i)) & 1);

    for (let i = 0; i < 8; i++) writeFmt(8, size - 1 - i, (fmt >>> i) & 1);
    for (let i = 0; i < 7; i++) writeFmt(size - 7 + i, 8, (fmt >>> (14 - i)) & 1);

    const score = evaluatePenalty(grid, size);
    if (score < bestScore) {
      bestScore = score;
      bestGrid = grid;
    }
  }
  return {size, version, modules: bestGrid};
}

export function renderQrSvg(text, {quietZone = 4, darkColor = '#0a0f1c', lightColor = '#ffffff'} = {}) {
  const {size, modules} = generateQrMatrix(text);
  const full = size + quietZone * 2;
  let d = '';
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r * size + c]) { c++; continue; }
      const start = c;
      while (c < size && modules[r * size + c]) c++;
      d += `M${start + quietZone},${r + quietZone}h${c - start}v1h-${c - start}z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges" role="img" aria-label="配对二维码"><rect width="${full}" height="${full}" fill="${lightColor}"/><path d="${d}" fill="${darkColor}"/></svg>`;
}
