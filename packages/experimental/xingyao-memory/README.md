---
description: "Store and recall long-term Xingyao memories by relationship."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-xingyao-memory

English | [中文](README.zh.md)

## Summary

Xingyao recalls stored facts, preferences, and events within the audience of each turn. The memory module can also learn explicit statements from completed turns with a known relationship.

## Table of Contents

- [Manage memories](#manage-memories)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="manage-memories"></a>
## Manage memories

Mount `XingyaoMemoryService` with Xingyao Core, sessions, and a configured storage domain. With a host connection, the owner can manage records at `/api/hoshiori/xingyao/memories`.

| Method | Request and result |
| --- | --- |
| GET | Filter records by `scope`, `relationId`, `kind`, or `q`. Text search matches content and tags. Set `includeArchived=true` to include archived records. |
| POST | Send JSON with `kind`, `scope`, and `content`. Supply a `relationId` for relation scope. Supply an existing `id` to update its content and audience. Omitted metadata keeps its existing values. |
| DELETE | Supply `?id=` to archive an existing record and return it. Set `archived: false` in a subsequent POST to restore it. |

Responses use `Cache-Control: no-store` and return `{ ok: true, data }` or `{ ok: false, error: { code, message, field } }`.

<a id="understand-the-implementation"></a>
## Understand the implementation

The `xingyao_memory` storage domain keeps version-one records and archive flags across restarts. The deterministic extractor recognizes explicit memory cues in Chinese and English. It skips unknown, conflicting, unfinished, and unevaluated turns. Automatic memories belong to the owner or the resolved relationship. Within an audience, normalized text deduplicates against active and archived records. Use `setExtractor` to supply a trusted custom extractor.

<a id="model-experience"></a>
## Model Experience

### Long-term recall

#### What the model sees

Every audience can recall global records. The owner can also recall owner records. A known subject can recall relation records carrying that subject's relationship ID. The turn snapshot supplied by Xingyao Core determines the audience. Archived records are excluded.

#### Token cost

The runtime context includes up to 12 memories and 1600 characters, ordered by importance and then most recent update. Entries that exceed the remaining character budget are skipped.

#### KV Cache effect

Recall uses the frozen turn context across prompt refreshes. A later turn may append updated runtime context to the Session when its selected memories change.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

Use separate Sessions for different relationships when earlier private context must stay isolated. The module filters new recall against the supplied snapshot. Session history can retain prior prompt context and replies.
