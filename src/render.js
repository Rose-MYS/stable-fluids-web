(() => {
  'use strict';

  const stops = [[10, 14, 29], [47, 39, 99], [114, 83, 190], [56, 159, 206], [109, 231, 233], [238, 255, 255]];
  const palette = new Uint8ClampedArray(256 * 3);
  for (let shade = 0; shade < 256; shade++) {
    const position = shade / 255 * (stops.length - 1);
    const left = Math.min(Math.floor(position), stops.length - 2);
    for (let channel = 0; channel < 3; channel++) {
      palette[shade * 3 + channel] = stops[left][channel] +
        (stops[left + 1][channel] - stops[left][channel]) * (position - left);
    }
  }

  const buffer = document.createElement('canvas');
  const pixels = buffer.getContext('2d');
  let image;

  function draw(ctx, fluid, { showArrows }) {
    const { N, density, u, v } = fluid;
    const { width, height } = ctx.canvas;
    if (!image || image.width !== N) {
      buffer.width = buffer.height = N;
      image = pixels.createImageData(N, N);
    }
    let offset = 0;
    for (let row = 1; row <= N; row++) {
      for (let col = 1; col <= N; col++) {
        const smoke = Math.max(0, density[col + row * (N + 2)]);
        const color = 3 * Math.round(255 * smoke / (smoke + 1.6));
        image.data[offset++] = palette[color];
        image.data[offset++] = palette[color + 1];
        image.data[offset++] = palette[color + 2];
        image.data[offset++] = 255;
      }
    }
    pixels.putImageData(image, 0, 0);
    ctx.drawImage(buffer, 0, 0, width, height);
    if (!showArrows) return;

    ctx.save();
    ctx.scale(width / N, height / N);
    ctx.lineWidth = 0.34;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(208, 235, 255, 0.74)';
    ctx.beginPath();
    for (let row = 4; row <= N; row += 8) {
      for (let col = 4; col <= N; col += 8) {
        const index = col + row * (N + 2);
        const speed = Math.hypot(u[index], v[index]);
        if (speed < 0.0001) continue;
        const dx = u[index] / speed, dy = v[index] / speed;
        const length = 1 + 5 * speed / (speed + 0.045);
        const tipX = col - 0.5 + dx * length / 2, tipY = row - 0.5 + dy * length / 2;
        const head = length * 0.32;
        ctx.moveTo(tipX - dx * length, tipY - dy * length);
        ctx.lineTo(tipX, tipY);
        ctx.moveTo(tipX - (dx + dy * 0.6) * head, tipY - (dy - dx * 0.6) * head);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(tipX - (dx - dy * 0.6) * head, tipY - (dy + dx * 0.6) * head);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  globalThis.StableFluidsRender = { draw };
})();
