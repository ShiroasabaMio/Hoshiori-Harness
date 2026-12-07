---
description: "Persist Xingyao's identity and associate messages with channel-specific relationships."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-xingyao-core

English | [中文](README.zh.md)

## Summary

Edit Xingyao's identity and bind external channel addresses to relationships. Identity and bindings survive a restart. A turn uses one frozen relationship context across prompt refreshes and retries.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

Mount the service in a composition with agents, sessions, system prompt, and storage domain services. With a host connection, owner requests can read `status` and read or write `identity` and `relations` under `/api/hoshiori/xingyao/`. Writes use JSON with the editable identity fields or a single relation binding.

The owner route `POST /api/hoshiori/xingyao/api-ping` measures first-text and total latency for up to ten provider/model targets. Omit `timeoutMs` for 60 seconds, send an integer from 1000 through 600000 for a per-target timeout, or send zero to disable the probe timer. Closing or cancelling the request aborts its active streams.

<a id="understand-the-implementation"></a>
## Understand the implementation

`GET /api/hoshiori/xingyao/module-usage` reports logical bytes for the built plug-in and data files assigned to each Hoshiori module in the active profile. The read-only result is cached for 30 seconds. An incomplete measurement reports the known byte count with `complete: false`.

`GET` and `POST /api/hoshiori/xingyao/module-layout` read and replace the owner's tile order and manual sizes. Layouts survive restarts even when the desktop Core binds a new address.

<details>
<summary>Implementation</summary>

The version-1 domains `xingyao_identity` and `xingyao_relations` store the assistant profile and channel bindings independently. A channel, account, and external user identify a binding. Multiple bindings can share a relation ID. The [turn manager](src/snapshot.ts) checks claims after freezing so later conflicting claims still block step entry. The completion summary carries the final conflict flag alongside the original snapshot.

</details>

<a id="model-experience"></a>
## Model Experience

### Assistant identity and subject context

#### What the model sees

The system prompt includes the assistant's name, personality, values, language style, and engineering guardrails. The required runtime context includes the resolved relationship and synchronous module contributions. A turn with missing source evidence presents `关系主体：未知`.

#### Token cost

The active identity contributes five editable text fields. Runtime context size depends on the relationship label and registered module output.

#### KV Cache effect

An identity edit can change system prompt tokens in a later turn. Changes in relationship context or module contributions can append runtime context to the Session and extend the reusable prefix.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Channel adapters supply attribution before inbox claim. The service treats unattributed claims as unknown.
- Cognitive modules can declare a scheduled hook. A scheduler must invoke it.
