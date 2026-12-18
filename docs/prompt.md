# Frame analysis

[worker/agent.ts](../worker/agent.ts) contains the prompt, JSON Schema and validation used by the app and benchmark.

One request contains one JPEG or WebP frame and an optional selection filter. The model returns up to 12 items with names, descriptions, fingerprints, price estimates in AUD cents and bounding boxes on a 0–1000 scale. Unknown prices are null. The server drops confidence below 0.70 and rejects malformed results, negative prices, inverted ranges and invalid boxes.

The server matches fingerprints against local history and saves the resulting inventory, usage data, activity and counters in one SQLite transaction. A frame is stored once for all its finds. Replacing or deleting the last reference removes its image. Per-frame activity can still contain earlier item descriptions after an individual deletion. Delete all finds clears the activity records and images, retaining cumulative counters and session metadata.

The app does not persist request headers, base64 inputs, hidden reasoning or the raw provider response. Usage costs, when supplied by OpenRouter, are in USD.
