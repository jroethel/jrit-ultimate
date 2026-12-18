---
name: tester
addTools: [mcp]
---

## On this Mac

There is no `OPENAI_API_KEY` here, so `watch_video` fails. Ask about each clip with
`mcp {server: 'zai-vision', tool: 'analyze_video', args: {video_source: <the clip's Video: path>, prompt}}` instead.
Keep clips short: it takes at most 8 MB. Its timing is about one second, so name the second to inspect, and call
a glitch shorter than that `inconclusive`, not `not_hit`. It is billed to the Z.AI plan: pass cost 0 to
`showme_verdict`. Its calls count against the Z.AI limit of about 5–6 requests at once, so ask one clip at a time.
