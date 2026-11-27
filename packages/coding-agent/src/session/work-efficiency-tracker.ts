import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage, Model } from "@oh-my-pi/pi-ai";
import { logger, prompt } from "@oh-my-pi/pi-utils";
import workEfficiencyNudgePrompt from "../prompts/system/work-efficiency-nudge.md" with { type: "text" };

/** Custom message type emitted when a trajectory slips into serial single-tool turns or long unnudged runs. */
export const WORK_EFFICIENCY_NUDGE_MESSAGE_TYPE = "work-efficiency-nudge";

/** Tool-calling assistant turns since the last user prompt or nudge before a periodic reminder fires. */
const PERIODIC_REMINDER_TURN_GAP = 6;
/** Consecutive single-tool-call assistant turns required to trigger an early batching nudge. */
const SERIAL_STREAK_THRESHOLD = 2;

export interface WorkEfficiencyTrackerHost {
	model(): Pick<Model, "api"> | undefined;
	getActiveToolNames(): readonly string[];
}

/**
 * Tracks tool-calling assistant turn cadence within a user cycle and emits a hidden
 * mid-run `<system-reminder>` nudge when the model either falls into consecutive
 * single-tool-call turns or runs for several turns without a reminder.
 *
 * Only fires on `"work"` boundaries (never `"stop"`), and skips transports like
 * `antigravity-acp` whose bridge steps emit at most one tool call per turn.
 */
export class WorkEfficiencyTracker {
	readonly #host: WorkEfficiencyTrackerHost;
	#turnsSinceReset = 0;
	#consecutiveSingleCallTurns = 0;

	constructor(host: WorkEfficiencyTrackerHost) {
		this.#host = host;
	}

	/** Reset counters on a new user turn or session reset. */
	reset(): void {
		this.#turnsSinceReset = 0;
		this.#consecutiveSingleCallTurns = 0;
	}

	/** Record a settled assistant turn synchronously before the next aside poll. */
	onAssistantMessage(message: AssistantMessage): void {
		let toolCallCount = 0;
		for (const block of message.content) {
			if (block.type === "toolCall") toolCallCount++;
		}
		if (toolCallCount === 0) {
			this.#consecutiveSingleCallTurns = 0;
			return;
		}
		this.#turnsSinceReset++;
		if (toolCallCount === 1) {
			this.#consecutiveSingleCallTurns++;
		} else {
			this.#consecutiveSingleCallTurns = 0;
		}
	}

	/** Returns a hidden efficiency nudge on `"work"` boundaries when thresholds trip. */
	takeMidRunNudge(boundary: "work" | "stop"): AgentMessage | null {
		if (boundary !== "work") return null;
		const model = this.#host.model();
		if (model?.api === "antigravity-acp") return null;
		const activeTools = this.#host.getActiveToolNames();
		if (activeTools.length < 2) return null;

		const periodicDue = this.#turnsSinceReset >= PERIODIC_REMINDER_TURN_GAP;
		const serialStreakDue =
			this.#turnsSinceReset >= SERIAL_STREAK_THRESHOLD &&
			this.#consecutiveSingleCallTurns >= SERIAL_STREAK_THRESHOLD;
		if (!periodicDue && !serialStreakDue) return null;

		const reason = serialStreakDue ? "serial-streak" : "periodic";
		const turns = this.#turnsSinceReset;
		const streak = this.#consecutiveSingleCallTurns;
		this.#turnsSinceReset = 0;
		this.#consecutiveSingleCallTurns = 0;

		const reminder = prompt.render(workEfficiencyNudgePrompt, {
			hasBash: activeTools.includes("bash"),
		});
		logger.debug("Mid-run work-efficiency nudge fired", { reason, turns, streak });
		return {
			role: "custom",
			customType: WORK_EFFICIENCY_NUDGE_MESSAGE_TYPE,
			content: reminder,
			display: false,
			attribution: "agent",
			timestamp: Date.now(),
		};
	}
}
