/**
 * Leitor OCR 100% offline usando Tesseract.js + modelo por.traineddata.gz empacotados localmente,
 * com pré-processamento em escala de cinza e aumento de contraste para fotos de pastas suspensas
 * com etiquetas sob plástico e reflexos de luz.
 */
async function preprocessImageForOcr(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      el.src = url;
    });

    const maxDim = 2200;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    // 1. Escala de cinza + cálculo de percentis simples para contraste adaptativo suave
    const gray = new Uint8ClampedArray(width * height);
    let minVal = 255;
    let maxVal = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      gray[p] = lum;
      if (lum < minVal) minVal = lum;
      if (lum > maxVal) maxVal = lum;
    }

    // 2. Aumento de contraste (fator 1.52) preservando nuances sem estourar letras finas sob plástico
    const range = Math.max(32, maxVal - minVal);
    const contrast = 1.52;
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const stretched = ((gray[p] - minVal) * 255) / range;
      const boosted = Math.max(0, Math.min(255, Math.round((stretched - 128) * contrast + 128)));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function recognizeImageOffline(file, onProgress = () => {}) {
  if (typeof globalThis.Tesseract === 'undefined') {
    throw new Error('Módulo OCR local (Tesseract.js) não está carregado.');
  }
  onProgress('Melhorando contraste da imagem', 8);
  const inputSource = typeof document !== 'undefined' ? await preprocessImageForOcr(file) : file;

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
          ? 'Reconhecendo etiquetas offline'
          : 'Preparando motor OCR local';
        onProgress(label, Math.max(10, Math.round(info.progress * 100)));
      }
    }
  });
  try {
    const { data } = await worker.recognize(inputSource);
    return data?.text || '';
  } finally {
    await worker.terminate();
  }
}
