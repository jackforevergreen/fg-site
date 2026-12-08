export function cropBounds(width: number, height: number, aspect: number, zoom: number, x: number, y: number) {
  const cropWidth = Math.min(width, height * aspect) / zoom;
  const cropHeight = cropWidth / aspect;
  return {
    x: (width - cropWidth) * x,
    y: (height - cropHeight) * y,
    width: cropWidth,
    height: cropHeight,
  };
}

export type PhotoRectangle = ReturnType<typeof cropBounds>;

export type PhotoText = { value: string; size: number; y: number; color: string };

export function drawPhotoText(context: CanvasRenderingContext2D, frame: PhotoRectangle, text: PhotoText) {
  if (!text.value.trim()) return;
  const fontSize = frame.width * text.size;
  const lineHeight = fontSize * 1.18;
  const maxWidth = frame.width * 0.9;
  context.save();
  context.font = `700 ${fontSize}px Arial, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = text.color;

  const lines = text.value.trim().split("\n").flatMap(paragraph => {
    const wrapped: string[] = [];
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && context.measureText(next).width > maxWidth) {
        wrapped.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    return [...wrapped, line];
  });
  const blockHeight = lines.length * lineHeight;
  const fit = Math.min(1, frame.height / blockHeight);
  const top = frame.y + (frame.height - blockHeight * fit) * text.y;
  context.font = `700 ${fontSize * fit}px Arial, sans-serif`;
  lines.forEach((line, index) => {
    context.fillText(line, frame.x + frame.width / 2, top + (index + 0.5) * lineHeight * fit, maxWidth);
  });
  context.restore();
}

export async function renderCrop(image: HTMLImageElement, bounds: PhotoRectangle, sourceType: string, covers: PhotoRectangle[] = [], text?: PhotoText) {
  const canvas = document.createElement("canvas");
  const type = sourceType === "image/png" ? "image/png" : "image/jpeg";
  let scale = Math.min(1, 4096 / Math.max(bounds.width, bounds.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = Math.max(1, Math.round(bounds.width * scale));
    canvas.height = Math.max(1, Math.round(bounds.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot crop photos.");
    if (type === "image/jpeg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height);
    context.fillStyle = "#fff";
    for (const cover of covers) {
      const xScale = canvas.width / bounds.width;
      const yScale = canvas.height / bounds.height;
      const left = Math.floor((cover.x - bounds.x) * xScale);
      const top = Math.floor((cover.y - bounds.y) * yScale);
      const right = Math.ceil((cover.x + cover.width - bounds.x) * xScale);
      const bottom = Math.ceil((cover.y + cover.height - bounds.y) * yScale);
      context.fillRect(left, top, right - left, bottom - top);
    }
    if (text) drawPhotoText(context, { x: 0, y: 0, width: canvas.width, height: canvas.height }, text);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(new Error("Could not render the crop.")), type, 0.92));
    if (blob.size <= 4 * 1024 * 1024) return new File([blob], type === "image/png" ? "crop.png" : "crop.jpg", { type });
    scale *= 0.75;
  }
  throw new Error("The cropped photo exceeds 4 MiB.");
}
