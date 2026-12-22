import { type ImageKind, IMAGE_MIME } from './image-kind.ts';

/** A picture decoded and drawn again as a PNG no longer than `maxEdge` on a side. */
export interface Rasterized {
  readonly png: Uint8Array;
  /** A small data URL for the row of attachments and the transcript. */
  readonly thumbnail: string;
}

/** The longest side of a thumbnail, in pixels. */
export const THUMBNAIL_EDGE = 96;

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function draw(bitmap: ImageBitmap, edge: number): HTMLCanvasElement {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = canvasOf(bitmap.width * scale, bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function blobOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error('no PNG'));
      else resolve(blob);
    }, 'image/png');
  });
}

/** A decoded picture that can be drawn again at any size, until it is closed. */
export interface OpenImage {
  /** The picture as a PNG at most `maxEdge` pixels on a side, with its preview. */
  readonly render: (maxEdge: number) => Promise<Rasterized>;
  readonly close: () => void;
}

/**
 * Decodes the bytes of a picture of a known kind once (a GIF or an animated picture gives its
 * first frame). Each `render` draws it again at most `maxEdge` pixels on a side as a PNG the
 * browser's own encoder wrote, so nothing of the original file (metadata, a trailing payload)
 * goes on. The caller checks the declared size first (image-size.ts), because decoding allocates
 * the whole picture. Rejects when the bytes do not decode.
 */
export async function openImage(bytes: Uint8Array, kind: ImageKind): Promise<OpenImage> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: IMAGE_MIME[kind] }));
  return {
    render: async (maxEdge) => {
      const png = new Uint8Array(await (await blobOf(draw(bitmap, maxEdge))).arrayBuffer());
      return { png, thumbnail: draw(bitmap, THUMBNAIL_EDGE).toDataURL('image/png') };
    },
    close: () => {
      bitmap.close();
    },
  };
}
