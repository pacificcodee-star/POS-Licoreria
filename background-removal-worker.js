const { parentPort } = require('worker_threads');

let pipelinePromise = null;

async function obtenerPipeline(cacheDir) {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      const { pipeline, env } = require('@huggingface/transformers');
      env.cacheDir = cacheDir;
      if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
        // Dos hilos reducen el tiempo de inferencia sin ocupar todos los
        // nucleos del equipo mientras el usuario sigue trabajando.
        env.backends.onnx.wasm.numThreads = 2;
      }
      return pipeline('background-removal', 'onnx-community/MVANet-ONNX');
    })().catch((error) => {
      pipelinePromise = null;
      throw error;
    });
  }
  return pipelinePromise;
}

parentPort.on('message', async ({ id, filePath, cacheDir }) => {
  try {
    const quitarFondo = await obtenerPipeline(cacheDir);
    const resultado = await quitarFondo(filePath);
    const imagen = Array.isArray(resultado) ? resultado[0] : resultado;
    const data = Uint8Array.from(imagen.data);
    parentPort.postMessage({ id, success: true, width: imagen.width, height: imagen.height, data: data.buffer }, [data.buffer]);
  } catch (error) {
    parentPort.postMessage({ id, success: false, error: error.message || 'No se pudo quitar el fondo.' });
  }
});
