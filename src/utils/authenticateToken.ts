import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export default async function authenticateToken(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        message: "No token provided",
        errorType: "missing_token",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as {
      [key: string]: any; 
    };
    
    req.user = decoded;
    next();
  } catch (error) {
    console.error("Token verification error:", error);
    res.status(403).json({
      message: "Invalid or expired token",
      errorType: "invalid_token",
    });
  }
}