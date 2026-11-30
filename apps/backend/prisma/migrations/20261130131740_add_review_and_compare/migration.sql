-- AlterEnum
ALTER TYPE "VideoStatus" ADD VALUE 'REVIEW';

-- AlterTable
ALTER TABLE "Video" ADD COLUMN     "cuts" JSONB,
ADD COLUMN     "cutsDetected" INTEGER,
ADD COLUMN     "duration" DOUBLE PRECISION,
ADD COLUMN     "processedDuration" DOUBLE PRECISION,
ADD COLUMN     "reviewCuts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "stuttersRemoved" INTEGER,
ADD COLUMN     "transcript" JSONB;
