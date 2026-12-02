// 论文 3.1–3.2 节：封装格子和求解步骤，普通脚本与 Node 共用同一个求解器。
(() => {
  'use strict';

  const DEFAULTS = Object.freeze({ N: 128, dt: 0.1, viscosity: 0.0001, diffusion: 0.0001, iterations: 20 });

  // 论文 3.1 节：每个格子中心存烟和风，各有读写两份，外围留一圈墙。
  function createFluid(N = DEFAULTS.N) {
    if (!Number.isInteger(N) || N < 1) throw new RangeError('N 必须是正整数');
    const size = (N + 2) ** 2;
    const fluid = { N };
    for (const field of ['density', 'u', 'v', 'densityNext', 'uNext', 'vNext',
      'densitySource', 'uSource', 'vSource', 'pressure', 'pressureRhs']) {
      fluid[field] = new Float32Array(size);
    }
    return fluid;
  }

  // 论文 3.2 节 Sstep：先累积单位时间的烟源，不立即改变烟场。
  function addDensity(fluid, i, j, amount) {
    fluid.densitySource[i + (fluid.N + 2) * j] += amount;
  }

  // 论文 3.2 节 Vstep：先累积两个方向的力，多个输入可以落在同一格。
  function addVelocity(fluid, i, j, du, dv) {
    const index = i + (fluid.N + 2) * j;
    fluid.uSource[index] += du;
    fluid.vSource[index] += dv;
  }

  // 论文 2.1 节：墙格法向风为零，其余照抄内侧；角格取相邻两条边的平均。
  function setWalls(N, field, kind) {
    const stride = N + 2;
    const lastRow = (N + 1) * stride;
    for (let pos = 1; pos <= N; pos++) {
      const left = pos * stride;
      field[left] = kind === 'u' ? 0 : field[left + 1];
      field[left + N + 1] = kind === 'u' ? 0 : field[left + N];
      field[pos] = kind === 'v' ? 0 : field[pos + stride];
      field[lastRow + pos] = kind === 'v' ? 0 : field[lastRow + pos - stride];
    }
    for (const side of [0, N + 1]) {
      const inner = side === 0 ? 1 : N;
      field[side] = (field[inner] + field[side + stride]) / 2;
      field[lastRow + side] = (field[lastRow + inner] + field[lastRow + side - stride]) / 2;
    }
  }

  // 论文 3.2 节 addForce：积分一个时间步，清空已使用的源并同步墙格。
  function applySource(N, field, source, dt, kind) {
    for (let index = 0; index < field.length; index++) field[index] += dt * source[index];
    source.fill(0);
    setWalls(N, field, kind);
  }

  // 论文 2.2 节：把回溯位置限制在可插值范围，包括墙与内部格之间的半格。
  function clampPosition(value, N) {
    return Math.max(0.5, Math.min(N + 0.5, value));
  }

  // 论文 2.2 节：用围住采样点的四个格子中心做双线性插值。
  function sample(field, stride, x, y) {
    const col = Math.floor(x), row = Math.floor(y);
    const base = col + row * stride;
    const fx = x - col, fy = y - row;
    const upper = (1 - fx) * field[base] + fx * field[base + 1];
    const lower = (1 - fx) * field[base + stride] + fx * field[base + stride + 1];
    return (1 - fy) * upper + fy * lower;
  }

  // 论文 2.2、3.2 节 Transport：用 RK2 中点风速倒推，再采样旧场。
  // 速度是单位时间的物理位移，格宽 h=1/N，故 dt*N*速度 才是跨过的格数。
  function advect(N, old, next, u, v, dt, kind) {
    const stride = N + 2, travel = dt * N;
    for (let j = 1; j <= N; j++) {
      for (let i = 1; i <= N; i++) {
        const index = i + stride * j;
        const midX = clampPosition(i - travel * u[index] / 2, N);
        const midY = clampPosition(j - travel * v[index] / 2, N);
        const fromX = clampPosition(i - travel * sample(u, stride, midX, midY), N);
        const fromY = clampPosition(j - travel * sample(v, stride, midX, midY), N);
        next[index] = sample(old, stride, fromX, fromY);
      }
    }
    setWalls(N, next, kind);
  }

  // 论文附录 B：五点方程的 Gauss-Seidel 扫描，立即使用刚更新的邻格，每轮刷新边界。
  function solveGrid(N, field, rhs, neighborWeight, diagonal, iterations, kind) {
    const stride = N + 2;
    for (let pass = 0; pass < iterations; pass++) {
      for (let j = 1; j <= N; j++) {
        for (let index = 1 + j * stride; index <= N + j * stride; index++) {
          const neighbors = field[index - 1] + field[index + 1] + field[index - stride] + field[index + stride];
          field[index] = (rhs[index] + neighborWeight * neighbors) / diagonal;
        }
      }
      setWalls(N, field, kind);
    }
  }

  // 论文 2.2 节、附录 B：旧场作右端项和初值，隐式求解 (I − 系数·dt·拉普拉斯) 新场 = 旧场。
  function diffuse(N, old, next, coefficient, dt, iterations, kind) {
    const weight = coefficient * dt * N * N;
    next.set(old);
    setWalls(N, next, kind);
    if (weight !== 0) solveGrid(N, next, old, weight, 1 + 4 * weight, iterations, kind);
  }

  // 论文 2.1 节、附录 B：泊松方程改写为 4q − 邻格和 = −h² div，再从风中减去压力梯度。
  function project(fluid, iterations) {
    const { N, u, v, pressure, pressureRhs } = fluid;
    const stride = N + 2, h = 1 / N;
    pressure.fill(0);
    for (let j = 1; j <= N; j++) {
      for (let index = j * stride + 1; index <= j * stride + N; index++) {
        const div = (u[index + 1] - u[index - 1] + v[index + stride] - v[index - stride]) / (2 * h);
        pressureRhs[index] = -h * h * div;
      }
    }
    solveGrid(N, pressure, pressureRhs, 1, 4, iterations, 'pressure');
    for (let j = 1; j <= N; j++) {
      for (let index = j * stride + 1; index <= j * stride + N; index++) {
        u[index] -= (pressure[index + 1] - pressure[index - 1]) / (2 * h);
        v[index] -= (pressure[index + stride] - pressure[index - stride]) / (2 * h);
      }
    }
    setWalls(N, u, 'u');
    setWalls(N, v, 'v');
  }

  // 论文 3.1 节：完成一次搬运或扩散后交换两份风场，让下一步读到完整的新风。
  function swapWind(fluid) {
    [fluid.u, fluid.uNext] = [fluid.uNext, fluid.u];
    [fluid.v, fluid.vNext] = [fluid.vNext, fluid.v];
  }

  // 论文 3.2 节 Vstep：两个分量都从同一份旧风回溯，算完才交换。
  function advectWind(fluid, dt) {
    const { N, u, v } = fluid;
    advect(N, u, fluid.uNext, u, v, dt, 'u');
    advect(N, v, fluid.vNext, u, v, dt, 'v');
    swapWind(fluid);
  }

  // 论文 3.2 节 Vstep：用同一粘度分别扩散水平和竖直速度。
  function diffuseWind(fluid, dt, viscosity, iterations) {
    diffuse(fluid.N, fluid.u, fluid.uNext, viscosity, dt, iterations, 'u');
    diffuse(fluid.N, fluid.v, fluid.vNext, viscosity, dt, iterations, 'v');
    swapWind(fluid);
  }

  // 论文 3.2 节 Sstep：用投影后的风搬运烟，再扩散回当前烟场。
  function transportSmoke(fluid, dt, diffusion, iterations) {
    const { N, density, densityNext, u, v } = fluid;
    advect(N, density, densityNext, u, v, dt, 'density');
    diffuse(N, densityNext, density, diffusion, dt, iterations, 'density');
  }

  // 论文 3.2 节 Vstep：先把两个方向的力积分进旧风。
  function forceWind(fluid, dt) {
    applySource(fluid.N, fluid.u, fluid.uSource, dt, 'u');
    applySource(fluid.N, fluid.v, fluid.vSource, dt, 'v');
  }

  // 论文 3.2 节：先完整执行 Vstep，再给烟加源、用新风执行 Sstep。
  function step(fluid, dt = DEFAULTS.dt, params = DEFAULTS) {
    const { viscosity = DEFAULTS.viscosity, diffusion = DEFAULTS.diffusion, iterations = DEFAULTS.iterations } = params;
    forceWind(fluid, dt);
    advectWind(fluid, dt);
    diffuseWind(fluid, dt, viscosity, iterations);
    project(fluid, iterations);
    applySource(fluid.N, fluid.density, fluid.densitySource, dt, 'density');
    transportSmoke(fluid, dt, diffusion, iterations);
  }

  // 论文 3.2 节的单步展示：烟不反作用于风，所以可提前加烟；烟的搬运仍在投影之后。
  function stepPhase(fluid, phase, dt = DEFAULTS.dt, params = DEFAULTS) {
    const { viscosity = DEFAULTS.viscosity, diffusion = DEFAULTS.diffusion, iterations = DEFAULTS.iterations } = params;
    switch (phase) {
      case 'force':
        forceWind(fluid, dt);
        applySource(fluid.N, fluid.density, fluid.densitySource, dt, 'density');
        break;
      case 'advect': advectWind(fluid, dt); break;
      case 'diffuse': diffuseWind(fluid, dt, viscosity, iterations); break;
      case 'project':
        project(fluid, iterations);
        transportSmoke(fluid, dt, diffusion, iterations);
        break;
      default: throw new RangeError('未知阶段：' + phase);
    }
  }

  const api = { DEFAULTS, createFluid, addDensity, addVelocity, step, stepPhase };
  globalThis.StableFluids = api;
  if (typeof module !== 'undefined') {
    module.exports = api;
    Object.defineProperty(api, '_internal', { value: { advect, diffuse, project, setWalls } });
  }
})();
