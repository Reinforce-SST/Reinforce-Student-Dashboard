/**
 * Shared client-side image size validation and DataURL preview reader.
 */

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;

export function readImagePreview(
  file: File,
  maxBytes: number = MAX_IMAGE_UPLOAD_BYTES
): Promise<string> {
  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return Promise.reject(new Error(`Image file must be under ${mb}MB.`));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Could not read the selected image file."));
    reader.readAsDataURL(file);
  });
}
