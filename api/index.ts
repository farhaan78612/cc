import express from "express";
import cors from "cors";

import authRoutes from "../src/routes/auth";
import issueRoutes from "../src/routes/issues";
import documentRoutes from "../src/routes/document";
import managingAgentRoutes from "../src/routes/managingAgent";
import residentRoutes from "../src/routes/resident";
import notificationRoutes from "../src/routes/notifications";
import votesRoutes from "../src/routes/votes";
import amenitiesRoutes from "../src/routes/amenities";

import { CronScheduler } from "../src/services/cronScheduler";
import { initBuckets } from "../src/services/bucketSetup";

import "dotenv/config";

const app = express();

app.use(cors());
app.use(express.json({ limit: "35mb" }));

app.use("/auth", authRoutes);
app.use("/issues", issueRoutes);
app.use("/document", documentRoutes);
app.use("/managing-agent", managingAgentRoutes);
app.use("/resident", residentRoutes);
app.use("/notifications", notificationRoutes);
app.use("/votes", votesRoutes);
app.use("/amenities", amenitiesRoutes);

app.get("/", (req, res) => {
  res.send("Server is running on Vercel...");
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error("Unhandled error:", err);
  res.status(500).json({
    message: "Internal server error",
    errorType: "server_error",
  });
});

let isInitialized = false;
async function initializeOnce() {
  if (!isInitialized) {
    await initBuckets();
    CronScheduler.initializeCronJobs();
    isInitialized = true;
  }
}

export default async function handler(req: any, res: any) {
  await initializeOnce();
  return app(req, res);
}
