import { pdf } from "@react-pdf/renderer";
import { MinutePdfDocument, type MinutePdfModel } from "./MinutePdfDocument";

/**
 * Loaded on demand (import("./renderMinutePdf")) so @react-pdf stays out of the
 * detail page's bundle until someone exports or sends.
 */
export async function renderMinutePdf(model: MinutePdfModel): Promise<Blob> {
  return pdf(<MinutePdfDocument model={model} />).toBlob();
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Chunked: spreading a multi-megabyte array into fromCharCode overflows the stack.
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  }
  return btoa(binary);
}
