# Runtime dependencies

All requests are same-origin. Deploy this directory with both JavaScript
modules and the existing site asset at `../assets/models/face_landmarker.task`
relative to the page. Serve .mjs as JavaScript and .wasm as application/wasm.

* [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.18)
  supplies vision_bundle.mjs and the SIMD and non-SIMD loaders and binaries
  from wasm/ under Apache 2.0. The loaders route Emscripten stderr lines
  beginning with `INFO: ` to console.info, including the TFLite XNNPACK
  initialization notice. All other stderr still goes to console.error.
  The binaries and vision bundle are unchanged.
* [One Euro Filter](https://github.com/casiez/OneEuroFilter/blob/3e2b68b692be3465444057698819ac258ddcdc71/javascript/OneEuroFilter.js)
  is Géry Casiez's reference JavaScript implementation from the linked commit.
  The BSD license is in the source. Line endings and trailing spaces were normalized.
* [ml-matrix 6.15.1](https://www.npmjs.com/package/ml-matrix/v/6.15.1)
  supplies the matrix and QR operations. Bundle the single entry below using
  esbuild 0.28.2 with `--bundle --minify --format=esm --outfile=matrix.js`.
  The bundle includes ml-array-min, ml-array-max and ml-array-rescale 2.0.0
  and is-any-array 3.0.0. MIT licenses are included here.
* Variable Latin wght normal WOFF2 files come from @fontsource-variable/inter
  6.0.2, @fontsource-variable/jetbrains-mono 6.0.2 and
  @fontsource-variable/newsreader 6.0.3. See the respective OFL files.

```js
export {Matrix, QrDecomposition} from 'ml-matrix';
```
