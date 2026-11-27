import { describe, expect, test } from "bun:test";
import type { AssistantMessage, Model } from "@oh-my-pi/pi-ai";
import {
	WORK_EFFICIENCY_NUDGE_MESSAGE_TYPE,
	WorkEfficiencyTracker,
} from "@oh-my-pi/pi-coding-agent/session/work-efficiency-tracker";

function makeAssistant(toolCallCount: number): AssistantMessage {
	const content: AssistantMessage["content"] = [];
	for (let i = 0; i < toolCallCount; i++) {
		content.push({ type: "toolCall", id: `call_${i}`, name: "read", arguments: { path: `f${i}.ts` } });
	}
	if (toolCallCount === 0) content.push({ type: "text", text: "done" });
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-6",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: toolCallCount > 0 ? "toolUse" : "stop",
		timestamp: Date.now(),
	};
}

function makeModel(api: Model["api"] = "anthropic-messages"): Pick<Model, "api"> {
	return { api };
}

describe("WorkEfficiencyTracker", () => {
	test("nudges after 2 consecutive single-tool-call turns on work boundary and resets counters", () => {
		const tracker = new WorkEfficiencyTracker({
			model: () => makeModel(),
			getActiveToolNames: () => ["read", "grep", "bash"],
		});

		tracker.onAssistantMessage(makeAssistant(1));
		expect(tracker.takeMidRunNudge("work")).toBeNull();

		tracker.onAssistantMessage(makeAssistant(1));
		// Never fires at stop boundary so it cannot extend a finished turn.
		expect(tracker.takeMidRunNudge("stop")).toBeNull();

		const nudge = tracker.takeMidRunNudge("work");
		expect(nudge).not.toBeNull();
		expect(nudge?.role).toBe("custom");
		if (nudge?.role === "custom") {
			expect(nudge.customType).toBe(WORK_EFFICIENCY_NUDGE_MESSAGE_TYPE);
			expect(nudge.display).toBe(false);
			expect(typeof nudge.content === "string" && nudge.content.includes("&&")).toBe(true);
		}

		// Counters reset after firing: one more single call does not immediately re-fire.
		tracker.onAssistantMessage(makeAssistant(1));
		expect(tracker.takeMidRunNudge("work")).toBeNull();
	});

	test("batched turns suppress serial-streak nudge until the 6-turn periodic threshold", () => {
		const tracker = new WorkEfficiencyTracker({
			model: () => makeModel(),
			getActiveToolNames: () => ["read", "grep"],
		});

		for (let i = 0; i < 5; i++) {
			tracker.onAssistantMessage(makeAssistant(2));
			expect(tracker.takeMidRunNudge("work")).toBeNull();
		}

		tracker.onAssistantMessage(makeAssistant(2));
		const nudge = tracker.takeMidRunNudge("work");
		expect(nudge).not.toBeNull();
		// Without bash active, shell chaining clause is omitted.
		if (nudge?.role === "custom" && typeof nudge.content === "string") {
			expect(nudge.content).not.toContain("&&");
		}
	});

	test("skips antigravity-acp single-step bridge and sessions with fewer than 2 tools", () => {
		const agyTracker = new WorkEfficiencyTracker({
			model: () => makeModel("antigravity-acp"),
			getActiveToolNames: () => ["read", "grep", "bash"],
		});
		for (let i = 0; i < 6; i++) agyTracker.onAssistantMessage(makeAssistant(1));
		expect(agyTracker.takeMidRunNudge("work")).toBeNull();

		const oneToolTracker = new WorkEfficiencyTracker({
			model: () => makeModel(),
			getActiveToolNames: () => ["read"],
		});
		for (let i = 0; i < 6; i++) oneToolTracker.onAssistantMessage(makeAssistant(1));
		expect(oneToolTracker.takeMidRunNudge("work")).toBeNull();
	});

	test("reset clears accumulated turns on new user prompt", () => {
		const tracker = new WorkEfficiencyTracker({
			model: () => makeModel(),
			getActiveToolNames: () => ["read", "grep"],
		});
		tracker.onAssistantMessage(makeAssistant(1));
		tracker.reset();
		tracker.onAssistantMessage(makeAssistant(1));
		expect(tracker.takeMidRunNudge("work")).toBeNull();
	});
});
