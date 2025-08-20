import express, { Request, Response } from 'express';
import { PrismaClient, IssueStatus, UserRole } from '@prisma/client';
import authenticateToken from '../utils/authenticateToken';
import { v4 as uuidv4 } from 'uuid';
const prisma = new PrismaClient();
const router = express.Router();
import { PushNotificationService } from '../services/firebaseAdmin';

router.post('/', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { complexId, unitId, category, location, title, description, images } = req.body;
    const userId = req.user.id;
    const userRole = req.user.role;

    if (!complexId || !unitId || !category || !location || !title || !description) {
      return res.status(400).json({
        message: 'Missing required fields',
        errorType: 'missing_fields'
      });
    }

    const unit = await prisma.unit.findFirst({
      where: {
        id: unitId,
        complexId: complexId
      }
    });

    if (!unit) {
      return res.status(404).json({
        message: 'Unit not found in this complex',
        errorType: 'unit_not_found'
      });
    }

    const userHasAccess = await prisma.unit.findFirst({
      where: {
        id: unitId,
        residentId: userId
      }
    });

    if (!userHasAccess && userRole !== UserRole.managingAgent) {
      return res.status(403).json({
        message: 'You do not have permission to create issues for this unit',
        errorType: 'permission_denied'
      });
    }

  
    const issueCode = `ISS-${Date.now().toString().slice(-6)}-${uuidv4().slice(0, 4)}`;


    let uploadedImages: string[] = [];
    const issue = await prisma.issue.create({
      data: {
        complex: { connect: { id: complexId } },
        unit: { connect: { id: unitId } },
        reportedBy: { connect: { id: userId } },
        issueCode,
        category,
        location,
        title,
        description,
        images: uploadedImages,
        status: IssueStatus.pending
      }
    });

    res.status(201).json({
      message: 'Issue created successfully',
      issue
    });
  } catch (error) {
    console.error('Error creating issue:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;
    const { complexId, status, page = 1, limit = 10 } = req.query;
    
    const skip = (Number(page) - 1) * Number(limit);
    const take = Number(limit);

    const whereClause: any = {};
    
    if (complexId) {
      whereClause.complexId = complexId as string;
    }
    
    if (status) {
      whereClause.status = status as IssueStatus;
    }

    if (userRole === UserRole.managingAgent) {
      const managedComplexes = await prisma.complex.findMany({
        where: {
          managingAgentId: userId
        },
        select: {
          id: true
        }
      });

      const complexIds = managedComplexes.map(complex => complex.id);
      
      if (complexId) {
        if (!complexIds.includes(complexId as string)) {
          return res.status(403).json({
            message: 'You do not have permission to view issues for this complex',
            errorType: 'permission_denied'
          });
        }
      } else {
        whereClause.complexId = { in: complexIds };
      }
    } 
    else if (userRole === UserRole.trustee) {
      const trusteeComplexes = await prisma.complex.findMany({
        where: {
          trustees: {
            some: {
              id: userId
            }
          }
        },
        select: {
          id: true
        }
      });

      const complexIds = trusteeComplexes.map(complex => complex.id);
      
      if (complexId) {
        if (!complexIds.includes(complexId as string)) {
          return res.status(403).json({
            message: 'You do not have permission to view issues for this complex',
            errorType: 'permission_denied'
          });
        }
      } else {
        whereClause.complexId = { in: complexIds };
      }
    }
    else if (userRole === UserRole.owner) {
      const ownedUnits = await prisma.unit.findMany({
        where: {
          ownerId: userId
        },
        select: {
          id: true
        }
      });
      
      const unitIds = ownedUnits.map(unit => unit.id);
      whereClause.unitId = { in: unitIds };
    }
    else {
      whereClause.reportedById = userId;
    }

    const [issues, totalCount] = await Promise.all([
      prisma.issue.findMany({
        where: whereClause,
        include: {
          complex: {
            select: {
              name: true
            }
          },
          unit: {
            select: {
              unitNumber: true
            }
          },
          reportedBy: {
            select: {
              fullName: true,
              email: true
            }
          }
        },
        orderBy: {
          createdAt: 'desc'
        },
        skip,
        take
      }),
      prisma.issue.count({
        where: whereClause
      })
    ]);

    const totalPages = Math.ceil(totalCount / take);

    res.json({
      issues,
      pagination: {
        total: totalCount,
        page: Number(page),
        limit: take,
        totalPages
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

router.get('/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    const issue = await prisma.issue.findUnique({
      where: { id },
      include: {
        complex: {
          select: {
            id: true,
            name: true,
            managingAgentId: true
          }
        },
        unit: {
          select: {
            id: true,
            unitNumber: true,
            ownerId: true,
            residentId: true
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
        message: 'Issue not found',
        errorType: 'issue_not_found'
      });
    }

    const hasPermission = 
      issue.reportedById === userId || 
      (userRole === UserRole.managingAgent && issue.complex.managingAgentId === userId) || 
      (userRole === UserRole.trustee && await prisma.complex.findFirst({
        where: {
          id: issue.complexId,
          trustees: {
            some: {
              id: userId
            }
          }
        }
      })) || 
      (userRole === UserRole.owner && issue.unit.ownerId === userId) || 
      (issue.unit.residentId === userId); 

    if (!hasPermission) {
      return res.status(403).json({
        message: 'You do not have permission to view this issue',
        errorType: 'permission_denied'
      });
    }

    res.json({ issue });
  } catch (error) {
    console.error('Error fetching issue:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});


router.patch('/:id/status', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const userId = req.user.id;
    const userRole = req.user.role;
    const userFullName = req.user.fullName;

    if (!status || !Object.values(IssueStatus).includes(status as IssueStatus)) {
      return res.status(400).json({
        message: 'Invalid status value',
        errorType: 'invalid_status',
        allowedValues: Object.values(IssueStatus)
      });
    }

    const issue = await prisma.issue.findUnique({
      where: { id },
      include: {
        complex: {
          select: {
            managingAgentId: true,
            name: true
          }
        },
        unit: {
          select: {
            unitNumber: true
          }
        },
        reportedBy: {
          select: {
            fullName: true
          }
        }
      }
    });

    if (!issue) {
      return res.status(404).json({
        message: 'Issue not found',
        errorType: 'issue_not_found'
      });
    }

    let hasPermission = false;
    
    if (userRole === UserRole.managingAgent) {
      hasPermission = issue.complex.managingAgentId === userId;
    } else if (userRole === UserRole.trustee) {
      const isTrustee = await prisma.complex.findFirst({
        where: {
          id: issue.complexId,
          trustees: {
            some: {
              id: userId
            }
          }
        }
      });
      hasPermission = !!isTrustee;
    }

    if (!hasPermission) {
      return res.status(403).json({
        message: 'You do not have permission to update this issue',
        errorType: 'permission_denied'
      });
    }

    const previousStatus = issue.status;
    const updatedIssue = await prisma.issue.update({
      where: { id },
      data: { status: status as IssueStatus }
    });

    if (previousStatus !== status) {
      try {
        const statusDisplayMap = {
          'pending': 'Pending',
          'urgent': 'Urgent',
          'resolved': 'Resolved'
        };

        const notificationTitle = "Issue Status Updated";
        const notificationBody = `Your issue "${issue.title}" in unit ${issue.unit.unitNumber} has been marked as ${statusDisplayMap[status] || status}`;
        const notificationData = {
          type: "issue_status_update",
          issueId: issue.id,
          issueCode: issue.issueCode,
          oldStatus: previousStatus,
          newStatus: status,
          complexId: issue.complexId,
          unitNumber: issue.unit.unitNumber,
          updatedBy: userFullName || 'Management'
        };

        await PushNotificationService.sendToIssueReporter(
          issue.id,
          notificationTitle,
          notificationBody,
          notificationData
        );
      } catch (notificationError) {
        console.error('Error sending push notification for status update:', notificationError);
      }
    }

    res.json({
      message: 'Issue status updated successfully',
      issue: updatedIssue
    });
  } catch (error) {
    console.error('Error updating issue status:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.put('/:id/resolve', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;
    const userFullName = req.user.fullName;

    const issue = await prisma.issue.findUnique({
      where: { id },
      include: {
        complex: {
          select: {
            id: true,
            managingAgentId: true,
            name: true
          }
        },
        unit: {
          select: {
            unitNumber: true
          }
        },
        reportedBy: {
          select: {
            fullName: true
          }
        }
      }
    });

    if (!issue) {
      return res.status(404).json({
        message: 'Issue not found',
        errorType: 'issue_not_found'
      });
    }

    if (userRole !== UserRole.managingAgent || issue.complex.managingAgentId !== userId) {
      return res.status(403).json({
        message: 'Only the complex manager can resolve issues',
        errorType: 'permission_denied'
      });
    }

    const previousStatus = issue.status;

    const updatedIssue = await prisma.issue.update({
      where: { id },
      data: { 
        status: IssueStatus.resolved,
        updatedAt: new Date()
      }
    });

    if (previousStatus !== 'resolved') {
      try {
        const notificationTitle = "Issue Resolved";
        const notificationBody = `Your issue "${issue.title}" in unit ${issue.unit.unitNumber} has been resolved by ${userFullName || 'management'}`;
        const notificationData = {
          type: "issue_resolved",
          issueId: issue.id,
          issueCode: issue.issueCode,
          complexId: issue.complexId,
          unitNumber: issue.unit.unitNumber,
          resolvedBy: userFullName || 'Management'
        };

        await PushNotificationService.sendToIssueReporter(
          issue.id,
          notificationTitle,
          notificationBody,
          notificationData
        );
        
      } catch (notificationError) {
        console.error('Error sending push notification for issue resolution:', notificationError);
      }
    }

    res.json({
      message: 'Issue has been marked as resolved',
      issue: updatedIssue
    });
  } catch (error) {
    console.error('Error resolving issue:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});


router.get('/complex/:complexId', authenticateToken, async (req: Request, res: Response) => {
  try {
   const { complexId } = req.params;
    const { status, page = 1, limit = 10 } = req.query;
    
    const userId = req.user.id;
    const userRole = req.user.role;
    
    if (!complexId) {
      return res.status(400).json({
        message: 'Complex ID is required',
        errorType: 'missing_complex_id'
      });
    }

    const complex = await prisma.complex.findUnique({
      where: { id: complexId }
    });

    if (!complex) {
      return res.status(404).json({
        message: 'Complex not found',
        errorType: 'complex_not_found'
      });
    }

    let hasPermission = false;

    if (userRole === UserRole.managingAgent) {
      hasPermission = complex.managingAgentId === userId;
    } 
    else if (userRole === UserRole.trustee) {
      const isTrustee = await prisma.complex.findFirst({
        where: {
          id: complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasPermission = !!isTrustee;
    }

    if (!hasPermission) {
      return res.status(403).json({
        message: 'You do not have permission to view issues for this complex',
        errorType: 'permission_denied'
      });
    }

    const skip = (Number(page) - 1) * Number(limit);
    const take = Number(limit);
    
    const whereClause: any = {
      complexId: complexId
    };
    
    if (status) {
      whereClause.status = status as IssueStatus;
    }

    const [issues, totalCount] = await Promise.all([
      prisma.issue.findMany({
        where: whereClause,
        include: {
          unit: {
            select: {
              unitNumber: true,
              owner: {
                select: {
                  fullName: true,
                  email: true,
                  phone: true
                }
              },
              resident: {
                select: {
                  fullName: true,
                  email: true,
                  phone: true
                }
              }
            }
          },
          reportedBy: {
            select: {
              id: true,
              fullName: true,
              email: true,
              phone: true,
              role: true
            }
          }
        },
        orderBy: [
          { status: 'asc' },
          { createdAt: 'desc' }  
        ],
        skip,
        take
      }),
      prisma.issue.count({
        where: whereClause
      })
    ]);

    const totalPages = Math.ceil(totalCount / take);

    const groupedIssues = {
      urgent: issues.filter(issue => issue.status === IssueStatus.urgent),
      pending: issues.filter(issue => issue.status === IssueStatus.pending),
      resolved: issues.filter(issue => issue.status === IssueStatus.resolved),
      all: issues
    };

    const statusCounts = {
      urgent: await prisma.issue.count({ 
        where: { 
          complexId, 
          status: IssueStatus.urgent 
        }
      }),
      pending: await prisma.issue.count({ 
        where: { 
          complexId, 
          status: IssueStatus.pending 
        }
      }),
      resolved: await prisma.issue.count({ 
        where: { 
          complexId, 
          status: IssueStatus.resolved 
        }
      }),
      all: totalCount
    };

    res.json({
      issues: groupedIssues,
      statusCounts,
      pagination: {
        total: totalCount,
        page: Number(page),
        limit: take,
        totalPages
      }
    });
  } catch (error) {
    console.error('Error fetching complex issues:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.put('/:id/resolve', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    const issue = await prisma.issue.findUnique({
      where: { id },
      include: {
        complex: {
          select: {
            id: true,
            managingAgentId: true
          }
        }
      }
    });

    if (!issue) {
      return res.status(404).json({
        message: 'Issue not found',
        errorType: 'issue_not_found'
      });
    }

    if (userRole !== UserRole.managingAgent || issue.complex.managingAgentId !== userId) {
      return res.status(403).json({
        message: 'Only the complex manager can resolve issues',
        errorType: 'permission_denied'
      });
    }

    const updatedIssue = await prisma.issue.update({
      where: { id },
      data: { 
        status: IssueStatus.resolved,
        updatedAt: new Date()
      }
    });

    res.json({
      message: 'Issue has been marked as resolved',
      issue: updatedIssue
    });
  } catch (error) {
    console.error('Error resolving issue:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});


export default router;