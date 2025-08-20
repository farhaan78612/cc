import express, { Request, Response } from 'express';
import { PrismaClient, UserRole } from '@prisma/client';
import authenticateToken from '../utils/authenticateToken';
import { v4 as uuidv4 } from 'uuid';
import { uploadIssueAttachments, getSignedUrls, getSignedUrl } from '../utils/supabaseUpload';
import { PushNotificationService } from '../services/firebaseAdmin';

const prisma = new PrismaClient();
const router = express.Router();

const isResident = async (req: Request, res: Response, next: Function) => {
  try {
    if (req.user.role !== UserRole.resident && req.user.role !== UserRole.owner && req.user.role !== UserRole.trustee) {
      return res.status(403).json({
        message: 'Only residents, owners, or trustees can perform this action',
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

router.get('/profile', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        countryCode: true,
        role: true,
        ownedUnits: {
          select: {
            id: true,
            unitNumber: true,
            complex: {
              select: {
                id: true,
                name: true,
                address: true
              }
            }
          }
        },
        residingUnits: {
          select: {
            id: true,
            unitNumber: true,
            complex: {
              select: {
                id: true,
                name: true,
                address: true
              }
            }
          }
        }
      }
    });

    if (!user) {
      return res.status(404).json({
        message: 'User not found',
        errorType: 'user_not_found'
      });
    }

    res.json({ user });
  } catch (error) {
    console.error('Error fetching user profile:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.patch('/profile', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const { fullName, phone, countryCode } = req.body;

    if (!fullName) {
      return res.status(400).json({
        message: 'Full name is required',
        errorType: 'missing_fields'
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        fullName,
        phone: phone || null,
        countryCode: countryCode || '+27'
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        countryCode: true,
        role: true
      }
    });

    res.json({
      message: 'Profile updated successfully',
      user: updatedUser
    });
  } catch (error) {
    console.error('Error updating profile:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/issues', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const status = req.query.status as string | undefined;
    const category = req.query.category as string | undefined;

    const offset = (page - 1) * limit;

    let whereCondition: any = {};
    
    const userUnits = await prisma.unit.findMany({
      where: {
        OR: [
          { residentId: userId },
          { ownerId: userId }
        ]
      },
      select: {
        id: true
      }
    });
    
    const unitIds = userUnits.map(unit => unit.id);
    
    if (unitIds.length === 0) {
      return res.json({
        issues: [],
        pagination: {
          currentPage: page,
          totalPages: 0,
          totalIssues: 0,
          pageSize: limit
        }
      });
    }
    
    whereCondition.OR = [
      { reportedById: userId },
      { unitId: { in: unitIds } }
    ];
    
    if (status) {
      whereCondition.status = status;
    }
    
    if (category) {
      whereCondition.category = category;
    }

    const [totalIssues, issues] = await Promise.all([
      prisma.issue.count({ where: whereCondition }),
      prisma.issue.findMany({
        where: whereCondition,
        include: {
          unit: {
            select: {
              unitNumber: true
            }
          },
          complex: {
            select: {
              name: true
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit
      })
    ]);

  const issuesWithSignedUrls = await Promise.all(
  issues.map(async (issue) => {
    let imageUrls: string[] = [];

    if (issue.images && Array.isArray(issue.images) && issue.images.length > 0) {
      try {
        imageUrls = await getSignedUrls(issue.images as string[]);
      } catch (error) {
        console.error("Error getting signed URLs:", error);
      }
    }


        return {
          id: issue.id,
          issueCode: issue.issueCode,
          title: issue.title,
          description: issue.description,
          category: issue.category,
          location: issue.location,
          status: issue.status,
          createdAt: issue.createdAt,
          updatedAt: issue.updatedAt,
          unitNumber: issue.unit.unitNumber,
          complexName: issue.complex.name,
          images: imageUrls
        };
      })
    );

    const totalPages = Math.ceil(totalIssues / limit);

    res.json({
      issues: issuesWithSignedUrls,
      pagination: {
        currentPage: page,
        totalPages,
        totalIssues,
        pageSize: limit
      }
    });
  } catch (error) {
    console.error('Error fetching issues:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/issues', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const { 
      title, 
      description, 
      complexId, 
      unitId, 
      category, 
      location,
      images 
    } = req.body;
    
    if (!title || !description || !complexId || !unitId || !category || !location) {
      return res.status(400).json({
        message: 'Missing required fields',
        errorType: 'missing_fields'
      });
    }

    const userId = req.user.id;
    const userFullName = req.user.fullName;

    const unit = await prisma.unit.findFirst({
      where: {
        id: unitId,
        complexId: complexId,
        OR: [
          { residentId: userId },
          { ownerId: userId }
        ]
      },
      include: {
        complex: {
          select: {
            name: true
          }
        }
      }
    });

    if (!unit) {
      return res.status(403).json({
        message: 'Unit not found or not authorized',
        errorType: 'unauthorized_unit'
      });
    }

    let imagePaths: string[] = [];
    
    if (images && Array.isArray(images) && images.length > 0) {
      try {
        const uploadedFiles = await uploadIssueAttachments(images);
        imagePaths = uploadedFiles.map(file => file.path);
      } catch (uploadError) {
        console.error('Error uploading images:', uploadError);
        return res.status(400).json({
          message: uploadError.message || 'Error uploading images',
          errorType: 'upload_error'
        });
      }
    }

    const issueCode = generateIssueCode();

    const newIssue = await prisma.issue.create({
      data: {
        issueCode,
        title,
        description,
        category,
        location,
        images: imagePaths,
        complex: {
          connect: { id: complexId }
        },
        unit: {
          connect: { id: unitId }
        },
        reportedBy: {
          connect: { id: userId }
        }
      },
      include: {
        unit: {
          select: {
            unitNumber: true
          }
        }
      }
    });

    try {
      const notificationTitle = "New Issue Reported";
      const notificationBody = `${userFullName || 'A resident'} reported "${title}" in unit ${unit.unitNumber}`;
      const notificationData = {
        type: "new_issue",
        issueId: newIssue.id,
        issueCode: newIssue.issueCode,
        complexId: complexId,
        unitNumber: unit.unitNumber,
        category: category,
        priority: newIssue.status === 'urgent' ? 'high' : 'normal'
      };

      await PushNotificationService.sendToManagingAgents(
        complexId,
        notificationTitle,
        notificationBody,
        notificationData
      );
    } catch (notificationError) {
      console.error('Error sending push notification for new issue:', notificationError);
    }

    res.status(201).json({
      message: 'Issue created successfully',
      issue: {
        id: newIssue.id,
        issueCode: newIssue.issueCode,
        title: newIssue.title,
        description: newIssue.description,
        category: newIssue.category,
        location: newIssue.location,
        status: newIssue.status,
        images: imagePaths,
        unitNumber: newIssue.unit.unitNumber,
        createdAt: newIssue.createdAt
      }
    });
  } catch (error) {
    console.error('Error creating issue:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/issues/:id', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const userUnits = await prisma.unit.findMany({
      where: {
        OR: [
          { residentId: userId },
          { ownerId: userId }
        ]
      },
      select: {
        id: true
      }
    });
    
    const unitIds = userUnits.map(unit => unit.id);

    const issue = await prisma.issue.findFirst({
      where: {
        id,
        OR: [
          { reportedById: userId },
          { unitId: { in: unitIds } }
        ]
      },
      include: {
        complex: {
          select: {
            id: true,
            name: true,
            address: true
          }
        },
        unit: {
          select: {
            id: true,
            unitNumber: true
          }
        },
        reportedBy: {
          select: {
            id: true,
            fullName: true,
            email: true
          }
        }
      }
    });

    if (!issue) {
      return res.status(404).json({
        message: 'Issue not found or not authorized to view',
        errorType: 'issue_not_found'
      });
    }

    let imageUrls: string[] = [];

if (issue.images && Array.isArray(issue.images) && issue.images.length > 0) {
  try {
    imageUrls = await getSignedUrls(issue.images as string[]);
  } catch (error) {
    console.error("Error getting signed URLs:", error);
  }
}


    res.json({
      issue: {
        id: issue.id,
        issueCode: issue.issueCode,
        title: issue.title,
        description: issue.description,
        category: issue.category,
        location: issue.location,
        status: issue.status,
        createdAt: issue.createdAt,
        updatedAt: issue.updatedAt,
        complex: issue.complex,
        unit: issue.unit,
        reportedBy: issue.reportedBy,
        images: imageUrls
      }
    });
  } catch (error) {
    console.error('Error fetching issue details:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/complexes', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;

    const userComplexes = await prisma.complex.findMany({
      where: {
        units: {
          some: {
            OR: [
              { residentId: userId },
              { ownerId: userId }
            ]
          }
        }
      },
      include: {
        units: {
          where: {
            OR: [
              { residentId: userId },
              { ownerId: userId }
            ]
          },
          select: {
            id: true,
            unitNumber: true,
            ownerId: true,
            residentId: true
          }
        },
        amenities: {
          select: {
            id: true,
            name: true,
            description: true,
            availability: true
          }
        },
        _count: {
          select: {
            units: true
          }
        }
      }
    });

    const trusteeMemberships = await prisma.complex.findMany({
      where: {
        trustees: {
          some: { id: userId }
        }
      },
      select: {
        id: true
      }
    });
    
    const trusteeComplexIds = new Set(trusteeMemberships.map(complex => complex.id));

    const complexesWithUserRole = userComplexes.map(complex => {
      const userRoles = [];
      
      if (complex.units.some(unit => unit.residentId === userId)) {
        userRoles.push('resident');
      }
      
      if (complex.units.some(unit => unit.ownerId === userId)) {
        userRoles.push('owner');
      }
      
      if (trusteeComplexIds.has(complex.id)) {
        userRoles.push('trustee');
      }
      
      return {
        id: complex.id,
        name: complex.name,
        address: complex.address,
        userRoles: userRoles,
        units: complex.units.map(unit => ({
          id: unit.id,
          unitNumber: unit.unitNumber,
          isOwner: unit.ownerId === userId,
          isResident: unit.residentId === userId
        })),
        amenities: complex.amenities,
        totalUnits: complex._count.units
      };
    });

    res.json({ complexes: complexesWithUserRole });
  } catch (error) {
    console.error('Error fetching complexes:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/complexes/:complexId/documents', authenticateToken, isResident, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const userId = req.user.id;

    const userHasAccess = await prisma.unit.findFirst({
      where: {
        complexId,
        OR: [
          { residentId: userId },
          { ownerId: userId }
        ]
      }
    });

    const isTrustee = await prisma.complex.findFirst({
      where: {
        id: complexId,
        trustees: {
          some: { id: userId }
        }
      }
    });

    if (!userHasAccess && !isTrustee) {
      return res.status(403).json({
        message: 'Not authorized to access documents for this complex',
        errorType: 'unauthorized_complex'
      });
    }

    const documents = await prisma.document.findMany({
      where: { complexId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        description: true,
        filePath: true,
        fileSize: true,
        createdAt: true,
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
          signedUrl = await getSignedUrl(doc.filePath);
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

const generateIssueCode = () => {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(-4).toUpperCase();
  return `ISS-${timestamp.slice(-4)}${random}`;
};

export default router;