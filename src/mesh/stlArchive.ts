import { Zip, ZipPassThrough } from 'fflate';

/** Store the matching STL files without decoding or compressing their geometry again. */
export async function writeStlArchive(files: File[]): Promise<File> {
  const chunks: BlobPart[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const file of files) {
    const entry = new ZipPassThrough(file.name);
    zip.add(entry);
    const reader = file.stream().getReader();
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) entry.push(chunk.value);
      entry.push(new Uint8Array(), true);
    } finally {
      reader.releaseLock();
    }
  }
  zip.end();
  return new File(chunks, 'piece-out-aligned-stls.zip', { type: 'application/zip' });
}
