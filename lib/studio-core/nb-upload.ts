export type NbUploadResult = { url: string; key?: string };

export async function uploadToNb(_body: Buffer | Blob, _filename: string, _contentType?: string): Promise<NbUploadResult> {
  throw new Error('NB upload endpoint is not configured in this local build');
}
