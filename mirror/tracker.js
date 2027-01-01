// Classic worker: the MediaPipe WASM loader uses importScripts. Both tracking
// and UV rasterization run off the animation thread, with one frame in flight.
let camera, tracker, delegate, atlas, face, fit, normalizePortrait, create;

async function initialize() {
  const [vision, canonical] = await Promise.all([
    import('../gazer/vendor/vision_bundle.mjs'),
    import('./canonical.js')
  ]);
  const files = await vision.FilesetResolver.forVisionTasks(
    new URL('../gazer/vendor/wasm', self.location.href).href);
  face = await canonical.loadFace();
  fit = canonical.fit;
  ({normalizePortrait} = await import('./memory.js'));
  atlas = new canonical.Atlas(face);
  const modelAssetPath = new URL('../assets/models/face_landmarker.task', self.location.href).href;
  create = async type => {
    delegate = type;
    // Emscripten writes TFLite startup INFO messages to stderr too.
    self.Module = {printErr: line => /^INFO:/.test(line) ? console.info(line) : console.error(line)};
    return vision.FaceLandmarker.createFromOptions(files, {
      baseOptions: {modelAssetPath, delegate},
      runningMode: 'VIDEO', numFaces: 1,
      outputFacialTransformationMatrixes: true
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
    // Mirror before detection so pose, expression and albedo share handedness.
    if (camera?.canvas.width !== frame.width || camera.canvas.height !== frame.height) {
      camera = new OffscreenCanvas(frame.width, frame.height).getContext('2d', {willReadFrequently:true});
      camera.setTransform(-1, 0, 0, 1, frame.width, 0);
    }
    camera.drawImage(frame, 0, 0);
    let result;
    try {
      result = tracker.detectForVideo(camera.canvas, time);
    } catch (error) {
      if (delegate === 'CPU') throw error;
      tracker.close();
      tracker = await create('CPU');
      result = tracker.detectForVideo(camera.canvas, time);
    }
    const points = result.faceLandmarks[0];
    const matrix = result.facialTransformationMatrixes[0]?.data;
    if (!points || !matrix) return postMessage({missing: true});
    const positions = fit(face, points, matrix, frame.width / frame.height);
    const clamp = v => Math.max(-1,Math.min(1,v));
    const eye = (iris,a,b,upper,lower) => {
      const width = Math.max(.001,Math.abs(points[b].x-points[a].x));
      return [(points[iris].x-(points[a].x+points[b].x)/2)/width,
        (points[iris].y-(points[upper].y+points[lower].y)/2)/width];
    };
    const left=eye(468,33,133,159,145), right=eye(473,362,263,386,374);
    const irisX=(left[0]+right[0])/2, irisY=(left[1]+right[1])/2;
    const pose={
      yaw:.24*clamp(3.3*(points[168].x-.5)-.47*matrix[2]+1.3*irisX),
      pitch:.14*clamp(3*(points[168].y-.46)+.55*matrix[6]+1.45*irisY)
    };
    const away=Math.abs(matrix[2])>.54 || Math.abs(matrix[6])>.47 ||
      Math.abs(irisX)>.155 || Math.abs(irisY)>.115;
    if (away) return postMessage({missing:true,pose});
    const photo=atlas.bake(camera.getImageData(0,0,frame.width,frame.height),points);
    const {texture}=normalizePortrait({photo,shape:positions});
    postMessage({texture,shape:positions,pose,delegate},[texture.buffer,positions.buffer]);
  } catch (error) {
    postMessage({error: error.message || String(error)});
  } finally {
    frame?.close();
  }
};
