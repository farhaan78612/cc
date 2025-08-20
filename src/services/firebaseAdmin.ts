import admin from "firebase-admin";
import path from "path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const initializeFirebase = () => {
  if (!admin.apps.length) {
    const serviceAccountPath = path.join(
      __dirname,
      "../config/firebase-service-account.json"
    );

    try {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccountPath),
      });
    } catch (error) {
      if (
        process.env.FIREBASE_PROJECT_ID &&
        process.env.FIREBASE_PRIVATE_KEY &&
        process.env.FIREBASE_CLIENT_EMAIL
      ) {
        admin.initializeApp({
          credential: admin.credential.cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
          }),
        });
      } else {
        console.error("Firebase Admin initialization failed:", error);
        throw new Error("Firebase configuration missing");
      }
    }
  }
};

initializeFirebase();

export { admin };

export class PushNotificationService {
  static async sendNotification(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>
  ) {
    if (!tokens || tokens.length === 0) {
      return { success: false, error: "No tokens provided" };
    }

    const validTokens = tokens.filter((token) => token && token.length > 0);
    
    if (validTokens.length === 0) {
      return { success: false, error: "No valid tokens provided" };
    }

    const message = {
      notification: {
        title,
        body,
      },
      data: data || {},
      tokens: validTokens,
    };

    try {
      const messaging = admin.messaging();
      const response = await messaging.sendEachForMulticast(message);

      const failedTokens: string[] = [];
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          console.error(`Failed to send to token ${validTokens[idx]}:`, resp.error);
          if (
            resp.error?.code === "messaging/invalid-registration-token" ||
            resp.error?.code === "messaging/registration-token-not-registered"
          ) {
            failedTokens.push(validTokens[idx]);
          }
        }
      });

      if (failedTokens.length > 0) {
        await this.cleanupFailedTokens(failedTokens);
      }

      return {
        success: true,
        successCount: response.successCount,
        failureCount: response.failureCount,
        failedTokens,
      };
    } catch (error) {
      console.error("Error sending push notification:", error);
      return { success: false, error: error.message };
    }
  }

  static async sendToUser(
    userId: string,
    title: string,
    body: string,
    data?: Record<string, string>
  ) {
    try {
      const subscriptions = await prisma.pushSubscription.findMany({
        where: {
          userId,
          active: true,
        },
      });

      if (subscriptions.length === 0) {
        return { success: false, error: "No active subscriptions" };
      }

      const tokens = subscriptions.map((sub) => sub.deviceToken);
      const result = await this.sendNotification(tokens, title, body, data);

      return result;
    } catch (error) {
      console.error("Error sending notification to user:", error);
      return { success: false, error: error.message };
    }
  }

  static async sendToComplex(
    complexId: string,
    title: string,
    body: string,
    data?: Record<string, string>,
    excludeUserId?: string
  ) {
    try {
      const whereClause: any = {
        complexId,
        active: true,
      };

      if (excludeUserId) {
        whereClause.userId = { not: excludeUserId };
      }

      const subscriptions = await prisma.pushSubscription.findMany({
        where: whereClause,
      });

      if (subscriptions.length === 0) {
        return { success: false, error: "No active subscriptions" };
      }

      const tokens = subscriptions.map((sub) => sub.deviceToken);
      const result = await this.sendNotification(tokens, title, body, data);

      return result;
    } catch (error) {
      console.error("Error sending notification to complex:", error);
      return { success: false, error: error.message };
    }
  }

  static async sendToManagingAgents(
    complexId: string,
    title: string,
    body: string,
    data?: Record<string, string>
  ) {
    try {
      const complex = await prisma.complex.findUnique({
        where: { id: complexId },
        select: { managingAgentId: true, name: true }
      });

      if (!complex) {
        return { success: false, error: "Complex not found" };
      }

      const subscriptions = await prisma.pushSubscription.findMany({
        where: {
          userId: complex.managingAgentId,
          complexId,
          active: true,
        },
      });

      if (subscriptions.length === 0) {
        return { success: false, error: "No active subscriptions" };
      }

      const tokens = subscriptions.map((sub) => sub.deviceToken);
      const result = await this.sendNotification(tokens, title, body, data);

      return result;
    } catch (error) {
      console.error("Error sending notification to managing agents:", error);
      return { success: false, error: error.message };
    }
  }

  static async sendToResidents(
    complexId: string,
    title: string,
    body: string,
    data?: Record<string, string>,
    excludeUserId?: string
  ) {
    try {
      const complex = await prisma.complex.findUnique({
        where: { id: complexId },
        select: { managingAgentId: true, name: true }
      });

      if (!complex) {
        return { success: false, error: "Complex not found" };
      }

      const whereClause: any = {
        complexId,
        active: true,
        userId: { not: complex.managingAgentId } 
      };

      if (excludeUserId) {
        whereClause.userId = { 
          notIn: [complex.managingAgentId, excludeUserId]
        };
      }

      const subscriptions = await prisma.pushSubscription.findMany({
        where: whereClause,
      });

      if (subscriptions.length === 0) {
        return { success: false, error: "No active subscriptions" };
      }

      const tokens = subscriptions.map((sub) => sub.deviceToken);
      const result = await this.sendNotification(tokens, title, body, data);

      return result;
    } catch (error) {
      console.error("Error sending notification to residents:", error);
      return { success: false, error: error.message };
    }
  }

  static async sendToIssueReporter(
    issueId: string,
    title: string,
    body: string,
    data?: Record<string, string>
  ) {
    try {
      const issue = await prisma.issue.findUnique({
        where: { id: issueId },
        select: { 
          reportedById: true,
          complexId: true
        }
      });

      if (!issue) {
        return { success: false, error: "Issue not found" };
      }

      const subscriptions = await prisma.pushSubscription.findMany({
        where: {
          userId: issue.reportedById,
          complexId: issue.complexId,
          active: true,
        },
      });

      if (subscriptions.length === 0) {
        return { success: false, error: "No active subscriptions" };
      }

      const tokens = subscriptions.map((sub) => sub.deviceToken);
      const result = await this.sendNotification(tokens, title, body, data);

      return result;
    } catch (error) {
      console.error("Error sending notification to issue reporter:", error);
      return { success: false, error: error.message };
    }
  }

  private static async cleanupFailedTokens(failedTokens: string[]) {
    try {
      await prisma.pushSubscription.updateMany({
        where: {
          deviceToken: { in: failedTokens },
        },
        data: {
          active: false,
        },
      });
    } catch (error) {
      console.error("Error cleaning up failed tokens:", error);
    }
  }
}