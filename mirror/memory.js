import {SIZE, exposure} from './canonical.js';

async function pixels(path) {
  const image = new Image();
  image.src = path;
  await image.decode();
  const ctx = new OffscreenCanvas(SIZE, SIZE).getContext('2d');
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

export function gallery() {
  return Promise.all([0,1,2].map(async i => {
    const path = new URL('./gallery/' + i, import.meta.url).href;
    const [rgb, relief, shape] = await Promise.all([
      pixels(path + '.webp'), pixels(path + '.png'), fetch(path + '.json').then(r => r.json())
    ]);
    const photo = new Uint8Array(SIZE*SIZE*3);
    for (let p = 0, i = 0; p < photo.length; p += 3, i += 4) {
      photo[p] = rgb[i];
      photo[p+1] = rgb[i+1];
      photo[p+2] = rgb[i+2];
    }
    return {photo, gains:exposure(photo), relief, shape:Float32Array.from(shape)};
  }));
}

// Only keep the keys resident. Read the particular contributors needed for
// each synthesis, even after years of visitors on a single installation.
function openStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mirror-gallery', 2);
    request.onupgradeneeded = ({oldVersion}) => {
      // Version 1 contained irreversible single-channel captures.
      if (oldVersion === 1) request.result.deleteObjectStore('portraits');
      request.result.createObjectStore('portraits', {autoIncrement:true});
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

export class Memory {
  constructor(seeds) {
    this.seeds = seeds;
    this.keys = [];
    this.temporary = [];
  }
  async open() {
    try {
      this.db = await openStore();
      this.keys = await this.transaction('getAllKeys');
    } catch {
      this.db = null;
    }
  }
  transaction(action, value) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('portraits', action.startsWith('get') ? 'readonly' : 'readwrite');
      const request = tx.objectStore('portraits')[action](value);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }
  get count() {
    return this.seeds.length + this.keys.length + this.temporary.length;
  }
  async save({photo, gains = exposure(photo), shape, weights}) {
    const record = {photo, gains, shape, weights};
    try {
      this.keys.push(await this.transaction('add', record));
    } catch {
      this.temporary.push(record);
    }
  }
  async reset() {
    if (this.db) await this.transaction('clear');
    this.keys = [];
    this.temporary = [];
  }
  async read(i) {
    if (i < this.seeds.length) return this.seeds[i];
    i -= this.seeds.length;
    if (i >= this.keys.length) return this.temporary[i - this.keys.length];
    return await this.transaction('get', this.keys[i]) || this.seeds[i%3];
  }
  async contributors(turn) {
    // Rotate the newest face through the three regions. Walk backwards
    // through all earlier records, giving a fourth donor the fine grain.
    const n = this.count;
    const prior = offset => (n-2-(turn+offset)%(n-1));
    const ids = [n-1, prior(0), prior(1)];
    for (let i = 0; i < turn%3; i++) ids.unshift(ids.pop());
    ids.push(prior(2));
    return Promise.all(ids.map(i => this.read(i)));
  }
}
