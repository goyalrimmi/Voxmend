import { Request, Response } from "express";
import { HeadBucketCommand } from "@aws-sdk/client-s3";
import prisma from "../config/prisma.js";
import { s3Client } from "../config/s3.js";
import { videoQueue } from "../queues/video.queue.js";
import redisConnection from "../utils/redis.js";

/** Each dependency check gives up after this long. */
const CHECK_TIMEOUT_MS = 3000;

type CheckResult = {
    status: "up" | "down";
    latencyMs: number;
    error?: string;
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);

        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error: unknown) => {
                clearTimeout(timer);
                reject(error);
            }
        );
    });
}

/**
 * A readable reason for a failed check. Connection failures are often an
 * AggregateError (one error per IPv4/IPv6 address tried) with an empty
 * message, so fall back to the nested errors, then the error code.
 */
function describeError(error: unknown): string {
    if (!(error instanceof Error)) return String(error);
    if (error.message) return error.message;

    if (error instanceof AggregateError && error.errors.length > 0) {
        const nested = error.errors
            .map((item: unknown) => (item instanceof Error ? item.message : String(item)))
            .filter(Boolean);
        if (nested.length > 0) return nested.join("; ");
    }

    const code = (error as { code?: unknown }).code;
    return typeof code === "string" && code ? code : error.name;
}

async function check(run: () => Promise<unknown>): Promise<CheckResult> {
    const started = Date.now();

    try {
        await withTimeout(run(), CHECK_TIMEOUT_MS);
        return { status: "up", latencyMs: Date.now() - started };
    } catch (error) {
        return {
            status: "down",
            latencyMs: Date.now() - started,
            error: describeError(error),
        };
    }
}

/**
 * GET /api/health
 *
 * Reports the state of every dependency the app needs, plus the video
 * queue. Responds 200 when all dependencies are up and 503 otherwise, so
 * a plain HTTP check is enough; the body has the details for richer checks.
 */
export async function getHealth(_req: Request, res: Response) {
    const [database, redis, storage] = await Promise.all([
        check(() => prisma.$queryRaw`SELECT 1`),
        check(() => redisConnection.ping()),
        check(() =>
            s3Client.send(
                new HeadBucketCommand({ Bucket: process.env.S3_BUCKET_NAME })
            )
        ),
    ]);

    let queue:
        | {
              status: "up";
              workers: number;
              waiting: number;
              active: number;
              delayed: number;
              failed: number;
          }
        | { status: "down"; error: string };

    try {
        const [counts, workers] = await withTimeout(
            Promise.all([
                videoQueue.getJobCounts("waiting", "active", "delayed", "failed"),
                videoQueue.getWorkersCount(),
            ]),
            CHECK_TIMEOUT_MS
        );

        queue = {
            status: "up",
            workers,
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            failed: counts.failed ?? 0,
        };
    } catch (error) {
        queue = {
            status: "down",
            error: describeError(error),
        };
    }

    const healthy = [database, redis, storage, queue].every(
        (item) => item.status === "up"
    );

    res.status(healthy ? 200 : 503).json({
        status: healthy ? "ok" : "degraded",
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        checks: { database, redis, storage, queue },
    });
}
