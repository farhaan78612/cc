import express, { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { uploadDocuments, getSignedUrls, getSignedUrl, deleteFile } from '../utils/supabaseUpload';
import authenticateToken from '../utils/authenticateToken';
const prisma = new PrismaClient();
const router = express.Router();
import { PushNotificationService } from '../services/firebaseAdmin';

const isManagingAgent = async (req: Request, res: Response, next: Function) => {
  try {
    if (req.user.role !== 'managingAgent') {
      return res.status(403).json({
        message: 'Only managing agents can perform this action',
        errorType: 'unauthorized_role'
      });
    }
    next();
  } catch (error) {
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
};


router.post('/upload', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { title, description, complexId, document } = req.body; 
    const uploaderName = req.user.fullName;
    
    if (!title || !complexId || !document) {
      return res.status(400).json({
        message: 'Missing required fields',
        errorType: 'missing_fields'
      });
    }

    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        managingAgentId: req.user.id
      }
    });

    if (!complex) {
      return res.status(403).json({
        message: 'Complex not found or not authorized',
        errorType: 'unauthorized_complex'
      });
    }

    try {
      const [uploadedFile] = await uploadDocuments([document]);
      
      const newDocument = await prisma.document.create({
        data: {
          title,
          description,
          filePath: uploadedFile.path,
          fileSize: uploadedFile.size,
          complex: {
            connect: { id: complexId }
          },
          uploadedBy: {
            connect: { id: req.user.id }
          }
        }
      });

      try {
        const notificationTitle = "New Document Available";
        const notificationBody = `A new document "${title}" has been uploaded`;
        const notificationData = {
          type: "new_document",
          documentId: newDocument.id,
          documentTitle: title,
          complexId: complexId,
          complexName: complex.name,
          uploadedBy: uploaderName || 'Management'
        };

        await PushNotificationService.sendToResidents(
          complexId,
          notificationTitle,
          notificationBody,
          notificationData,
          req.user.id
        );
        
      } catch (notificationError) {
        console.error('Error sending push notification for new document:', notificationError);
      }

      res.status(201).json({
        message: 'Document uploaded successfully',
        document: {
          id: newDocument.id,
          title: newDocument.title,
          description: newDocument.description,
          fileSize: newDocument.fileSize,
          createdAt: newDocument.createdAt
        }
      });

    } catch (uploadError) {
      console.error('Error uploading document:', uploadError);
      return res.status(400).json({
        message: uploadError.message || 'Error uploading document',
        errorType: 'upload_error'
      });
    }

  } catch (error) {
    console.error('Error creating document record:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});


router.delete('/:documentId', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { documentId } = req.params;

    const document = await prisma.document.findFirst({
      where: {
        id: documentId,
        complex: {
          managingAgentId: req.user.id
        }
      }
    });

    if (!document) {
      return res.status(404).json({
        message: 'Document not found or not authorized',
        errorType: 'document_not_found'
      });
    }

    try {
      await deleteFile(document.filePath);
    } catch (deleteError) {
      console.error('Error deleting file from storage:', deleteError);
    }

    await prisma.document.delete({
      where: { id: documentId }
    });

    res.status(200).json({
      message: 'Document deleted successfully'
    });

  } catch (error) {
    console.error('Error deleting document:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/complex/:complexId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;


    let isAuthorized = false;
    
    if (userRole === 'managingAgent') {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          managingAgentId: userId
        }
      });
      isAuthorized = !!complex;
    } else if (userRole === 'trustee') {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      isAuthorized = !!complex;
    } else if (userRole === 'resident' || userRole === 'owner') {
      const unit = await prisma.unit.findFirst({
        where: {
          complexId,
          OR: [
            { residentId: userId },
            { ownerId: userId }
          ]
        }
      });
      isAuthorized = !!unit;
    }

    if (!isAuthorized) {
      return res.status(403).json({
        message: 'Not authorized to view these documents',
        errorType: 'unauthorized'
      });
    }

    const documents = await prisma.document.findMany({
      where: { complexId },
      orderBy: { createdAt: 'desc' },
      include: {
        uploadedBy: {
          select: {
            fullName: true
          }
        }
      }
    });

    const documentsWithUrls = await Promise.all(
      documents.map(async (doc) => {
        let signedUrl = '';
        try {
          const urls = await getSignedUrls([doc.filePath]);
          signedUrl = urls[0] || '';
        } catch (error) {
          // console.error(`Error generating signed URL for document ${doc.id}:`, error);
        }
        
        return {
          id: doc.id,
          title: doc.title,
          description: doc.description,
          fileSize: doc.fileSize,
          uploadedBy: doc.uploadedBy.fullName,
          createdAt: doc.createdAt,
          url: signedUrl
        };
      })
    );

    res.json({ documents: documentsWithUrls });

  } catch (error) {
    console.error('Error fetching documents:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

export default router;