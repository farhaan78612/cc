import express, { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import authenticateToken from '../utils/authenticateToken';
import { PushNotificationService } from '../services/firebaseAdmin';

const prisma = new PrismaClient();
const router = express.Router();

router.post('/send-to-user', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { userId, title, body, data } = req.body;
    const senderId = req.user.id;

    if (!userId || !title || !body) {
      return res.status(400).json({
        message: 'userId, title, and body are required',
        errorType: 'missing_fields'
      });
    }

    const result = await PushNotificationService.sendToUser(userId, title, body, data);

    if (result.success) {
      res.json({
        message: 'Notification sent successfully',
        successCount: result.successCount,
        failureCount: result.failureCount
      });
    } else {
      res.status(400).json({
        message: 'Failed to send notification',
        error: result.error
      });
    }
  } catch (error) {
    console.error('Error sending notification to user:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/send-to-complex', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { complexId, title, body, data, excludeMe } = req.body;
    const senderId = req.user.id;

    if (!complexId || !title || !body) {
      return res.status(400).json({
        message: 'complexId, title, and body are required',
        errorType: 'missing_fields'
      });
    }

    const hasPermission = await checkComplexPermission(senderId, complexId);
    if (!hasPermission) {
      return res.status(403).json({
        message: 'You do not have permission to send notifications to this complex',
        errorType: 'permission_denied'
      });
    }

    const excludeUserId = excludeMe ? senderId : undefined;
    const result = await PushNotificationService.sendToComplex(
      complexId, 
      title, 
      body, 
      data, 
      excludeUserId
    );

    if (result.success) {

      await prisma.notification.create({
        data: {
          heading: title,
          text: body,
          complexId,
          sentById: senderId,
          sentToAll: true,
          recipients: [] 
        }
      });

      res.json({
        message: 'Notification sent successfully',
        successCount: result.successCount,
        failureCount: result.failureCount
      });
    } else {
      res.status(400).json({
        message: 'Failed to send notification',
        error: result.error
      });
    }
  } catch (error) {
    console.error('Error sending notification to complex:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});


router.get('/subscriptions', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;

    const subscriptions = await prisma.pushSubscription.findMany({
      where: { userId },
      include: {
        complex: {
          select: {
            id: true,
            name: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json({ subscriptions });
  } catch (error) {
    console.error('Error fetching subscriptions:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

router.post('/test', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { deviceToken, title, body } = req.body;

    if (!deviceToken || !title || !body) {
      return res.status(400).json({
        message: 'deviceToken, title, and body are required',
        errorType: 'missing_fields'
      });
    }

    const result = await PushNotificationService.sendNotification(
      [deviceToken], 
      title, 
      body
    );

    res.json({ result });
  } catch (error) {
    console.error('Error sending test notification:', error);
    res.status(500).json({
      message: 'Internal server error',
      errorType: 'server_error'
    });
  }
});

async function checkComplexPermission(userId: string, complexId: string): Promise<boolean> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });

    if (!user) return false;

    if (user.role === 'managingAgent') {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          managingAgentId: userId
        }
      });
      return !!complex;
    }

    if (user.role === 'trustee') {
      const complex = await prisma.complex.findFirst({
        where: {
          id: complexId,
          trustees: {
            some: { id: userId }
          }
        }
      });
      return !!complex;
    }

    return false;
  } catch (error) {
    console.error('Error checking complex permission:', error);
    return false;
  }
}

export default router;