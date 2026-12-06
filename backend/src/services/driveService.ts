import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getDriveImageStream, fetchFolderImageDetails, findFolderIdByName } from '../utils/googleDrive.util';
import { uploadImageToSupabase } from '../utils/supabase.util';
import { optimizeImage, photoFingerprint, samePhoto } from '../utils/imageOptimize';
import { isRawFileName } from '../utils/rawPhoto';

const prisma = new PrismaClient();

const streamToBuffer = (stream: any): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const chunks: any[] = [];
    stream.on('data', (chunk: any) => chunks.push(chunk));
    stream.on('error', (err: any) => reject(err));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
};

const uploadDriveImagesToSupabase = async (folderId: string): Promise<{ urls: string[]; rawUrl: string | null }> => {
  try {
    const files = (await fetchFolderImageDetails(folderId))
      .sort((a: any, b: any) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const publicUrls: string[] = [];
    let rawUrl: string | null = null;
    let rawHash: string | null = null;
    const hashes: string[] = [];

    for (const file of files) {
      console.log(`  [Product Sync] Downloading: ${file.name} (${file.id})`);
      const streamRes = await getDriveImageStream(file.id);
      const raw = await streamToBuffer(streamRes.data);
      const hash = (await photoFingerprint(raw)) || createHash('sha1').update(raw).digest('hex');
      const img = await optimizeImage(raw, file.name, file.mimeType || 'image/jpeg');
      const publicUrl = await uploadImageToSupabase(img.buffer, img.filename, img.mimeType);
      
      // A photo named "Raw" is the admin-only original — never a customer photo
      if (isRawFileName(file.name)) { rawUrl = publicUrl; rawHash = hash; }
      else { publicUrls.push(publicUrl); hashes.push(hash); }
      console.log(`  [Product Sync] Uploaded: ${file.name} -> ${publicUrl}`);
    }

    // never keep an exact copy of the Raw photo as a customer photo
    return { urls: publicUrls.filter((_, i) => hashes[i] !== rawHash && !samePhoto(hashes[i], rawHash)), rawUrl };
  } catch (error: any) {
    console.error('  [Product Sync] Error syncing folder:', error.message);
    throw error;
  }
};

export const syncImagesForProduct = async (productId: string, productName: string): Promise<number> => {
  try {
    console.log(`Starting background sync for product ID: ${productId} with name: ${productName}`);
    // Determine the Google Drive folder ID for the product.
    // Primary method: find by product name.
    let folderId = await findFolderIdByName(productName);
    // Fallback: use folderUrl stored on the product or its colors.
    if (!folderId) {
      // Fetch product with folder data.
      const productRecord = await prisma.product.findUnique({
        where: { id: productId },
        include: { colors: true },
      });
      if (productRecord) {
        const possibleUrls = [productRecord.folderUrl, ...productRecord.colors.map((c: any) => c.folderUrl)].filter(Boolean);
        for (const url of possibleUrls) {
          const match = url?.match(/folders\/([a-zA-Z0-9_-]+)/);
          if (match) {
            folderId = match[1];
            break;
          }
        }
      }
    }
    if (!folderId) {
      console.error(`Folder not found in Google Drive for product ID: ${productId}`);
      return 0;
    }

    const { urls: allPublicUrls, rawUrl } = await uploadDriveImagesToSupabase(folderId);
    if (rawUrl) {
      await prisma.productRawImage.upsert({
        where: { productId },
        create: { productId, url: rawUrl },
        update: { url: rawUrl },
      });
    }

    // Photo order on the site: Fabric-1 (flat-lay), Fabric-2 (roll), customer photos, then Fabric-3 (design poster)
    // keep only the planned photos (Fabric-1, Close-up, Fabric-2, Fabric-3, customer photos), in that order
    const planned = plannedPhotos(allPublicUrls, (u) => u);
    allPublicUrls.splice(0, allPublicUrls.length, ...planned);

    if (allPublicUrls.length > 0) {
      await prisma.$transaction([
        prisma.productImage.deleteMany({ where: { productId } }),
        prisma.productImage.createMany({
          data: allPublicUrls.map((url, index) => ({
            productId,
            url,
            isMain: index === 0,
            order: index
          }))
        })
      ]);
      console.log(`Successfully synced ${allPublicUrls.length} images for product ID: ${productId}`);
      return allPublicUrls.length;
    } else {
      console.log(`No images found to sync for product ID: ${productId}`);
      return 0;
    }
  } catch (err: any) {
    console.error(`Failed to sync images for product ID: ${productId}`, err.message);
    return 0;
  }
};

/** Sort key for a synced photo URL (file name after the upload timestamp) */
/**
 * Photo order everywhere (sync, cards, product page):
 *   Fabric-1 (or, without one, any photo with a "1" in its name) → Close-up → Fabric-2 → Fabric-3
 *   → customer photos → anything else. Raw photos are never shown to customers.
 */
export function photoRank(url?: string | null): number {
  const file = decodeURIComponent(String(url || '').split('?')[0].split('/').pop() || '').replace(/^\d{10,}-/, '').toLowerCase();
  const n = Number((file.match(/(\d+)/) || [])[1] || 0);
  if (/close[\s_-]*up/.test(file)) return 200;
  const fab = file.match(/^fabric[\s_-]*(\d+)/);
  if (fab) { const k = Number(fab[1]); return k === 1 ? 100 : k === 2 ? 300 : k === 3 ? 400 : 450 + k; }
  if (/^customer/.test(file)) return 500 + n;
  if (n === 1) return 150; // no Fabric-1? a photo named with "1" leads
  return 600 + n;
}

/**
 * Only the planned photos, in order: Fabric-1 (or, without one, one photo with a "1" in its name),
 * Close-up, Fabric-2, Fabric-3, then customer photos. Anything else in the folder is not shown.
 * If a folder has none of these names at all, its photos are shown as they are.
 */
export function plannedPhotos<T>(items: T[], urlOf: (t: T) => string | null | undefined): T[] {
  const ranked = items.map((t) => ({ t, r: photoRank(urlOf(t)), u: String(urlOf(t) || '') }))
    .sort((a, b) => a.r - b.r);
  // Folders that don't use Fabric-N / Close-up names (e.g. "Polka Dot - 1, 2, 3") show all their photos in order
  if (!ranked.some((x) => x.r === 100 || x.r === 200 || x.r === 300 || x.r === 400)) return ranked.map((x) => x.t);
  const hasFabric1 = ranked.some((x) => x.r === 100);
  let usedOne = false;
  const keep = ranked.filter((x) => {
    if (x.r === 100 || x.r === 200 || x.r === 300 || x.r === 400) return true;
    if (x.r >= 500 && x.r < 600) return true; // customer photos
    if (x.r === 150 && !hasFabric1 && !usedOne) { usedOne = true; return true; }
    return false;
  });
  return (keep.length ? keep : ranked).map((x) => x.t);
}
