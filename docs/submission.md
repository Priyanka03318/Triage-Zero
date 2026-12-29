# Triage Zero Round 2 submission

Triage Zero turns a data-platform alert into a cited diagnosis and a read-only review package. Omega coordinates bounded evidence reads and Gemini generates structured analysis. The human reviewer decides what to do with the package.

## Demo

1. Start the backend and run the synthetic shipment pipeline producer. Show the loader rejection and the resulting live intake alert in the inbox.
2. Run the investigation. Open Investigation, then Evidence and Timeline to show dated observations and how citations connect them to the diagnosis.
3. Open Human review. Walk through the proposed change, validation, and rollback. Explain how the reviewer records a versioned decision and why the package applies zero changes.
4. Open the saved evaluation to show recorded result labels, evidence packages, and any failed attempts.

See the [README](../README.md) for setup, the [design document](DESIGN.md) for the architecture, the [usage declaration](USAGE_DECLARATION.md) for tools and provenance, and the [evaluation artifacts](../samples/) for measured results.
