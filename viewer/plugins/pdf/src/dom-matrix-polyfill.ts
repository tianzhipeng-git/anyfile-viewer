export interface DomMatrixLike {
  a?: number; b?: number; c?: number; d?: number; e?: number; f?: number;
  m11?: number; m12?: number; m21?: number; m22?: number; m41?: number; m42?: number;
}

/** Minimal pure-JS 2D DOMMatrix polyfill for pdf.js in Node environments without DOMMatrix. */
export class PureDomMatrix {
  a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
  readonly is2D = true;

  constructor(init?: number[] | readonly number[] | DomMatrixLike) {
    if (Array.isArray(init)) {
      if (init.length === 6) [this.a, this.b, this.c, this.d, this.e, this.f] = init;
      else if (init.length === 16) [this.a, this.b, this.c, this.d, this.e, this.f] = [init[0], init[1], init[4], init[5], init[12], init[13]];
    } else if (init && typeof init === "object") {
      const m = init as DomMatrixLike;
      this.a = m.a ?? m.m11 ?? 1;
      this.b = m.b ?? m.m12 ?? 0;
      this.c = m.c ?? m.m21 ?? 0;
      this.d = m.d ?? m.m22 ?? 1;
      this.e = m.e ?? m.m41 ?? 0;
      this.f = m.f ?? m.m42 ?? 0;
    }
  }

  get m11() { return this.a; } set m11(v: number) { this.a = v; }
  get m12() { return this.b; } set m12(v: number) { this.b = v; }
  get m21() { return this.c; } set m21(v: number) { this.c = v; }
  get m22() { return this.d; } set m22(v: number) { this.d = v; }
  get m41() { return this.e; } set m41(v: number) { this.e = v; }
  get m42() { return this.f; } set m42(v: number) { this.f = v; }
  get isIdentity() { return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0; }

  multiplySelf(other: DomMatrixLike): this {
    const m = other instanceof PureDomMatrix ? other : new PureDomMatrix(other);
    const [a, b, c, d, e, f] = [this.a, this.b, this.c, this.d, this.e, this.f];
    this.a = a * m.a + c * m.b; this.b = b * m.a + d * m.b;
    this.c = a * m.c + c * m.d; this.d = b * m.c + d * m.d;
    this.e = a * m.e + c * m.f + e; this.f = b * m.e + d * m.f + f;
    return this;
  }
  preMultiplySelf(other: DomMatrixLike): this {
    const m = new PureDomMatrix(other).multiplySelf(this);
    [this.a, this.b, this.c, this.d, this.e, this.f] = [m.a, m.b, m.c, m.d, m.e, m.f];
    return this;
  }
  multiply(other: DomMatrixLike) { return new PureDomMatrix(this).multiplySelf(other); }
  scaleSelf(sx = 1, sy = sx) { return this.multiplySelf({ a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 }); }
  scale(sx = 1, sy = sx) { return new PureDomMatrix(this).scaleSelf(sx, sy); }
  translateSelf(tx = 0, ty = 0) { return this.multiplySelf({ a: 1, b: 0, c: 0, d: 1, e: tx, f: ty }); }
  translate(tx = 0, ty = 0) { return new PureDomMatrix(this).translateSelf(tx, ty); }
  invertSelf(): this {
    const det = this.a * this.d - this.b * this.c;
    if (!det) { this.a = this.b = this.c = this.d = this.e = this.f = Number.NaN; return this; }
    const [a, b, c, d, e, f] = [this.a, this.b, this.c, this.d, this.e, this.f];
    this.a = d / det; this.b = -b / det; this.c = -c / det; this.d = a / det;
    this.e = (c * f - d * e) / det; this.f = (b * e - a * f) / det;
    return this;
  }
  inverse() { return new PureDomMatrix(this).invertSelf(); }
  transformPoint(pt: { x?: number; y?: number } = {}) {
    const x = pt.x ?? 0; const y = pt.y ?? 0;
    return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f, z: 0, w: 1 };
  }
  static fromMatrix(init?: DomMatrixLike) { return new PureDomMatrix(init); }
}

export function installDomMatrixPolyfill(target: typeof globalThis = globalThis) {
  (target as { DOMMatrix?: unknown }).DOMMatrix ??= PureDomMatrix;
}

installDomMatrixPolyfill();
