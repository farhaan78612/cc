import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
  throw new Error('Missing Supabase credentials in environment variables');
}

export const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY,
  {
    auth: {
      persistSession: false
    }
  }
);

export const supabaseAdmin = process.env.SUPABASE_SERVICE_ROLE_KEY 
  ? createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          persistSession: false
        }
      }
    )
  : null;

export async function ensureBucketExists(bucketName: string) {
  if (!supabaseAdmin) {
    return false;
  }

  try {
    const { data: buckets, error: listError } = await supabaseAdmin.storage.listBuckets();
    
    if (listError) {
      console.error('Error listing buckets:', listError);
      return false;
    }
    
    const bucketExists = buckets.some(bucket => bucket.name === bucketName);
    
    if (bucketExists) {
      return true;
    }
    
    const { error: createError } = await supabaseAdmin.storage.createBucket(bucketName, {
      public: true
    });
    
    if (createError) {
      console.error(`Error creating bucket '${bucketName}':`, createError);
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('Error ensuring bucket exists:', error);
    return false;
  }
}

export async function createFolderStructure(bucketName: string, folders: string[]) {
  const client = supabaseAdmin || supabase;

  try {
    for (const folder of folders) {
      try {
        const { error } = await client.storage
          .from(bucketName)
          .upload(`${folder}/.keep`, new Uint8Array(0), {
            contentType: 'text/plain',
            upsert: true
          });
          
        if (error && !error.message.includes('already exists')) {
          console.error(`Error creating folder '${folder}':`, error);
        }
      } catch (error) {
        console.error(`Error with folder '${folder}':`, error);
      }
    }
    return true;
  } catch (error) {
    console.error('Error creating folder structure:', error);
    return false;
  }
}

export async function testSupabaseConnection() {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      console.error('Supabase connection error:', error);
      return false;
    }
    return true;
  } catch (e) {
    console.error('Supabase connection test failed:', e);
    return false;
  }
}