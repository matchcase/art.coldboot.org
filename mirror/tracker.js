// Classic worker: the MediaPipe WASM loader uses importScripts. Both tracking
// and UV rasterization run off the animation thread, with one frame in flight.
let tracker, delegate, atlas, face, fit, create;

async function initialize() {
  const [vision, canonical] = await Promise.all([
    import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm'),
    import('./canonical.js')
  ]);
  const files = await vision.FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
  face = await canonical.loadFace();
  fit = canonical.fit;
  atlas = new canonical.Atlas(face);
  const modelAssetPath = new URL('../assets/models/face_landmarker.task', self.location.href).href;
  create = async type => {
    delegate = type;
    // Emscripten writes TFLite startup INFO messages to stderr too.
    self.Module = {printErr: line => /^INFO:/.test(line) ? console.info(line) : console.error(line)};
    return vision.FaceLandmarker.createFromOptions(files, {
      baseOptions: {modelAssetPath, delegate},
      runningMode: 'VIDEO', numFaces: 1,
      outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
    });
  };
  try {
    tracker = await create('GPU');
  } catch {
    tracker = await create('CPU');
  }
  postMessage({ready: true, delegate});
}

self.onmessage = async ({data: {frame, time}}) => {
  try {
    if (!frame) return await initialize();
    let result;
    try {
      result = tracker.detectForVideo(frame, time);
    } catch (error) {
      if (delegate === 'CPU') throw error;
      tracker.close();
      tracker = await create('CPU');
      result = tracker.detectForVideo(frame, time);
    }
    const points = result.faceLandmarks[0];
    const matrix = result.facialTransformationMatrixes[0]?.data;
    if (!points || !matrix) return postMessage({missing: true});
    const positions = fit(face, points, matrix, frame.width / frame.height);
    const weights = Object.fromEntries(result.faceBlendshapes[0].categories.map(c => [c.categoryName, c.score]));
    const bitmap = atlas.bake(frame, points).transferToImageBitmap();
    postMessage({bitmap, positions, weights, matrix, points, delegate}, [bitmap, positions.buffer]);
  } catch (error) {
    postMessage({error: error.message || String(error)});
  } finally {
    frame?.close();
  }
};
