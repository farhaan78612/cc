import express, { Request, Response } from 'express';
import { PrismaClient, ResolutionType, VoteStatus, VoteChoice, UserRole } from '@prisma/client';
import authenticateToken from '../utils/authenticateToken';
import { uploadDocuments } from '../utils/supabaseUpload';
import { PushNotificationService } from '../services/firebaseAdmin';

const prisma = new PrismaClient();
const router = express.Router();

const canManageVotes = async (req: Request, res: Response, next: Function) => {
  try {
    const { role } = req.user;
    if (role !== UserRole.managingAgent && role !== UserRole.trustee) {
      return res.status(403).json({
        message: 'Only managing agents and trustees can manage votes',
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


router.post('/', authenticateToken, canManageVotes, async (req: Request, res: Response) => {
  try {
    const {
      title,
      description,
      complexId,
      resolutionType,
      votingPeriodDays,
      supportingDocuments, 
      sendNotifications = true
    } = req.body;

    const userId = req.user.id;
    const userRole = req.user.role;
    const userFullName = req.user.fullName;

    if (!title || !description || !complexId || !resolutionType || !votingPeriodDays) {
      return res.status(400).json({
        message: 'Missing required fields',
        errorType: 'missing_fields'
      });
    }

    let hasPermission = false;
    
    if (userRole === UserRole.managingAgent) {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          managingAgentId: userId
        }
      });
      hasPermission = !!complex;
    } else if (userRole === UserRole.trustee) {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasPermission = !!complex;
    }

    if (!hasPermission) {
      return res.status(403).json({
        message: 'Not authorized to create votes for this complex',
        errorType: 'unauthorized_complex'
      });
    }

    const resolutionTypeMap: { [key: string]: ResolutionType } = {
      'Ordinary (50% +1)': ResolutionType.ORDINARY,
      'Special (75%)': ResolutionType.SPECIAL,
      'Unanimous (100%)': ResolutionType.UNANIMOUS
    };

    const mappedResolutionType = resolutionTypeMap[resolutionType] || ResolutionType.ORDINARY;

    const startDate = new Date();
    const endDate = new Date();
    endDate.setDate(startDate.getDate() + parseInt(votingPeriodDays));

    let uploadedDocuments: string[] = [];
    if (supportingDocuments && supportingDocuments.length > 0) {
      try {
        const uploadedFiles = await uploadDocuments(supportingDocuments);
        uploadedDocuments = uploadedFiles.map(file => file.path);
      } catch (uploadError) {
        console.error('Error uploading documents:', uploadError);
        return res.status(400).json({
          message: 'Error uploading supporting documents',
          errorType: 'upload_error'
        });
      }
    }

    const vote = await prisma.vote.create({
      data: {
        title,
        description,
        complexId,
        createdById: userId,
        resolutionType: mappedResolutionType,
        startDate,
        endDate,
        status: VoteStatus.ACTIVE
      },
      include: {
        complex: {
          select: {
            name: true
          }
        }
      }
    });

    if (uploadedDocuments.length > 0) {
      await prisma.document.createMany({
        data: uploadedDocuments.map(filePath => ({
          title: `Supporting Document for ${title}`,
          description: `Supporting document for vote: ${title}`,
          filePath,
          fileSize: 0, 
          complexId,
          uploadedById: userId
        }))
      });

      const createdDocs = await prisma.document.findMany({
        where: {
          filePath: { in: uploadedDocuments },
          complexId,
          uploadedById: userId
        }
      });

      await prisma.vote.update({
        where: { id: vote.id },
        data: {
          supportingDocs: {
            connect: createdDocs.map(doc => ({ id: doc.id }))
          }
        }
      });
    }

    if (sendNotifications) {
      try {
        const notificationTitle = "New Vote Available";
        const notificationBody = `A new vote "${title}" has been created and is now open for voting`;
        const notificationData = {
          type: "new_vote",
          voteId: vote.id,
          voteTitle: title,
          complexId: complexId,
          complexName: vote.complex.name,
          endDate: endDate.toISOString(),
          createdBy: userFullName || 'Management'
        };

        await PushNotificationService.sendToResidents(
          complexId,
          notificationTitle,
          notificationBody,
          notificationData,
          userId
        );

      } catch (notificationError) {
        console.error('Error sending vote notification:', notificationError);
      }
    }

    res.status(201).json({
      message: 'Vote created successfully',
      vote: {
        id: vote.id,
        title: vote.title,
        description: vote.description,
        resolutionType: vote.resolutionType,
        startDate: vote.startDate,
        endDate: vote.endDate,
        status: vote.status
      }
    });

  } catch (error) {
    console.error('Error creating vote:', error);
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
        message: 'Not authorized to view votes for this complex',
        errorType: 'unauthorized_complex'
      });
    }

    const whereClause: any = { complexId };
    if (status && Object.values(VoteStatus).includes(status as VoteStatus)) {
      whereClause.status = status as VoteStatus;
    }

    const skip = (Number(page) - 1) * Number(limit);
    const take = Number(limit);

    const [votes, totalCount] = await Promise.all([
      prisma.vote.findMany({
        where: whereClause,
        include: {
          createdBy: {
            select: {
              fullName: true
            }
          },
          complex: {
            select: {
              name: true
            }
          },
          supportingDocs: {
            select: {
              id: true,
              title: true,
              filePath: true,
              fileSize: true
            }
          },
          _count: {
            select: {
              ballots: true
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
      prisma.vote.count({ where: whereClause })
    ]);

    const votesWithProgress = await Promise.all(
      votes.map(async (vote) => {
        const totalEligibleVoters = await prisma.unit.count({
          where: { complexId }
        });

        const now = new Date();
        const remainingTime = vote.endDate.getTime() - now.getTime();
        const remainingDays = Math.ceil(remainingTime / (1000 * 60 * 60 * 24));

        return {
          id: vote.id,
          title: vote.title,
          description: vote.description,
          resolutionType: vote.resolutionType,
          startDate: vote.startDate,
          endDate: vote.endDate,
          status: vote.status,
          createdBy: vote.createdBy.fullName,
          supportingDocuments: vote.supportingDocs,
          votingProgress: {
            totalVotes: vote._count.ballots,
            totalEligibleVoters,
            progressPercentage: totalEligibleVoters > 0 ? (vote._count.ballots / totalEligibleVoters) * 100 : 0
          },
          remainingDays: remainingDays > 0 ? remainingDays : 0,
          createdAt: vote.createdAt
        };
      })
    );

    const totalPages = Math.ceil(totalCount / take);

    res.json({
      votes: votesWithProgress,
      pagination: {
        total: totalCount,
        page: Number(page),
        limit: take,
        totalPages
      }
    });

  } catch (error) {
    console.error('Error fetching votes:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/:voteId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { voteId } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    const vote = await prisma.vote.findUnique({
      where: { id: voteId },
      include: {
        complex: {
          select: {
            id: true,
            name: true,
            managingAgentId: true
          }
        },
        createdBy: {
          select: {
            fullName: true
          }
        },
        supportingDocs: {
          select: {
            id: true,
            title: true,
            filePath: true,
            fileSize: true
          }
        },
        ballots: {
          include: {
            voter: {
              select: {
                fullName: true
              }
            }
          }
        }
      }
    });

    if (!vote) {
      return res.status(404).json({
        message: 'Vote not found',
        errorType: 'vote_not_found'
      });
    }

    let hasAccess = false;
    
    if (userRole === UserRole.managingAgent) {
      hasAccess = vote.complex.managingAgentId === userId;
    } else if (userRole === UserRole.trustee) {
      const isTrustee = await prisma.complex.findFirst({
        where: {
          id: vote.complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasAccess = !!isTrustee;
    } else {
      const unit = await prisma.unit.findFirst({
        where: {
          complexId: vote.complexId,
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
        message: 'Not authorized to view this vote',
        errorType: 'unauthorized_vote'
      });
    }

    const totalEligibleVoters = await prisma.unit.count({
      where: { complexId: vote.complexId }
    });

    const voteStats = {
      for: vote.ballots.filter(b => b.voteChoice === VoteChoice.FOR).length,
      against: vote.ballots.filter(b => b.voteChoice === VoteChoice.AGAINST).length,
      abstain: vote.ballots.filter(b => b.voteChoice === VoteChoice.ABSTAIN).length,
      total: vote.ballots.length,
      totalEligible: totalEligibleVoters
    };

    const userVote = vote.ballots.find(b => b.voterId === userId);

    const now = new Date();
    const remainingTime = vote.endDate.getTime() - now.getTime();
    const remainingDays = Math.ceil(remainingTime / (1000 * 60 * 60 * 24));

    res.json({
      vote: {
        id: vote.id,
        title: vote.title,
        description: vote.description,
        resolutionType: vote.resolutionType,
        startDate: vote.startDate,
        endDate: vote.endDate,
        status: vote.status,
        createdBy: vote.createdBy.fullName,
        complex: vote.complex,
        supportingDocuments: vote.supportingDocs,
        remainingDays: remainingDays > 0 ? remainingDays : 0,
        createdAt: vote.createdAt
      },
      statistics: voteStats,
      userVote: userVote ? {
        choice: userVote.voteChoice,
        submittedAt: userVote.submittedAt
      } : null
    });

  } catch (error) {
    console.error('Error fetching vote details:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/:voteId/ballot', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { voteId } = req.params;
    const { choice } = req.body; 
    const userId = req.user.id;

    if (!choice || !Object.values(VoteChoice).includes(choice as VoteChoice)) {
      return res.status(400).json({
        message: 'Invalid vote choice',
        errorType: 'invalid_choice',
        allowedValues: Object.values(VoteChoice)
      });
    }

    const vote = await prisma.vote.findUnique({
      where: { id: voteId },
      include: {
        complex: {
          select: {
            name: true
          }
        }
      }
    });

    if (!vote) {
      return res.status(404).json({
        message: 'Vote not found',
        errorType: 'vote_not_found'
      });
    }

    const now = new Date();
    if (vote.status !== VoteStatus.ACTIVE || vote.endDate < now) {
      return res.status(400).json({
        message: 'Vote is no longer active',
        errorType: 'vote_closed'
      });
    }

    const userUnit = await prisma.unit.findFirst({
      where: {
        complexId: vote.complexId,
        OR: [
          { residentId: userId },
          { ownerId: userId }
        ]
      }
    });

    if (!userUnit) {
      return res.status(403).json({
        message: 'You are not eligible to vote in this complex',
        errorType: 'not_eligible'
      });
    }

    const existingBallot = await prisma.ballot.findUnique({
      where: {
        voteId_voterId: {
          voteId,
          voterId: userId
        }
      }
    });

    if (existingBallot) {
      return res.status(400).json({
        message: 'You have already voted on this issue',
        errorType: 'already_voted',
        existingVote: {
          choice: existingBallot.voteChoice,
          submittedAt: existingBallot.submittedAt
        }
      });
    }

    const ballot = await prisma.ballot.create({
      data: {
        voteId,
        voterId: userId,
        voteChoice: choice as VoteChoice,
        voteWeight: userUnit.participationQuota,
        confirmed: true,
        confirmedAt: new Date()
      }
    });

    res.json({
      message: 'Vote cast successfully',
      ballot: {
        choice: ballot.voteChoice,
        submittedAt: ballot.submittedAt,
        weight: ballot.voteWeight
      }
    });

  } catch (error) {
    console.error('Error casting vote:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.patch('/:voteId/close', authenticateToken, canManageVotes, async (req: Request, res: Response) => {
  try {
    const { voteId } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    const vote = await prisma.vote.findUnique({
      where: { id: voteId },
      include: {
        complex: {
          select: {
            managingAgentId: true,
            name: true
          }
        }
      }
    });

    if (!vote) {
      return res.status(404).json({
        message: 'Vote not found',
        errorType: 'vote_not_found'
      });
    }

    let hasPermission = false;
    
    if (userRole === UserRole.managingAgent) {
      hasPermission = vote.complex.managingAgentId === userId;
    } else if (userRole === UserRole.trustee) {
      const isTrustee = await prisma.complex.findFirst({
        where: {
          id: vote.complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasPermission = !!isTrustee;
    }

    if (!hasPermission) {
      return res.status(403).json({
        message: 'Not authorized to close this vote',
        errorType: 'unauthorized_vote'
      });
    }

    if (vote.status === VoteStatus.CLOSED) {
      return res.status(400).json({
        message: 'Vote is already closed',
        errorType: 'vote_already_closed'
      });
    }

    const updatedVote = await prisma.vote.update({
      where: { id: voteId },
      data: {
        status: VoteStatus.CLOSED,
        updatedAt: new Date()
      }
    });

    res.json({
      message: 'Vote closed successfully',
      vote: {
        id: updatedVote.id,
        status: updatedVote.status,
        closedAt: updatedVote.updatedAt
      }
    });

  } catch (error) {
    console.error('Error closing vote:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/:voteId/results', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { voteId } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    const vote = await prisma.vote.findUnique({
      where: { id: voteId },
      include: {
        complex: {
          select: {
            managingAgentId: true,
            name: true
          }
        },
        ballots: {
          include: {
            voter: {
              select: {
                fullName: true
              }
            }
          }
        }
      }
    });

    if (!vote) {
      return res.status(404).json({
        message: 'Vote not found',
        errorType: 'vote_not_found'
      });
    }

    let hasAccess = false;
    
    if (userRole === UserRole.managingAgent) {
      hasAccess = vote.complex.managingAgentId === userId;
    } else if (userRole === UserRole.trustee) {
      const isTrustee = await prisma.complex.findFirst({
        where: {
          id: vote.complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      hasAccess = !!isTrustee;
    } else {
      if (vote.status === VoteStatus.CLOSED) {
        const unit = await prisma.unit.findFirst({
          where: {
            complexId: vote.complexId,
            OR: [
              { residentId: userId },
              { ownerId: userId }
            ]
          }
        });
        hasAccess = !!unit;
      }
    }

    if (!hasAccess) {
      return res.status(403).json({
        message: 'Not authorized to view vote results',
        errorType: 'unauthorized_vote'
      });
    }

    const totalEligibleVoters = await prisma.unit.count({
      where: { complexId: vote.complexId }
    });

    const results = {
      for: vote.ballots.filter(b => b.voteChoice === VoteChoice.FOR).length,
      against: vote.ballots.filter(b => b.voteChoice === VoteChoice.AGAINST).length,
      abstain: vote.ballots.filter(b => b.voteChoice === VoteChoice.ABSTAIN).length,
      totalVotes: vote.ballots.length,
      totalEligible: totalEligibleVoters,
      turnoutPercentage: totalEligibleVoters > 0 ? (vote.ballots.length / totalEligibleVoters) * 100 : 0
    };

    let passed = false;
    const forPercentage = results.totalVotes > 0 ? (results.for / results.totalVotes) * 100 : 0;

    switch (vote.resolutionType) {
      case ResolutionType.ORDINARY:
        passed = forPercentage > 50;
        break;
      case ResolutionType.SPECIAL:
        passed = forPercentage >= 75;
        break;
      case ResolutionType.UNANIMOUS:
        passed = forPercentage === 100 && results.against === 0;
        break;
    }

    res.json({
      vote: {
        id: vote.id,
        title: vote.title,
        resolutionType: vote.resolutionType,
        status: vote.status,
        endDate: vote.endDate
      },
      results,
      outcome: {
        passed,
        forPercentage,
        requiredPercentage: vote.resolutionType === ResolutionType.ORDINARY ? 50 : 
                           vote.resolutionType === ResolutionType.SPECIAL ? 75 : 100
      },
      voterDetails: (userRole === UserRole.managingAgent || userRole === UserRole.trustee) ? 
        vote.ballots.map(ballot => ({
          voterName: ballot.voter.fullName,
          choice: ballot.voteChoice,
          weight: ballot.voteWeight,
          submittedAt: ballot.submittedAt
        })) : null
    });

  } catch (error) {
    console.error('Error fetching vote results:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

export default router;