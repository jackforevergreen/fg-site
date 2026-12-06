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

export async function renderCrop(image: HTMLImageElement, bounds: PhotoRectangle, sourceType: string, covers: PhotoRectangle[] = []) {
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
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(new Error("Could not render the crop.")), type, 0.92));
    if (blob.size <= 4 * 1024 * 1024) return new File([blob], type === "image/png" ? "crop.png" : "crop.jpg", { type });
    scale *= 0.75;
  }
  throw new Error("The cropped photo exceeds 4 MiB.");
}
