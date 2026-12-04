export const PHOTO_BUCKET = 'itemtrace-photos';
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export function checkPhoto(file) {
  if (!file) return null;
  if (!file.size) throw new Error('Choose a nonempty JPG or PNG photo.');
  if (!['image/jpeg','image/png'].includes(file.type)) throw new Error('Choose a JPG or PNG photo.');
  if (file.size > PHOTO_MAX_BYTES) throw new Error('Photo must be 5 MB or smaller.');
  return file.type === 'image/png' ? 'png' : 'jpg';
}

export async function uploadPhoto(client, ownerId, requestId, file) {
  const extension = checkPhoto(file);
  if (!extension) return null;
  const path = `${ownerId}/${requestId}.${extension}`;
  const bucket = client.storage.from(PHOTO_BUCKET);
  const {error} = await bucket.upload(path,file,{contentType:file.type,upsert:false});
  if (error) {
    if (!/already exists/i.test(error.message || '')) throw new Error(`Photo upload failed: ${error.message}`);
    const {error:readError} = await bucket.info(path);
    if (readError) throw new Error('Existing photo could not be verified for this retry.');
  }
  return `${PHOTO_BUCKET}/${path}`;
}
