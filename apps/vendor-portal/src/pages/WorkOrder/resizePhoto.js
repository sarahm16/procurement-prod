// src/pages/WorkOrder/resizePhoto.js
//
// Phone photos are 3–8 MB. Shrinking them to 2000px on the long side before
// upload makes them go up in seconds on a weak signal and still look sharp.
// Anything the browser can't draw (or that's already small) goes up as is.
const MAX_SIDE = 2000;
const SKIP_UNDER = 600 * 1024; // already small enough

export async function resizePhoto(file) {
  if (!file.type.startsWith("image/") || file.size < SKIP_UNDER) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.type === "image/jpeg") return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file; // e.g. HEIC on a browser that can't decode it: the server takes it as is
  }
}
