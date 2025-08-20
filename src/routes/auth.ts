import express, { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import authenticateToken from '../utils/authenticateToken';

declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}

const prisma = new PrismaClient();
const router = express.Router();

router.post('/login', async (req: Request, res: Response) => {
  try {
    const { email, password, deviceToken, platform } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        message: 'Email and password are required',
        errorType: 'missing_credentials'
      });
    }

    const user: any = await prisma.user.findUnique({
      where: { email },
      include: {
        residingUnits: {
          include: {
            complex: true
          }
        },
        managedComplexes: true
      }
    });

    if (!user) {
      return res.status(404).json({
        message: 'User not found',
        errorType: 'user_not_found'
      });
    }

    const passwordValid = await bcrypt.compare(password, user.password);
    if (!passwordValid) {
      return res.status(401).json({
        message: 'Invalid credentials',
        errorType: 'invalid_credentials'
      });
    }

    if (deviceToken && platform) {
      await handlePushTokenRegistration(user.id, deviceToken, platform, user);
    }
    
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        fullName: user.fullName
      },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' }
    );

    let unitInfo = null;
    let complexesInfo = null;

    if (user.role === 'resident' && user.residingUnits.length > 0) {
      const unit = user.residingUnits[0];
      unitInfo = {
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        complexId: unit.complex.id,
        complexName: unit.complex.name,
        complexAddress: unit.complex.address
      };
    } else if (user.role === 'managingAgent' && user.managedComplexes.length > 0) {
      complexesInfo = user.managedComplexes.map(complex => ({
        id: complex.id,
        name: complex.name,
        address: complex.address
      }));
    }

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        unit: unitInfo,
        managedComplexes: complexesInfo
      },
      token
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/register-push-token', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { deviceToken, platform } = req.body;
    const userId = req.user.id;

    if (!deviceToken || !platform) {
      return res.status(400).json({
        message: 'Device token and platform are required',
        errorType: 'missing_fields'
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        residingUnits: {
          include: {
            complex: true
          }
        },
        managedComplexes: true
      }
    });

    if (!user) {
      return res.status(404).json({
        message: 'User not found',
        errorType: 'user_not_found'
      });
    }

    await handlePushTokenRegistration(userId, deviceToken, platform, user);

    res.json({
      message: 'Push token registered successfully'
    });
  } catch (error) {
    console.error('Error registering push token:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/unregister-push-token', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { deviceToken } = req.body;
    const userId = req.user.id;

    if (!deviceToken) {
      return res.status(400).json({
        message: 'Device token is required',
        errorType: 'missing_fields'
      });
    }

    await prisma.pushSubscription.updateMany({
      where: {
        userId,
        deviceToken
      },
      data: {
        active: false
      }
    });

    res.json({
      message: 'Push token unregistered successfully'
    });
  } catch (error) {
    console.error('Error unregistering push token:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.get('/', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({
        message: 'User not found',
        errorType: 'user_not_found'
      });
    }

    res.json({
      user
    });
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

async function handlePushTokenRegistration(userId: string, deviceToken: string, platform: string, user: any) {
  try {
    const complexIds: string[] = [];
    
    if (user.role === 'resident' && user.residingUnits.length > 0) {
      complexIds.push(...user.residingUnits.map((unit: any) => unit.complex.id));
    }
    
    if (user.role === 'managingAgent' && user.managedComplexes.length > 0) {
      complexIds.push(...user.managedComplexes.map((complex: any) => complex.id));
    }

    const existingTokenSubscriptions = await prisma.pushSubscription.findMany({
      where: {
        deviceToken
      }
    });

    if (existingTokenSubscriptions.length > 0) {
      const differentUserSubscriptions = existingTokenSubscriptions.filter(sub => sub.userId !== userId);
      const currentUserSubscriptions = existingTokenSubscriptions.filter(sub => sub.userId === userId);

      if (differentUserSubscriptions.length > 0) {
        const previousUserIds = [...new Set(differentUserSubscriptions.map(sub => sub.userId))];
        
        await prisma.pushSubscription.deleteMany({
          where: {
            deviceToken,
            userId: { not: userId }
          }
        });
        
      }

      if (currentUserSubscriptions.length > 0) {
        await prisma.pushSubscription.updateMany({
          where: {
            userId,
            deviceToken
          },
          data: {
            active: true,
            platform,
            updatedAt: new Date()
          }
        });
      } else {
        const subscriptionsToCreate = complexIds.map(complexId => ({
          userId,
          complexId,
          deviceToken,
          platform,
          active: true
        }));

        if (subscriptionsToCreate.length > 0) {
          await prisma.pushSubscription.createMany({
            data: subscriptionsToCreate
          });
        }
      }
    } else {

      const subscriptionsToCreate = complexIds.map(complexId => ({
        userId,
        complexId,
        deviceToken,
        platform,
        active: true
      }));

      if (subscriptionsToCreate.length > 0) {
        await prisma.pushSubscription.createMany({
          data: subscriptionsToCreate
        });
      }
    }

  } catch (error) {
    console.error('Error handling push token registration:', error);
    throw error;
  }
}

export default router;