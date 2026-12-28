import * as THREE from 'three';

type Rgb = [number, number, number];
type Brush = (pixels: Uint8ClampedArray, i: number) => void;

const rgb = (color: string): Rgb => {
  const value = Number.parseInt(color.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
};

// 色を塗る画像の約束は tools/build_models.py。明るさに色を掛け、割合に応じて差し色を混ぜる
export function cloth(base: string, accent = base): Brush {
  const from = rgb(base);
  const to = rgb(accent);
  return (pixels, i) => {
    const shade = pixels[i]! / 128;
    const mix = pixels[i + 1]! / 255;
    for (let k = 0; k < 3; k++) pixels[i + k] = (from[k]! + (to[k]! - from[k]!) * mix) * shade;
  };
}

// toneは元の肌に掛ける色。青が赤より強い点はインナー
export function skin(tone: Rgb, inner: string): Brush {
  const shorts = rgb(inner);
  return (pixels, i) => {
    const isCloth = pixels[i + 2]! > pixels[i]!;
    const color = pixels[i + 1]! > 127 ? shorts : [255, 255, 255];
    for (let k = 0; k < 3; k++) pixels[i + k] = isCloth ? color[k]! * 0.96 : pixels[i + k]! * tone[k]!;
  };
}

// 元の画像を残し、選んだ色で何度でも塗り直せるテクスチャ
export class PaintedTexture {
  readonly texture: THREE.CanvasTexture;
  private readonly context: CanvasRenderingContext2D;
  private readonly source: ImageData;

  constructor(original: THREE.Texture) {
    const image = original.image as ImageBitmap;
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    this.context = canvas.getContext('2d', { willReadFrequently: true })!;
    this.context.drawImage(image, 0, 0);
    this.source = this.context.getImageData(0, 0, canvas.width, canvas.height);
    this.texture = new THREE.CanvasTexture(canvas, undefined, original.wrapS, original.wrapT);
    this.texture.flipY = original.flipY;
    this.texture.colorSpace = original.colorSpace;
    this.texture.anisotropy = 8;
  }

  paint(brush: Brush): void {
    const { width, height, data } = this.source;
    const pixels = new ImageData(new Uint8ClampedArray(data), width, height);
    for (let i = 0; i < data.length; i += 4) brush(pixels.data, i);
    this.context.putImageData(pixels, 0, 0);
    this.texture.needsUpdate = true;
  }
}
