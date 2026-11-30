import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware.js";
import {
  registerVideo,
  getUserVideos,
  getVideoPlaybackUrl,
  getVideo,
  getVideoAnalysis,
  renderVideo,
} from "../controllers/video.controller.js";

const router = Router();

router.use(authMiddleware);

router.post("/", registerVideo);
router.get("/", getUserVideos);
router.get("/:id", getVideo);
router.get("/:id/playback", getVideoPlaybackUrl);
router.get("/:id/analysis", getVideoAnalysis);
router.post("/:id/render", renderVideo);

export default router;
