"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unterminated function ${name}`);
}

function loadLayout() {
  const controls = {
    layoutAlgo: { value: "justified" },
    fillOn: { checked: true },
    margin: { value: 0 },
    marginV: { textContent: "0" },
  };
  const context = {
    Math,
    state: { W: 2160, H: 1620, layers: [], gap: 24, margin: 0 },
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    orientationOf: l => {
      const ar = l.nw / l.nh;
      return ar > 1.08 ? "landscape" : ar < 0.92 ? "portrait" : "square";
    },
    $: id => controls[id] || null,
    toast() {},
    pushHistory() {},
    render() {},
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(ROOT, "js/layout.js"), "utf8");
  vm.runInContext(source + `
    globalThis.__layout = {
      autoLayout, readingOrder, masonryReadingOrder,
      layoutJustified, layoutGrid, layoutMasonry,
      layoutRow, layoutColumn, layoutSplit
    };`, context);
  return { context, controls, api: context.__layout };
}

const FIXTURES = [
  ["h1.jpg", 3000, 2000],
  ["h2.jpg", 2400, 1600],
  ["v1.jpg", 2000, 3000],
  ["v2.jpg", 1600, 2400],
  ["sq1.jpg", 2000, 2000],
  ["pano.jpg", 4000, 1200],
];

function makeLayers(defs = FIXTURES) {
  return defs.map(([name, nw, nh], i) => ({
    name, nw, nh, sx: 0, sy: 0, sw: nw, sh: nh,
    x: 40 + i * 36, y: 1000, w: nw * 0.1, h: nh * 0.1,
  }));
}

function algorithms(api) {
  return {
    justified: api.layoutJustified,
    grid: api.layoutGrid,
    masonry: api.layoutMasonry,
    row: api.layoutRow,
    column: api.layoutColumn,
    topLandscape: (ls, cfg) => api.layoutSplit(ls, cfg, true),
    topPortrait: (ls, cfg) => api.layoutSplit(ls, cfg, false),
  };
}

function assertGeometry(layers, { W, H, M }) {
  for (const layer of layers) {
    for (const key of ["x", "y", "w", "h", "sx", "sy", "sw", "sh"])
      assert.ok(Number.isFinite(layer[key]), `${layer.name}.${key} must be finite`);
    assert.ok(layer.w > 0 && layer.h > 0, `${layer.name} must have a positive frame`);
    assert.ok(layer.sw > 0 && layer.sh > 0, `${layer.name} must have a positive source crop`);
    assert.ok(layer.sx >= -1e-7 && layer.sy >= -1e-7, `${layer.name} crop starts in source`);
    assert.ok(layer.sx + layer.sw <= layer.nw + 1e-6, `${layer.name} crop stays within source width`);
    assert.ok(layer.sy + layer.sh <= layer.nh + 1e-6, `${layer.name} crop stays within source height`);
    assert.ok(Math.abs(layer.w / layer.h - layer.sw / layer.sh) < 1e-7, `${layer.name} keeps its ratio invariant`);
    assert.ok(layer.x >= M - 1e-6 && layer.y >= M - 1e-6, `${layer.name} starts inside canvas`);
    assert.ok(layer.x + layer.w <= M + W + 1e-6, `${layer.name} ends inside canvas width`);
    assert.ok(layer.y + layer.h <= M + H + 1e-6, `${layer.name} ends inside canvas height`);
  }
}

test("all layouts keep the six representative photos inside the canvas", () => {
  const { api } = loadLayout();
  for (const fill of [false, true]) {
    for (const [name, layout] of Object.entries(algorithms(api))) {
      const layers = makeLayers();
      const cfg = { W: 2160, H: 1620, M: 0, gap: 24, fill };
      layout(layers, cfg);
      assertGeometry(layers, cfg, `${name} fill=${fill}`);
    }
  }
});

test("valid spacing controls never create negative or off-canvas geometry", () => {
  const { api } = loadLayout();
  const cases = [
    [100, 100, 0, 24, 60],
    [100, 100, 25, 120, 60],
    [300, 100, 0, 120, 20],
    [2160, 1620, 200, 120, 60],
  ];
  for (const layout of Object.values(algorithms(api))) {
    for (const [canvasW, canvasH, M, gap, count] of cases) {
      const defs = Array.from({ length: count }, (_, i) => [`${i}.jpg`, 100 + (i % 9) * 100, 1000]);
      const layers = makeLayers(defs);
      const cfg = { W: canvasW - 2 * M, H: canvasH - 2 * M, M, gap, fill: true };
      layout(layers, cfg);
      assertGeometry(layers, cfg);
    }
  }
});

test("auto layout clamps margin when the requested margin cannot fit", () => {
  const { context, controls, api } = loadLayout();
  context.state.W = 100;
  context.state.H = 100;
  context.state.margin = 200;
  context.state.layers = makeLayers().slice(0, 1);
  controls.layoutAlgo.value = "grid";
  api.autoLayout(false);
  assert.equal(context.state.margin, 25);
  assert.equal(controls.margin.value, 25);
  assertGeometry(context.state.layers, { W: 50, H: 50, M: 25 });
});

test("masonry layout is stable when auto layout is repeated", () => {
  const { api } = loadLayout();
  let seed = 123456789;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let trial = 0; trial < 300; trial++) {
    const count = 3 + Math.floor(random() * 18);
    const defs = Array.from({ length: count }, (_, i) => [`${i}.jpg`, 100 + (i % 9) * 100, 1000]);
    const layers = makeLayers(defs);
    for (const layer of layers) {
      layer.x = random() * 1800;
      layer.y = random() * 1300;
    }
    const cfg = { W: 2160, H: 1620, M: 0, gap: 24, fill: true };
    const pass = () => {
      const sorted = [...layers].sort(api.masonryReadingOrder);
      api.layoutMasonry(sorted, cfg);
      return sorted.map(layer => layer.name);
    };
    pass();
    assert.deepEqual(pass(), pass());
  }
});

test("image imports preserve file selection order despite decode timing", async () => {
  const source = fs.readFileSync(path.join(ROOT, "js/ui.js"), "utf8");
  const addFilesSource = extractFunction(source, "addFiles");
  class FakeImage {
    set src(file) {
      setTimeout(() => {
        this.naturalWidth = file.nw;
        this.naturalHeight = file.nh;
        file.fail ? this.onerror() : this.onload();
      }, file.delay);
    }
  }
  const history = [];
  let autoLayouts = 0;
  const context = {
    setTimeout,
    window: {},
    URL: { createObjectURL: file => file, revokeObjectURL() {} },
    Image: FakeImage,
    state: { W: 2160, H: 1620, layers: [] },
    selection: [],
    pushHistory: () => history.push("push"),
    toast() {},
    $: () => ({ checked: true }),
    updateSelUI() {},
    updateLayerList() {},
    render() {},
    autoLayout: () => autoLayouts++,
    makePreview() {},
  };
  vm.createContext(context);
  vm.runInContext(addFilesSource + ";globalThis.__addFiles = addFiles;", context);
  const files = [
    { name: "first-slow.jpg", type: "image/jpeg", delay: 30, nw: 3000, nh: 2000 },
    { name: "second-fast.jpg", type: "image/jpeg", delay: 5, nw: 2000, nh: 3000 },
    { name: "third-medium.jpg", type: "image/jpeg", delay: 15, nw: 2000, nh: 2000 },
  ];
  context.__addFiles(files);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(context.state.layers.map(layer => layer.name), files.map(file => file.name));
  assert.equal(history.length, 1);
  assert.equal(autoLayouts, 1);
});

test("spacing history is captured before gap and margin change", () => {
  const source = fs.readFileSync(path.join(ROOT, "js/ui.js"), "utf8");
  const fnSource = extractFunction(source, "updateLayoutSpacing");
  const controls = {
    gap: { value: "50" }, gapV: { textContent: "" },
    margin: { value: "80" }, marginV: { textContent: "" },
  };
  const snapshots = [];
  const context = {
    state: { gap: 24, margin: 0, layers: [{}] },
    $: id => controls[id],
    pushHistory: () => snapshots.push({ gap: context.state.gap, margin: context.state.margin }),
    autoLayout() {},
  };
  vm.createContext(context);
  vm.runInContext(fnSource + ";globalThis.__update = updateLayoutSpacing;", context);
  context.__update("gap");
  context.__update("margin");
  assert.deepEqual(snapshots, [{ gap: 24, margin: 0 }, { gap: 50, margin: 0 }]);
});

test("touch and pen use the composition mode switch for cropped photos", () => {
  const source = fs.readFileSync(path.join(ROOT, "js/interact.js"), "utf8");
  const fnSource = extractFunction(source, "dragModeFor");
  const context = { panMode: false };
  vm.createContext(context);
  vm.runInContext(fnSource + ";globalThis.__mode = dragModeFor;", context);
  assert.equal(context.__mode(true, true, { pointerType: "mouse", altKey: false }), "pan");
  assert.equal(context.__mode(true, true, { pointerType: "mouse", altKey: true }), "move");
  assert.equal(context.__mode(true, true, { pointerType: "touch", altKey: false }), "move");
  assert.equal(context.__mode(true, true, { pointerType: "pen", altKey: false }), "move");
  context.panMode = true;
  assert.equal(context.__mode(true, true, { pointerType: "touch", altKey: false }), "pan");
});

test("fill canvas is disabled by default and restore action is available", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /id="restoreArrangeBtn"/);
  const fillInput = html.match(/<input[^>]+id="fillOn"[^>]*>/);
  assert.ok(fillInput, "fill canvas checkbox must exist");
  assert.doesNotMatch(fillInput[0], /\schecked(?:\s|>|=)/);
});

test("restore action clears every crop, disables fill, and auto arranges", () => {
  const source = fs.readFileSync(path.join(ROOT, "js/ui.js"), "utf8");
  const fnSource = extractFunction(source, "restoreOriginalSizesAndArrange");
  const fillOn = { checked: true };
  const calls = { history: 0, layouts: [], layers: 0, toasts: [] };
  const context = {
    state: {
      layers: [
        { nw: 3000, nh: 2000, sx: 500, sy: 0, sw: 2000, sh: 2000 },
        { nw: 2000, nh: 3000, sx: 0, sy: 400, sw: 2000, sh: 2200 },
      ],
    },
    $: id => id === "fillOn" ? fillOn : null,
    pushHistory: () => calls.history++,
    autoLayout: pushHistory => calls.layouts.push(pushHistory),
    updateLayerList: () => calls.layers++,
    toast: message => calls.toasts.push(message),
  };
  vm.createContext(context);
  vm.runInContext(fnSource + ";globalThis.__restore = restoreOriginalSizesAndArrange;", context);
  context.__restore();
  assert.equal(fillOn.checked, false);
  assert.equal(calls.history, 1);
  assert.deepEqual(calls.layouts, [false]);
  assert.equal(calls.layers, 1);
  assert.equal(calls.toasts.length, 1);
  for (const layer of context.state.layers) {
    assert.equal(layer.sx, 0);
    assert.equal(layer.sy, 0);
    assert.equal(layer.sw, layer.nw);
    assert.equal(layer.sh, layer.nh);
  }
});
