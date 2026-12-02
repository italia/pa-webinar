// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * @deprecated Thin shim over `@/lib/storage` preserved to avoid
 * touching a pile of call-sites in one go. New code should import
 * from `@/lib/storage` directly. The symbol names here are kept
 * for backwards compatibility with existing routes:
 *
 *   isAzureConfigured()      → replace with isFilesStorageConfigured()
 *   generateUploadSasUrl     → provider.getUploadUrl()
 *   generateDownloadSasUrl   → provider.getDownloadUrl()
 *   deleteBlob               → provider.delete()
 *   getBlobProperties        → provider.stat() (not yet in interface)
 *   ensureContainer          → provider.ensure()
 *
 * Migrating the remaining call-sites and deleting this shim is a separate
 * cleanup: it touches many files and nothing else depends on it happening now.
 */

import { getFilesStorage } from '@/lib/storage';

export function isAzureConfigured(): boolean {
  return getFilesStorage() !== null;
}

export async function ensureContainer(): Promise<void> {
  const provider = getFilesStorage();
  if (!provider) throw new Error('Files storage is not configured');
  await provider.ensure();
}

export function getBlobPath(eventId: string, fileName: string): string {
  return `events/${eventId}/files/${fileName}`;
}

export async function generateUploadSasUrl(
  blobPath: string,
  expiresInMinutes = 30,
): Promise<string> {
  const provider = getFilesStorage();
  if (!provider) throw new Error('Files storage is not configured');
  const { uploadUrl } = await provider.getUploadUrl(blobPath, { expiresInMinutes });
  return uploadUrl;
}

export async function deleteBlob(blobPath: string): Promise<boolean> {
  const provider = getFilesStorage();
  if (!provider) return false;
  try {
    return await provider.delete(blobPath);
  } catch (error) {
    console.error('Failed to delete blob:', blobPath, error);
    return false;
  }
}
