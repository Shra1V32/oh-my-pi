import { describe, expect, test } from "bun:test";
import { replayPrompt } from "../src/providers/antigravity-cli/reconcile";
import type { Message } from "../src/types";

describe("antigravity-cli replayPrompt", () => {
	test("omits historical thinking blocks and coalesces text runs between images", () => {
		const messages: Message[] = [
			{ role: "user", content: "inspect image", timestamp: 1 },
			{
				role: "assistant",
				content: [
					{ type: "thinking", thinking: "secret chain of thought that should not bloat replay" },
					{ type: "text", text: "calling read" },
					{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "shot.png" } },
				],
				api: "antigravity-acp",
				provider: "antigravity-cli",
				model: "gemini-4-neon",
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: "toolUse",
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "call_1",
				toolName: "read",
				isError: false,
				content: [
					{ type: "text", text: "loaded image" },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
				],
				timestamp: 3,
			},
			{ role: "user", content: "what changed?", timestamp: 4 },
		];

		const blocks = replayPrompt(messages);
		// Expected layout: [coalesced text before image, image, coalesced closing text, trailing user input]
		expect(blocks).toHaveLength(4);
		expect(blocks[0]?.type).toBe("text");
		expect(blocks[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
		expect(blocks[2]?.type).toBe("text");
		expect(blocks[3]).toEqual({ type: "text", text: "what changed?" });

		const joinedText = blocks
			.filter((block): block is { type: "text"; text: string } => block.type === "text")
			.map(block => block.text)
			.join("\n");
		expect(joinedText).not.toContain("secret chain of thought");
		expect(joinedText).not.toContain("<thinking>");
		expect(joinedText).toContain('<tool_call id="call_1" name="read">{"path":"shot.png"}</tool_call>');
		expect(joinedText).toContain("</conversation-checkpoint>");
	});
});
