import { supabase } from '../services/supabase';
import { BUCKET_NAME } from '../services/bucketSetup';
import { v4 as uuidv4 } from 'uuid';

interface UploadedFile {
  path: string;
  size: number;
  contentType: string;
}

type FileFolder = 'issues' | 'docs' | 'profiles';
type AllowedFileType = 'image' | 'pdf';

const ALLOWED_MIME_TYPES = {
  image: ['image/jpeg', 'image/jpg', 'image/png'],
  pdf: ['application/pdf']
};

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

const isValidBase64File = (base64String: string, allowedTypes: AllowedFileType[]): boolean => {
  const regex = new RegExp(
    `^data:(${allowedTypes.map(type => 
      ALLOWED_MIME_TYPES[type].join('|')
    ).join('|')});base64,`
  );
  return regex.test(base64String);
};

const getFileTypeFromBase64 = (base64String: string): string => {
  const matches = base64String.match(/^data:([^;]+);base64,/);
  if (!matches) {
    throw new Error('Invalid base64 format');
  }
  return matches[1];
};

const getFileExtension = (mimeType: string): string => {
  const extensions: { [key: string]: string } = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'application/pdf': 'pdf'
  };
  return extensions[mimeType] || 'unknown';
};

const uploadBase64ToSupabase = async (
  base64Data: string,
  folder: FileFolder,
  allowedTypes: AllowedFileType[]
): Promise<UploadedFile> => {
  if (!isValidBase64File(base64Data, allowedTypes)) {
    throw new Error(`Invalid file format. Allowed types: ${allowedTypes.join(', ')}`);
  }

  const contentType = getFileTypeFromBase64(base64Data);
  const base64Content = base64Data.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64Content, 'base64');
  const size = buffer.length;
  
  if (size > MAX_FILE_SIZE) {
    throw new Error(`File size exceeds ${MAX_FILE_SIZE / (1024 * 1024)}MB limit`);
  }

  const extension = getFileExtension(contentType);
  const fileName = `${folder}/${Date.now()}-${uuidv4()}.${extension}`;

  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(fileName, buffer, {
        contentType,
        cacheControl: '3600',
        upsert: false
      });

    if (error) {
      console.error('Supabase upload error:', error);
      throw new Error(error.message);
    }

    return {
      path: fileName,
      size,
      contentType
    };
  } catch (error) {
    console.error('Error uploading to Supabase:', error);
    throw new Error('Failed to upload file to storage');
  }
};

const uploadMultipleBase64ToSupabase = async (
  base64DataArray: string[],
  folder: FileFolder,
  allowedTypes: AllowedFileType[],
  maxFiles: number = 5
): Promise<UploadedFile[]> => {
  if (!Array.isArray(base64DataArray)) {
    throw new Error('Input must be an array of base64 strings');
  }

  if (base64DataArray.length > maxFiles) {
    throw new Error(`Maximum of ${maxFiles} files allowed`);
  }

  const uploadPromises = base64DataArray.map(base64Data => 
    uploadBase64ToSupabase(base64Data, folder, allowedTypes)
  );

  return Promise.all(uploadPromises);
};

const uploadIssueAttachments = (base64DataArray: string[]): Promise<UploadedFile[]> => {
  return uploadMultipleBase64ToSupabase(base64DataArray, 'issues', ['image'], 5);
};

const uploadDocuments = (base64DataArray: string[]): Promise<UploadedFile[]> => {
  return uploadMultipleBase64ToSupabase(base64DataArray, 'docs', ['pdf'], 3);
};

const uploadProfilePicture = (base64Data: string): Promise<UploadedFile> => {
  return uploadBase64ToSupabase(base64Data, 'profiles', ['image']);
};

const getSignedUrl = async (filePath: string): Promise<string> => {
  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .createSignedUrl(filePath, 60 * 60 * 24); // 24 hours expiry
      
    if (error) {
      console.error('Supabase signed URL error:', error);
      throw new Error(error.message);
    }
    
    return data.signedUrl;
  } catch (error) {
    // console.error('Error generating signed URL:', error);
    throw new Error('Failed to generate file access URL');
  }
};

const getSignedUrls = async (filePaths: string[]): Promise<string[]> => {
  const urlPromises = filePaths.map(path => getSignedUrl(path));
  return Promise.all(urlPromises);
};

const deleteFile = async (filePath: string): Promise<void> => {
  try {
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .remove([filePath]);
      
    if (error) {
      console.error('Supabase delete error:', error);
      throw new Error(error.message);
    }
  } catch (error) {
    console.error('Error deleting file:', error);
    throw new Error('Failed to delete file from storage');
  }
};

export { 
  uploadBase64ToSupabase,
  uploadMultipleBase64ToSupabase,
  uploadIssueAttachments,
  uploadDocuments,
  uploadProfilePicture,
  getSignedUrl,
  getSignedUrls,
  deleteFile,
  BUCKET_NAME,
  type UploadedFile,
  type FileFolder,
  type AllowedFileType
};