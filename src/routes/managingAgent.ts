import express, { Request, Response } from 'express';
import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import authenticateToken from '../utils/authenticateToken';
import { v4 as uuidv4 } from 'uuid';

const prisma = new PrismaClient();
const router = express.Router();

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

router.get('/complexes', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const managingAgentId = req.user.id;

    const complexes = await prisma.complex.findMany({
      where: {
        managingAgentId
      },
      include: {
        _count: {
          select: {
            units: true,
            issues: {
              where: {
                status: 'pending'
              }
            }
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      }
    });

    res.json({
      complexes: complexes.map(complex => ({
        id: complex.id,
        name: complex.name,
        address: complex.address,
        unitCount: complex._count.units,
        pendingIssues: complex._count.issues,
        createdAt: complex.createdAt
      }))
    });
  } catch (error) {
    console.error('Error fetching complexes:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/complexes/:complexId/units', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const managingAgentId = req.user.id;

    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        managingAgentId
      }
    });

    if (!complex) {
      return res.status(403).json({
        message: 'Complex not found or not authorized',
        errorType: 'unauthorized_complex'
      });
    }

    const units = await prisma.unit.findMany({
      where: {
        complexId
      },
      include: {
        owner: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true
          }
        },
        resident: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true
          }
        },
        _count: {
          select: {
            issues: true
          }
        }
      },
      orderBy: {
        unitNumber: 'asc'
      }
    });

    res.json({
      units: units.map(unit => ({
        id: unit.id,
        unitNumber: unit.unitNumber,
        participationQuota: unit.participationQuota,
        numberOfResidents: unit.numberOfResidents,
        parkingSpots: unit.parkingSpots,
        pets: unit.pets,
        issueCount: unit._count.issues,
        owner: unit.owner ? {
          id: unit.owner.id,
          fullName: unit.owner.fullName,
          email: unit.owner.email,
          phone: unit.owner.phone
        } : null,
        resident: unit.resident ? {
          id: unit.resident.id,
          fullName: unit.resident.fullName,
          email: unit.resident.email,
          phone: unit.resident.phone
        } : null
      }))
    });
  } catch (error) {
    console.error('Error fetching units:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/complexes/:complexId/units', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const {
      unitNumber,
      participationQuota,
      numberOfResidents,
      parkingSpots,
      pets
    } = req.body;
    
    const managingAgentId = req.user.id;

    if (!unitNumber || !participationQuota) {
      return res.status(400).json({
        message: 'Unit number and participation quota are required',
        errorType: 'missing_fields'
      });
    }

    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        managingAgentId
      }
    });

    if (!complex) {
      return res.status(403).json({
        message: 'Complex not found or not authorized',
        errorType: 'unauthorized_complex'
      });
    }

    const existingUnit = await prisma.unit.findFirst({
      where: {
        complexId,
        unitNumber
      }
    });

    if (existingUnit) {
      return res.status(400).json({
        message: 'Unit number already exists in this complex',
        errorType: 'duplicate_unit'
      });
    }

    const newUnit = await prisma.unit.create({
      data: {
        complexId,
        unitNumber,
        participationQuota,
        numberOfResidents: numberOfResidents || null,
        parkingSpots: parkingSpots || [],
        pets: pets || null
      }
    });

    res.status(201).json({
      message: 'Unit created successfully',
      unit: newUnit
    });
  } catch (error) {
    console.error('Error creating unit:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/residents', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const {
      email,
      fullName,
      phone,
      countryCode,
      unitNumber,
      complexId,
      isOwner,
      password,
      participationQuota,
      numberOfResidents,
      pets,
      parkingSpots
    } = req.body;
    
    const managingAgentId = req.user.id;

    if (!email || !fullName || !unitNumber || !complexId) {
      return res.status(400).json({
        message: 'Email, full name, unit number, and complex ID are required',
        errorType: 'missing_fields'
      });
    }

    if (!participationQuota) {
      return res.status(400).json({
        message: 'Participation quota is required',
        errorType: 'missing_fields'
      });
    }

    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        managingAgentId
      }
    });

    if (!complex) {
      return res.status(403).json({
        message: 'Complex not found or not authorized',
        errorType: 'unauthorized_complex'
      });
    }

    const existingUnit = await prisma.unit.findFirst({
      where: {
        complexId,
        unitNumber
      }
    });

    if (existingUnit) {
      return res.status(400).json({
        message: 'Unit number already exists in this complex',
        errorType: 'duplicate_unit'
      });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email }
    });

    if (existingUser) {
      return res.status(400).json({
        message: 'A user with this email already exists',
        errorType: 'duplicate_email'
      });
    }

    const hashedPassword = password 
      ? await bcrypt.hash(password, 10)
      : await bcrypt.hash(Math.random().toString(36).slice(-8), 10);

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
          fullName,
          phone: phone || null,
          countryCode: countryCode || '+27',
          role: UserRole.resident
        }
      });

      const unit = await tx.unit.create({
        data: {
          complexId,
          unitNumber,
          participationQuota: parseFloat(participationQuota),
          numberOfResidents: numberOfResidents ? parseInt(numberOfResidents) : null,
          parkingSpots: Array.isArray(parkingSpots) ? parkingSpots : (parkingSpots ? [parkingSpots] : []),
          pets: pets || null,
          ...(isOwner ? { ownerId: user.id } : { residentId: user.id })
        }
      });

      return { user, unit };
    });


    res.status(201).json({
      message: 'Resident and unit created successfully',
      user: {
        id: result.user.id,
        email: result.user.email,
        fullName: result.user.fullName,
        role: result.user.role
      },
      unit: {
        id: result.unit.id,
        unitNumber: result.unit.unitNumber,
        participationQuota: result.unit.participationQuota
      },
      assignedAs: isOwner ? 'owner' : 'resident',
      temporaryPassword: password ? undefined : 'Generated password sent via email'
    });
  } catch (error) {
    console.error('Error creating resident and unit:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/complexes/:complexId/residents', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const managingAgentId = req.user.id;

    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        managingAgentId
      }
    });

    if (!complex) {
      return res.status(403).json({
        message: 'Complex not found or not authorized',
        errorType: 'unauthorized_complex'
      });
    }

    const units = await prisma.unit.findMany({
      where: {
        complexId
      },
      include: {
        resident: {
          select: {
            id: true,
            email: true,
            fullName: true,
            phone: true,
            role: true,
            createdAt: true
          }
        },
        owner: {
          select: {
            id: true,
            email: true,
            fullName: true,
            phone: true,
            role: true,
            createdAt: true
          }
        }
      }
    });

    const residentsMap = new Map();
    
    units.forEach(unit => {
      if (unit.resident) {
        residentsMap.set(unit.resident.id, {
          ...unit.resident,
          units: [{
            id: unit.id,
            unitNumber: unit.unitNumber,
            role: 'resident'
          }]
        });
      }
      
      if (unit.owner) {
        if (residentsMap.has(unit.owner.id)) {
          const existingEntry = residentsMap.get(unit.owner.id);
          existingEntry.units.push({
            id: unit.id,
            unitNumber: unit.unitNumber,
            role: 'owner'
          });
        } else {
          residentsMap.set(unit.owner.id, {
            ...unit.owner,
            units: [{
              id: unit.id,
              unitNumber: unit.unitNumber,
              role: 'owner'
            }]
          });
        }
      }
    });

    const residents = Array.from(residentsMap.values());

    res.json({ residents });
  } catch (error) {
    console.error('Error fetching residents:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.delete('/units/:unitId/residents/:userId', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { unitId, userId } = req.params;
    const { role } = req.query;
    const managingAgentId = req.user.id;

    if (!role || (role !== 'resident' && role !== 'owner')) {
      return res.status(400).json({
        message: "Query parameter 'role' must be either 'resident' or 'owner'",
        errorType: 'invalid_role'
      });
    }

    const unit = await prisma.unit.findUnique({
      where: {
        id: unitId
      },
      include: {
        complex: true
      }
    });

    if (!unit || unit.complex.managingAgentId !== managingAgentId) {
      return res.status(403).json({
        message: 'Unit not found or not authorized',
        errorType: 'unauthorized_unit'
      });
    }

    if ((role === 'resident' && unit.residentId !== userId) || 
        (role === 'owner' && unit.ownerId !== userId)) {
      return res.status(400).json({
        message: `User is not the ${role} of this unit`,
        errorType: 'invalid_association'
      });
    }

    if (role === 'resident') {
      await prisma.unit.update({
        where: { id: unitId },
        data: { residentId: null }
      });
    } else {
      await prisma.unit.update({
        where: { id: unitId },
        data: { ownerId: null }
      });
    }

    res.json({
      message: `User removed as ${role} from unit successfully`
    });
  } catch (error) {
    console.error(`Error removing ${req.query.role}:`, error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/stats/:complexId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const { id: userId, role } = req.user;

    const hasAccess = await checkComplexAccess(userId, complexId, role);
    if (!hasAccess) {
      return res.status(403).json({
        message: 'Access denied to this complex',
        errorType: 'access_denied'
      });
    }

    const totalUnits = await prisma.unit.count({
      where: { complexId }
    });

    const activeIssues = await prisma.issue.count({
      where: {
        complexId,
        status: { in: ['pending', 'urgent'] }
      }
    });

    const pendingBookings = await prisma.booking.count({
      where: {
        amenity: {
          complexId
        },
        status: 'pending'
      }
    });

    const currentDate = new Date();
    const votesToCast = await prisma.vote.count({
      where: {
        complexId,
        status: 'ACTIVE',
        startDate: { lte: currentDate },
        endDate: { gte: currentDate }
      }
    });

    res.json({
      totalUnits,
      activeIssues,
      pendingBookings,
      votesToCast
    });
  } catch (error) {
    console.error('Error fetching complex stats:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/recent-activity/:complexId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { complexId } = req.params;
    const { id: userId, role } = req.user;

    const hasAccess = await checkComplexAccess(userId, complexId, role);
    if (!hasAccess) {
      return res.status(403).json({
        message: 'Access denied to this complex',
        errorType: 'access_denied'
      });
    }

    const issues = await prisma.issue.findMany({
      where: { complexId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        createdAt: true,
        reportedBy: {
          select: {
            fullName: true
          }
        },
        unit: {
          select: {
            unitNumber: true
          }
        }
      }
    });

    const bookings = await prisma.booking.findMany({
      where: {
        amenity: {
          complexId
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        bookingDate: true,
        startTime: true,
        endTime: true,
        status: true,
        createdAt: true,
        user: {
          select: {
            fullName: true
          }
        },
        amenity: {
          select: {
            name: true
          }
        }
      }
    });

    const votes = await prisma.vote.findMany({
      where: { complexId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        startDate: true,
        endDate: true,
        createdAt: true,
        createdBy: {
          select: {
            fullName: true
          }
        }
      }
    });

    const documents = await prisma.document.findMany({
      where: { complexId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        title: true,
        description: true,
        fileSize: true,
        createdAt: true,
        uploadedBy: {
          select: {
            fullName: true
          }
        }
      }
    });

    const formattedIssues = issues.map(issue => ({
      id: issue.id,
      title: `Issue: ${issue.title}`,
      description: `Reported by ${issue.reportedBy.fullName} for unit ${issue.unit.unitNumber}`,
      type: 'Issue',
      status: issue.status,
      createdAt: issue.createdAt
    }));

    const formattedBookings = bookings.map(booking => ({
      id: booking.id,
      title: `Booking: ${booking.amenity.name}`,
      description: `Booked by ${booking.user.fullName} for ${new Date(booking.bookingDate).toLocaleDateString()}`,
      type: 'Booking',
      status: booking.status,
      createdAt: booking.createdAt
    }));

    const formattedVotes = votes.map(vote => ({
      id: vote.id,
      title: `Vote: ${vote.title}`,
      description: `Created by ${vote.createdBy.fullName}`,
      type: 'Vote',
      status: vote.status,
      createdAt: vote.createdAt
    }));

    const formattedDocuments = documents.map(doc => ({
      id: doc.id,
      title: `Document: ${doc.title}`,
      description: `Uploaded by ${doc.uploadedBy.fullName}`,
      type: 'Document',
      createdAt: doc.createdAt
    }));

    const allActivities = [
      ...formattedIssues,
      ...formattedBookings,
      ...formattedVotes,
      ...formattedDocuments
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
     .slice(0, 10); 

    res.json(allActivities);
  } catch (error) {
    console.error('Error fetching recent activity:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

async function checkComplexAccess(userId: string, complexId: string, role: string): Promise<boolean> {
  if (role === 'managingAgent') {
    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        managingAgentId: userId
      }
    });
    return !!complex;
  }
  
  if (role === 'trustee') {
    const complex = await prisma.complex.findFirst({
      where: {
        id: complexId,
        trustees: {
          some: {
            id: userId
          }
        }
      }
    });
    return !!complex;
  }
  
  if (role === 'resident' || role === 'owner') {
    const unit = await prisma.unit.findFirst({
      where: {
        complexId,
        OR: [
          { ownerId: userId },
          { residentId: userId }
        ]
      }
    });
    return !!unit;
  }
  
  return false;
}

router.get('/residents/:residentId', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { residentId } = req.params;
    const managingAgentId = req.user.id;

    const resident = await prisma.user.findUnique({
      where: {
        id: residentId
      },
      include: {
        residingUnits: {
          include: {
            complex: {
              select: {
                id: true,
                name: true,
                address: true,
                managingAgentId: true
              }
            }
          }
        },
        ownedUnits: {
          include: {
            complex: {
              select: {
                id: true,
                name: true,
                address: true,
                managingAgentId: true
              }
            }
          }
        }
      }
    });

    if (!resident) {
      return res.status(404).json({
        message: 'Resident not found',
        errorType: 'not_found'
      });
    }

   const allUnits = [
      ...resident.residingUnits.map(unit => ({ ...unit, userRole: 'resident' })),
      ...resident.ownedUnits.map(unit => ({ ...unit, userRole: 'owner' }))
    ];

    const authorizedUnits = allUnits.filter(unit =>
      unit.complex.managingAgentId === managingAgentId
    );

    if (authorizedUnits.length === 0) {
      return res.status(403).json({
        message: 'You are not authorized to view this resident',
        errorType: 'unauthorized_access'
      });
    }

    const formattedUnits = authorizedUnits.map(unit => ({
      id: unit.id,
      unitNumber: unit.unitNumber,
      participationQuota: unit.participationQuota,
      numberOfResidents: unit.numberOfResidents,
      parkingSpots: unit.parkingSpots,
      pets: unit.pets,
      role: unit.userRole,
      complex: {
        id: unit.complex.id,
        name: unit.complex.name,
        address: unit.complex.address
      }
    }));

    const primaryUnit = authorizedUnits[0];

    res.json({
      resident: {
        id: resident.id,
        fullName: resident.fullName,
        email: resident.email,
        phone: resident.phone,
        countryCode: resident.countryCode,
        role: resident.role,
        createdAt: resident.createdAt,
        numberOfResidents: primaryUnit.numberOfResidents,
        pets: primaryUnit.pets,
        parkingSpots: primaryUnit.parkingSpots,
        units: formattedUnits
      },
      unit: {
        id: primaryUnit.id,
        unitNumber: primaryUnit.unitNumber,
        participationQuota: primaryUnit.participationQuota,
        complex: {
          id: primaryUnit.complex.id,
          name: primaryUnit.complex.name,
          address: primaryUnit.complex.address
        }
      }
    });
  } catch (error) {
    console.error('Error fetching resident details:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

export default router;