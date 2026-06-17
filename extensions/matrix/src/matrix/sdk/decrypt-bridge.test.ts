import { EventEmitter } from "node:events";
import { CryptoEvent } from "matrix-js-sdk/lib/crypto-api/CryptoEvent.js";
import { DecryptionFailureCode } from "matrix-js-sdk/lib/crypto-api/index.js";
import type { MatrixEvent } from "matrix-js-sdk/lib/matrix.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { MatrixDecryptBridge } = await import("./decrypt-bridge.js");

class FakeMatrixEvent extends EventEmitter {
  private readonly roomId: string;
  private readonly eventId: string;
  readonly decryptionFailureReason?: string;
  private decryptionFailure: boolean;

  constructor(params: {
    roomId: string;
    eventId: string;
    decryptionFailure?: boolean;
    decryptionFailureReason?: string;
  }) {
    super();
    this.roomId = params.roomId;
    this.eventId = params.eventId;
    this.decryptionFailureReason = params.decryptionFailureReason;
    this.decryptionFailure = params.decryptionFailure === true;
  }

  getRoomId(): string {
    return this.roomId;
  }

  getId(): string {
    return this.eventId;
  }

  isDecryptionFailure(): boolean {
    return this.decryptionFailure;
  }

  markDecrypted(): void {
    this.decryptionFailure = false;
  }
}

describe("MatrixDecryptBridge", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calls onExhaustedDecryptRetries when retry cap is reached", async () => {
    vi.useFakeTimers();
    const exhaustedCalls: Array<{ roomId: string; eventId: string }> = [];
    const client = { decryptEventIfNeeded: vi.fn(async () => {}) };
    const bridge = new MatrixDecryptBridge({
      client,
      toRaw: (event) => ({ event_id: event.getId() }),
      emitDecryptedEvent: () => {},
      emitMessage: () => {},
      emitFailedDecryption: () => {},
      onExhaustedDecryptRetries: async (params) => {
        exhaustedCalls.push(params);
        return false;
      },
    });

    const event = new FakeMatrixEvent({
      roomId: "!room:example.org",
      eventId: "$event",
      decryptionFailure: true,
      decryptionFailureReason: DecryptionFailureCode.MEGOLM_UNKNOWN_INBOUND_SESSION_ID,
    }) as unknown as MatrixEvent;

    bridge.attachEncryptedEvent(event, "!room:example.org");
    await vi.advanceTimersByTimeAsync(300_000);

    expect(client.decryptEventIfNeeded).toHaveBeenCalledTimes(8);
    expect(exhaustedCalls).toEqual([{ roomId: "!room:example.org", eventId: "$event" }]);
  });

  it("does not call onExhaustedDecryptRetries for non-retryable failures", async () => {
    vi.useFakeTimers();
    const exhaustedCalls: Array<{ roomId: string; eventId: string }> = [];
    const client = { decryptEventIfNeeded: vi.fn(async () => {}) };
    const bridge = new MatrixDecryptBridge({
      client,
      toRaw: (event) => ({ event_id: event.getId() }),
      emitDecryptedEvent: () => {},
      emitMessage: () => {},
      emitFailedDecryption: () => {},
      onExhaustedDecryptRetries: async (params) => {
        exhaustedCalls.push(params);
        return false;
      },
    });

    const event = new FakeMatrixEvent({
      roomId: "!room:example.org",
      eventId: "$event",
      decryptionFailure: true,
      decryptionFailureReason: DecryptionFailureCode.HISTORICAL_MESSAGE_NO_KEY_BACKUP,
    }) as unknown as MatrixEvent;

    bridge.attachEncryptedEvent(event, "!room:example.org");
    await vi.advanceTimersByTimeAsync(300_000);

    expect(client.decryptEventIfNeeded).not.toHaveBeenCalled();
    expect(exhaustedCalls).toHaveLength(0);
  });

  it("reschedules decryption retry when onExhaustedDecryptRetries returns true", async () => {
    vi.useFakeTimers();
    let exhaustedCount = 0;
    const client = { decryptEventIfNeeded: vi.fn(async () => {}) };
    const bridge = new MatrixDecryptBridge({
      client,
      toRaw: (event) => ({ event_id: event.getId() }),
      emitDecryptedEvent: () => {},
      emitMessage: () => {},
      emitFailedDecryption: () => {},
      onExhaustedDecryptRetries: async () => {
        exhaustedCount += 1;
        return exhaustedCount === 1;
      },
    });

    const event = new FakeMatrixEvent({
      roomId: "!room:example.org",
      eventId: "$event",
      decryptionFailure: true,
      decryptionFailureReason: DecryptionFailureCode.MEGOLM_UNKNOWN_INBOUND_SESSION_ID,
    }) as unknown as MatrixEvent;

    bridge.attachEncryptedEvent(event, "!room:example.org");
    await vi.advanceTimersByTimeAsync(300_000);

    expect(client.decryptEventIfNeeded).toHaveBeenCalledTimes(16);
    expect(exhaustedCount).toBe(2);
  });

  it("retries pending decryptions when crypto retry signals fire", async () => {
    vi.useFakeTimers();
    const client = { decryptEventIfNeeded: vi.fn(async () => {}) };
    const bridge = new MatrixDecryptBridge({
      client,
      toRaw: (event) => ({ event_id: event.getId() }),
      emitDecryptedEvent: () => {},
      emitMessage: () => {},
      emitFailedDecryption: () => {},
    });

    const crypto = new EventEmitter();
    bridge.bindCryptoRetrySignals(crypto);

    const event = new FakeMatrixEvent({
      roomId: "!room:example.org",
      eventId: "$event",
      decryptionFailure: true,
    }) as unknown as MatrixEvent;

    bridge.attachEncryptedEvent(event, "!room:example.org");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(client.decryptEventIfNeeded).toHaveBeenCalledTimes(1);

    crypto.emit(CryptoEvent.KeyBackupDecryptionKeyCached);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.decryptEventIfNeeded).toHaveBeenCalledTimes(2);
  });
});
