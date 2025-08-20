import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth";
import issueRoutes from "./routes/issues";
import documentRoutes from "./routes/document";
import managingAgentRoutes from "./routes/managingAgent";
import residentRoutes from "./routes/resident";
import notificationRoutes from "./routes/notifications";
import votesRoutes from "./routes/votes";
import amenitiesRoutes from "./routes/amenities";

import { CronScheduler } from "./services/cronScheduler";

import { initBuckets } from "./services/bucketSetup";

import "dotenv/config";

const app = express();
const PORT = process.env.PORT || 5000;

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
  res.send("Server is running...");
});

app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    console.error("Unhandled error:", err);
    res.status(500).json({
      message: "Internal server error",
      errorType: "server_error",
    });
  }
);

Promise.resolve()
  .then(() => initBuckets())
  .then((success) => {
    if (success) {
      console.log("Storage initialization completed successfully");
    }
    CronScheduler.initializeCronJobs();
    return true;
  })
  .catch((error) => {
    console.error("❌ Error during initialization:", error);
    return false;
  })
  .finally(() => {
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  });