import express, { Request, Response } from 'express';
import { PrismaClient, UserRole, BookingStatus } from '@prisma/client';
import authenticateToken from '../utils/authenticateToken';
import { PushNotificationService } from '../services/firebaseAdmin';

const prisma = new PrismaClient();
const router = express.Router();

const isManagingAgent = async (req: Request, res: Response, next: Function) => {
  try {
    if (req.user.role !== UserRole.managingAgent) {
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

router.post('/', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { name, description, complexId, availability } = req.body;
    const managingAgentId = req.user.id;

    if (!name || !complexId || !availability) {
      return res.status(400).json({
        message: 'Name, complex ID, and availability are required',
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

    const amenity = await prisma.amenity.create({
      data: {
        name,
        description: description || null,
        availability,
        complexId
      }
    });

    res.status(201).json({
      message: 'Amenity created successfully',
      amenity
    });

  } catch (error) {
    console.error('Error creating amenity:', error);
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

    let hasAccess = false;
    
    if (userRole === UserRole.managingAgent) {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          managingAgentId: userId
        }
      });
      hasAccess = !!complex;
    } else if (userRole === UserRole.trustee) {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasAccess = !!complex;
    } else {
      const unit = await prisma.unit.findFirst({
        where: {
          complexId,
          OR: [
            { residentId: userId },
            { ownerId: userId }
          ]
        }
      });
      hasAccess = !!unit;
    }

    if (!hasAccess) {
      return res.status(403).json({
        message: 'Not authorized to view amenities for this complex',
        errorType: 'unauthorized_complex'
      });
    }

    const amenities = await prisma.amenity.findMany({
      where: { complexId },
      include: {
        _count: {
          select: {
            bookings: {
              where: {
                status: BookingStatus.pending
              }
            }
          }
        }
      },
      orderBy: { name: 'asc' }
    });

    res.json({ amenities });

  } catch (error) {
    console.error('Error fetching amenities:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.put('/:amenityId', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { amenityId } = req.params;
    const { name, description, availability } = req.body;
    const managingAgentId = req.user.id;

    const amenity = await prisma.amenity.findFirst({
      where: {
        id: amenityId,
        complex: {
          managingAgentId
        }
      }
    });

    if (!amenity) {
      return res.status(404).json({
        message: 'Amenity not found or not authorized',
        errorType: 'amenity_not_found'
      });
    }

    const updatedAmenity = await prisma.amenity.update({
      where: { id: amenityId },
      data: {
        name: name || amenity.name,
        description: description !== undefined ? description : amenity.description,
        availability: availability || amenity.availability
      }
    });

    res.json({
      message: 'Amenity updated successfully',
      amenity: updatedAmenity
    });

  } catch (error) {
    console.error('Error updating amenity:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.delete('/:amenityId', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { amenityId } = req.params;
    const managingAgentId = req.user.id;

    const amenity = await prisma.amenity.findFirst({
      where: {
        id: amenityId,
        complex: {
          managingAgentId
        }
      }
    });

    if (!amenity) {
      return res.status(404).json({
        message: 'Amenity not found or not authorized',
        errorType: 'amenity_not_found'
      });
    }

    const activeBookings = await prisma.booking.count({
      where: {
        amenityId,
        status: {
          in: [BookingStatus.pending, BookingStatus.approved]
        }
      }
    });

    if (activeBookings > 0) {
      return res.status(400).json({
        message: 'Cannot delete amenity with active bookings',
        errorType: 'active_bookings_exist'
      });
    }

    await prisma.amenity.delete({
      where: { id: amenityId }
    });

    res.json({
      message: 'Amenity deleted successfully'
    });

  } catch (error) {
    console.error('Error deleting amenity:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/:amenityId/bookings', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { amenityId } = req.params;
    const { bookingDate, startTime, endTime } = req.body;
    const userId = req.user.id;
    const userRole = req.user.role;
    const userFullName = req.user.fullName;

    if (!bookingDate || !startTime || !endTime) {
      return res.status(400).json({
        message: 'Booking date, start time, and end time are required',
        errorType: 'missing_fields'
      });
    }

    const amenity = await prisma.amenity.findFirst({
      where: { id: amenityId },
      include: {
        complex: {
          select: {
            id: true,
            name: true,
            managingAgentId: true
          }
        }
      }
    });

    if (!amenity) {
      return res.status(404).json({
        message: 'Amenity not found',
        errorType: 'amenity_not_found'
      });
    }

    if (userRole !== UserRole.resident && userRole !== UserRole.owner && userRole !== UserRole.trustee) {
      return res.status(403).json({
        message: 'Only residents, owners, or trustees can make bookings',
        errorType: 'unauthorized_role'
      });
    }

    const unit = await prisma.unit.findFirst({
      where: {
        complexId: amenity.complexId,
        OR: [
          { residentId: userId },
          { ownerId: userId }
        ]
      }
    });

    const isTrustee = await prisma.complex.findFirst({
      where: {
        id: amenity.complexId,
        trustees: {
          some: { id: userId }
        }
      }
    });

    if (!unit && !isTrustee) {
      return res.status(403).json({
        message: 'You are not authorized to book amenities in this complex',
        errorType: 'unauthorized_complex'
      });
    }

    const conflictingBooking = await prisma.booking.findFirst({
      where: {
        amenityId,
        bookingDate: new Date(bookingDate),
        status: {
          in: [BookingStatus.pending, BookingStatus.approved]
        },
        OR: [
          {
            AND: [
              { startTime: { lte: startTime } },
              { endTime: { gt: startTime } }
            ]
          },
          {
            AND: [
              { startTime: { lt: endTime } },
              { endTime: { gte: endTime } }
            ]
          },
          {
            AND: [
              { startTime: { gte: startTime } },
              { endTime: { lte: endTime } }
            ]
          }
        ]
      }
    });

    if (conflictingBooking) {
      return res.status(400).json({
        message: 'This time slot is already booked',
        errorType: 'time_conflict'
      });
    }

    const booking = await prisma.booking.create({
      data: {
        amenityId,
        userId,
        bookingDate: new Date(bookingDate),
        startTime,
        endTime,
        status: BookingStatus.pending
      },
      include: {
        amenity: {
          select: {
            name: true
          }
        },
        user: {
          select: {
            fullName: true
          }
        }
      }
    });

    try {
      const notificationTitle = "New Amenity Booking";
      const notificationBody = `${userFullName || 'A resident'} has requested to book ${amenity.name} on ${new Date(bookingDate).toLocaleDateString()}`;
      const notificationData = {
        type: "new_booking",
        bookingId: booking.id,
        amenityName: amenity.name,
        complexId: amenity.complexId,
        bookingDate: bookingDate,
        startTime: startTime,
        endTime: endTime,
        bookerName: userFullName || 'Resident'
      };

      await PushNotificationService.sendToManagingAgents(
        amenity.complexId,
        notificationTitle,
        notificationBody,
        notificationData
      );

    } catch (notificationError) {
      console.error('Error sending booking notification:', notificationError);
    }

    res.status(201).json({
      message: 'Booking created successfully',
      booking: {
        id: booking.id,
        amenityName: booking.amenity.name,
        bookingDate: booking.bookingDate,
        startTime: booking.startTime,
        endTime: booking.endTime,
        status: booking.status,
        createdAt: booking.createdAt
      }
    });

  } catch (error) {
    console.error('Error creating booking:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/:amenityId/bookings', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { amenityId } = req.params;
    const { status, page = 1, limit = 10 } = req.query;
    const userId = req.user.id;
    const userRole = req.user.role;

    const amenity = await prisma.amenity.findFirst({
      where: { id: amenityId },
      include: {
        complex: {
          select: {
            managingAgentId: true
          }
        }
      }
    });

    if (!amenity) {
      return res.status(404).json({
        message: 'Amenity not found',
        errorType: 'amenity_not_found'
      });
    }

    let hasAccess = false;
    if (userRole === UserRole.managingAgent) {
      hasAccess = amenity.complex.managingAgentId === userId;
    } else if (userRole === UserRole.trustee) {
      const isTrustee = await prisma.complex.findFirst({
        where: {
          id: amenity.complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasAccess = !!isTrustee;
    }

    if (!hasAccess) {
      return res.status(403).json({
        message: 'Not authorized to view bookings for this amenity',
        errorType: 'unauthorized_amenity'
      });
    }

    const whereClause: any = { amenityId };
    if (status && Object.values(BookingStatus).includes(status as BookingStatus)) {
      whereClause.status = status as BookingStatus;
    }

    const skip = (Number(page) - 1) * Number(limit);
    const take = Number(limit);

    const [bookings, totalCount] = await Promise.all([
      prisma.booking.findMany({
        where: whereClause,
        include: {
          user: {
            select: {
              fullName: true,
              email: true,
              phone: true
            }
          },
          amenity: {
            select: {
              name: true
            }
          }
        },
        orderBy: [
          { status: 'asc' },
          { bookingDate: 'desc' },
          { startTime: 'asc' }
        ],
        skip,
        take
      }),
      prisma.booking.count({ where: whereClause })
    ]);

    const totalPages = Math.ceil(totalCount / take);

    res.json({
      bookings,
      pagination: {
        total: totalCount,
        page: Number(page),
        limit: take,
        totalPages
      }
    });

  } catch (error) {
    console.error('Error fetching bookings:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.put('/bookings/:bookingId/status', authenticateToken, isManagingAgent, async (req: Request, res: Response) => {
  try {
    const { bookingId } = req.params;
    const { status } = req.body;
    const managingAgentId = req.user.id;
    const userFullName = req.user.fullName;

    if (!status || ![BookingStatus.approved, BookingStatus.denied].includes(status as any)) {
      return res.status(400).json({
        message: 'Status must be either "approved" or "denied"',
        errorType: 'invalid_status'
      });
    }

    const booking = await prisma.booking.findFirst({
      where: {
        id: bookingId,
        amenity: {
          complex: {
            managingAgentId
          }
        }
      },
      include: {
        amenity: {
          select: {
            name: true,
            complexId: true
          }
        },
        user: {
          select: {
            fullName: true
          }
        }
      }
    });

    if (!booking) {
      return res.status(404).json({
        message: 'Booking not found or not authorized',
        errorType: 'booking_not_found'
      });
    }

    if (booking.status !== BookingStatus.pending) {
      return res.status(400).json({
        message: 'Only pending bookings can be approved or denied',
        errorType: 'invalid_booking_status'
      });
    }

    const updatedBooking = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        status: status as BookingStatus,
        approvedById: status === BookingStatus.approved ? managingAgentId : null,
        updatedAt: new Date()
      }
    });

    try {
      const notificationTitle = `Booking ${status === BookingStatus.approved ? 'Approved' : 'Denied'}`;
      const notificationBody = `Your booking for ${booking.amenity.name} on ${booking.bookingDate.toLocaleDateString()} has been ${status}`;
      const notificationData = {
        type: "booking_status_update",
        bookingId: booking.id,
        amenityName: booking.amenity.name,
        status: status,
        bookingDate: booking.bookingDate.toISOString(),
        updatedBy: userFullName || 'Management'
      };

      await PushNotificationService.sendToUser(
        booking.userId,
        notificationTitle,
        notificationBody,
        notificationData
      );

    } catch (notificationError) {
      console.error('Error sending booking status notification:', notificationError);
    }

    res.json({
      message: `Booking ${status} successfully`,
      booking: updatedBooking
    });

  } catch (error) {
    console.error('Error updating booking status:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/my-bookings', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const { status, page = 1, limit = 10 } = req.query;

    const whereClause: any = { userId };
    if (status && Object.values(BookingStatus).includes(status as BookingStatus)) {
      whereClause.status = status as BookingStatus;
    }

    const skip = (Number(page) - 1) * Number(limit);
    const take = Number(limit);

    const [bookings, totalCount] = await Promise.all([
      prisma.booking.findMany({
        where: whereClause,
        include: {
          amenity: {
            select: {
              name: true,
              description: true,
              complex: {
                select: {
                  name: true
                }
              }
            }
          }
        },
        orderBy: [
          { bookingDate: 'desc' },
          { startTime: 'asc' }
        ],
        skip,
        take
      }),
      prisma.booking.count({ where: whereClause })
    ]);

    const totalPages = Math.ceil(totalCount / take);

    res.json({
      bookings,
      pagination: {
        total: totalCount,
        page: Number(page),
        limit: take,
        totalPages
      }
    });

  } catch (error) {
    console.error('Error fetching user bookings:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.put('/bookings/:bookingId/cancel', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { bookingId } = req.params;
    const userId = req.user.id;

    const booking = await prisma.booking.findFirst({
      where: {
        id: bookingId,
        userId
      },
      include: {
        amenity: {
          select: {
            name: true
          }
        }
      }
    });

    if (!booking) {
      return res.status(404).json({
        message: 'Booking not found or not authorized',
        errorType: 'booking_not_found'
      });
    }

    if (booking.status === BookingStatus.cancelled) {
      return res.status(400).json({
        message: 'Booking is already cancelled',
        errorType: 'already_cancelled'
      });
    }

    const updatedBooking = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        status: BookingStatus.cancelled,
        updatedAt: new Date()
      }
    });

    res.json({
      message: 'Booking cancelled successfully',
      booking: updatedBooking
    });

  } catch (error) {
    console.error('Error cancelling booking:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/:amenityId/availability/:date', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { amenityId, date } = req.params;
    const userId = req.user.id;

    const amenity = await prisma.amenity.findFirst({
      where: { id: amenityId },
      include: {
        complex: true
      }
    });

    if (!amenity) {
      return res.status(404).json({
        message: 'Amenity not found',
        errorType: 'amenity_not_found'
      });
    }

    const hasAccess = await checkComplexAccess(userId, amenity.complexId);
    if (!hasAccess) {
      return res.status(403).json({
        message: 'Not authorized to view this amenity',
        errorType: 'unauthorized_amenity'
      });
    }

    const existingBookings = await prisma.booking.findMany({
      where: {
        amenityId,
        bookingDate: new Date(date),
        status: {
          in: [BookingStatus.pending, BookingStatus.approved]
        }
      },
      select: {
        startTime: true,
        endTime: true
      },
      orderBy: {
        startTime: 'asc'
      }
    });

    res.json({
      date,
      amenityName: amenity.name,
      availability: amenity.availability,
      existingBookings
    });

  } catch (error) {
    console.error('Error fetching availability:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

async function checkComplexAccess(userId: string, complexId: string): Promise<boolean> {
  const unit = await prisma.unit.findFirst({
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

  const isManager = await prisma.complex.findFirst({
    where: {
      id: complexId,
      managingAgentId: userId
    }
  });

  return !!(unit || isTrustee || isManager);
}

export default router;