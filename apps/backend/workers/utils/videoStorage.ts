
import {
    GetObjectCommand,
    PutObjectCommand,
} from "@aws-sdk/client-s3";
import { s3Client } from "../../src/config/s3.js";
import { createReadStream, createWriteStream } from "node:fs";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { mkdtemp, rm, stat } from "node:fs/promises";

import prisma from "../../src/config/prisma.js";

interface DownloadVideoInput {
    videoId: string;
    storageKey: string;
    userId: string;
}

interface UploadProcessedVideoInput {
    filePath: string;
    videoId: string;
    userId: string;
    /** Called with a 0-1 fraction as the file is streamed to storage. */
    onProgress?: (fraction: number) => void;
}

export async function downloadOriginalVideo(input: DownloadVideoInput) {
    const bucketName = process.env.S3_BUCKET_NAME;

    if (!bucketName) {
        throw new Error("S3_BUCKET_NAME is not configured");
    }

    const video = await prisma.video.findFirst({
        where: {
            id: input.videoId,
            userId: input.userId,
            storageKey: input.storageKey,
        },
        select: {
            fileName: true,
        },
    });

    if (!video) {
        throw new Error("Video record not found or job ownership mismatch");
    }

    const workspace = await mkdtemp(join(tmpdir(), "voxmend-"));
    const extension = extname(video.fileName) || ".mp4";
    const filePath = join(workspace, `${input.videoId}${extension}`);

    try {
        const response = await s3Client.send(
            new GetObjectCommand({
                Bucket: bucketName,
                Key: input.storageKey,
            })
        );

        if (!response.Body) {
            throw new Error("R2 returned an empty video body");
        }

        await pipeline(
            response.Body as Readable,
            createWriteStream(filePath)
        );

        const fileStats = await stat(filePath);

        if (fileStats.size === 0) {
            throw new Error("Downloaded video is empty");
        }

        return {
            workspace,
            filePath,
            fileSize: fileStats.size,
        };
    } catch (error) {
        await rm(workspace, { recursive: true, force: true });
        throw error;
    }
}

export async function uploadProcessedVideo(
    input: UploadProcessedVideoInput
) {
    const bucketName = process.env.S3_BUCKET_NAME;

    if (!bucketName) {
        throw new Error("S3_BUCKET_NAME is not configured");
    }

    const fileStats = await stat(input.filePath);

    if (fileStats.size === 0) {
        throw new Error("Processed video is empty");
    }

    const processedStorageKey =
        `processed/${input.userId}/${input.videoId}.mp4`;

    const body = createReadStream(input.filePath);

    if (input.onProgress) {
        let bytesRead = 0;
        const onProgress = input.onProgress;

        // Bytes read by the SDK closely track bytes sent for a streamed PUT.
        body.on("data", (chunk) => {
            bytesRead += chunk.length;
            onProgress(bytesRead / fileStats.size);
        });
    }

    await s3Client.send(
        new PutObjectCommand({
            Bucket: bucketName,
            Key: processedStorageKey,
            Body: body,
            ContentType: "video/mp4",
            ContentLength: fileStats.size,
        })
    );

    return {
        processedStorageKey,
        fileSize: fileStats.size,
    };
}

export async function cleanupWorkspace(workspace: string) {
    await rm(workspace, { recursive: true, force: true });
}
