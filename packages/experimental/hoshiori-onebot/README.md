---
description: "A local OneBot 11 reverse WebSocket bridge with per-friend Agent sessions for Hoshiori."
kind: "package-reference"
---

# @deepseek-ai/dsh-hoshiori-onebot

## Summary

Hoshiori's experimental OneBot 11 client bridge accepts an authenticated SnowLuma connection on Windows loopback. It gives each authorized QQ friend its own DSH Session and publishes that turn's completed text to the same friend.

## Use this package

Load the adapter explicitly in a dedicated DSH profile. The profile needs the base Agent, Session, persistence, tools and preset services, plus Satori and the IM Host. If using the experimental IM bundle, leave the unrelated channel and command rows disabled for this profile. Keep `im.config.defaultDispatch` absent. Build and resolve the adapter through the workspace or make the built package available to the profile before adding the row. Use the [settings API](SETTINGS_API.md) in the owner Web host to manage connection, access and binding. Start new rows with `config: {}` to configure them through the API. This example shows the legacy bootstrap inputs used as defaults until the first managed write.

```yaml
- insert:
    - id: hoshiori-qq-preset
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: hoshiori-qq
        plugins: []
    - id: hoshiori-onebot
      name: '@deepseek-ai/dsh-hoshiori-onebot'
      config:
        selfId: '123456789'
        accessToken: !!js process.env.HOSHIORI_ONEBOT_TOKEN
        port: 6200
        path: /hoshiori/onebot
        agentPreset: hoshiori-qq
        cwd: 'E:/Hoshiori-QQ'
        provider: YOUR_PROVIDER_ID
        model: YOUR_MODEL_ID
        sources:
          friend:
            enabled: true
            imSourceId: qq-friends
            allowUserIds: ['987654321']
          group:
            enabled: false
          groupTemporary:
            enabled: false
```

Mount the IM Host if the profile has no `im` row. The OneBot plugin registers the bot’s IM sources from its active ACL. Create the configured working directory and select an available provider and model before starting the profile. Keep the dedicated preset's `plugins` empty. The stored composition hides inherited tools and the adapter denies execution for its hosted Sessions, including tools a preset registers in the Agent scope.

After the operator approves live testing, add this object to the account configuration's `networks.wsClients` array. Keep the existing AstrBot entry. Use the dedicated Token configured for Hoshiori in SnowLuma. The settings API can generate a template for the selected listener. The adapter accepts text segments under `messageFormat: array`.

```json
{
  "name": "hoshiori-onebot",
  "enabled": true,
  "url": "ws://127.0.0.1:6200/hoshiori/onebot",
  "role": "Universal",
  "accessToken": "REPLACE_WITH_A_SEPARATE_LONG_RANDOM_TOKEN",
  "messageFormat": "array",
  "reportSelfMessage": false,
  "reconnectIntervalMs": 5000
}
```

SnowLuma can deliver the same private event to both clients. In AstrBot, exclude the trial friend's `unified_msg_origin` from the active profile's Access Control allowlist while retaining the intended group/session entries. Its empty list bypasses the filter. Turn off its friend-admin exemption if it applies to the trial account. If an active profile cannot be verified to exclude the trial traffic, schedule a test window with one consumer. These are deployment steps for AstrBot.

## Message and Session flow

```mermaid
flowchart LR
    QQ[QQ friend] --> SL[SnowLuma]
    SL -->|OneBot reverse WS| WS[ReverseWebSocket]
    WS --> P[Protocol parser and source allowlist]
    P -->|Bot.receive| IM[IM Intake and dedupe]
    IM --> R[OneBotRoute]
    R -->|ensure and followup| A[Per-friend DSH Session and Agent]
    A -->|claimed, assistant/message, turn/end| R
    R -->|explicit chat and operationId| S[ImSender]
    S -->|send_private_msg and echo| WS
    WS --> SL
    SL --> QQ
```

The adapter checks the path, Bearer token, `X-Self-ID` and `X-Client-Role: Universal` during upgrade. A new authenticated connection replaces the old one for that account. The transport caps frames at 64 KiB, event buffering at 64 frames and outstanding API requests at 32. The protocol caps one accepted text at 8 KiB. `rpcTimeoutMs` defaults to 10 seconds and `turnTimeoutMs` defaults to five minutes. When the reply wait expires, the adapter discards its correlation state and the Agent retains its own lifecycle. The IM Host's `maxRecords` limits pending records per chat.

Each source has an independent policy and chat namespace. `friend` defaults to enabled and an empty `allowUserIds` rejects all senders. Group and temporary sources default to disabled and stop before `Bot.receive()`. IM checks the configured bot, sender and chat against rules derived from the same list. [Managed settings](SETTINGS_API.md#保存和应用) apply model, workspace, ACL and reply changes to the existing connection. Listener changes reconnect the protocol client inside the current process. `ImSessionHost` persists the mapping under `hoshiori-onebot:<selfId>:<chatId>`. Its per-chat queue waits for the associated turn and reply settlement. Separate chats can run concurrently. The reply code requires a matching inbox claim, the original turn's `completed` end, a persisted Session flush and a single explicit writable chat binding. Tool-call steps, reasoning and unrelated input turns produce no publication.

## Model Experience

### Friend messages

#### What the model sees

Each admitted friend message arrives as `source.kind: im` with text formatted by the IM Host. The request uses the selected provider, model and the friend's Session history.

#### Token effect

The incoming text and normal IM formatting contribute request tokens. Routing and publication add no separate model calls.

#### KV Cache effect

The same friend's turns retain their ordinary Session prefix. Separate friends build separate histories and prefixes. The adapter adds no per-turn system prompt of its own.

## Known Limitations and Deferred Work

- The adapter supports QQ friend and group routes with separate chat identities. The group-temporary parser assigns an identity for recognized events. Enabling it requires a route entry in `src/source-routes.ts` for its permission check and explicit destination. The adapter and the IM Host use the same entry point for each route. Startup rejects enabled sources without an end-to-end route.
- Restart recovers existing Session bindings and history. A crash can lose reply correlation for a turn already in progress. A timed-out or disconnected publication can have reached QQ. The adapter keeps the IM receipt and makes no automatic replay attempt.
- DSH's normal IM retention settings bound duplicate history. SnowLuma can drop events while disconnected or when the receiver is overloaded. There is no replay or backfill protocol in this integration.
- Offline tests use a loopback OneBot client, scripted model, the real AgentLoop and JSONL Session persistence, and a restartable test IM storage backend. The SnowLuma and AstrBot profile path requires a live operator test.
