/** Leitor OCR 100% offline usando Tesseract.js + modelo por.traineddata.gz empacotados localmente. */
export async function recognizeImageOffline(file, onProgress = () => {}) {
  if (typeof globalThis.Tesseract === 'undefined') {
    throw new Error('Módulo OCR local (Tesseract.js) não está carregado.');
  }
  const baseUrl = new URL('./vendor/tesseract/', window.location.href).href;
  const worker = await globalThis.Tesseract.createWorker('por', 1, {
    workerPath: `${baseUrl}worker.min.js`,
    corePath: baseUrl,
    langPath: baseUrl,
    workerBlobURL: false,
    gzip: true,
    logger: (info) => {
      if (info && typeof info.progress === 'number') {
        const label = info.status === 'recognizing text'
          ? 'Reconhecendo texto offline'
          : 'Preparando motor OCR local';
        onProgress(label, Math.round(info.progress * 100));
      }
    }
  });
  try {
    const { data } = await worker.recognize(file);
    return data?.text || '';
  } finally {
    await worker.terminate();
  }
}
