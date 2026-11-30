import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware.js";
import {
  registerVideo,
  getUserVideos,
  getVideoPlaybackUrl,
} from "../controllers/video.controller.js";

const router = Router();

router.use(authMiddleware);

router.post("/", registerVideo);
router.get("/", getUserVideos);
router.get("/:id/playback", getVideoPlaybackUrl);

export default router;
