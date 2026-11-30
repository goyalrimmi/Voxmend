import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Client } from "../config/s3.js";

const PLAYBACK_URL_TTL_SECONDS = 3600;

/** Presigned GET URL for a processed video in object storage. */
export async function createPlaybackUrl(
    processedStorageKey: string
): Promise<string> {
    const bucketName = process.env.S3_BUCKET_NAME;

    if (!bucketName) {
        throw new Error("S3 bucket configuration is missing");
    }

    return getSignedUrl(
        s3Client,
        new GetObjectCommand({
            Bucket: bucketName,
            Key: processedStorageKey,
        }),
        { expiresIn: PLAYBACK_URL_TTL_SECONDS }
    );
}
