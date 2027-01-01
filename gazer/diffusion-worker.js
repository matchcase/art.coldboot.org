const MODEL = 'Xenova/distilbert-base-uncased';
const STEPS = 6;
const WAVE_PACE_MS = 180;
const grammar = new Set(('a an the my your his her its our their this that these those ' +
  'i you he she it we they me him us them who what which whose each every some all ' +
  'and or but if when while as at by for from after before between beyond with without ' +
  'of in on out to into through against over under up down off about than until ' +
  'is am are was were be been being do does did has have had can could should would will ' +
  'not no so there here then how where why').split(' '));

let tokenizer, model, Model, device;
let vocabulary, valid;
let recent = [];
let active = null;
const post = (type, data = {}) => self.postMessage({ type, ...data });

function progress(event) {
  if (event.status === 'progress' && event.file.endsWith('.onnx') && event.total > 0) {
    const frac = Math.min(1, event.loaded / event.total);
    post('progress', { percent: Math.min(88, Math.round(14 + frac * 74)) });
  } else if (event.status === 'done' && event.file.endsWith('.onnx')) {
    post('progress', { percent: 90 });
  }
}

async function load(backend, dtype) {
  model = await Model.from_pretrained(MODEL, {
    dtype, device: backend, progress_callback: progress,
  });
  device = backend;
  post('progress', { percent: 100 });
  post('ready', { device: device === 'webgpu' ? 'WebGPU' : 'WASM' });
}

async function init() {
  post('progress', { percent: 4 });
  const library = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
  post('progress', { percent: 8 });
  const { env, AutoTokenizer, AutoModelForMaskedLM } = library;
  env.allowLocalModels = false;
  env.useBrowserCache = 'caches' in self;
  env.backends.onnx.wasm.numThreads = self.crossOriginIsolated
    ? Math.min(4, navigator.hardwareConcurrency || 2)
    : 1;
  Model = AutoModelForMaskedLM;
  tokenizer = await AutoTokenizer.from_pretrained(MODEL);
  post('progress', { percent: 14 });
  vocabulary = tokenizer.model.vocab;
  valid = vocabulary.flatMap((word, id) => /^[a-z]{2,}$/.test(word) ? [id] : []);

  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (adapter && !adapter.isFallbackAdapter && !adapter.info?.isFallbackAdapter) {
    for (const dtype of ['fp16', 'q4f16']) {
      try {
        await load('webgpu', dtype);
        return;
      } catch (error) {
        console.warn(`WebGPU (${dtype}) unavailable, trying fallback.`, error);
      }
    }
  }
  await load('wasm', 'q8');
}

async function forward(inputs) {
  try {
    return await model(inputs);
  } catch (error) {
    // Some adapters create a session but cannot execute all ops.
    if (device !== 'webgpu') throw error;
    await model.dispose().catch(() => {});
    await load('wasm', 'q8');
    return model(inputs);
  }
}

// Keep the strongest fixations, extending each into a short phrase. With few
// fixations, distribute the rest of the context throughout the passage.
function selectAnchors(words, heat) {
  const budget = Math.round(words.length * .30);
  const order = words.map((_, i) => i).sort((a, b) => heat[b] - heat[a]);
  const watched = order.filter(i => heat[i] >= .12).slice(0, budget);
  const anchors = new Set(watched);
  for (const i of watched) {
    for (const j of [i - 1, i + 1]) {
      if (anchors.size < budget && words[j] && !words[Math.min(i, j)].punctuation) anchors.add(j);
    }
  }
  // Prefer the middle of a run of missing words so clues remain on both sides.
  while (anchors.size < budget) {
    let best = -1, score = -1;
    for (let i = 0; i < words.length; i++) {
      if (anchors.has(i)) continue;
      const distance = Math.min(i + 1, words.length - i, ...Array.from(anchors, j => Math.abs(j - i)));
      const weight = distance + heat[i] + (grammar.has(words[i].key) ? 0 : .25);
      if (weight > score) { best = i; score = weight; }
    }
    anchors.add(best);
  }
  return anchors;
}

// Compute the full valid-vocabulary normalizer while keeping only the
// leading candidates for nucleus sampling. Confidence compares positions
// before truncation, including the mass outside the top k.
function distribution(logits, position, words, penalties) {
  const { index, offset } = position;
  const left = words[index - 1]?.key;
  const right = words[index + 1]?.key;
  const start = offset * logits.dims[2];
  const data = logits.data;
  const top = [];
  let sum = 0;
  for (const id of valid) {
    const key = vocabulary[id];
    if (key === left || key === right) continue;
    const mass = Math.exp((data[start + id] - penalties[id]) / .87);
    sum += mass;
    if (top.length === 24 && mass <= top[23].mass) continue;
    let at = top.length;
    while (at && mass > top[at - 1].mass) at--;
    top.splice(at, 0, { key, id, mass });
    if (top.length > 24) top.pop();
  }
  if (!Number.isFinite(sum) || !sum) throw new Error('Invalid word probabilities');
  return { ...position, top, confidence: top[0].mass / sum, sum };
}

function sample(row, words, used) {
  const { index, top, sum } = row;
  const pool = [];
  let total = 0;
  for (const token of top) {
    if (token.key === words[index - 1]?.key || token.key === words[index + 1]?.key) continue;
    const weight = token.mass * (used.has(token.id) ? .08 : 1);
    pool.push({ token, weight });
    total += weight;
    if (total >= sum * .82) break;
  }
  let threshold = Math.random() * total;
  for (const { token, weight } of pool) {
    threshold -= weight;
    if (threshold <= 0) return token;
  }
  return pool[0].token;
}

async function rewrite({ id, passage, heat }) {
  const words = passage.map(text => {
    const [, word, punctuation] = /^([A-Za-z]+)([.,]?)$/.exec(text);
    return { key: word.toLowerCase(), capital: /^[A-Z]/.test(word), punctuation };
  });
  const anchors = selectAnchors(words, heat);
  // Grammatical glue is independent of the attention budget. The minimum
  // mask count keeps all six calls meaningful even after many rewrites.
  const free = words.map((_, i) => i).filter(i => !anchors.has(i));
  const masked = new Set(free.filter(i => !grammar.has(words[i].key)));
  for (const i of free) {
    if (masked.size >= STEPS) break;
    masked.add(i);
  }
  const text = words.map((word, i) =>
    (masked.has(i) ? tokenizer.mask_token : word.key) + word.punctuation).join(' ');
  const inputs = tokenizer(text);
  const ids = inputs.input_ids.data;
  const indices = [...masked].sort((a, b) => a - b);
  let pending = [];
  ids.forEach((token, offset) => {
    if (Number(token) === tokenizer.mask_token_id) pending.push({ index: indices[pending.length], offset });
  });
  if (pending.length !== masked.size) throw new Error('Mask alignment failed');
  post('mask', { id, indices, anchors: [...anchors] });

  const penalties = new Float32Array(vocabulary.length);
  for (const key of grammar) penalties[tokenizer.model.tokens_to_ids.get(key)] = 2.4;
  for (const token of recent) penalties[token] = 1.3;
  for (const { key } of words) {
    if (!grammar.has(key)) penalties[tokenizer.model.tokens_to_ids.get(key)] = 1.6;
  }
  const generated = [];
  for (let step = 1; step <= STEPS; step++) {
    const start = performance.now();
    const { logits } = await forward(inputs);
    if (active !== id) { logits.dispose(); return; }
    const ranked = pending.map(pos => distribution(logits, pos, words, penalties))
      .sort((a, b) => b.confidence - a.confidence);
    logits.dispose();
    const count = Math.ceil(pending.length / (STEPS - step + 1));
    const changes = [];
    const used = new Set();
    for (const row of ranked.slice(0, count)) {
      const { key, id: token, mass } = sample(row, words, used);
      if (!grammar.has(key)) {
        penalties[token] += 2.8;
        generated.push(token);
        used.add(token);
      }
      const word = words[row.index];
      word.key = key;
      ids[row.offset] = BigInt(token);
      const surface = word.capital ? key[0].toUpperCase() + key.slice(1) : key;
      changes.push({ index: row.index, text: surface + word.punctuation, probability: mass / row.sum });
    }
    pending = ranked.slice(count).map(({ index, offset }) => ({ index, offset }));
    // On fast devices leave enough time for the previous wave to resolve.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, WAVE_PACE_MS - (performance.now() - start))));
    if (active !== id) return;
    post('wave', { id, changes, step, done: !pending.length });
  }
  recent = generated.slice(-48);
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') await init();
    if (data.type === 'reset') { active = null; recent = []; }
    if (data.type === 'rewrite') {
      active = data.id;
      await rewrite(data);
    }
  } catch (error) {
    console.warn('DistilBERT unavailable.', error);
    post('failed', { id: data.id });
  }
};
