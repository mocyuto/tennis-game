import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Feet, type Leg } from './feet';

const SECONDS = 1 / 60;
const STILL = new THREE.Vector3();
// 右へ歩く速さで、1コマに進む距離
const WALK = new THREE.Vector3(0.6 * SECONDS, 0, 0);

const leg = (x: number, lifted = false): Leg => ({
  hip: new THREE.Vector3(x, 0.92, 0),
  ankle: new THREE.Vector3(x, 0.1, 0),
  toes: new THREE.Vector3(x, 0.04, -0.12),
  length: 0.88,
  lifted,
});
const RIGHT = leg(0.15);
const LEFT = leg(-0.15);

describe('足の固定', () => {
  it('体が動かなければ、足は動きのとおりに置く', () => {
    const feet = new Feet();
    for (let i = 0; i < 5; i++) expect(feet.plant('right', RIGHT, STILL, SECONDS).length()).toBeCloseTo(0);
  });

  it('体が動いても、動きの中で足がずれても、置いた足は同じ場所に残る', () => {
    const feet = new Feet();
    feet.plant('right', RIGHT, STILL, SECONDS);
    for (let i = 1; i <= 8; i++) expect(feet.plant('right', RIGHT, WALK, SECONDS).x).toBeCloseTo(-WALK.x * i);
    const slid = leg(0.18);
    expect(slid.toes.x + feet.plant('right', slid, STILL, SECONDS).x).toBeCloseTo(RIGHT.toes.x - WALK.x * 8);
  });

  it('体から離れたら、足を上げて踏み直す', () => {
    const feet = new Feet();
    const steps = Array.from({ length: 120 }, () => feet.plant('right', RIGHT, WALK, SECONDS));
    const [far, high] = [Math.max(...steps.map(({ x }) => Math.abs(x))), Math.max(...steps.map(({ y }) => y))];
    expect(far).toBeGreaterThan(0.1);
    expect(far).toBeLessThan(0.2);
    expect(high).toBeCloseTo(0.05, 2);
    // 足の飛びなし
    const jumps = steps.slice(1).map((step, i) => step.distanceTo(steps[i]!));
    expect(Math.max(...jumps)).toBeLessThan(0.04);
  });

  it('両足が離れても、片足ずつ踏み直す', () => {
    const feet = new Feet();
    let both = 0;
    for (let i = 0; i < 120; i++) {
      const [right, left] = [feet.plant('right', RIGHT, WALK, SECONDS), feet.plant('left', LEFT, WALK, SECONDS)];
      if (Math.min(right.y, left.y) > 0.04) both++;
    }
    expect(both).toBe(0);
  });

  it('浮いた足は固定せず、動きの中の位置へ戻す', () => {
    const feet = new Feet();
    for (let i = 0; i < 10; i++) feet.plant('right', RIGHT, WALK, SECONDS);
    const lifted = leg(0.15, true);
    const away = Array.from({ length: 15 }, () => feet.plant('right', lifted, WALK, SECONDS));
    expect(away.every(({ y }) => Math.abs(y) < 1e-9)).toBe(true);
    expect(away[0]!.length()).toBeGreaterThan(0.05);
    expect(away.at(-1)!.length()).toBeLessThan(0.001);
  });

  it('脚が届かない所には、足を残さない', () => {
    const feet = new Feet();
    const straight: Leg = { ...RIGHT, length: 0.825 };
    for (let i = 0; i < 60; i++) {
      const away = feet.plant('right', straight, WALK, SECONDS).setY(0);
      expect(straight.ankle.clone().add(away).distanceTo(straight.hip)).toBeLessThan(0.8251);
    }
  });
});
