import { cardImageSizes, type CardImageSlot } from "./business-card";

// Vercel refuses any request over 4.5 MB, a Server Action's included, and phone photos are often
// bigger. Each image is shrunk here to the size the server keeps anyway, so a save stays well under.
const keepAsIs = 1024 * 1024;

function encode(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/** The picked image, shrunk to its slot's size. The original comes back if it can't be read or is already small. */
export async function shrinkCardImage(file: File, slot: CardImageSlot): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    // Turned upright by its EXIF orientation, which re-encoding would otherwise lose.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  const { width, height } = cardImageSizes[slot];
  const scale = Math.min(1, width / bitmap.width, height / bitmap.height);
  if (scale === 1 && file.size <= keepAsIs) {
    bitmap.close();
    return file;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // WebP keeps transparency and stays small. Safari can't make it: logos then go as PNG, which keeps
  // their transparency at their small size, and the large photos as JPEG.
  let blob = await encode(canvas, "image/webp", 0.92);
  if (blob?.type !== "image/webp") {
    blob = slot === "logo" || slot === "stampLogo" ? await encode(canvas, "image/png") : await encode(canvas, "image/jpeg", 0.9);
  }
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], file.name.replace(/\.\w+$/, "") + (blob.type === "image/png" ? ".png" : blob.type === "image/jpeg" ? ".jpg" : ".webp"),
    { type: blob.type });
}
