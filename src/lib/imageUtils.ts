const MAX_DATA_URL_LENGTH = 340000;

export async function compressImageFile(
  file: File,
  maxDimension = 900,
  quality = 0.78
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode this image file.'));
      img.onload = () => {
        let scaleDim = maxDimension;
        let currentQuality = quality;
        let dataUrl = '';

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas 2D context unavailable.'));
          return;
        }

        // Iteratively step down quality and dimensions so base64 output always fits Firestore rules (< 360k chars)
        for (let attempt = 0; attempt < 6; attempt++) {
          let { width, height } = img;
          if (width > scaleDim || height > scaleDim) {
            if (width > height) {
              height = Math.max(1, Math.round((height * scaleDim) / width));
              width = scaleDim;
            } else {
              width = Math.max(1, Math.round((width * scaleDim) / height));
              height = scaleDim;
            }
          }

          canvas.width = width;
          canvas.height = height;
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          dataUrl = canvas.toDataURL('image/jpeg', currentQuality);

          if (dataUrl.length <= MAX_DATA_URL_LENGTH) {
            resolve(dataUrl);
            return;
          }

          currentQuality = Math.max(0.38, currentQuality - 0.12);
          scaleDim = Math.max(360, Math.round(scaleDim * 0.8));
        }

        if (dataUrl.length <= MAX_DATA_URL_LENGTH) {
          resolve(dataUrl);
        } else {
          reject(new Error('Image is still too large after compression. Try a smaller photo.'));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
