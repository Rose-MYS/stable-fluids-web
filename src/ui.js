(() => {
  'use strict';

  const solver = globalThis.StableFluids;
  const defaults = solver.DEFAULTS;
  const params = { ...defaults };
  const byId = id => document.getElementById(id);
  const canvas = byId('field'), ctx = canvas.getContext('2d', { alpha: false });
  const single = byId('single'), arrows = byId('arrows'), pause = byId('pause');
  const query = new URLSearchParams(location.search);
  const phases = [
    ['force', '① 加力', '把刚才拖动积下的烟放进格子，同时顺着手势推一把风。'],
    ['advect', '② 搬运', '每格逆着风回头找，把上游的风速带到这里；此时烟还没动。'],
    ['diffuse', '③ 扩散', '粘度让相邻格子的风速更接近，快慢交界不再那么分明。'],
    ['project', '④ 去掉挤压（烟随新风搬运 + 扩散）', '先把挤在一起的风分开，再用调整后的风搬烟，让烟向周围散开。']
  ];
  let fluid = solver.createFluid(defaults.N);
  let paused = false, nextPhase = 0, completed = null;
  let demo = query.has('demo'), demoStart = null, demoPoint = null;
  let pointer = null, lastPoint = null;
  arrows.checked = query.has('arrows');
  byId('grid').textContent = `${defaults.N} × ${defaults.N}`;

  function draw() {
    globalThis.StableFluidsRender.draw(ctx, fluid, { showArrows: arrows.checked });
  }

  function resize() {
    const size = Math.max(1, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2)));
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    draw();
  }

  function refresh() {
    byId('status').textContent = single.checked ? '单步观察' : paused ? '已暂停' : '运行中';
    pause.textContent = paused && !single.checked ? '继续' : '暂停';
    pause.disabled = single.checked;
    byId('next').disabled = !single.checked;
    byId('lesson').hidden = byId('source-note').hidden = !single.checked;
    byId('phase').textContent = completed === null ? '准备开始' : phases[completed][1];
    byId('explanation').textContent = completed === null ? '按「下一步」完成第一阶段：加力。' : phases[completed][2];
  }

  function advancePhase() {
    solver.stepPhase(fluid, phases[nextPhase][0], defaults.dt, params);
    completed = nextPhase;
    nextPhase = (nextPhase + 1) % phases.length;
  }

  pause.onclick = () => { paused = !paused; demo = false; refresh(); };
  single.onchange = () => { demo = false; refresh(); };
  byId('next').onclick = () => { advancePhase(); refresh(); draw(); };
  arrows.onchange = draw;
  byId('reset').onclick = () => {
    fluid = solver.createFluid(defaults.N);
    nextPhase = 0;
    completed = null;
    demo = false;
    lastPoint = null;
    byId('hint').hidden = false;
    refresh();
    draw();
  };

  for (const name of ['viscosity', 'diffusion']) {
    const input = byId(name), output = document.querySelector(`output[for="${name}"]`);
    const ticksPerDecade = 50, center = 1 + 2 * ticksPerDecade;
    input.min = 0;
    input.max = center + 2 * ticksPerDecade;
    input.value = center;
    input.oninput = () => {
      const tick = input.valueAsNumber;
      params[name] = tick === 0 ? 0 : defaults[name] * 10 ** ((tick - center) / ticksPerDecade);
      output.value = Number(params[name].toPrecision(3)).toString();
      input.setAttribute('aria-valuetext', output.value);
    };
    input.oninput();
  }

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  function position(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1) };
  }

  function stroke(from, to) {
    const size = defaults.N;
    const dx = to.x - from.x, dy = to.y - from.y;
    const count = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * size));
    const radius = Math.max(1.5, size * 0.026);
    const gain = 75 / Math.max(1, Math.hypot(dx, dy) * 20);
    for (let sample = 1; sample <= count; sample++) {
      const col = clamp(1 + Math.floor((from.x + dx * sample / count) * size), 1, size);
      const row = clamp(1 + Math.floor((from.y + dy * sample / count) * size), 1, size);
      for (let y = Math.max(1, Math.ceil(row - radius)); y <= Math.min(size, row + radius); y++) {
        for (let x = Math.max(1, Math.ceil(col - radius)); x <= Math.min(size, col + radius); x++) {
          const weight = 1 - ((x - col) ** 2 + (y - row) ** 2) / radius ** 2;
          if (weight <= 0) continue;
          solver.addDensity(fluid, x, y, 14 * weight);
          solver.addVelocity(fluid, x, y, dx * gain * weight, dy * gain * weight);
        }
      }
    }
    byId('hint').hidden = true;
  }

  canvas.onpointerdown = event => {
    if (pointer !== null || event.button !== 0) return;
    demo = false;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    lastPoint = position(event);
    stroke(lastPoint, lastPoint);
  };
  canvas.onpointermove = event => {
    if (pointer !== event.pointerId || !lastPoint) return;
    const point = position(event);
    stroke(lastPoint, point);
    lastPoint = point;
  };
  canvas.onpointercancel = canvas.onpointerup = canvas.onlostpointercapture = event => {
    if (pointer !== event.pointerId) return;
    pointer = lastPoint = null;
  };

  function stir(time) {
    if (demoStart === null) demoStart = time;
    const progress = (time - demoStart) / 3000;
    if (progress > 1) { demo = false; return; }
    const angle = progress * Math.PI * 5;
    const radius = 0.22 - 0.10 * progress + 0.045 * Math.sin(2 * angle);
    const point = { x: 0.5 + radius * Math.cos(angle), y: 0.5 + radius * Math.sin(angle) };
    stroke(demoPoint || point, point);
    demoPoint = point;
  }

  function frame(time) {
    if (!paused && !single.checked) {
      if (demo) stir(time);
      if (nextPhase !== 0) {
        while (nextPhase !== 0) advancePhase();
      } else {
        solver.step(fluid, defaults.dt, params);
      }
      completed = null;
      draw();
    }
    requestAnimationFrame(frame);
  }

  refresh();
  resize();
  new ResizeObserver(resize).observe(canvas);
  requestAnimationFrame(frame);
})();
