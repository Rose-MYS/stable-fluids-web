'use strict';

const assert = require('node:assert/strict');
const solver = require('../src/solver.js');
const { DEFAULTS, createFluid, addDensity, addVelocity, step, stepPhase, _internal } = solver;
const { advect, diffuse, project, setWalls } = _internal;

// 按论文性质逐项验收；单项失败不跳过后面的检查。
function test(name, check) {
  try {
    check();
    console.log(name + ' ✓');
  } catch (error) {
    console.error(name + ' ✗', error);
    process.exitCode = 1;
  }
}

// 为论文 2.2 节与附录 B 的数值实验生成可复现的随机样本。
function randomSequence(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// 论文 3.1 节：只枚举物理区域的格子中心，不把边界格算入统计。
function* interior(N) {
  for (let j = 1; j <= N; j++) {
    for (let i = 1; i <= N; i++) yield i + j * (N + 2);
  }
}

// 论文 2.1 节：构造非零的格子风场，并先满足四面墙的约束。
function randomWind(N, seed) {
  const fluid = createFluid(N), random = randomSequence(seed);
  for (const index of interior(N)) {
    fluid.u[index] = 2 * random() - 1;
    fluid.v[index] = 2 * random() - 1;
  }
  setWalls(N, fluid.u, 'u');
  setWalls(N, fluid.v, 'v');
  return fluid;
}

// 论文附录 B：用相隔两个格心的速度差独立统计绝对散度，不读取求解器的压力或右端项。
function divergenceSum({ N, u, v }) {
  const stride = N + 2, h = 1 / N;
  let total = 0;
  for (const index of interior(N)) {
    const dx = (u[index + 1] - u[index - 1]) / (2 * h);
    const dy = (v[index + stride] - v[index - stride]) / (2 * h);
    total += Math.abs(dx + dy);
  }
  return total;
}

// 论文 3.2 节：按字节比较 Float32 场，避免浮点容差掩盖阶段顺序的差别。
function bytes(field) {
  return new Uint8Array(field.buffer, field.byteOffset, field.byteLength);
}

test('只做搬运：烟不产生新的极值', () => {
  const { N, density, densityNext, u, v } = randomWind(32, 17);
  const random = randomSequence(23);
  for (const index of interior(N)) density[index] = 1 + 3 * random();
  setWalls(N, density, 'density');
  const min = Math.min(...density), max = Math.max(...density);
  advect(N, density, densityNext, u, v, 0.25, 'density');
  assert.ok(Math.min(...densityNext) >= min - 1e-6);
  assert.ok(Math.max(...densityNext) <= max + 1e-6);
  assert.notDeepEqual(densityNext, density);

  // 论文 2.2 节：横向线性风 u=x 时，中点法与只采一次风的欧拉法有不同的落点。
  for (const index of interior(N)) {
    density[index] = index % (N + 2);
    u[index] = density[index] / N;
    v[index] = 0;
  }
  setWalls(N, density, 'density');
  setWalls(N, u, 'u');
  setWalls(N, v, 'v');
  advect(N, density, densityNext, u, v, 0.5, 'density');
  assert.equal(densityNext[16 + 16 * (N + 2)], 10);
});

test('只做投影：内部格绝对散度之和明显下降', () => {
  const fluid = randomWind(32, 1999);
  const before = divergenceSum(fluid);
  project(fluid, 20);
  const after = divergenceSum(fluid);
  // 固定种子、20 次迭代实测：15360.697577 → 9709.498688，比值 0.632100；上限留到 0.66。
  assert.ok(before > 0 && after / before < 0.66, '投影后 / 投影前 = ' + after / before);
});

test('零场：连续 100 步保持全零', () => {
  const fluid = createFluid(16);
  for (let count = 0; count < 100; count++) {
    step(fluid);
    for (const field of [fluid.u, fluid.v, fluid.density]) assert.ok(field.every(value => value === 0));
  }
});

test('大时间步：dt=10 连走 100 步，数值有限且烟量不越界', () => {
  const fluid = createFluid(24), dt = 10, amount = 1000;
  addDensity(fluid, 12, 12, amount);
  addVelocity(fluid, 12, 12, 400, -300);
  for (let count = 0; count < 100; count++) {
    step(fluid, dt);
    for (const field of Object.values(fluid)) {
      if (field instanceof Float32Array) assert.ok(field.every(Number.isFinite));
    }
    assert.ok(Math.max(...fluid.density) <= dt * amount);
  }
});

test('只做扩散：烟在墙边摊开，总量相对误差小于 1e-4', () => {
  const { N, density, densityNext } = createFluid(32);
  const corner = 1 + (N + 2);
  density[corner] = 100;
  setWalls(N, density, 'density');
  diffuse(N, density, densityNext, 0.005, 0.1, DEFAULTS.iterations, 'density');
  let total = 0;
  for (const index of interior(N)) total += densityNext[index];
  assert.ok(densityNext[corner] < 100 && densityNext[corner + 1] > 0);
  assert.ok(Math.abs(total - 100) / 100 < 1e-4, '扩散后内部格总量 = ' + total);
});

test('单步模式：源按 dt 累加并清零，四阶段与整步逐位相同', () => {
  const whole = randomWind(24, 333), phased = randomWind(24, 333);
  const dt = 0.125, params = { viscosity: 0.002, iterations: 12 };
  const index = 8 + 3 * (whole.N + 2);
  for (const fluid of [whole, phased]) {
    fluid.density[index] = 1;
    addDensity(fluid, 8, 3, 5);
    addDensity(fluid, 8, 3, 3);
    addVelocity(fluid, 8, 3, 1, -2);
    addVelocity(fluid, 8, 3, 3, 1);
    assert.equal(fluid.density[index], 1);
  }
  const oldU = phased.u[index], oldV = phased.v[index];
  step(whole, dt, params);
  stepPhase(phased, 'force', dt, params);
  assert.equal(phased.density[index], 2);
  assert.equal(phased.u[index], Math.fround(oldU + dt * 4));
  assert.equal(phased.v[index], Math.fround(oldV - dt));
  for (const source of [phased.densitySource, phased.uSource, phased.vSource]) {
    assert.ok(source.every(value => value === 0));
  }
  const forcedSmoke = phased.density.slice();
  for (const phase of ['advect', 'diffuse']) {
    stepPhase(phased, phase, dt, params);
    assert.deepEqual(phased.density, forcedSmoke);
  }
  stepPhase(phased, 'project', dt, params);
  assert.notDeepEqual(phased.density, forcedSmoke);
  for (const field of Object.keys(whole)) {
    if (whole[field] instanceof Float32Array) assert.deepEqual(bytes(phased[field]), bytes(whole[field]), field);
  }
});

test('接口形状：64×64 内部格、三份 Float32 场和五个默认参数', () => {
  const fluid = createFluid(64);
  assert.equal(fluid.N, 64);
  for (const field of [fluid.density, fluid.u, fluid.v]) {
    assert.ok(field instanceof Float32Array);
    assert.equal(field.length, (64 + 2) ** 2);
  }
  assert.deepEqual(Object.keys(DEFAULTS).sort(), ['N', 'diffusion', 'dt', 'iterations', 'viscosity']);
  assert.equal(createFluid().N, DEFAULTS.N);
  assert.equal(globalThis.StableFluids, solver);
});
