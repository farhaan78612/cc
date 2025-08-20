import { supabase, ensureBucketExists, createFolderStructure } from './supabase';

const BUCKET_NAME = 'cc-assets';

export async function initBuckets() {
  try {
    const bucketCreated = await ensureBucketExists(BUCKET_NAME);
    
    if (bucketCreated) {
      await createFolderStructure(BUCKET_NAME, ['issues', 'docs', 'profiles']);
      return true;
    }
    
    const { data: buckets, error } = await supabase.storage.listBuckets();
    
    if (error) {
      console.error('Error listing buckets with regular client:', error);
      return false;
    }
    
    const bucketExists = buckets.some(bucket => bucket.name === BUCKET_NAME);
    
    if (!bucketExists) {
      console.log('Please add SUPABASE_SERVICE_ROLE_KEY to your .env file or create the bucket manually.');
      return false;
    }
    
    const folders = ['issues', 'docs', 'profiles'];
    for (const folder of folders) {
      try {
        await supabase.storage
          .from(BUCKET_NAME)
          .upload(`${folder}/.keep`, new Uint8Array(0), {
            contentType: 'text/plain',
            upsert: true
          });
      } catch (folderError) {
        // Silent catch - we don't need warnings for expected folder cases
      }
    }
    
    return true;
  } catch (error) {
    console.error('Failed to initialize storage buckets:', error);
    return false;
  }
}

export async function diagnoseBucketIssue() {
  try {
    const { data: buckets, error: listError } = await supabase.storage.listBuckets();
    
    if (listError) {
      console.error('Error listing buckets:', listError);
      return;
    }
    
    if (buckets.some(bucket => bucket.name === BUCKET_NAME)) {
      const { data: files, error: filesError } = await supabase.storage
        .from(BUCKET_NAME)
        .list();
        
      if (filesError) {
        console.error(`Error listing files in bucket '${BUCKET_NAME}':`, filesError);
        return;
      }
    }
  } catch (error) {
    console.error('Diagnostic failed with error:', error);
  }
}

export { BUCKET_NAME };