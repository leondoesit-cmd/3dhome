// Apply ACES and gamma to RGB HDR samples and write opaque RGBA bytes.
function toneMapRows(src, data, width, y0, y1, scale) {
  const gamma = 1 / 2.2;
  const end = y1 * width;
  for (let pixel = y0 * width; pixel < end; pixel++) {
    const si = pixel * 3;
    const di = pixel * 4;
    for (let channel = 0; channel < 3; channel++) {
      const x = src[si + channel] * scale;
      const r = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
      const clamped = r < 0 ? 0 : r > 1 ? 1 : r;
      data[di + channel] = (255 * Math.pow(clamped, gamma)) | 0;
    }
    data[di + 3] = 255;
  }
}

export { toneMapRows };
