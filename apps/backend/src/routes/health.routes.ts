import { Router } from "express";
import { getHealth } from "../controllers/health.controller.js";

const router = Router();

// Public on purpose: used by monitoring (Nagios) and load balancers.
router.get("/", getHealth);

export default router;
