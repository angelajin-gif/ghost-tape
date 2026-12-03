// Saves a file through a temporary link, then frees the object URL. Throws when the browser cannot.
import { REVOKE_DELAY_MS } from '../tokens';

export function saveBlobInDocument(doc: Document, blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = doc.createElement('a');
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    doc.body.append(link);
    link.click();
    link.remove();
  } finally {
    // Revoked later: some browsers start the save after the click handler returns.
    globalThis.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
}
