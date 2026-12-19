/**
 * A rendered PDF as base64, for posting to the server (Send, Mark as sent, Lock).
 * FileReader handles documents of any size natively — hand-rolling the
 * encoding means chunking around the call-stack limit in String.fromCharCode.
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      // Strip the "data:application/pdf;base64," prefix.
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the generated PDF"));
    reader.readAsDataURL(blob);
  });
}
