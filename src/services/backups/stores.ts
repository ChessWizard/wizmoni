import type { AzblobTarget, GcsTarget, S3Target } from '@/core/backups/types';
import { blobDelete, blobList, blobRoot, blobUpload } from '@/services/azure/blob';
import { s3Delete, s3List, s3Upload } from '@/services/aws/s3';
import { deleteObject, listObjects, uploadFile } from '@/services/gcp/storage';
import type { TargetRecord } from './destinations';

/** A bucket of any cloud, as backups use one: files go in under a name, are counted, and leave again. */
export interface ObjectStore {
  /** The start of every address in it. */
  root: string;
  prefix: string;
  upload(name: string, path: string): Promise<unknown>;
  list(prefix: string): Promise<{ name: string; size: number }[]>;
  remove(name: string): Promise<void>;
}

/** The bucket a target stands for, or null for a folder and an SFTP server. */
export async function storeOf(target: TargetRecord): Promise<ObjectStore | null> {
  const { credentialId } = target;
  if (target.kind === 'gcs') {
    const { bucket, prefix } = target.config as GcsTarget;
    return {
      root: `gs://${bucket}`,
      prefix,
      upload: (name, path) => uploadFile(credentialId, bucket, name, path),
      list: (under) => listObjects(credentialId, bucket, under),
      remove: (name) => deleteObject(credentialId, bucket, name),
    };
  }
  if (target.kind === 's3') {
    const { bucket, prefix } = target.config as S3Target;
    return { root: `s3://${bucket}`, prefix, upload: (name, path) => s3Upload(credentialId, bucket, name, path), list: (under) => s3List(credentialId, bucket, under), remove: (name) => s3Delete(credentialId, bucket, name) };
  }
  if (target.kind === 'azblob') {
    const { prefix, ...place } = target.config as AzblobTarget;
    return { root: await blobRoot(credentialId, place), prefix, upload: (name, path) => blobUpload(credentialId, place, name, path), list: (under) => blobList(credentialId, place, under), remove: (name) => blobDelete(credentialId, place, name) };
  }
  return null;
}
