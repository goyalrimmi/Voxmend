import { it } from "node:test";

/**
 * For a flow where each step depends on the previous one (upload, then
 * process, then render...). Once a step fails, the rest are skipped instead
 * of failing with confusing follow-on errors.
 */
export function flow() {
    let failedStep = null;

    return function step(name, fn, options) {
        return it(name, options, async (t) => {
            if (failedStep) {
                t.skip(`"${failedStep}" failed`);
                return;
            }
            try {
                await fn(t);
            } catch (error) {
                failedStep = name;
                throw error;
            }
        });
    };
}
