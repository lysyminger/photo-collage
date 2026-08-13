/* layout.js — 自动排列算法（多算法可选）
   fill=true 时优先铺满可用区域，并在照片框内部裁切；完整照片框不得被推出画布。
   fill=false 时保留当前取景比例，把全部照片框放进画布并居中。 */
"use strict";

// 保留用户已做的裁切比例（未裁切时即原始宽高比）
const lAR = l => l.sw / l.sh;
const MIN_LAYOUT_SIZE = 1;

// 在极小画布或图片很多时自动收紧间距，避免格子宽高变成 0 或负数。
function safeGap(gap, ...axes) {
  let result = Math.max(0, gap);
  for (const [span, slots] of axes) {
    if (slots <= 1) continue;
    const limit = (span - slots * MIN_LAYOUT_SIZE) / (slots - 1);
    result = Math.min(result, Math.max(0, limit));
  }
  return result;
}

const LAYOUTS = {
  justified: {
    name: "等高行 · 杂志式",
    desc: "每行等高、逐行居中，像杂志排版，横竖混排最自然",
    fn: layoutJustified,
  },
  grid: {
    name: "等大网格",
    desc: "格子等大、自动算行列数并铺满画布，照片裁切填满格子，最整齐",
    fn: layoutGrid,
  },
  masonry: {
    name: "瀑布流 · 等宽列",
    desc: "多列等宽、按原比例堆叠，像 Pinterest 信息流",
    fn: layoutMasonry,
  },
  row: {
    name: "单行横排",
    desc: "所有照片排成一行、占满宽度，等高（单行天然不填满高度）",
    fn: layoutRow,
  },
  column: {
    name: "单列竖排",
    desc: "所有照片排成一列、占满高度，等宽（单列天然不填满宽度）",
    fn: layoutColumn,
  },
  topLandscape: {
    name: "上横下竖",
    desc: "横图（含方图）排上、竖图排下，上下按图片数比例分配高度",
    fn: (ls, cfg) => layoutSplit(ls, cfg, true),
  },
  topPortrait: {
    name: "上竖下横",
    desc: "竖图排上、横图（含方图）排下，上下按图片数比例分配高度",
    fn: (ls, cfg) => layoutSplit(ls, cfg, false),
  },
};

// 分发器：读下拉框当前值与「填满画布」开关。签名保持 autoLayout(pushHist)。
function autoLayout(pushHist = true) {
  const ls0 = state.layers;
  if (!ls0.length) return toast("先添加照片");
  if (pushHist) pushHistory();
  const algo = $("layoutAlgo") ? $("layoutAlgo").value : "justified";
  const maxMargin = Math.max(0, Math.floor((Math.min(state.W, state.H) - 50) / 2));
  const M = clamp(state.margin, 0, maxMargin);
  if (M !== state.margin) {
    state.margin = M;
    if ($("margin")) $("margin").value = M;
    if ($("marginV")) $("marginV").textContent = M;
  }
  const gap = state.gap;
  const W = state.W - 2 * M, H = state.H - 2 * M;
  const fill = $("fillOn") ? $("fillOn").checked : true;
  // 按当前画布上的「阅读顺序」排一份副本再套算法，手动拖动/交换后的顺序得以保留
  const ls = [...ls0].sort(algo === "masonry" ? masonryReadingOrder : readingOrder);
  (LAYOUTS[algo] || LAYOUTS.justified).fn(ls, { W, H, gap, M, fill });
  render();
}

// 阅读顺序：先上后下；同一行内先左后右（行容差取较矮图的一半高，容差下限 20）
function readingOrder(a, b) {
  const dy = (a.y + a.h / 2) - (b.y + b.h / 2);
  const tol = Math.max(20, Math.min(a.h, b.h) * 0.5);
  if (Math.abs(dy) > tol) return dy;
  return (a.x + a.w / 2) - (b.x + b.w / 2);
}

// 瀑布流按顶部位置读取；其贪心放置的顶部坐标单调递增，因此重复排列保持稳定。
function masonryReadingOrder(a, b) {
  const dy = a.y - b.y;
  return dy !== 0 ? dy : a.x - b.x;
}

// 求包围盒 → 安全缩放到画布内 → 居中 → 加边距偏移
function fitBox(ls, W, H, M, fill) {
  if (!ls.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of ls) {
    minX = Math.min(minX, l.x); minY = Math.min(minY, l.y);
    maxX = Math.max(maxX, l.x + l.w); maxY = Math.max(maxY, l.y + l.h);
  }
  const bw = maxX - minX, bh = maxY - minY;
  if (!(bw > 0) || !(bh > 0)) return;
  // fill 只负责把整体尽量放大，不能再用 cover 把完整照片框推出画布。
  const f = fill ? Math.min(W / bw, H / bh) : Math.min(1, W / bw, H / bh);
  const ox = M + (W - bw * f) / 2 - minX * f;
  const oy = M + (H - bh * f) / 2 - minY * f;
  for (const l of ls) { l.x = l.x * f + ox; l.y = l.y * f + oy; l.w *= f; l.h *= f; }
}

// 把图层裁切区域设为按 boxAR 铺满（等比裁切，不变形，逻辑同 fillFrame）
function coverTo(l, boxAR) {
  const srcAR = l.nw / l.nh;
  if (srcAR > boxAR) {
    l.sh = l.nh; l.sw = l.nh * boxAR; l.sx = (l.nw - l.sw) / 2; l.sy = 0;
  } else {
    l.sw = l.nw; l.sh = l.nw / boxAR; l.sx = 0; l.sy = (l.nh - l.sh) / 2;
  }
}

// 1) 等高行 · 杂志式（逐行居中；填满时铺满高度、可能轻微裁边）
function layoutJustified(ls, { W, H, gap, M, fill }) {
  const totalAR = ls.reduce((a, l) => a + lAR(l), 0);
  const targetH = Math.sqrt((W * H) / totalAR);

  const rows = [];
  let row = [], sumAR = 0;
  for (const l of ls) {
    row.push(l); sumAR += lAR(l);
    if (sumAR * targetH >= W) { rows.push({ row, sumAR }); row = []; sumAR = 0; }
  }
  if (row.length) rows.push({ row, sumAR, last: true });

  gap = safeGap(gap, [H, rows.length], ...rows.map(r => [W, r.row.length]));

  const naturalHeights = rows.map(r => (W - gap * (r.row.length - 1)) / r.sumAR);
  if (fill) {
    const usableH = H - gap * (rows.length - 1);
    const totalNaturalH = naturalHeights.reduce((a, h) => a + h, 0);
    let y = M;
    rows.forEach((r, ri) => {
      const h = usableH * naturalHeights[ri] / totalNaturalH;
      const usableW = W - gap * (r.row.length - 1);
      let x = M;
      for (const l of r.row) {
        const w = usableW * lAR(l) / r.sumAR;
        l.x = x; l.y = y; l.w = w; l.h = h;
        coverTo(l, w / h);
        x += w + gap;
      }
      y += h + gap;
    });
    return;
  }

  let y = 0;
  rows.forEach((r, ri) => {
    const gaps = gap * (r.row.length - 1);
    let h = naturalHeights[ri];
    if (r.last) h = Math.min(h, targetH * 1.15);
    let x = 0;
    for (const l of r.row) {
      l.x = x; l.y = y; l.h = h; l.w = h * lAR(l);
      x += l.w + gap;
    }
    r.rowW = x - gap;
    y += h + gap;
  });
  const totalH = y - gap;

  // 适应模式只缩不放，并保持每张照片现有的取景比例。
  const bw = Math.max(...rows.map(r => r.rowW));
  const f = Math.min(1, W / bw, H / totalH);
  const oy = M + (H - totalH * f) / 2;
  for (const r of rows) {
    const ox = M + (W - r.rowW * f) / 2;
    for (const l of r.row) {
      l.x = l.x * f + ox; l.y = l.y * f + oy;
      l.w *= f; l.h *= f;
    }
  }
}

// 2) 等大网格：行列数自动，最后一行拉宽铺满，整幅始终满画布
function layoutGrid(ls, { W, H, gap, M, fill }) {
  const n = ls.length;
  const cols = clamp(Math.round(Math.sqrt(n * W / H)), 1, n);
  const rows = Math.ceil(n / cols);
  gap = safeGap(gap, [W, cols], [H, rows]);
  const colW = (W - (cols - 1) * gap) / cols;
  const rowH = (H - (rows - 1) * gap) / rows;
  const lastCount = n % cols || cols;
  const wideLast = lastCount < cols ? (W - (lastCount - 1) * gap) / lastCount : colW;
  ls.forEach((l, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    const w = r === rows - 1 ? wideLast : colW;
    l.x = M + c * (w + gap); l.y = M + r * (rowH + gap);
    l.w = w; l.h = rowH;
    coverTo(l, w / rowH);
  });
}

// 3) 瀑布流 · 等宽列：贪心放进当前最短的列
function layoutMasonry(ls, { W, H, gap, M, fill }) {
  const n = ls.length;
  const cols = clamp(Math.round(Math.sqrt(n * W / H)), 1, Math.min(5, n));
  gap = safeGap(gap, [W, cols]);
  const colW = (W - (cols - 1) * gap) / cols;
  const colX = Array.from({ length: cols }, (_, c) => c * (colW + gap));
  const colH = new Array(cols).fill(0);
  for (const l of ls) {
    let c = 0;
    for (let i = 1; i < cols; i++) if (colH[i] < colH[c]) c = i;
    l.x = colX[c]; l.y = colH[c];
    l.w = colW; l.h = colW / lAR(l);
    colH[c] += l.h + gap;
  }
  fitBox(ls, W, H, M, fill);
}

// 4) 单行横排：天然只占满宽度，竖向居中（不参与铺满，避免把照片裁成竖条）
function layoutRow(ls, { W, H, gap, M }) {
  gap = safeGap(gap, [W, ls.length]);
  const sumAR = ls.reduce((a, l) => a + lAR(l), 0);
  const h = (W - (ls.length - 1) * gap) / sumAR;
  let x = 0;
  for (const l of ls) {
    l.x = x; l.y = 0; l.h = h; l.w = h * lAR(l);
    x += l.w + gap;
  }
  fitBox(ls, W, H, M, false);
}

// 5) 单列竖排：天然只占满高度，横向居中（不参与铺满，避免把照片裁成横条）
function layoutColumn(ls, { W, H, gap, M }) {
  gap = safeGap(gap, [H, ls.length]);
  const sumInvAR = ls.reduce((a, l) => a + 1 / lAR(l), 0);
  const w = (H - (ls.length - 1) * gap) / sumInvAR;
  let y = 0;
  for (const l of ls) {
    l.x = 0; l.y = y; l.w = w; l.h = w / lAR(l);
    y += l.h + gap;
  }
  fitBox(ls, W, H, M, false);
}

// 等高行排到「自然尺寸」：填满宽度 W、顶部对齐 (0,0)，返回总高度（供上下分栏用）
function justifiedNatural(ls, W, gap) {
  const totalAR = ls.reduce((a, l) => a + lAR(l), 0);
  const targetH = Math.sqrt((W * W) / totalAR);
  const rows = [];
  let row = [], sumAR = 0;
  for (const l of ls) {
    row.push(l); sumAR += lAR(l);
    if (sumAR * targetH >= W) { rows.push({ row, sumAR }); row = []; sumAR = 0; }
  }
  if (row.length) rows.push({ row, sumAR, last: true });
  gap = safeGap(gap, ...rows.map(r => [W, r.row.length]));
  let y = 0;
  for (const r of rows) {
    const gaps = gap * (r.row.length - 1);
    const h = (W - gaps) / r.sumAR;   // 每行都拉满宽度（自然尺寸）
    let x = 0;
    for (const l of r.row) { l.x = x; l.y = y; l.h = h; l.w = h * lAR(l); x += l.w + gap; }
    y += h + gap;
  }
  return y - gap;
}

// 6/7) 上下分栏：横图区 + 竖图区（或反之），各自等高行排到自然尺寸后上下堆叠，再整体铺满/适应
function layoutSplit(ls, { W, H, gap, M, fill }, landscapeTop) {
  const top = [], bottom = [];
  for (const l of ls) {
    if (landscapeTop ? orientationOf(l) !== "portrait" : orientationOf(l) === "portrait") top.push(l);
    else bottom.push(l);
  }
  if (!top.length || !bottom.length) return layoutJustified(ls, { W, H, gap, M, fill });
  const sectionGap = safeGap(gap, [H, 2]);
  if (fill) {
    const usableH = H - sectionGap;
    const topBoxH = usableH * top.length / ls.length;
    const bottomBoxH = usableH - topBoxH;
    layoutJustified(top, { W, H: topBoxH, gap, M: 0, fill: true });
    layoutJustified(bottom, { W, H: bottomBoxH, gap, M: 0, fill: true });
    for (const l of top) { l.x += M; l.y += M; }
    for (const l of bottom) { l.x += M; l.y += M + topBoxH + sectionGap; }
    return;
  }
  const topH = justifiedNatural(top, W, gap);
  const bottomH = justifiedNatural(bottom, W, gap);
  for (const l of bottom) l.y += topH + sectionGap;   // 底栏下移到顶栏之下
  fitBox([...top, ...bottom], W, H, M, false);
}
