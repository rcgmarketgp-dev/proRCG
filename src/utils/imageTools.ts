export async function compressImageFile(
  file: File,
  maxDimension = 1600,
  quality = 0.82
): Promise<{ blob: Blob; dataUrl: string }> {
  const img = await loadImageFromFile(file);
  const canvas = document.createElement('canvas');
  let { width, height } = img;

  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Image compression failed'));
      },
      'image/jpeg',
      quality
    );
  });

  const dataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });

  return { blob, dataUrl };
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function loadImageUrl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function imageUrlToBlobViaCanvas(src: string): Promise<Blob | null> {
  try {
    const img = await loadImageUrl(src);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 1200;
    canvas.height = img.naturalHeight || img.height || 900;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92);
    });
  } catch {
    return null;
  }
}

export interface InlineImagePayload {
  mimeType: string;
  data: string;
}

export async function prepareAiImagePayloads(
  sources: Array<{ id?: string; url?: string }>,
  accessToken?: string | null,
  maxImages = 3,
  maxDimension = 1024
): Promise<InlineImagePayload[]> {
  const results: InlineImagePayload[] = [];
  for (const srcItem of sources.slice(0, maxImages)) {
    let blob: Blob | null = null;
    try {
      if (srcItem.url) {
        const res = await fetch(srcItem.url).catch(() => null);
        if (res && res.ok) blob = await res.blob();
      }
      if (
        !blob &&
        accessToken &&
        srcItem.id &&
        !srcItem.id.startsWith('local_') &&
        !srcItem.id.startsWith('seed-') &&
        !srcItem.id.startsWith('preview_') &&
        srcItem.id !== 'cover'
      ) {
        const res = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(srcItem.id)}?alt=media`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        ).catch(() => null);
        if (res && res.ok) blob = await res.blob();
      }
      if (!blob && srcItem.url) {
        blob = await imageUrlToBlobViaCanvas(srcItem.url);
      }
      if (!blob || blob.size === 0) continue;

      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = objectUrl;
        });
        let { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h) {
          w = img.width || 800;
          h = img.height || 600;
        }
        if (w > maxDimension || h > maxDimension) {
          if (w >= h) {
            h = Math.round((h * maxDimension) / w);
            w = maxDimension;
          } else {
            w = Math.round((w * maxDimension) / h);
            h = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const base64 = dataUrl.split(',')[1];
        if (base64) {
          results.push({ mimeType: 'image/jpeg', data: base64 });
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      // Skip unreadable image and continue
    }
  }
  return results;
}

export async function blobToShareableFile(blob: Blob, baseName: string): Promise<File> {
  const safeName = baseName.replace(/\.[^.]+$/, '').replace(/[^\w\u0600-\u06FF-]+/g, '_') || 'photo';

  // JPEG and PNG are universally accepted by Web Share API, WhatsApp, Telegram, and email clients
  if (blob.type === 'image/jpeg' || blob.type === 'image/png') {
    const ext = blob.type === 'image/png' ? 'png' : 'jpg';
    return new File([blob], `${safeName}.${ext}`, { type: blob.type });
  }

  // Convert WebP / SVG / unknown blobs into a clean JPEG File via canvas
  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = objectUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width || 1200;
      canvas.height = img.naturalHeight || img.height || 900;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const jpegBlob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92);
        });
        if (jpegBlob) {
          return new File([jpegBlob], `${safeName}.jpg`, { type: 'image/jpeg' });
        }
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Fallback to raw JPEG mime wrap if canvas conversion fails
  }

  return new File([blob], `${safeName}.jpg`, { type: 'image/jpeg' });
}

export async function generateBrochureCollage(params: {
  title: string;
  companyName: string;
  companyPhone: string;
  specLines: string[];
  imageUrls: string[];
  rtl: boolean;
}): Promise<Blob> {
  const width = 1200;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');

  // Background
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  // Header band
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, width, 150);
  ctx.fillStyle = '#d97706';
  ctx.fillRect(0, 146, width, 4);

  ctx.direction = params.rtl ? 'rtl' : 'ltr';
  ctx.textAlign = params.rtl ? 'right' : 'left';
  const textAnchorX = params.rtl ? width - 56 : 56;

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 38px Vazirmatn, Plus Jakarta Sans, sans-serif';
  ctx.fillText(params.title, textAnchorX, 68);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '600 22px Vazirmatn, Plus Jakarta Sans, sans-serif';
  ctx.fillText(`${params.companyName}  •  ${params.companyPhone}`, textAnchorX, 114);

  // Photos grid (up to 9 photos)
  const urls = params.imageUrls.slice(0, 9);
  const gridTop = 185;
  const gridHeight = 560;
  const pad = 48;
  const gap = 14;
  const gridWidth = width - pad * 2;

  if (urls.length > 0) {
    const loadedImgs: Array<HTMLImageElement | null> = await Promise.all(
      urls.map((u) => loadImageUrl(u).catch(() => null))
    );
    const validImgs = loadedImgs.filter((i): i is HTMLImageElement => Boolean(i));

    if (validImgs.length === 1) {
      drawCoverImage(ctx, validImgs[0], pad, gridTop, gridWidth, gridHeight, 16);
    } else if (validImgs.length === 2) {
      const w = (gridWidth - gap) / 2;
      drawCoverImage(ctx, validImgs[0], pad, gridTop, w, gridHeight, 16);
      drawCoverImage(ctx, validImgs[1], pad + w + gap, gridTop, w, gridHeight, 16);
    } else if (validImgs.length >= 3) {
      const cols = validImgs.length > 4 ? 3 : 2;
      const rows = Math.ceil(validImgs.length / cols);
      const cellW = (gridWidth - gap * (cols - 1)) / cols;
      const cellH = (gridHeight - gap * (rows - 1)) / rows;
      validImgs.forEach((im, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        drawCoverImage(ctx, im, pad + c * (cellW + gap), gridTop + r * (cellH + gap), cellW, cellH, 12);
      });
    }
  } else {
    ctx.fillStyle = '#1e293b';
    roundRect(ctx, pad, gridTop, gridWidth, gridHeight, 16);
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    ctx.font = '600 26px Vazirmatn, sans-serif';
    ctx.fillText(params.title, width / 2, gridTop + gridHeight / 2);
  }

  // Specs Panel
  const specTop = gridTop + gridHeight + 36;
  ctx.fillStyle = '#1e293b';
  roundRect(ctx, pad, specTop, gridWidth, height - specTop - 48, 18);
  ctx.fill();

  ctx.textAlign = params.rtl ? 'right' : 'left';
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '500 24px Vazirmatn, Plus Jakarta Sans, sans-serif';
  let y = specTop + 56;
  for (const line of params.specLines.slice(0, 10)) {
    ctx.fillText(line.slice(0, 68), textAnchorX, y);
    y += 46;
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to render collage'));
    }, 'image/png');
  });
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
) {
  ctx.save();
  roundRect(ctx, x, y, w, h, radius);
  ctx.clip();

  const imgRatio = img.width / img.height;
  const targetRatio = w / h;
  let drawW = w;
  let drawH = h;
  let offsetX = x;
  let offsetY = y;

  if (imgRatio > targetRatio) {
    drawH = h;
    drawW = h * imgRatio;
    offsetX = x - (drawW - w) / 2;
  } else {
    drawW = w;
    drawH = w / imgRatio;
    offsetY = y - (drawH - h) / 2;
  }

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  ctx.restore();
}
